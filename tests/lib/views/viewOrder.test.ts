/**
 * "Custom (this view)": a view section's own item order, and that every export
 * follows it while the master order and other views stay as they were.
 */
import { describe, it, expect } from 'vitest'
import { applyViewOrder, normalizeOrder, moveId, supportsViewOrder } from '../../../src/lib/views/viewOrder'
import { buildViewText } from '../../../src/lib/export/viewText'
import { buildViewHtml } from '../../../src/lib/views/viewFilter'
import { emptyStore, makeResume, makeCourse, makeProject, makeView } from '../../fixtures'
import type { ResumeView } from '../../../shared/types'

const it3 = [
  { id: 'a', sort_order: 0 },
  { id: 'b', sort_order: 1 },
  { id: 'c', sort_order: 2 },
]
const ids = (xs: Array<{ id: string }>) => xs.map((x) => x.id)

describe('applyViewOrder', () => {
  it('follows the view’s list', () => {
    expect(ids(applyViewOrder(it3, ['c', 'a', 'b']))).toEqual(['c', 'a', 'b'])
  })

  it('is the master order with no usable list', () => {
    expect(ids(applyViewOrder([it3[2], it3[0], it3[1]], undefined))).toEqual(['a', 'b', 'c'])
    expect(ids(applyViewOrder(it3, 'nonsense'))).toEqual(['a', 'b', 'c'])
  })

  it('places an item the list does not know after its master-order neighbour', () => {
    // 'b' was added after the view was arranged: it follows 'a', its master predecessor.
    expect(ids(applyViewOrder(it3, ['c', 'a']))).toEqual(['c', 'a', 'b'])
    // With no placed predecessor it goes first.
    expect(ids(applyViewOrder(it3, ['b', 'c']))).toEqual(['a', 'b', 'c'])
  })

  it('ignores ids that no longer exist', () => {
    expect(ids(applyViewOrder(it3, ['gone', 'c', 'b', 'a']))).toEqual(['c', 'b', 'a'])
  })
})

describe('normalizeOrder (untrusted view JSON)', () => {
  it('keeps distinct non-empty strings only', () => {
    expect(normalizeOrder(['a', 'a', 3, '', null, 'b'])).toEqual(['a', 'b'])
    expect(normalizeOrder([])).toBeNull()
    expect(normalizeOrder({})).toBeNull()
    expect(normalizeOrder(['x'.repeat(201)])).toBeNull()
  })

  it('caps a crafted, enormous list', () => {
    expect(normalizeOrder(Array.from({ length: 5000 }, (_, i) => `id${i}`))).toHaveLength(2000)
  })
})

describe('moveId', () => {
  it('moves an item to where another stands', () => {
    expect(moveId(['a', 'b', 'c'], 'c', 'a')).toEqual(['c', 'a', 'b'])
    expect(moveId(['a', 'b', 'c'], 'a', 'c')).toEqual(['b', 'c', 'a'])
  })

  it('changes nothing for an unknown id or a drop on itself', () => {
    expect(moveId(['a', 'b'], 'x', 'a')).toEqual(['a', 'b'])
    expect(moveId(['a', 'b'], 'a', 'a')).toEqual(['a', 'b'])
  })
})

describe('supportsViewOrder', () => {
  it('excludes the sections whose order comes from a bundle or a category', () => {
    expect(supportsViewOrder('projects')).toBe(true)
    expect(supportsViewOrder('promoted_projects')).toBe(true)
    expect(supportsViewOrder('key_competencies')).toBe(false)
    expect(supportsViewOrder('technology_categories')).toBe(false)
  })
})

describe('the view’s order in the exports', () => {
  const store = () => ({
    ...emptyStore(),
    resume: makeResume({ full_name: 'Ada' }),
    courses: [
      makeCourse({ id: 'c1', sort_order: 0, name: { en: 'Alpha course' } }),
      makeCourse({ id: 'c2', sort_order: 1, name: { en: 'Beta course' } }),
      makeCourse({ id: 'c3', sort_order: 2, name: { en: 'Gamma course' } }),
    ],
    projects: [
      makeProject({ id: 'p1', sort_order: 0, starred: true, customer: { en: 'First client' } }),
      makeProject({ id: 'p2', sort_order: 1, starred: true, customer: { en: 'Second client' } }),
    ],
  })
  const at = (text: string, ...words: string[]) => words.map((w) => text.indexOf(w))
  const view = (sections: ResumeView['sections']) => makeView({ sections }) as ResumeView

  it('orders a section by the view’s list in the text and HTML exports alike', () => {
    const v = view([{ key: 'courses', detail: 'full', sort_order: 0, sort: 'view', order: ['c3', 'c1', 'c2'] }])
    for (const out of [buildViewText(store(), v, 'en'), buildViewHtml(store(), v, 'en')]) {
      const [g, a, b] = at(out, 'Gamma course', 'Alpha course', 'Beta course')
      expect(g).toBeLessThan(a)
      expect(a).toBeLessThan(b)
    }
  })

  it('leaves another view on the master order', () => {
    const v = view([{ key: 'courses', detail: 'full', sort_order: 0 }])
    const [a, b, g] = at(buildViewText(store(), v, 'en'), 'Alpha course', 'Beta course', 'Gamma course')
    expect(a).toBeLessThan(b)
    expect(b).toBeLessThan(g)
  })

  it('orders promoted projects by their own list too', () => {
    const v = view([{ key: 'promoted_projects', detail: 'full', sort_order: 0, sort: 'view', order: ['p2', 'p1'] }])
    const [second, first] = at(buildViewText(store(), v, 'en'), 'Second client', 'First client')
    expect(second).toBeLessThan(first)
  })
})
