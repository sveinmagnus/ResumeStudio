// @vitest-environment jsdom
/**
 * Summary items in two or three side-by-side columns. One chunking rule
 * (`itemLayout.columnChunks`, read down then across) feeds the preview, the PDF
 * and the Word file; the ATS text stays one list. The count is untrusted view
 * config, normalised to 1–3.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { unzipSync, strFromU8 } from 'fflate'
import { columnChunks } from '../src/lib/views/itemLayout'
import { normalizeSummaryColumns, resolveSectionStyle } from '../src/lib/views/viewStyle'
import { buildViewHtml } from '../src/lib/views/viewFilter'
import { buildViewText } from '../src/lib/export/viewText'
import { buildPdfDocDefinition } from '../src/lib/export/pdfExporter'
import { exportDocx } from '../src/lib/export/exporter'
import { DEFAULT_VIEW_STYLE } from '../src/lib/views/viewStyle'
import { emptyStore, makeResume, makeCourse, makeView } from './fixtures'
import type { ResumeStore, ResumeView, SectionDetail, SectionStyle } from '../shared/types'

describe('columnChunks', () => {
  it('reads down then across, earlier columns taking the remainder', () => {
    expect(columnChunks([1, 2, 3, 4, 5], 2)).toEqual([[1, 2, 3], [4, 5]])
    expect(columnChunks([1, 2, 3, 4], 3)).toEqual([[1, 2], [3], [4]])
    expect(columnChunks([1, 2, 3, 4, 5, 6], 3)).toEqual([[1, 2], [3, 4], [5, 6]])
  })

  it('never makes more columns than items, nor fewer than one', () => {
    expect(columnChunks([1, 2], 3)).toEqual([[1], [2]])
    expect(columnChunks([1, 2, 3], 1)).toEqual([[1, 2, 3]])
    expect(columnChunks([1, 2, 3], 0)).toEqual([[1, 2, 3]])
  })
})

describe('the stored count', () => {
  it('accepts 2 and 3 and reads anything else as one column', () => {
    for (const v of [2, 3]) expect(normalizeSummaryColumns(v)).toBe(v)
    for (const v of [undefined, null, 1, 4, 0, -2, 2.5, '2', 'toString', {}]) expect(normalizeSummaryColumns(v)).toBe(1)
  })

  it('resolves section → view → one', () => {
    const view = { ...DEFAULT_VIEW_STYLE, summary_columns: 2 }
    expect(resolveSectionStyle(DEFAULT_VIEW_STYLE, undefined, 'courses').summary_columns).toBe(1)
    expect(resolveSectionStyle(view, undefined, 'courses').summary_columns).toBe(2)
    expect(resolveSectionStyle(view, { summary_columns: 3 }, 'courses').summary_columns).toBe(3)
  })
})

const NAMES = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo']

function store(): ResumeStore {
  const s = emptyStore()
  s.resume = makeResume({ full_name: 'Test Person' })
  s.courses = NAMES.map((n, i) => makeCourse({ id: `c${i}`, name: { en: `Course ${n}` }, sort_order: i }))
  return s
}
function view(detail: SectionDetail, style: SectionStyle): ResumeView {
  return makeView({ sections: [{ key: 'courses', detail, sort_order: 0, style }] }) as ResumeView
}

let lastBlob: Blob | null = null
beforeEach(() => {
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { lastBlob = b as Blob; return 'blob:x' })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
})

describe('rendering', () => {
  it('lays the preview out in the chosen number of columns, in reading order', () => {
    const doc = new DOMParser().parseFromString(buildViewHtml(store(), view('summary', { summary_columns: 3 }), 'en'), 'text/html')
    const cols = [...doc.querySelectorAll('.ve-sec-courses .ve-sumcols > .ve-sumcol')]
    expect(cols).toHaveLength(3)
    expect(cols.map((c) => (c.textContent ?? '').match(/Course \w+/g))).toEqual([
      ['Course Alpha', 'Course Bravo'], ['Course Charlie', 'Course Delta'], ['Course Echo'],
    ])
  })

  it('leaves full items, a tabulated grid and the ATS text as one list', () => {
    for (const v of [view('full', { summary_columns: 3 }), view('summary', { summary_columns: 3, tabulate: true })]) {
      expect(buildViewHtml(store(), v, 'en')).not.toContain('class="ve-sumcols"')
    }
    expect(buildViewText(store(), view('summary', { summary_columns: 3 }), 'en'))
      .toBe(buildViewText(store(), view('summary', {}), 'en'))
  })

  it('draws the same columns in the PDF', async () => {
    const dd = await buildPdfDocDefinition(store(), view('summary', { summary_columns: 2 }), 'en')
    const found: unknown[] = []
    const walk = (n: unknown) => {
      if (Array.isArray(n)) { n.forEach(walk); return }
      if (n && typeof n === 'object') {
        const r = n as Record<string, unknown>
        if (Array.isArray(r.columns) && (r.columns as Array<Record<string, unknown>>).every((c) => Array.isArray(c.stack))) found.push(r)
        Object.values(r).forEach(walk)
      }
    }
    walk(dd.content)
    expect(found).toHaveLength(1)
    const text = (n: unknown): string => JSON.stringify(n)
    const [left, right] = (found[0] as { columns: unknown[] }).columns
    expect(text(left)).toContain('Course Alpha')
    expect(text(left)).toContain('Course Charlie')
    expect(text(right)).toContain('Course Delta')
    expect(text(right)).not.toContain('Course Alpha')
  })

  it('draws the same columns in the Word file, as one borderless row of cells', async () => {
    lastBlob = null
    await exportDocx(store(), view('summary', { summary_columns: 3 }), 'en')
    const xml = strFromU8(unzipSync(new Uint8Array(await lastBlob!.arrayBuffer()))['word/document.xml'])
    const row = xml.match(/<w:tr[ >][\s\S]*?<\/w:tr>/g)?.find((r) => r.includes('Course Alpha'))
    expect(row).toBeTruthy()
    const cells = row!.match(/<w:tc>[\s\S]*?<\/w:tc>/g)!
    expect(cells).toHaveLength(3)
    expect(cells[0]).toContain('Course Bravo')
    expect(cells[2]).toContain('Course Echo')
  })
})
