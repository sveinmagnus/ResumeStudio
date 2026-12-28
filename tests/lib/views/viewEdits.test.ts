// @vitest-environment jsdom
/**
 * A5: the view editor's section edits and item count, as pure functions.
 */
import { describe, it, expect } from 'vitest'
import {
  withSectionSort, withSectionOrder, withSectionStyle, withSectionMoved, toggledExclusion, countPrintedItems,
} from '../../../src/lib/views/viewEdits'
import { sectionCandidates } from '../../../src/lib/views/viewSectionPlan'
import { emptyStore, makeResume, makeProject, makeCourse, makeKQ, makeView } from '../../fixtures'
import type { ResumeView, ViewSection } from '../../../shared/types'

const secs = (): ViewSection[] => [
  { key: 'projects', detail: 'full', sort_order: 0 },
  { key: 'courses', detail: 'summary', sort_order: 1, style: { density: 'compact' } },
  { key: 'educations', detail: 'off', sort_order: 2 },
]

describe('section edits', () => {
  it('drops the default sort and seeds a view order only when switching to it', () => {
    expect(withSectionSort(secs(), 'projects', 'custom')[0].sort).toBeUndefined()
    const seeded = withSectionSort(secs(), 'projects', 'view', ['b', 'a'])[0]
    expect(seeded).toMatchObject({ sort: 'view', order: ['b', 'a'] })
    const kept = withSectionSort([{ ...secs()[0], order: ['x'] }], 'projects', 'view', ['y'])[0]
    expect(kept.order).toEqual(['x'])
  })

  it('sets or clears a section order', () => {
    expect(withSectionOrder(secs(), 'courses', ['c'])[1].order).toEqual(['c'])
    expect(withSectionOrder(secs(), 'courses', undefined)[1].order).toBeUndefined()
  })

  it('merges a style patch, and null resets the section', () => {
    expect(withSectionStyle(secs(), 'courses', { item_bullets: true })[1].style).toEqual({ density: 'compact', item_bullets: true })
    expect('style' in withSectionStyle(secs(), 'courses', null)[1]).toBe(false)
  })

  it('moves a section to another one\'s place and renumbers, a no-op on itself', () => {
    expect(withSectionMoved(secs(), 'educations', 'projects')!.map((s) => [s.key, s.sort_order]))
      .toEqual([['educations', 0], ['projects', 1], ['courses', 2]])
    expect(withSectionMoved(secs(), 'projects', 'projects')).toBeNull()
    expect(withSectionMoved(secs(), 'nope', 'projects')).toBeNull()
  })

  it('edits only the section it names', () => {
    const [projects, , educations] = secs()
    const others = (list: ViewSection[]) => [list[0], list[2]]
    expect(others(withSectionSort(secs(), 'courses', 'alpha'))).toEqual([projects, educations])
    expect(others(withSectionOrder(secs(), 'courses', ['c']))).toEqual([projects, educations])
    expect(others(withSectionStyle(secs(), 'courses', { item_bullets: true }))).toEqual([projects, educations])
  })

  it('stores no order for a sort that is not the view\'s own, or when there is none to start from', () => {
    expect(withSectionSort(secs(), 'projects', 'alpha', ['b', 'a'])[0]).not.toHaveProperty('order')
    expect(withSectionSort(secs(), 'projects', 'view', [])[0]).not.toHaveProperty('order')
    expect(withSectionSort(secs(), 'projects', 'view')[0]).not.toHaveProperty('order')
  })

  it('moves the first section down, and refuses a target that is not in the list', () => {
    expect(withSectionMoved(secs(), 'projects', 'educations')!.map((s) => s.key)).toEqual(['courses', 'educations', 'projects'])
    expect(withSectionMoved(secs(), 'projects', 'courses')!.map((s) => s.key)).toEqual(['courses', 'projects', 'educations'])
    expect(withSectionMoved(secs(), 'courses', 'nope')).toBeNull()
  })

  it('ticks an item in and out', () => {
    expect(toggledExclusion(['a'], 'b')).toEqual(['a', 'b'])
    expect(toggledExclusion(['a', 'b'], 'a')).toEqual(['b'])
  })
})

describe('countPrintedItems — what the toolbar says the view shows', () => {
  it('counts what the view prints, not every item minus the exclusion list', () => {
    const s = { ...emptyStore(), resume: makeResume() }
    s.projects = [makeProject({ id: 'p1', starred: true }), makeProject({ id: 'p2' }), makeProject({ id: 'p3', disabled: true })]
    s.courses = [makeCourse({ id: 'c1' })]
    s.key_qualifications = [makeKQ({ id: 'k1' }), makeKQ({ id: 'k2' })]
    const view = makeView({
      sections: [
        { key: 'projects', detail: 'full', sort_order: 0 },
        { key: 'courses', detail: 'off', sort_order: 1 },
        { key: 'key_qualifications', detail: 'full', sort_order: 2 },
      ],
      // A disabled item, an item in a switched-off section and a stale id:
      // none of them was ever on the page, so none may be subtracted.
      excluded_item_ids: ['p3', 'c1', 'gone'],
    }) as ResumeView
    // p1 + p2, and one profile (single-select).
    expect(countPrintedItems(s, view)).toBe(3)
    expect(countPrintedItems(s, { ...view, starred_only: true })).toBe(2)
  })

  it('does not count a project a second time for being promoted', () => {
    const s = { ...emptyStore(), projects: [makeProject({ starred: true }), makeProject()] }
    const view = makeView({
      sections: [
        { key: 'projects', detail: 'full', sort_order: 0 },
        { key: 'promoted_projects', detail: 'full', sort_order: 1 },
      ],
    })
    expect(countPrintedItems(s, view)).toBe(2)
  })

  it('counts the promoted projects of a view that shows them without the Projects section', () => {
    // It read "0 items" over a page of projects.
    const s = { ...emptyStore(), projects: [makeProject({ id: 'p1', starred: true }), makeProject({ id: 'p2' })] }
    const view = makeView({
      sections: [
        { key: 'projects', detail: 'off', sort_order: 0 },
        { key: 'promoted_projects', detail: 'full', sort_order: 1 },
      ],
    })
    expect(countPrintedItems(s, view)).toBe(1)
  })
})

describe('sectionCandidates — the editor\'s item list', () => {
  it('lists enabled items in the editor sort, and the view\'s own order when it has one', () => {
    const s = { ...emptyStore(), resume: makeResume() }
    s.projects = [
      makeProject({ id: 'a', sort_order: 1 }), makeProject({ id: 'b', sort_order: 0 }), makeProject({ id: 'c', sort_order: 2, disabled: true }),
    ]
    const view = makeView() as ResumeView
    const vs: ViewSection = { key: 'projects', detail: 'full', sort_order: 0 }
    expect(sectionCandidates(s, view, vs, 'custom', 'en').map((i) => i.id)).toEqual(['b', 'a'])
    // The view's own order lists every item (disabled ones are placed too,
    // after their master-order neighbour), so arranging never loses a row.
    const arranged = sectionCandidates(s, view, { ...vs, sort: 'view', order: ['a', 'b'] }, 'custom', 'en').map((i) => i.id)
    expect(arranged.indexOf('a')).toBeLessThan(arranged.indexOf('b'))
  })
})
