/**
 * @vitest-environment jsdom
 *
 * jsdom: stored rich text is flattened via richToPlain (DOMParser).
 */
import { describe, it, expect } from 'vitest'
import { emptyStore, makeProject, makeRecommendation, makeWork } from '../../../fixtures'
import {
  buildFindingFixPrompt, validateFindingFix as validateAgainst, canSuggestFix, findingFixScope, findingFixTokens, findingFixBaseline,
} from '../../../../src/lib/ai/advanced/findingFix'
import type { Finding } from '../../../../src/lib/ai/advanced/assistFindings'
import { rewriteBaseline } from '../../../../src/lib/ai/advanced/assistProposals'
import type { ResumeStore } from '../../../../shared/types'

/** Validate as a run that was sent the whole CV, so the finding's own narrowing is what is tested. */
const validateFindingFix = (
  json: unknown, data: ResumeStore, locale: string, about: Pick<Finding, 'section' | 'itemId'>,
) => validateAgainst(json, data, rewriteBaseline(data, locale), about)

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

describe('what a fix may replace', () => {
  const edit = (item: string, field = 'long_description') => ({ edits: [
    { section: 'projects', item_id: item, field, proposed: 'Rewritten.', why: '' },
  ] })

  it('records only the finding\'s own item, so a neighbour never shown cannot be rewritten', () => {
    const baseline = findingFixBaseline(store(), finding, 'en')
    expect(baseline.locale).toBe('en')
    expect(Object.keys(baseline.fields)).toEqual(['projects:p1:long_description', 'projects:p1:short_description'])
    expect(validateAgainst(edit('p2'), store(), baseline, { ...finding, itemId: null }).proposals).toEqual([])
  })

  it('shows the whole text, past the length the reviews are cut at', () => {
    const data = store()
    data.projects[0].long_description = { en: `<p>${'word '.repeat(600)}</p><p>THE TAIL.</p>` }
    expect(buildFindingFixPrompt(data, finding, 'en')).toContain('THE TAIL.')
  })

  it('neither shows nor rewrites text that exists only in another language', () => {
    const data = store()
    data.projects[0].short_description = { no: 'Kort.' }
    expect(buildFindingFixPrompt(data, finding, 'no')).not.toContain('Worked on the billing system.')
    const r = validateAgainst(edit('p1'), data, findingFixBaseline(data, finding, 'no'), finding)
    expect(r.proposals).toEqual([])
    expect(r.dropped[0]).toMatch(/no text in this run's language/)
  })

  it('offers no fix on a recommendation', () => {
    const data = store()
    data.recommendations = [makeRecommendation({ id: 'r1', text: { en: 'She is great.' } })]
    expect(canSuggestFix({ section: 'recommendations' })).toBe(false)
    expect(findingFixBaseline(data, { section: 'recommendations', itemId: 'r1' }, 'en').fields).toEqual({})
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

describe('findingFixTokens', () => {
  const tokens = (length: number) => findingFixTokens({ locale: 'en', fields: { a: 'short', b: 'x'.repeat(length) } })

  it('makes room for the longest field, which the reply has to write out whole', () => {
    expect(findingFixTokens({ locale: 'en', fields: {} })).toBe(3000)
    expect(tokens(3000)).toBe(3000)
    expect(tokens(12_000)).toBe(5000)
    expect(tokens(400_000)).toBe(16_000)
  })
})

describe('buildFindingFixPrompt: the rules it carries', () => {
  const promptFor = (over: Partial<Finding> = {}) => buildFindingFixPrompt(store(), { ...finding, ...over }, 'en')
  const oneLine = promptFor().replace(/\s+/g, ' ')

  it('says where the problem is: the entry, or the section as a whole', () => {
    expect(promptFor()).toMatch(/^Where: Projects \/ Acme$/m)
    expect(promptFor({ itemId: null })).toMatch(/^Where: Projects \(the section as a whole\)$/m)
  })

  it('puts no item limit, and nothing in its place, on a section-level finding', () => {
    expect(promptFor({ itemId: null })).toMatch(/fields of section "projects": .*\n\nReply with/)
  })

  it('asks the person for a missing fact instead of writing one', () => {
    expect(oneLine).toMatch(/fact that is NOT in the text below, do not write it/)
    expect(oneLine).toMatch(/return an empty edits list and put the question the person must answer in "note"/i)
    expect(oneLine).toMatch(/beside "edits", add "note"/i)
  })

  it('keeps the facts, the language and everything the finding is not about', () => {
    expect(oneLine).toMatch(/same facts\. no new numbers, metrics, team sizes, technologies, dates, clients or outcomes/i)
    expect(oneLine).toMatch(/never upgrade "helped" to "led", or "improved" to a percentage/i)
    expect(oneLine).toMatch(/do not remove a fact/i)
    expect(oneLine).toMatch(/same language as the text[^-]*never translate/i)
    expect(oneLine).toMatch(/fix THIS problem only/i)
  })
})
