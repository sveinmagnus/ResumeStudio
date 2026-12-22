/**
 * @vitest-environment jsdom
 *
 * E3: the capability table. Every key of every view config type — the view's
 * style, a section's style, the header and the footer — has an entry here
 * saying which targets a change to it must move. The tables are typed against
 * the config types, so a new option does not compile until someone states
 * where it reaches; "add it to the visual-parity list" stops being a step to
 * remember. `exportVisualParity.test.ts` keeps the hand-written cases whose
 * shape is worth naming; this suite is the exhaustive floor under it.
 *
 * An entry is either flips — render the view both ways, assert the EXACT set
 * of targets whose output moved — or `covered`, naming the suite that pins a
 * key this harness cannot express (it needs data this fixture lacks, or it is
 * the same control as a view-level key, applied per section).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { unzipSync, strFromU8 } from 'fflate'
import { buildViewHtml } from '../src/lib/export/viewHtml'
import { buildViewText } from '../src/lib/export/viewText'
import { buildPdfDocDefinition } from '../src/lib/export/pdfExporter'
import { exportDocx } from '../src/lib/export/exporter'
import { DEFAULT_VIEW_STYLE } from '../src/lib/views/viewStyle'
import { DEFAULT_VIEW_HEADER, DEFAULT_VIEW_FOOTER, defaultHeaderFields } from '../src/lib/views/viewHeader'
import {
  emptyStore, makeResume, makeProject, makeProjectRole, makeProjectSkill, makeEducation, makeView,
} from './fixtures'
import type {
  ResumeStore, ResumeView, ViewStyle, SectionStyle, ViewHeaderConfig, ViewFooterConfig,
} from '../shared/types'

type Target = 'HTML preview' | 'PDF' | 'DOCX' | 'ATS text'
const PAGED: readonly Target[] = ['HTML preview', 'PDF', 'DOCX']
const ALL: readonly Target[] = [...PAGED, 'ATS text']

interface Flip<T> { from: Partial<T>; to: Partial<T>; moves: readonly Target[] }
type Entry<T> = Flip<T> | Flip<T>[] | { covered: string }
/** Every key, required — the compiler is what keeps the table complete. */
type Table<T> = { [K in keyof Required<T>]: Entry<T> }

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
/** A second, different image (2×2), for the overrides. */
const PNG2 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEUlEQVR4nGP4z8DwnwGMgRQAH+4D/dJQfRoAAAAASUVORK5CYII='

function store(): ResumeStore {
  const s = emptyStore()
  s.resume = makeResume({
    full_name: 'Kari Nordmann', email: 'kari@example.com', phone: '+47 900 00 000',
    profile_photo: PNG, company_logo: PNG, company_name: 'Cartavio AS',
  })
  s.projects = [
    makeProject({
      id: 'p1', customer: { en: 'Acme' }, description: { en: 'Payments' }, long_description: { en: '<p>Body one.</p>' },
      start: { year: 2021, month: 3 }, end: null, starred: true,
      roles: [makeProjectRole({ id: 'r1', name: { en: 'Architect' } }), makeProjectRole({ id: 'r2', name: { en: 'Lead' }, sort_order: 1 })],
      skills: [makeProjectSkill({ id: 'ps1', name: { en: 'Kotlin' } })],
    }),
    makeProject({
      id: 'p2', customer: { en: 'Beta' }, description: { en: 'Ledger' }, long_description: { en: '<p>Body two.</p>' },
      start: { year: 2018, month: 1 }, end: { year: 2019, month: 6 },
    }),
  ]
  s.educations = [
    makeEducation({ id: 'e1', school: { en: 'NTNU' }, degree: { en: 'MSc' }, start: { year: 2010, month: 8 }, end: { year: 2015, month: 6 } }),
    makeEducation({ id: 'e2', school: { en: 'UiO' }, degree: { en: 'BSc' }, start: { year: 2006, month: 8 }, end: { year: 2009, month: 6 } }),
  ]
  return s
}

function view(over: { style?: Partial<ViewStyle>; section?: Partial<SectionStyle>; header?: Partial<ViewHeaderConfig>; footer?: Partial<ViewFooterConfig> }): ResumeView {
  return makeView({
    style: { ...DEFAULT_VIEW_STYLE, ...over.style },
    header: { ...DEFAULT_VIEW_HEADER, fields: defaultHeaderFields(), photo_placement: 'left', logo_placement: 'right', ...over.header },
    footer: { ...DEFAULT_VIEW_FOOTER, copyright_custom: {}, note: {}, ...over.footer },
    sections: [
      { key: 'projects', detail: 'full', sort_order: 0, style: over.section ?? {} },
      { key: 'educations', detail: 'summary', sort_order: 1, style: over.section ?? {} },
    ],
  }) as ResumeView
}

