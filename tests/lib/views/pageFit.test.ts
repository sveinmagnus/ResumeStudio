/**
 * @vitest-environment jsdom
 *
 * jsdom: the tailor catalog resolves item titles through the section catalog.
 */
import { describe, it, expect } from 'vitest'
import {
  buildPageFitPrompt, validatePageFit, applyCuts, InvalidPageFitError, PAGE_FIT_SCHEMA,
} from '../../../src/lib/views/pageFit'
import { buildViewSections } from '../../../src/lib/views/viewSectionPlan'
import { emptyStore, makeCertification, makeCourse, makeProject, makeView, makeResume } from '../../fixtures'
import type { ResumeStore, ResumeView } from '../../../shared/types'

const store = (): ResumeStore => ({
  ...emptyStore(),
  resume: makeResume(),
  projects: [
    makeProject({ id: 'p1', customer: { en: 'Acme' }, sort_order: 0 }),
    makeProject({ id: 'p2', customer: { en: 'Globex' }, sort_order: 1 }),
  ],
})

const view = (over: Partial<ResumeView> = {}): ResumeView =>
  makeView({ sections: buildViewSections(), page_limit: 1, ...over })

describe('buildPageFitPrompt()', () => {
  it('states the overage so the model sizes its answer', () => {
    const p = buildPageFitPrompt(store(), view(), 'en', 2.4, 1)
    expect(p).toContain('2.4 pages but must fit 1')
    expect(p).toMatch(/save 1 page\b/)
  })

  it('forbids rewriting — only whole items may be dropped', () => {
    // The invention failure mode: shortening prose to fit fabricates claims.
    expect(buildPageFitPrompt(store(), view(), 'en', 2, 1))
      .toMatch(/do not suggest rewriting or shortening/i)
  })

  it('sends the item catalog with ids, not the prose', () => {
    const p = buildPageFitPrompt(store(), view(), 'en', 2, 1)
    expect(p).toContain('p1')
    expect(p).toContain('Acme')
    expect(p).toContain(PAGE_FIT_SCHEMA)
  })

  it('asks to keep starred items', () => {
    expect(buildPageFitPrompt(store(), view(), 'en', 2, 1)).toMatch(/keep anything starred/i)
  })

  it('sizes the ask in whole pages, and never asks for less than one', () => {
    // A 4.6-page CV limited to 2 needs three pages saved, not 2.6; and a CV
    // barely over its limit still has to be asked for a page, or the model is
    // told to save zero.
    expect(buildPageFitPrompt(store(), view(), 'en', 4.6, 2)).toMatch(/save 3 pages\b/)
    expect(buildPageFitPrompt(store(), view(), 'en', 2.1, 2)).toMatch(/save 1 page\b/)
    expect(buildPageFitPrompt(store(), view(), 'en', 1, 3)).toMatch(/save 1 page\b/)
  })

  it('says "page" for one and "pages" for more', () => {
    expect(buildPageFitPrompt(store(), view(), 'en', 3, 1)).toMatch(/save 2 pages\b/)
    expect(buildPageFitPrompt(store(), view(), 'en', 2, 1)).toMatch(/save 1 page —/)
  })
})

describe('buildPageFitPrompt — what it needs to judge age', () => {
  const items = (p: string) =>
    (JSON.parse(p.slice(p.indexOf('--- ITEMS ---') + 13)) as Array<{ key: string; items: Array<Record<string, unknown>> }>)

  it('dates each item and says what today is, since it asks for the oldest', () => {
    const s = store()
    s.projects[0].start = { year: 2009, month: 4 }
    s.projects[0].end = { year: 2010, month: null }
    s.projects[1].start = { year: 2024, month: 1 }
    s.projects[1].end = null
    const p = buildPageFitPrompt(s, view(), 'en', 2, 1, new Date(2026, 11, 28))
    expect(p).toContain('today is 2026-12-28')
    expect(items(p).find((x) => x.key === 'projects')?.items).toEqual([
      { id: 'p1', title: 'Acme', dates: '2009-04 → 2010' },
      { id: 'p2', title: 'Globex', dates: '2024-01 → ongoing' },
    ])
  })

  it('never names a client this view hides', () => {
    const s = store()
    s.projects[0].customer_anonymized = { en: 'A shipping company' }
    const p = buildPageFitPrompt(s, view({ force_anonymized: true }), 'en', 2, 1)
    expect(p).toContain('A shipping company')
    expect(p).not.toContain('Acme')
    expect(p).not.toContain('Globex')
  })
})

