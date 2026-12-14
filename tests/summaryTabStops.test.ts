/**
 * @vitest-environment jsdom
 *
 * Tab stops in a summary line: a part can carry a stop after it, and what
 * follows starts in a column that lines up across the section's items. The
 * reported case — dates first, nearly but not quite the same width, so the
 * titles after them zig-zag.
 *
 * A stop is a VISUAL choice: it reaches the preview, the PDF and the Word file,
 * and leaves the ATS text exactly as it was.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { unzipSync, strFromU8 } from 'fflate'
import { normalizeParts, buildSummary, resolveParts } from '../src/lib/views/itemParts'
import {
  segmentColumns, orderedSegments, tabStopsEm, estimateTextWidthEm, TAB_GAP_EM,
} from '../src/lib/views/itemLayout'
import { buildViewHtml } from '../src/lib/views/viewFilter'
import { buildViewText } from '../src/lib/export/viewText'
import { buildPdfDocDefinition } from '../src/lib/export/pdfExporter'
import { exportDocx } from '../src/lib/export/exporter'
import { DEFAULT_VIEW_STYLE } from '../src/lib/views/viewStyle'
import { emptyStore, makeResume, makeCourse, makeView } from './fixtures'
import type { ResumeStore, ResumeView, SectionStyle } from '../shared/types'

/** Dates first with a stop after them, then the course name and programme. */
const DATES_TAB = [
  { key: 'dates', show: true, head: true, tab: true },
  { key: 'name', show: true, head: true, bold: true },
  { key: 'program', show: true, head: true },
]

describe('the stored setting', () => {
  it('keeps a stop only on a line-one part of a summary list', () => {
    const parts = normalizeParts([
      { key: 'dates', show: true, head: true, tab: true },
      { key: 'name', show: true, head: true, tab: 'yes' },
      { key: 'program', show: true, tab: true },
    ], 'courses', 'summary')!
    expect(parts.find((p) => p.key === 'dates')?.tab).toBe(true)
    // Not a boolean true, or below the fold: no stop.
    expect(parts.find((p) => p.key === 'name')?.tab).toBeUndefined()
    expect(parts.find((p) => p.key === 'program')?.tab).toBeUndefined()
  })

  it('never carries a stop into a full item', () => {
    const parts = normalizeParts([{ key: 'name', show: true, head: true, tab: true }], 'courses', 'full')!
    expect(parts[0].tab).toBeUndefined()
  })

  it('is off unless set — a list without one renders one flowing line', () => {
    const layout = resolveParts('courses', 'summary', { summary_parts: DATES_TAB.map(({ tab: _t, ...p }) => p) }, undefined, {})!
    const v = buildSummary('courses', { dates: '2020 – 2021', name: 'Kubernetes' }, layout, false)
    expect(v.tabCols).toBeUndefined()
  })
})

describe('the columns', () => {
  const layout = () => resolveParts('courses', 'summary', { summary_parts: DATES_TAB }, undefined, {})!

  it('puts what follows a stop in the next column', () => {
    const v = buildSummary('courses', { dates: 'Jan 2020', name: 'Kubernetes', program: 'CNCF' }, layout(), false)
    expect(v.tabCols).toBe(2)
    const cols = segmentColumns(v, orderedSegments(v))!
    expect(cols.map((c) => c.map((g) => g.text))).toEqual([['Jan 2020'], ['Kubernetes', 'CNCF']])
  })

  it('starts each column like a line: no joiner, and the title separator after the title', () => {
    const v = buildSummary('courses', { dates: 'Jan 2020', name: 'Kubernetes', program: 'CNCF' }, layout(), false, ' | ')
    const cols = segmentColumns(v, orderedSegments(v))!
    expect(cols[0][0].joiner).toBe('')
    expect(cols[1][0].joiner).toBe('')
    expect(cols[1][1].joiner).toBe(' | ')
  })

  it('keeps the column for an item that lacks the part before the stop', () => {
    const v = buildSummary('courses', { name: 'Kubernetes' }, layout(), false)
    const cols = segmentColumns(v, orderedSegments(v))!
    expect(cols.map((c) => c.map((g) => g.text))).toEqual([[], ['Kubernetes']])
  })

  it('a stop after the last part changes nothing', () => {
    const tail = [...DATES_TAB.slice(0, 2).map((p) => ({ ...p, tab: false })), { key: 'program', show: true, head: true, tab: true }]
    const l = resolveParts('courses', 'summary', { summary_parts: tail }, undefined, {})!
    expect(buildSummary('courses', { name: 'K', program: 'CNCF' }, l, false).tabCols).toBeUndefined()
  })

  it('has no stops in a tabulated grid, which is all columns already', () => {
    expect(buildSummary('courses', { dates: 'Jan 2020', name: 'K' }, layout(), true).tabCols).toBeUndefined()
  })

  it('places each stop past the widest entry before it', () => {
    const a = buildSummary('courses', { dates: 'Jan 2020', name: 'A' }, layout(), false)
    const b = buildSummary('courses', { dates: 'September 2019 – May 2021', name: 'B' }, layout(), false)
    const stops = tabStopsEm([a, b])!
    expect(stops).toHaveLength(1)
    expect(stops[0]).toBeCloseTo(estimateTextWidthEm('September 2019 – May 2021') + TAB_GAP_EM)
    expect(tabStopsEm([buildSummary('courses', { name: 'A' }, resolveParts('courses', 'summary', {}, undefined, {})!, false)])).toBeNull()
  })

  it('estimates wide letters wider than narrow ones', () => {
    expect(estimateTextWidthEm('MMMM')).toBeGreaterThan(estimateTextWidthEm('iiii'))
    expect(estimateTextWidthEm('Abc', true)).toBeGreaterThan(estimateTextWidthEm('Abc'))
  })
})

