// @vitest-environment jsdom
/**
 * E4: places where the preview and the files disagreed, each pinned across
 * every target that can express it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { unzipSync, strFromU8 } from 'fflate'
import { buildViewHtml } from '../src/lib/views/viewFilter'
import { buildViewText, buildViewMarkdown } from '../src/lib/export/viewText'
import { buildPdfDocDefinition } from '../src/lib/export/pdfExporter'
import { exportDocx } from '../src/lib/export/exporter'
import { defaultSummaryParts } from '../src/lib/views/itemParts'
import { DEFAULT_VIEW_HEADER, DEFAULT_VIEW_FOOTER } from '../src/lib/views/viewHeader'
import { emptyStore, makeResume, makeCourse, makeKQ, makeView } from './fixtures'
import type { ResumeStore, ResumeView, SectionStyle } from '../shared/types'

let lastBlob: Blob | null = null
beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { lastBlob = b as Blob; return 'blob:x' })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
})

async function docxXml(store: ResumeStore, view: ResumeView): Promise<string> {
  lastBlob = null
  await exportDocx(store, view, 'en')
  return strFromU8(unzipSync(new Uint8Array(await lastBlob!.arrayBuffer()))['word/document.xml'])
}
const docxText = (xml: string) => [...xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join('')
const pdfText = (node: unknown): string => {
  if (typeof node === 'string') return node
  if (Array.isArray(node)) return node.map(pdfText).join('')
  if (node && typeof node === 'object') {
    const n = node as Record<string, unknown>
    return Object.entries(n).filter(([k]) => k !== 'svg' && k !== 'image').map(([, v]) => pdfText(v)).join('')
  }
  return ''
}

const courses = (style: SectionStyle): { store: ResumeStore; view: ResumeView } => {
  const store = { ...emptyStore(), resume: makeResume({ full_name: 'Kari Nordmann' }) }
  store.courses = [makeCourse({ id: 'c1', name: { en: 'Kubernetes' }, program: { en: 'CNCF' } })]
  return { store, view: makeView({ sections: [{ key: 'courses', detail: 'summary', sort_order: 0, style }] }) as ResumeView }
}

describe('a summary with nothing to print (E4)', () => {
  it('drops the section in every target — no empty heading, no bare dash', async () => {
    const hidden = defaultSummaryParts('courses')!.parts.map((p) => ({ key: p.key, show: false }))
    const { store, view } = courses({ summary_parts: hidden })
    expect(buildViewHtml(store, view, 'en')).not.toContain('<section class="ve-section ve-sec-courses')
    const text = buildViewText(store, view, 'en')
    expect(text).not.toMatch(/COURSES/)
    expect(text).not.toMatch(/^- *$/m)
    expect(buildViewMarkdown(store, view, 'en')).not.toMatch(/## Courses/)
    expect(pdfText((await buildPdfDocDefinition(store, view, 'en')).content)).not.toMatch(/COURSES|Courses/)
    expect(docxText(await docxXml(store, view))).not.toMatch(/COURSES|Courses/)
  })
})

describe('a summary\'s line two (E4)', () => {
  it('prints every run in the PDF, as the preview and Word do', async () => {
    const parts = [
      { key: 'name', show: true, head: true },
      { key: 'program', show: true, head: false },
      { key: 'dates', show: true, head: false },
    ]
    const { store, view } = courses({ summary_parts: parts })
    store.courses[0].start = { year: 2021, month: 3 }
    store.courses[0].end = { year: 2021, month: 4 }
    const pdf = pdfText((await buildPdfDocDefinition(store, view, 'en')).content)
    expect(pdf).toContain('CNCF')
    expect(pdf).toContain('2021')
    expect(docxText(await docxXml(store, view))).toContain('2021')
  })
})

describe('a key point (E4)', () => {
  const store = (): ResumeStore => {
    const s = { ...emptyStore(), resume: makeResume() }
    s.key_qualifications = [makeKQ({
      id: 'k1', summary: { en: '<p>Summary.</p>' },
      key_points: [{ id: 'p1', name: { en: 'Delivery' }, long_description: { en: '<ul><li>Alpha</li><li>Beta</li></ul>' }, disabled: false } as never],
    })]
    return s
  }
  const view = () => makeView({ sections: [{ key: 'key_qualifications', detail: 'full', sort_order: 0 }] }) as ResumeView

  it('keeps the markers of a list in its text in PDF and Word, as the preview does', async () => {
    expect(buildViewHtml(store(), view(), 'en')).toMatch(/<ul><li>Alpha<\/li><li>Beta<\/li><\/ul>/)
    expect(pdfText((await buildPdfDocDefinition(store(), view(), 'en')).content)).toContain('• Alpha • Beta')
    expect(docxText(await docxXml(store(), view()))).toContain('• Alpha • Beta')
  })

  it('joins its name and text the same way in every target', async () => {
    expect(buildViewHtml(store(), view(), 'en')).toContain('<strong>Delivery</strong>: ')
    expect(buildViewText(store(), view(), 'en')).toContain('Delivery: ')
    expect(pdfText((await buildPdfDocDefinition(store(), view(), 'en')).content)).toContain('• Delivery: ')
    expect(docxText(await docxXml(store(), view()))).toContain('• Delivery: ')
  })
})

describe('the footer note placement (E4)', () => {
  it('reaches the text export, which used to join the two on one line regardless', () => {
    const s = { ...emptyStore(), resume: makeResume({ full_name: 'Kari Nordmann' }) }
    const v = makeView({ footer: { ...DEFAULT_VIEW_FOOTER, copyright: 'person', note: { en: 'Confidential' }, note_placement: 'above' } })
    const text = buildViewText(s, v, 'en')
    expect(text).toMatch(/Confidential\n© \d{4} Kari Nordmann/)
  })
})

describe('the languages summary (E4)', () => {
  it('is one line per language in the preview, as in every file', () => {
    const s = { ...emptyStore(), resume: makeResume() }
    const html = buildViewHtml(s, makeView({ sections: [{ key: 'spoken_languages', detail: 'summary', sort_order: 0 }] }), 'en')
    expect(html).not.toMatch(/ve-sec-spoken_languages \.ve-item-line \{ display: inline-block/)
  })
})

describe('the photo beside the name (E4)', () => {
  it('sits beside the name and title only in Word; the contact lines run below the table', async () => {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
    const s = { ...emptyStore(), resume: makeResume({ full_name: 'Kari Nordmann', email: 'kari@example.com', profile_photo: png }) }
    const v = makeView({ header: { ...DEFAULT_VIEW_HEADER, photo_placement: 'left_of_name' } })
    const xml = await docxXml(s, v)
    const table = xml.slice(xml.indexOf('<w:tbl>'), xml.indexOf('</w:tbl>'))
    expect(table).toContain('Kari Nordmann')
    expect(table).not.toContain('kari@example.com')
    expect(xml.indexOf('kari@example.com')).toBeGreaterThan(xml.indexOf('</w:tbl>'))
  })
})

describe('robustness (E9)', () => {
  it('lets a long unbroken token wrap in the preview', () => {
    const s = { ...emptyStore(), resume: makeResume() }
    expect(buildViewHtml(s, makeView(), 'en')).toMatch(/body \{[^}]*overflow-wrap: break-word/)
  })

  it('never hands pdfmake a GIF photo it cannot read (no canvas here: left out)', async () => {
    const gif = `data:image/gif;base64,${btoa(String.fromCharCode(0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, ...new Array(24).fill(0)))}`
    const s = { ...emptyStore(), resume: makeResume({ profile_photo: gif }) }
    const v = makeView({ header: { ...DEFAULT_VIEW_HEADER, photo_placement: 'left' } })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const def = await buildPdfDocDefinition(s, v, 'en')
    expect(JSON.stringify(def.content)).not.toContain('image/gif')
  })
})
