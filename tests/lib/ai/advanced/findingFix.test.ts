import { describe, it, expect } from 'vitest'
import { emptyStore, makeProject } from '../../../fixtures'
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
