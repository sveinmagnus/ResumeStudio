/**
 * What one planned section prints, asked directly rather than through an
 * export: which of the four bodies it is, which items reach it, and when it is
 * nothing at all (every adapter drops the section, heading included, on null).
 */
import { describe, it, expect } from 'vitest'
import { planSectionBody, unhandledBody, type PlanOptions, type SectionBody } from '../../../src/lib/views/sectionBody'
import { planViewSections, type PlannedSection } from '../../../src/lib/views/viewSectionPlan'
import { applyView } from '../../../src/lib/views/viewFilter'
import { SECTIONS } from '../../../src/lib/core/sections'
import { DEFAULT_VIEW_STYLE } from '../../../src/lib/views/viewStyle'
import {
  emptyStore, makeCourse, makeCoverLetter, makeProject, makeReference, makeSkill, makeSpokenLanguage, makeView,
} from '../../fixtures'
import type { ResumeStore, ViewSection } from '../../../shared/types'

type SectionChoice = Partial<Omit<ViewSection, 'key'>>

function plan(store: ResumeStore, key: string, over: SectionChoice = {}, opts?: PlanOptions): SectionBody | null {
  const view = makeView({ sections: [{ key, detail: 'full', sort_order: 0, ...over }] })
  const section = planViewSections(view).find((s) => s.key === key)!
  return planSectionBody(store, view, applyView(store, view), section, 'en', DEFAULT_VIEW_STYLE, opts)
}

/** The body, checked to be of one kind so its own fields can be read. */
function body<K extends SectionBody['kind']>(plan: SectionBody | null, kind: K): Extract<SectionBody, { kind: K }> {
  expect(plan?.kind).toBe(kind)
  return plan as Extract<SectionBody, { kind: K }>
}

const withCourses = (): ResumeStore => ({
  ...emptyStore(),
  courses: [
    makeCourse({ id: 'c1', name: { en: 'Kotlin' }, program: { en: 'JetBrains' }, sort_order: 0 }),
    makeCourse({ id: 'c2', name: { en: 'Rust' }, program: { en: 'Ferrous' }, sort_order: 1 }),
  ],
})

describe('the skill matrix', () => {
  const store = (): ResumeStore => ({
    ...emptyStore(),
    skills: [
      makeSkill({ id: 's-java', name: { en: 'Java' } }),
      makeSkill({ id: 's-rust', name: { en: 'Rust' }, is_highlighted: true }),
      makeSkill({ id: 's-ada', name: { en: 'Ada' } }),
    ],
  })
  const names = (over: SectionChoice) => body(plan(store(), 'skill_matrix', over), 'matrix').rows.map((r) => r.name)

  it('is a table over the skill registry, highlighted skills first', () => {
    expect(names({ detail: 'full' })).toEqual(['Rust', 'Ada', 'Java'])
  })

  it('lists only the highlighted skills in Summary', () => {
    expect(names({ detail: 'summary' })).toEqual(['Rust'])
  })

  it('follows the section\'s sort', () => {
    expect(names({ detail: 'full', sort: 'alpha' })).toEqual(['Ada', 'Java', 'Rust'])
    expect(names({ detail: 'full', sort: 'alpha_desc' })).toEqual(['Rust', 'Java', 'Ada'])
  })

  it('is nothing when no skill qualifies', () => {
    expect(plan(emptyStore(), 'skill_matrix')).toBeNull()
    const none = { ...store(), skills: [makeSkill({ is_highlighted: false })] }
    expect(plan(none, 'skill_matrix', { detail: 'summary' })).toBeNull()
  })
})

describe('the shape a section takes', () => {
  it('prints full items, each carrying the id of the item it came from', () => {
    const full = body(plan(withCourses(), 'courses'), 'full')
    expect(full.items.map((i) => [i.itemId, i.title])).toEqual([['c1', 'Kotlin'], ['c2', 'Rust']])
  })

  it('prints one summary line per item, in the section\'s number of columns', () => {
    const one = body(plan(withCourses(), 'courses', { detail: 'summary' }), 'summary')
    expect(one.lines.map((l) => l.itemId)).toEqual(['c1', 'c2'])
    expect(one.columns).toBe(1)
    const two = plan(withCourses(), 'courses', { detail: 'summary', style: { summary_columns: 2 } })
    expect(body(two, 'summary').columns).toBe(2)
  })

  it('lays a tabulated summary out as a grid, one row per item and one cell per part', () => {
    const grid = body(plan(withCourses(), 'courses', { detail: 'summary', style: { tabulate: true } }), 'tabulated')
    expect(grid.summaries.map((s) => s.itemId)).toEqual(['c1', 'c2'])
    expect(grid.summaries.map((s) => s.parts.map((p) => p.value).filter(Boolean)))
      .toEqual([['Kotlin', 'JetBrains'], ['Rust', 'Ferrous']])
  })

  it('gives a language\'s Europass levels one grid cell, a level to a line, which a plain summary line leaves out', () => {
    const store = {
      ...emptyStore(),
      spoken_languages: [makeSpokenLanguage({ cefr: { reading: 'C1', writing: 'B2' } })],
    }
    const grid = body(plan(store, 'spoken_languages', { detail: 'summary', style: { tabulate: true } }), 'tabulated')
    const levels = grid.summaries[0].parts.map((p) => p.value.split('\n')).find((lines) => lines.length > 1)
    expect(levels).toEqual([expect.stringContaining('C1'), expect.stringContaining('B2')])
    const lines = body(plan(store, 'spoken_languages', { detail: 'summary' }), 'summary')
    expect(JSON.stringify(lines.lines)).not.toContain('C1')
  })

  it('falls back to summary lines where the target cannot draw a grid', () => {
    const tabulated: SectionChoice = { detail: 'summary', style: { tabulate: true } }
    expect(plan(withCourses(), 'courses', tabulated, { grid: false })?.kind).toBe('summary')
    expect(plan(withCourses(), 'courses', tabulated, { grid: true })?.kind).toBe('tabulated')
  })

  it('ignores the grid choice in a Full section', () => {
    expect(plan(withCourses(), 'courses', { detail: 'full', style: { tabulate: true } })?.kind).toBe('full')
  })

  it('draws promoted projects as projects, under their own section', () => {
    const store = { ...emptyStore(), projects: [makeProject({ id: 'p1', starred: true }), makeProject({ id: 'p2' })] }
    const promoted = body(plan(store, 'promoted_projects'), 'full')
    expect(promoted.section.key).toBe('promoted_projects')
    expect(promoted.renderKey).toBe('projects')
    expect(promoted.items.map((i) => i.itemId)).toEqual(['p1'])
  })
})

