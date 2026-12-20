/**
 * E7: the exact page count is a full pdfmake layout of the whole document. It
 * runs only when something reads it, and the export reuses it rather than
 * laying the same document out again. Measured on the large fixture — the
 * number printed is the evidence; the budget sits well above it.
 */
import { describe, it, expect } from 'vitest'
import { fitPdfLayout } from '../src/lib/export/pdfExporter'
import { wantsExactPages } from '../src/lib/views/pageBreaks'
import { buildViewSections } from '../src/lib/views/viewSectionPlan'
import { makeLargeStore } from './helpers/largeStore'
import { makeView } from './fixtures'
import type { ResumeView } from '../shared/types'

describe('the exact page count (E7)', () => {
  it('is wanted only for a page limit or a spill fit', () => {
    const sections = buildViewSections()
    expect(wantsExactPages(makeView({ sections }))).toBe(false)
    expect(wantsExactPages(makeView({ sections, page_limit: 2 }))).toBe(true)
    const withBreak = sections.map((s, i) => (i === 2 ? { ...s, style: { page_break_before: true } } : s))
    expect(wantsExactPages(makeView({ sections: withBreak }))).toBe(true)
    const noFit = sections.map((s, i) => (i === 2 ? { ...s, style: { page_break_before: true, spill_fit: false } } : s))
    expect(wantsExactPages(makeView({ sections: noFit }))).toBe(false)
  })

  it('lays the large CV out within budget, once for the preview and the export together', async () => {
    const store = makeLargeStore({ photoKb: 0 })
    const view = makeView({ sections: buildViewSections(), page_limit: 2 }) as ResumeView
    const t0 = performance.now()
    const first = fitPdfLayout(store, view, 'en')
    const { pages } = await first
    const ms = performance.now() - t0
    expect(pages).toBeGreaterThan(2)
    // About 2.2 s measured (December 2026, 21 pages, a loaded machine). pdfmake
    // lays the whole document out on the main thread: far above this
    // and the editor stutters behind every edit that has a page limit.
    expect(ms, `measured ${Math.round(ms)} ms`).toBeLessThan(10000)
    // The export asks the same question with the same objects: same answer, no
    // second layout.
    expect(fitPdfLayout(store, view, 'en')).toBe(first)
    // A changed view is a new question.
    expect(fitPdfLayout(store, { ...view }, 'en')).not.toBe(first)
  }, 60000)
})