// ─── The exports ────────────────────────────────────────────────────────────

function store(): ResumeStore {
  return {
    ...emptyStore(),
    resume: makeResume({ full_name: 'Test Person' }),
    courses: [
      makeCourse({ id: 'c1', name: { en: 'Kubernetes' }, program: { en: 'CNCF' }, start: { year: 2020, month: 1 }, end: { year: 2020, month: 3 } }),
      makeCourse({ id: 'c2', name: { en: 'Rust <b>' }, start: { year: 2019, month: 9 }, end: { year: 2021, month: 5 } }),
    ],
  }
}
function view(style: SectionStyle): ResumeView {
  return makeView({
    style: { ...DEFAULT_VIEW_STYLE },
    sections: [{ key: 'courses', detail: 'summary', sort_order: 0, style }],
  }) as ResumeView
}

let lastBlob: Blob | null = null
async function docx(v: ResumeView): Promise<string> {
  lastBlob = null
  await exportDocx(store(), v, 'en')
  return strFromU8(unzipSync(new Uint8Array(await lastBlob!.arrayBuffer()))['word/document.xml'])
}

describe('tab stops in the exports', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { lastBlob = b as Blob; return 'blob:x' })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  })

  it('lays the preview out as one grid whose rows share its columns', () => {
    const html = buildViewHtml(store(), view({ summary_parts: DATES_TAB }), 'en')
    expect(html).toContain('class="ve-tabstops" style="grid-template-columns:repeat(1, max-content) minmax(0, 1fr)"')
    expect(html.match(/class="ve-item ve-item-line ve-tabbed"/g)).toHaveLength(2)
    expect(html.match(/class="ve-tcol"/g)).toHaveLength(4)
    // Still escaped inside a column.
    expect(html).toContain('Rust &lt;b&gt;')
    expect(html).not.toContain('Rust <b>')
  })

  it('draws no grid without a stop', () => {
    const html = buildViewHtml(store(), view({ summary_parts: DATES_TAB.map(({ tab: _t, ...p }) => p) }), 'en')
    expect(html).not.toContain('class="ve-tabstops"')
    expect(html).not.toContain('class="ve-tcol"')
  })

  it('gives the PDF line fixed-width columns, the same width in every item', async () => {
    const dd = JSON.stringify(await buildPdfDocDefinition(store(), view({ summary_parts: DATES_TAB }), 'en'))
    const widths = [...dd.matchAll(/"columns":\[\{"width":([\d.]+)/g)].map((m) => Number(m[1]))
    expect(widths).toHaveLength(2)
    expect(widths[0]).toBeGreaterThan(0)
    expect(widths[1]).toBe(widths[0])
    expect(dd).toContain('"width":"*"')
  })

  it('sets a real Word tab stop and a tab before each later column', async () => {
    const xml = await docx(view({ summary_parts: DATES_TAB }))
    expect(xml.match(/<w:tab w:val="left" w:pos="\d+"\/>/g)).toHaveLength(2)
    expect(xml.match(/<w:r>(?:<w:rPr>(?:(?!<\/w:rPr>).)*<\/w:rPr>)?<w:tab\/><\/w:r>/g)).toHaveLength(2)
  })

  it('leaves the ATS text exactly as it was', () => {
    const plain = buildViewText(store(), view({ summary_parts: DATES_TAB.map(({ tab: _t, ...p }) => p) }), 'en')
    expect(buildViewText(store(), view({ summary_parts: DATES_TAB }), 'en')).toBe(plain)
  })
})