let lastBlob: Blob | null = null
beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { lastBlob = b as Blob; return 'blob:x' })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  // The shape mask asks for a canvas the test DOM does not have.
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

/** pdfmake layouts are functions: fold their answers in, or a dashed rule reads like a solid one. */
const fn = (f: (...a: unknown[]) => unknown) => [0, 1, 2, 3].map((i) => {
  try { return JSON.stringify(f(i, { table: { body: [[{}], [{}], [{}]] } })) } catch { return 'err' }
}).join('|')

async function renderAll(v: ResumeView): Promise<Record<Target, string>> {
  const s = store()
  const dd = await buildPdfDocDefinition(s, v, 'en')
  lastBlob = null
  await exportDocx(s, v, 'en')
  const files = unzipSync(new Uint8Array(await lastBlob!.arrayBuffer()))
  return {
    'HTML preview': buildViewHtml(s, v, 'en'),
    PDF: JSON.stringify(dd, (_k, val) => (typeof val === 'function' ? fn(val) : val)),
    DOCX: ['document', 'styles', 'footer1', 'header1'].map((p) => (files[`word/${p}.xml`] ? strFromU8(files[`word/${p}.xml`]) : '')).join('\n'),
    'ATS text': buildViewText(s, v, 'en'),
  }
}

async function moved(a: ResumeView, b: ResumeView): Promise<Target[]> {
  const [x, y] = [await renderAll(a), await renderAll(b)]
  return ALL.filter((t) => x[t] !== y[t])
}

function cases<T>(table: Table<T>): Array<[string, Flip<T>]> {
  const out: Array<[string, Flip<T>]> = []
  for (const [key, entry] of Object.entries(table) as Array<[string, Entry<T>]>) {
    if ('covered' in entry) continue
    const flips = Array.isArray(entry) ? entry : [entry]
    flips.forEach((f, i) => out.push([flips.length > 1 ? `${key} #${i + 1}` : key, f]))
  }
  return out
}

const roles = (hide: string) => ['title', 'org', 'role', 'date', 'other', 'short', 'body', 'points', 'tags', 'lines', 'links']
  .map((role) => ({ role, show: role !== hide }))

const VIEW_STYLE: Table<ViewStyle> = {
  density: { from: { density: 'normal' }, to: { density: 'spacious' }, moves: PAGED },
  body_size: { from: { body_size: 'normal' }, to: { body_size: 'large' }, moves: PAGED },
  heading_font: { from: { heading_font: 'condensed' }, to: { heading_font: 'times' }, moves: PAGED },
  body_font: { from: { body_font: 'sans' }, to: { body_font: 'courier' }, moves: PAGED },
  accent_color: { from: { accent_color: '#002E6E' }, to: { accent_color: '#AA1122' }, moves: PAGED },
  heading_color: { from: {}, to: { heading_color: '#118844' }, moves: PAGED },
  page_margin: { from: { page_margin: 'normal' }, to: { page_margin: 'generous' }, moves: PAGED },
  tag_style: { from: { tag_style: 'chips' }, to: { tag_style: 'inline' }, moves: PAGED },
  item_divider: { from: { item_divider: true }, to: { item_divider: false }, moves: PAGED },
  divider_style: (['thick', 'dashed', 'dotted', 'double', 'short', 'space'] as const).map((d) => ({
    from: { item_divider: true, divider_style: 'line' as const }, to: { item_divider: true, divider_style: d }, moves: PAGED,
  })),
  default_full_parts: { from: {}, to: { default_full_parts: roles('body') }, moves: ALL },
  default_summary_parts: { from: {}, to: { default_summary_parts: roles('date').filter((r) => !['body', 'points', 'tags', 'lines', 'links'].includes(r.role)) }, moves: ALL },
  default_details_first: { from: {}, to: { default_full_parts: roles(''), default_details_first: true }, moves: ALL },
  default_full_groups: { from: {}, to: { default_full_groups: [{ id: 'details' }, { id: 'heading' }, { id: 'details2' }, { id: 'content' }] }, moves: ALL },
  default_summary_groups: { from: {}, to: { default_summary_groups: [{ id: 'heading', sep: ' ~ ' }] }, moves: ALL },
  default_summary_sizes: { covered: 'tests/exportParity.test.ts (summary line sizes reach the preview, PDF and Word)' },
  summary_layout: { from: { summary_layout: 'title-org-date' }, to: { summary_layout: 'date-org-title' }, moves: ALL },
  date_position: { from: { date_position: 'title-org-date' }, to: { date_position: 'lead-date-org' }, moves: ALL },
  tabulate: { from: { tabulate: false }, to: { tabulate: true }, moves: PAGED },
  summary_columns: { from: {}, to: { summary_columns: 2 }, moves: PAGED },
  date_format: { from: { date_format: 'month-year' }, to: { date_format: 'year-only' }, moves: ALL },
  ongoing_label: { from: {}, to: { ongoing_label: 'Now' }, moves: ALL },
  duration: { from: {}, to: { duration: 'compact' }, moves: ALL },
  role_separator: { from: {}, to: { role_separator: ' / ' }, moves: ALL },
  // It joins a summary's first segment to the next only when the title leads.
  heading_separator: { from: { summary_layout: 'title-org-date' }, to: { summary_layout: 'title-org-date', heading_separator: ' — ' }, moves: ALL },
  section_icons: { from: { section_icons: false }, to: { section_icons: true }, moves: PAGED },
  item_bullets: { from: { item_bullets: false }, to: { item_bullets: true }, moves: ALL },
  bullet_style: (['dash', 'arrow', 'square'] as const).map((b) => ({
    from: { item_bullets: true, bullet_style: 'disc' as const }, to: { item_bullets: true, bullet_style: b }, moves: ALL,
  })),
  sort: { from: { sort: 'start' }, to: { sort: 'start_asc' }, moves: ALL },
}

