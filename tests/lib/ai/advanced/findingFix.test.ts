import { describe, it, expect } from 'vitest'
import { emptyStore, makeProject, makeWork } from '../../../fixtures'
import {
  buildFindingFixPrompt, validateFindingFix, canSuggestFix, findingFixScope,
} from '../../../../src/lib/ai/advanced/findingFix'
import type { Finding } from '../../../../src/lib/ai/advanced/assistFindings'

function store() {
  const data = emptyStore()
  data.projects = [
    makeProject({ id: 'p1', long_description: { en: 'Worked on the billing system.' } }),
    makeProject({ id: 'p2', long_description: { en: 'Secret neighbour text.' } }),
  ]
  return data
}

const finding: Finding = {
  key: 'projects:p1:0', severity: 'medium', kind: 'thin', section: 'projects', itemId: 'p1',
  itemLabel: 'Acme', title: 'Says what you worked on, not what you did', detail: 'No outcome.',
  ask: 'What changed because of your work?',
}

describe('buildFindingFixPrompt', () => {
  it('shows only the finding\'s item and names the problem and its question', () => {
    const prompt = buildFindingFixPrompt(store(), finding, 'en')
    expect(prompt).toContain('Worked on the billing system.')
    expect(prompt).not.toContain('Secret neighbour text.')
    expect(prompt).toContain('Says what you worked on')
    expect(prompt).toContain('What changed because of your work?')
    expect(prompt).toContain('ONLY item p1')
  })

  it('offers only the section\'s free-prose fields, never identity fields', () => {
    const prompt = buildFindingFixPrompt(store(), finding, 'en')
    expect(prompt).toMatch(/fields of section "projects": long_description, short_description/)
  })

  it('states the detail and the reviewer\'s question only when the finding has them', () => {
    const full = buildFindingFixPrompt(store(), finding, 'en')
    expect(full).toContain('Detail: No outcome.')
    const bare = buildFindingFixPrompt(store(), { ...finding, detail: '', ask: '' }, 'en')
    expect(bare).not.toContain('Detail:')
    expect(bare).not.toContain('question for the person')
    expect(bare).not.toContain('Stryker')
  })

  it('shows the short description too: it is one of the fields a fix may rewrite', () => {
    const data = store()
    data.projects[0].short_description = { en: 'Billing rebuild in brief.' }
    expect(buildFindingFixPrompt(data, finding, 'en')).toContain('Billing rebuild in brief.')
  })

  it('shows nothing from the other sections of the CV', () => {
    const data = store()
    data.work_experiences = [makeWork({ id: 'w1', long_description: { en: 'Confidential employer text.' } })]
    expect(buildFindingFixPrompt(data, finding, 'en')).not.toContain('Confidential employer text.')
  })

  it('shows the text in the language the fix is for', () => {
    const data = store()
    data.projects[0].long_description = { en: 'Worked on billing.', no: 'Jobbet med faktura.' }
    const prompt = buildFindingFixPrompt(data, finding, 'no')
    expect(prompt).toContain('Jobbet med faktura.')
    expect(prompt).not.toContain('Worked on billing.')
  })

  it('a section-level finding shows the whole section', () => {
    const prompt = buildFindingFixPrompt(store(), { ...finding, itemId: null }, 'en')
    expect(prompt).toContain('Secret neighbour text.')
    expect(prompt).not.toContain('ONLY item')
  })
})

describe('validateFindingFix', () => {
  const reply = (edits: unknown[], note?: string) => ({ $schema: 'resumestudio-edits/v1', edits, note })

  it('keeps an edit to the finding\'s item and reads the note', () => {
    const r = validateFindingFix(reply([
      { section: 'projects', item_id: 'p1', field: 'long_description', proposed: 'Rebuilt the billing system.', why: 'Verb' },
    ], 'Add the outcome if you have it.'), store(), 'en', finding)
    expect(r.proposals).toHaveLength(1)
    expect(r.proposals[0].current).toBe('Worked on the billing system.')
    expect(r.note).toBe('Add the outcome if you have it.')
  })

  it('drops an edit aimed at another item, with a note saying so', () => {
    const r = validateFindingFix(reply([
      { section: 'projects', item_id: 'p2', field: 'long_description', proposed: 'Changed.', why: '' },
    ]), store(), 'en', finding)
    expect(r.proposals).toEqual([])
    expect(r.dropped.join(' ')).toMatch(/outside this finding/)
  })

  it('keeps the edits inside the finding and counts the ones outside it', () => {
    const edit = (item: string) => ({ section: 'projects', item_id: item, field: 'long_description', proposed: `New text for ${item}.`, why: '' })
    const r = validateFindingFix(reply([edit('p1'), edit('p2')]), store(), 'en', finding)
    expect(r.proposals.map((p) => p.itemId)).toEqual(['p1'])
    expect(r.dropped).toContain('1 edit(s) aimed outside this finding were left out.')
  })

  it('a section-level finding takes edits to any item of that section, and says nothing was dropped', () => {
    const edit = (item: string) => ({ section: 'projects', item_id: item, field: 'long_description', proposed: `New text for ${item}.`, why: '' })
    const r = validateFindingFix(reply([edit('p1'), edit('p2')]), store(), 'en', { section: 'projects', itemId: null })
    expect(r.proposals.map((p) => p.itemId)).toEqual(['p1', 'p2'])
    expect(r.dropped.join(' ')).not.toMatch(/outside this finding/)
  })

  it('drops an edit to another section even when the item id matches', () => {
    const data = store()
    data.work_experiences = [{ ...data.projects[0], id: 'p1', employer: { en: 'Acme' }, long_description: { en: 'Did things.' } } as never]
    const r = validateFindingFix(reply([
      { section: 'work_experiences', item_id: 'p1', field: 'long_description', proposed: 'Did other things.', why: '' },
    ]), data, 'en', finding)
    expect(r.proposals).toEqual([])
  })

  it('refuses a reply that is not an object, and reads a note that is not text as none', () => {
    expect(() => validateFindingFix('nonsense', store(), 'en', finding)).toThrow('The reply was not a JSON object.')
    expect(() => validateFindingFix(null, store(), 'en', finding)).toThrow()
    expect(validateFindingFix(reply([], 42 as never), store(), 'en', finding).note).toBe('')
  })

  it('still refuses identity fields (the proposals validator runs first)', () => {
    const r = validateFindingFix(reply([
      { section: 'projects', item_id: 'p1', field: 'customer', proposed: 'Bigger Corp', why: '' },
    ]), store(), 'en', finding)
    expect(r.proposals).toEqual([])
  })

  it('an empty edit list with a question is a valid answer', () => {
    const r = validateFindingFix(reply([], 'How many invoices a month?'), store(), 'en', finding)
    expect(r).toMatchObject({ proposals: [], note: 'How many invoices a month?' })
  })
})

describe('helpers', () => {
  it('a re-run of the review gets fresh fix scopes for the same finding key', () => {
    expect(findingFixScope('review', 1, 'projects:p1:0')).not.toBe(findingFixScope('review', 2, 'projects:p1:0'))
  })
  it('only sections with free prose can be fixed', () => {
    expect(canSuggestFix({ section: 'projects' })).toBe(true)
    expect(canSuggestFix({ section: 'not_a_section' })).toBe(false)
  })
})