describe('validatePageFit()', () => {
  it('resolves ids to titles and sections', () => {
    const s = validatePageFit({ cut: [{ id: 'p1', why: 'oldest' }] }, store(), view(), 'en')
    expect(s).toHaveLength(1)
    expect(s[0]).toMatchObject({ itemId: 'p1', title: 'Acme', why: 'oldest' })
    expect(s[0].section).toBeTruthy()
  })

  it('drops an id the catalog never had', () => {
    // A model that invents an id would otherwise offer a cut that silently does
    // nothing when applied.
    expect(validatePageFit({ cut: [{ id: 'nope', why: 'x' }] }, store(), view(), 'en')).toEqual([])
  })

  it('drops an item the view already excludes', () => {
    const v = view({ excluded_item_ids: ['p1'] })
    const s = validatePageFit({ cut: [{ id: 'p1' }, { id: 'p2' }] }, store(), v, 'en')
    expect(s.map((x) => x.itemId)).toEqual(['p2'])
  })

  it('dedupes repeated ids', () => {
    const s = validatePageFit({ cut: [{ id: 'p1' }, { id: 'p1' }] }, store(), view(), 'en')
    expect(s).toHaveLength(1)
  })

  it('tolerates a missing reason', () => {
    expect(validatePageFit({ cut: [{ id: 'p1' }] }, store(), view(), 'en')[0].why).toBe('')
  })

  it('rejects a malformed reply', () => {
    expect(() => validatePageFit({}, store(), view(), 'en')).toThrow(InvalidPageFitError)
    expect(() => validatePageFit(null, store(), view(), 'en')).toThrow(InvalidPageFitError)
  })
})

describe('applyCuts()', () => {
  it('adds the cuts to the view exclusions', () => {
    expect(applyCuts(view(), ['p1']).sort()).toEqual(['p1'])
  })

  it('keeps existing exclusions and never duplicates', () => {
    const v = view({ excluded_item_ids: ['p1'] })
    expect(applyCuts(v, ['p1', 'p2']).sort()).toEqual(['p1', 'p2'])
  })

  it('does not mutate the view', () => {
    const v = view({ excluded_item_ids: ['p1'] })
    applyCuts(v, ['p2'])
    expect(v.excluded_item_ids).toEqual(['p1'])
  })
})

describe('validatePageFit — what it refuses to pass on', () => {
  it('says which of the two malformed replies it got', () => {
    expect(() => validatePageFit('a string', store(), view(), 'en')).toThrow(/not a JSON object/i)
    expect(() => validatePageFit(null, store(), view(), 'en')).toThrow(/not a JSON object/i)
    expect(() => validatePageFit({ items: [] }, store(), view(), 'en')).toThrow(/no "cut" array/i)
    expect(() => validatePageFit('a string', store(), view(), 'en')).toThrow(InvalidPageFitError)
  })

  it('skips an entry that is not an object, or has no string id', () => {
    const out = validatePageFit(
      { cut: [null, 'p1', 42, { id: 42 }, { why: 'no id' }, { id: 'p1', why: 'ok' }] },
      store(), view(), 'en',
    )
    expect(out.map((s) => s.itemId)).toEqual(['p1'])
  })

  it('trims the reason, and tolerates one that is not a string', () => {
    expect(validatePageFit({ cut: [{ id: 'p1', why: '  oldest  ' }] }, store(), view(), 'en')[0].why)
      .toBe('oldest')
    expect(validatePageFit({ cut: [{ id: 'p1', why: 42 }] }, store(), view(), 'en')[0].why).toBe('')
    expect(validatePageFit({ cut: [{ id: 'p1' }] }, store(), view(), 'en')[0].why).toBe('')
  })
})

