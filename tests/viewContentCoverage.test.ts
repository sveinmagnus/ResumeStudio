// @vitest-environment jsdom
/**
 * Every view mode shows the content it promises, in every section, in every
 * renderer.
 *
 * One item per section, with a unique marker in each of its text fields. The
 * section is rendered alone in each mode — full, summary, and summary laid out
 * as aligned columns (tabulated) — and the ATS text of that mode is the
 * reference: whatever text the view shows there, the HTML preview, the PDF and
 * the Word file must show too. The tabulated grid is held to the PLAIN
 * summary's content, which is how its short descriptions went missing unnoticed:
 * nothing compared the two.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { unzipSync, strFromU8 } from 'fflate'
import { effectiveDocumentXml } from './helpers/docxEffective'
import { buildViewHtml } from '../src/lib/export/viewHtml'
import { buildViewText } from '../src/lib/export/viewText'
import { buildPdfDocDefinition } from '../src/lib/export/pdfExporter'
import { exportDocx } from '../src/lib/export/exporter'
import { CV_FIELDS } from '../shared/cvFields'
import { SECTIONS } from '../src/lib/core/sections'
import { isExportableSection } from '../src/lib/views/viewSectionPlan'
import {
  emptyStore, makeResume, makeProject, makeWork, makeEducation, makeCourse, makeCertification,
  makeKQ, makeKeyCompetency, makeRecommendation, makePosition, makePresentation, makePublication,
  makeAward, makeView,
} from './fixtures'
import type { ResumeStore, ResumeView, SectionDetail } from '../shared/types'

type Rec = Record<string, unknown>

const MAKERS: Record<string, () => Rec> = {
  key_qualifications: () => makeKQ({ id: 'kq1' }) as unknown as Rec,
  key_competencies: () => makeKeyCompetency({ id: 'kc1' }) as unknown as Rec,
  projects: () => makeProject({ id: 'p1' }) as unknown as Rec,
  work_experiences: () => makeWork({ id: 'w1' }) as unknown as Rec,
  positions: () => makePosition({ id: 'po1' }) as unknown as Rec,
  educations: () => makeEducation({ id: 'e1' }) as unknown as Rec,
  courses: () => makeCourse({ id: 'c1' }) as unknown as Rec,
  certifications: () => makeCertification({ id: 'ce1' }) as unknown as Rec,
  presentations: () => makePresentation({ id: 'pr1' }) as unknown as Rec,
  publications: () => makePublication({ id: 'pu1' }) as unknown as Rec,
  honor_awards: () => makeAward({ id: 'a1' }) as unknown as Rec,
  recommendations: () => makeRecommendation({ id: 'r1' }) as unknown as Rec,
}

/**
 * The sections this suite cannot cover, each with why — so a section added to
 * the app is covered or explained, never silently skipped (E3).
 */
const NOT_HERE: Record<string, string> = {
  spoken_languages: 'its text fields are a name and a level, pinned by previewParity',
  references: 'contact facts behind an extras group, pinned by exportParity',
  technology_categories: 'synthetic: grouped from the skill registry (showcase tests)',
  promoted_projects: 'synthetic: the starred projects, rendered as projects',
  skill_matrix: 'synthetic: a table over the skill registry (skillMatrix tests)',
}

describe('the coverage list', () => {
  it('names every exportable section, or says why not', () => {
    const missing = SECTIONS.filter(isExportableSection).map((s) => s.key)
      .filter((k) => !(k in MAKERS) && !(k in NOT_HERE))
    expect(missing).toEqual([])
  })
})

/** A marker that survives every renderer's escaping and casing untouched. */
const marker = (section: string, field: string) => `M${section.replace(/_/g, '')}X${field.replace(/_/g, '')}Z`

/** The section's item with a marker in every text field `cvFields` names for it. */
function markedItem(section: string): Rec {
  const item = MAKERS[section]()
  for (const f of CV_FIELDS[section]) {
    const m = marker(section, f.key)
    item[f.key] = f.list ? [{ en: m }] : { en: f.rich ? `<p>${m}</p>` : m }
  }
  return item
}

function storeFor(section: string): ResumeStore {
  const s = emptyStore()
  s.resume = makeResume({ full_name: 'Test Person' })
  ;(s as unknown as Rec)[section] = [markedItem(section)]
  // A view shows exactly the selected profile's competency bundle.
  if (section === 'key_competencies') s.key_qualifications = [makeKQ({ id: 'kq0', competency_ids: ['kc1'] })]
  return s
}

function viewFor(section: string, detail: SectionDetail, tabulate: boolean): ResumeView {
  const sections = [{ key: section, detail, sort_order: 0, style: tabulate ? { tabulate: true } : {} }]
  // The competency bundle hangs off a profile, so the profile section rides along (summary only).
  if (section === 'key_competencies') sections.unshift({ key: 'key_qualifications', detail: 'off' as SectionDetail, sort_order: -1, style: {} })
  return makeView({ sections }) as ResumeView
}

function pdfText(node: unknown, out: string[] = []): string[] {
  if (typeof node === 'string') { if (node) out.push(node); return out }
  if (Array.isArray(node)) { for (const n of node) pdfText(n, out); return out }
  if (node && typeof node === 'object') for (const v of Object.values(node as Rec)) pdfText(v, out)
  return out
}

let lastBlob: Blob | null = null
beforeEach(() => {
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { lastBlob = b as Blob; return 'blob:x' })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
})

async function docxText(store: ResumeStore, view: ResumeView): Promise<string> {
  lastBlob = null
  await exportDocx(store, view, 'en')
  const files = unzipSync(new Uint8Array(await lastBlob!.arrayBuffer()))
  return effectiveDocumentXml(strFromU8(files['word/document.xml']), strFromU8(files['word/styles.xml'])).replace(/<[^>]+>/g, '')
}

/** The markers of `section` that appear in `text`. */
function markersIn(section: string, text: string): string[] {
  return CV_FIELDS[section].map((f) => marker(section, f.key)).filter((m) => text.includes(m))
}

const MODES: Array<{ name: string; detail: SectionDetail; tabulate: boolean }> = [
  { name: 'full', detail: 'full', tabulate: false },
  { name: 'summary', detail: 'summary', tabulate: false },
  { name: 'tabulated summary', detail: 'summary', tabulate: true },
]

describe.each(Object.keys(MAKERS))('%s', (section) => {
  it.each(MODES)('shows the same content in every renderer — $name', async ({ detail, tabulate }) => {
    const store = storeFor(section)
    const view = viewFor(section, detail, tabulate)
    // The ATS text has no columns, so its plain summary is the reference for the grid too.
    const reference = markersIn(section, buildViewText(store, viewFor(section, detail, false), 'en'))
    expect(reference.length, 'the reference shows something').toBeGreaterThan(0)

    const outputs: Record<string, string> = {
      'HTML preview': buildViewHtml(store, view, 'en'),
      PDF: pdfText((await buildPdfDocDefinition(store, view, 'en')).content).join('\n'),
      DOCX: await docxText(store, view),
    }
    for (const [name, text] of Object.entries(outputs)) {
      expect(markersIn(section, text), name).toEqual(reference)
    }
  })

  const hasShort = CV_FIELDS[section].some((f) => f.key === 'short_description')
  it.runIf(hasShort)('shows the short description in a summary, plain or tabulated', () => {
    const store = storeFor(section)
    for (const tabulate of [false, true]) {
      const html = buildViewHtml(store, viewFor(section, 'summary', tabulate), 'en')
      expect(html, tabulate ? 'tabulated' : 'plain').toContain(marker(section, 'short_description'))
    }
  })
})