/** A key a section shares with the view: the same control, resolved over it (viewStyle.resolveSectionStyle). */
const sameAsView = { covered: 'the view-level entry above; resolveSectionStyle overlays it per section (tests/lib/views/viewStyle.test.ts)' }

const SECTION_STYLE: Table<SectionStyle> = {
  density: sameAsView, tag_style: sameAsView, item_divider: sameAsView, divider_style: sameAsView,
  item_bullets: sameAsView, bullet_style: sameAsView, summary_layout: sameAsView, date_position: sameAsView,
  tabulate: sameAsView, summary_columns: sameAsView, date_format: sameAsView, ongoing_label: sameAsView,
  duration: sameAsView, role_separator: sameAsView, heading_separator: sameAsView,
  hide_heading: { from: {}, to: { hide_heading: true }, moves: ALL },
  heading_text: { from: {}, to: { heading_text: { en: 'Selected work' } }, moves: ALL },
  note_text: { from: {}, to: { note_text: { en: 'A note.' } }, moves: ALL },
  note_position: { from: { note_text: { en: 'A note.' } }, to: { note_text: { en: 'A note.' }, note_position: 'after' }, moves: ALL },
  note_bold: { from: { note_text: { en: 'A note.' } }, to: { note_text: { en: 'A note.' }, note_bold: true }, moves: PAGED },
  note_italic: { from: { note_text: { en: 'A note.' } }, to: { note_text: { en: 'A note.' }, note_italic: false }, moves: PAGED },
  note_align: { from: { note_text: { en: 'A note.' } }, to: { note_text: { en: 'A note.' }, note_align: 'center' }, moves: PAGED },
  note_space: { from: { note_text: { en: 'A note.' } }, to: { note_text: { en: 'A note.' }, note_space: 'loose' }, moves: PAGED },
  link_lead: { covered: 'tests/exportParity.test.ts (needs a project link; lead-in reaches every target)' },
  link_bold: { covered: 'tests/exportParity.test.ts (needs a project link)' },
  link_italic: { covered: 'tests/exportParity.test.ts (needs a project link)' },
  link_lead_bold: { covered: 'tests/exportParity.test.ts (needs a project link with a lead-in)' },
  link_lead_italic: { covered: 'tests/exportParity.test.ts (needs a project link with a lead-in)' },
  highlights_lead: { covered: 'tests/exportParity.test.ts (needs project highlights; the line reaches every target)' },
  highlights_lead_bold: { covered: 'tests/exportParity.test.ts (needs project highlights with a lead-in)' },
  highlights_lead_italic: { covered: 'tests/exportParity.test.ts (needs project highlights with a lead-in)' },
  page_break_before: { from: {}, to: { page_break_before: true, spill_fit: false }, moves: PAGED },
  spill_fit: { covered: 'tests/pdfPageBreaks.test.ts (needs a real pdfmake layout that spills)' },
  hide_dates: { covered: 'tests/lib/views/hideDatesRetired.test.ts (a derivation input since E6)' },
  team_format: { covered: 'tests/exportWording.test.ts (needs a team size with the metrics group on)' },
  country_display: { covered: 'tests/countryDisplay.test.ts' },
  starred_only: { from: {}, to: { starred_only: true }, moves: ALL },
  extras: { covered: 'tests/exportParity.test.ts — every group reaches every target' },
  short_desc_line: { covered: 'tests/exportVisualParity.test.ts and the per-target suites (a derivation input of the summary part list)' },
  bold_slots: { covered: 'tests/exportVisualParity.test.ts — bold reaches every paged target' },
  hidden_slots: { covered: 'tests/exportVisualParity.test.ts — hidden parts leave every target' },
  full_parts: { covered: 'tests/previewParity.test.ts and tests/exportParity.test.ts' },
  summary_parts: { covered: 'tests/previewParity.test.ts and tests/exportParity.test.ts' },
  details_first: { from: {}, to: { details_first: true }, moves: ALL },
  full_groups: { from: {}, to: { full_groups: [{ id: 'details' }, { id: 'heading' }, { id: 'details2' }, { id: 'content' }] }, moves: ALL },
  summary_groups: { covered: 'tests/exportParity.test.ts (a summary\u2019s groups reach every target)' },
  summary_sizes: { covered: 'tests/exportParity.test.ts (summary line sizes reach the preview, PDF and Word)' },
  show_icon: { from: { show_icon: false }, to: { show_icon: true }, moves: PAGED },
  kq_show_label: { covered: 'deprecated: kept on the type for parse compatibility only, read by nothing (viewStyle.ts)' },
  kq_show_tagline: { covered: 'legacy: seeds the derived profile part list (tests/lib/views/viewStyle.test.ts, viewPackageMigration.test.ts)' },
  kq_show_short: { covered: 'deprecated: kept for parse compatibility; tests/lib/views/viewStyle.test.ts pins that it changes nothing' },
  kq_show_long: { covered: 'deprecated: kept for parse compatibility; tests/lib/views/viewStyle.test.ts pins that it changes nothing' },
}