describe('the spill fit', () => {
  it('tightens only the section it names', () => {
    const opts: PlanOptions = { fit: { courses: 2 } }
    expect(plan(withCourses(), 'courses', {}, opts)?.resolved.fit_step).toBe(2)
    const store = { ...withCourses(), skills: [makeSkill()] }
    expect(plan(store, 'skill_matrix', {}, opts)?.resolved.fit_step).toBe(0)
    expect(plan(store, 'skill_matrix', {}, { fit: { skill_matrix: 1 } })?.resolved.fit_step).toBe(1)
  })
})

describe('nothing to print', () => {
  it('is null for a section without items', () => {
    expect(plan(emptyStore(), 'courses')).toBeNull()
    expect(plan(emptyStore(), 'courses', { detail: 'summary' })).toBeNull()
  })

  it('leaves out a reference that is not cleared for export, in every shape', () => {
    const cleared = makeReference({ id: 'yes', include_in_exports: true })
    const withheld = makeReference({ id: 'no', include_in_exports: false })
    const both = { ...emptyStore(), references: [withheld, cleared] }
    const onlyWithheld = { ...emptyStore(), references: [withheld] }
    const grid: SectionChoice = { detail: 'summary', style: { tabulate: true } }

    expect(body(plan(both, 'references'), 'full').items.map((i) => i.itemId)).toEqual(['yes'])
    expect(body(plan(both, 'references', { detail: 'summary' }), 'summary').lines.map((l) => l.itemId)).toEqual(['yes'])
    expect(body(plan(both, 'references', grid), 'tabulated').summaries.map((s) => s.itemId)).toEqual(['yes'])
    for (const over of [{}, { detail: 'summary' as const }, grid]) expect(plan(onlyWithheld, 'references', over)).toBeNull()
  })

  it('is null when the view hides every part of its items', () => {
    const hidden = ['name', 'program', 'dates', 'short', 'description'].map((key) => ({ key, show: false }))
    expect(plan(withCourses(), 'courses', { detail: 'summary', style: { summary_parts: hidden } })).toBeNull()
    expect(plan(withCourses(), 'courses', { detail: 'full', style: { full_parts: hidden } })).toBeNull()
  })

  it('leaves an item with nothing to print out of a grid, as out of the summary lines', () => {
    // Only the dates shown, and one course has none: a table drew a blank row for it.
    const store = {
      ...emptyStore(),
      courses: [
        makeCourse({ id: 'dated', name: { en: 'Kotlin' }, start: { year: 2020, month: 1 }, end: { year: 2020, month: 2 } }),
        makeCourse({ id: 'undated', name: { en: 'Rust' }, start: null, end: null }),
      ],
    }
    const onlyDates = ['name', 'program', 'dates', 'short', 'description'].map((key) => ({ key, show: key === 'dates' }))
    const choice = (tabulate: boolean): SectionChoice => ({ detail: 'summary', style: { tabulate, summary_parts: onlyDates } })
    expect(body(plan(store, 'courses', choice(false)), 'summary').lines.map((l) => l.itemId)).toEqual(['dated'])
    expect(body(plan(store, 'courses', choice(true)), 'tabulated').summaries.map((s) => s.itemId)).toEqual(['dated'])
    const none = { ...store, courses: [store.courses[1]] }
    expect(plan(none, 'courses', choice(true))).toBeNull()
  })

  it('is null for a section that has items but is never part of a CV', () => {
    const store = { ...emptyStore(), cover_letters: [makeCoverLetter()], skills: [makeSkill()] }
    const view = makeView()
    for (const key of ['cover_letters', 'skills']) {
      const section: PlannedSection = {
        ...SECTIONS.find((s) => s.key === key)!, detail: 'full', sectionStyle: undefined, sort: 'custom', sort_order: 0,
      }
      expect(planSectionBody(store, view, applyView(store, view), section, 'en', DEFAULT_VIEW_STYLE), key).toBeNull()
    }
  })
})

describe('unhandledBody', () => {
  it('fails loudly, naming the kind no adapter drew', () => {
    expect(() => unhandledBody({ kind: 'timeline' } as never)).toThrow('timeline')
  })
})
