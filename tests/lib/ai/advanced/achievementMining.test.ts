/**
 * @vitest-environment jsdom
 *
 * jsdom: the shown text is flattened from rich text (DOMParser).
 *
 * How quotes are checked is in evidence.test.ts; this is what a run asks for and
 * what a reply may become.
 */
import { describe, it, expect } from 'vitest'
import {
  applyAchievements, buildMiningPrompt, validateMining,
} from '../../../../src/lib/ai/advanced/achievementMining'
import { emptyStore, makeEducation, makeProject, makeWork } from '../../../fixtures'
import type { ResumeStore } from '../../../../shared/types'

const store = (): ResumeStore => ({
  ...emptyStore(),
  projects: [makeProject({ id: 'p1', long_description: { en: 'Moved to daily releases. Led a team of nine.' } })],
  work_experiences: [makeWork({ id: 'w1', long_description: { en: 'Ran the operations group.' } })],
  educations: [makeEducation({ id: 'e1', description: { en: 'Wrote a thesis on queues.' } })],
})
const entry = (over: Record<string, unknown> = {}) => ({
  target: 'highlight', section: 'projects', item_id: 'p1', text: 'Daily releases', detail: '',
  evidence: 'Moved to daily releases.', ...over,
})
const mine = (...entries: unknown[]) => validateMining({ achievements: entries }, store(), 'en')

describe('buildMiningPrompt: extraction, never invention', () => {
  const prompt = buildMiningPrompt(store(), 'no')
  const oneLine = prompt.replace(/\s+/g, ' ')

  it('demands a quote, and says one that is not found is discarded', () => {
    expect(oneLine).toMatch(/copy the supporting sentence verbatim into "evidence"/i)
    expect(oneLine).toMatch(/quote is not there is discarded/i)
    expect(oneLine).toMatch(/if you cannot quote it, do not propose it/i)
    expect(oneLine).toMatch(/never translate "evidence"/i)
  })

  it('forbids facts that are not written down, and what is a highlight already', () => {
    expect(oneLine).toMatch(/do not add numbers, scales, technologies or outcomes that are not written down/i)
    expect(oneLine).toMatch(/do not repeat something already in that item's highlights/i)
    expect(oneLine).toMatch(/empty list is a valid answer/i)
  })

  it('says what each kind of proposal becomes', () => {
    expect(oneLine).toMatch(/"highlight": a single line to add as a bullet on the item it came from/)
    expect(oneLine).toMatch(/"competency": a headline strength for the CV's shared competency library/)
    expect(oneLine).toMatch(/every proposal must be supported by text that is already in the description/)
  })

  it('shows a reply in the very shape the validator reads', () => {
    const from = prompt.indexOf('{"$schema"')
    const example = JSON.parse(prompt.slice(from, prompt.indexOf(']}', from) + 2)) as { achievements: Array<Record<string, string>> }
    expect(Object.keys(example.achievements[0])).toEqual(['target', 'section', 'item_id', 'text', 'detail', 'evidence'])
    expect(example.achievements[0].target.split('|')).toEqual(['highlight', 'competency'])
    const filled = Object.fromEntries(Object.keys(example.achievements[0]).map((key) => [key, `the ${key}`]))
    const { achievements } = mine({
      ...filled, target: 'competency', section: 'projects', item_id: 'p1', evidence: 'Led a team of nine.',
    })
    expect(achievements).toMatchObject([{ text: 'the text', detail: 'the detail', evidence: 'Led a team of nine.' }])
  })
})

describe('validateMining: what a reply may become', () => {
  it('keys two proposals for one project apart, so deciding one leaves the other', () => {
    const { achievements } = mine(entry(), entry({ text: 'Led nine people', evidence: 'Led a team of nine.' }))
    expect(new Set(achievements.map((a) => a.key)).size).toBe(2)
  })

  it('offers a highlight only where the section has them', () => {
    const quote = { section: 'work_experiences', item_id: 'w1', evidence: 'Ran the operations group.' }
    expect(mine(entry(quote)).achievements).toEqual([])
    expect(mine(entry({ ...quote, target: 'competency' })).achievements).toHaveLength(1)
  })

  it('takes nothing from a section the run was not shown', () => {
    const r = mine(entry({ target: 'competency', section: 'educations', item_id: 'e1', evidence: 'Wrote a thesis on queues.' }))
    expect(r).toMatchObject({ achievements: [], unfoundQuotes: 1 })
  })

  it('names a dropped proposal by its opening, not by the whole of it', () => {
    const { dropped } = mine(entry({ text: 'x'.repeat(200), evidence: 'Never written.' }))
    expect(dropped).toEqual([`Entry 1 ("${'x'.repeat(40)}…") quoted a sentence that is not in that entry.`])
  })
})

describe('applyAchievements: both languages at once', () => {
  const translated = (over: Record<string, unknown>, no: { text: string; detail: string }) =>
    ({ ...mine(entry(over)).achievements[0], translations: { no } })

  it('adds a highlight after the ones already there, in both columns', () => {
    const s = store()
    s.projects[0].highlights = [{ en: 'Kept uptime' }]
    const { data } = applyAchievements(s, [translated({}, { text: ' Daglige leveranser ', detail: '' })], 'en')
    expect(data.projects[0].highlights).toEqual([
      { en: 'Kept uptime' }, { en: 'Daily releases', no: 'Daglige leveranser' },
    ])
    expect(s.projects[0].highlights).toHaveLength(1)
  })

  it('describes a competency by its title in a column with no detail', () => {
    const a = translated({ target: 'competency', detail: 'Ships daily.' }, { text: 'Daglige leveranser', detail: '' })
    const { data } = applyAchievements(store(), [a], 'en')
    expect(data.key_competencies[0]).toMatchObject({
      title: { en: 'Daily releases', no: 'Daglige leveranser' },
      description: { en: 'Ships daily.', no: 'Daglige leveranser' },
    })
  })
})