const HEADER: Table<ViewHeaderConfig> = {
  fields: { from: {}, to: { fields: defaultHeaderFields().map((f) => (f.key === 'email' ? { ...f, show: false } : f)) }, moves: ALL },
  separator: { from: {}, to: { separator: ' · ' }, moves: ALL },
  name_style: { from: {}, to: { name_style: { size_pt: 30, font: 'serif' } }, moves: PAGED },
  title_style: { covered: 'needs a title; tests/lib/export/pdfExporter.test.ts and exporter.test.ts size it' },
  email_override: { from: {}, to: { email_override: 'cv@agency.example' }, moves: ALL },
  phone_override: { from: {}, to: { phone_override: '+47 111 11 111' }, moves: ALL },
  photo_placement: [
    { from: { photo_placement: 'left' }, to: { photo_placement: 'right' }, moves: PAGED },
    { from: { photo_placement: 'left' }, to: { photo_placement: 'left_of_name' }, moves: PAGED },
  ],
  photo_override: { from: {}, to: { photo_override: PNG2 }, moves: PAGED },
  photo_shape: { covered: 'the PDF and Word mask runs through a canvas and an image decode the test DOM never completes; the mask is pinned in tests/lib/core/image.test.ts, the preview class in tests/lib/views/viewFilter.test.ts' },
  logo_placement: { from: { logo_placement: 'right' }, to: { logo_placement: 'none' }, moves: PAGED },
  logo_override: { from: {}, to: { logo_override: PNG2 }, moves: PAGED },
}

const FOOTER: Table<ViewFooterConfig> = {
  separator: { from: {}, to: { separator: 'dashed' }, moves: PAGED },
  copyright: { from: {}, to: { copyright: 'person' }, moves: ALL },
  copyright_custom: { from: { copyright: 'custom', copyright_custom: { en: 'Acme Consulting' } }, to: { copyright: 'custom', copyright_custom: { en: 'Beta Partners' } }, moves: ALL },
  note: { from: {}, to: { note: { en: 'Confidential' } }, moves: ALL },
  note_placement: { from: { copyright: 'person', note: { en: 'Confidential' } }, to: { copyright: 'person', note: { en: 'Confidential' }, note_placement: 'above' }, moves: ALL },
}

describe('the capability table: every view config key reaches exactly the targets it claims (E3)', () => {
  it.each(cases(VIEW_STYLE))('view style: %s', async (_k, f) => {
    expect(await moved(view({ style: f.from }), view({ style: f.to }))).toEqual([...f.moves])
  }, 30000)

  it.each(cases(SECTION_STYLE))('section style: %s', async (_k, f) => {
    expect(await moved(view({ section: f.from }), view({ section: f.to }))).toEqual([...f.moves])
  }, 30000)

  it.each(cases(HEADER))('header: %s', async (_k, f) => {
    expect(await moved(view({ header: f.from }), view({ header: f.to }))).toEqual([...f.moves])
  }, 30000)

  it.each(cases(FOOTER))('footer: %s', async (_k, f) => {
    expect(await moved(view({ footer: f.from }), view({ footer: f.to }))).toEqual([...f.moves])
  }, 30000)
})