describe('page fit reads the VIEW, not the master CV (E8)', () => {
  it('offers only the items the view prints', () => {
    const s = store()
    const p = buildPageFitPrompt(s, view({ excluded_item_ids: ['p2'] }), 'en', 2, 1)
    expect(p).toContain('"p1"')
    expect(p).not.toContain('"p2"')
    expect(p).not.toContain('Globex')
  })

  it('offers nothing from a section the view switches off', () => {
    const off = view({ sections: [{ key: 'projects', detail: 'off', sort_order: 0 }] })
    const p = buildPageFitPrompt(store(), off, 'en', 2, 1)
    expect(p).not.toContain('Acme')
    expect(validatePageFit({ cut: [{ id: 'p1' }] }, store(), off, 'en')).toEqual([])
  })

  it('leaves out unstarred items when the view prints starred ones only', () => {
    const s = store()
    s.projects[0].starred = true
    const p = buildPageFitPrompt(s, view({ starred_only: true }), 'en', 2, 1)
    expect(p).toContain('Acme')
    expect(p).not.toContain('Globex')
  })
})

describe('buildPageFitPrompt: what the model is shown and told', () => {
  const promptOf = (s: ResumeStore, over: Partial<ResumeView> = {}) => buildPageFitPrompt(s, view(over), 'en', 2, 1)
  const items = (p: string) => (JSON.parse(p.slice(p.indexOf('--- ITEMS ---') + 13)) as Array<{ items: unknown[] }>)
    .flatMap((x) => x.items)

  it('marks the starred items it asks to keep, and only those', () => {
    const s = store()
    s.projects[1].starred = true
    expect(items(promptOf(s))).toEqual([
      { id: 'p1', title: 'Acme', dates: '2022-01 → 2023-06' },
      { id: 'p2', title: 'Globex', dates: '2022-01 → 2023-06', starred: true },
    ])
  })

  it('hides the client in a project name too, for a project that hides its own', () => {
    const s = store()
    s.projects[0] = { ...s.projects[0], customer: {}, description: { en: 'Acme payments' } }
    s.projects[1] = { ...s.projects[1], customer: { en: 'Acme' }, customer_anonymized: { en: 'A bank' }, use_anonymized: true }
    const p = promptOf(s)
    expect(p).not.toContain('Acme')
    expect(p).toContain('A bank payments')
  })

  it('asks for the ids it was given, a short reason, and the shape the validator reads', () => {
    const p = promptOf(store())
    expect(p).toMatch(/exact "id" values/)
    expect(p).toMatch(/short reason/i)
    const from = p.indexOf('{"$schema"')
    const example = JSON.parse(p.slice(from, p.indexOf('\n', from))) as { cut: Array<Record<string, string>> }
    const [cut] = validatePageFit({ cut: [{ ...example.cut[0], id: 'p1' }] }, store(), view(), 'en')
    expect(cut).toMatchObject({ itemId: 'p1', why: '…' })
  })
})

describe('buildPageFitPrompt: the age of what is not a period', () => {
  it('dates a certification and a course by the day they carry', () => {
    const s = store()
    s.projects = []
    s.certifications = [makeCertification({ id: 'c1', issued: { year: 2011, month: 5 }, expires: { year: 2014, month: 5 } })]
    s.courses = [makeCourse({ id: 'k1', end: { year: 2012, month: null } })]
    const p = buildPageFitPrompt(s, view(), 'en', 2, 1)
    expect(p).toContain('"dates":"issued 2011-05, expires 2014-05"')
    expect(p).toContain('"dates":"2012"')
  })
})
