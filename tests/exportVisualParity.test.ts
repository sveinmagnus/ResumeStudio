/**
 * @vitest-environment jsdom
 *
 * WHOLE-DOCUMENT visual parity: every view style control must reach every
 * target that can express it.
 *
 * `exportParity.test.ts` pins the FACTS — that each adapter states the same
 * things. This suite pins the other half: that each adapter LOOKS the way the
 * view asked. They are different failures. A view can carry every fact into
 * the PDF and still ignore the divider style, the chips, the column alignment
 * and the slot order the consultant picked while watching the preview.
 *
 * That is what was happening. Seven controls in the view editor moved the
 * preview and nothing else:
 *
 *   - Skill tags (Chips / Inline list)
 *   - Item dividers (eight choices)
 *   - Summary layout (six slot orders)
 *   - Full-item layout (four)
 *   - Summaries (free-flowing / aligned columns)
 *   - Section icons
 *   - and Word alone ignored density's line height
 *
 * A control that changes the preview and not the export is worse than one that
 * does nothing: the preview is what the consultant checks before sending the
 * file, so it certifies a layout the recipient never sees.
 *
 * The assertion below is deliberately blunt — flip the control, and the output
 * must DIFFER. It cannot check that a Word dashed border looks like a CSS
 * dashed border; the formats differ and that is fine. It checks that the
 * control is connected, which is the failure that actually happened. Where the
 * shape of the change is cheap to state, a second assertion names it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { buildViewHtml } from '../src/lib/export/viewHtml'
import { buildViewText } from '../src/lib/export/viewText'
import { buildPdfDocDefinition } from '../src/lib/export/pdfExporter'
import { exportDocx } from '../src/lib/export/exporter'
import { unzipSync, strFromU8 } from 'fflate'
import { effectiveDocumentXml } from './helpers/docxEffective'
import { emptyStore, makeResume, makeProject, makeView, makeEducation } from './fixtures'
import { DEFAULT_VIEW_STYLE } from '../src/lib/views/viewStyle'
import type { ResumeStore, ResumeView, ViewStyle } from '../shared/types'

// ─── The document under test ────────────────────────────────────────────────

/**
 * Two items in a full section and two in a summary section — the minimum that
 * makes a BETWEEN-items divider and a column grid observable at all.
 */
function populatedStore(): ResumeStore {
  const s = emptyStore()
  s.resume = makeResume({ full_name: 'Test Person' })
  s.projects = [
    makeProject({
      id: 'p1', customer: { en: 'Acme' }, description: { en: 'Payments' },
      long_description: { en: '<p>Body one.</p>' },
      skills: [{
        id: 'ps1', skill_id: 'k1', name: { en: 'Kotlin' },
        sort_order: 0,
      }],
    }),
    makeProject({
      id: 'p2', customer: { en: 'Beta' }, description: { en: 'Ledger' },
      long_description: { en: '<p>Body two.</p>' },
    }),
  ]
  s.educations = [
    makeEducation({ id: 'e1', school: { en: 'NTNU' }, degree: { en: 'MSc' } }),
    makeEducation({ id: 'e2', school: { en: 'UiO' }, degree: { en: 'BSc' } }),
  ]
  return s
}

function viewWith(style: Partial<ViewStyle>): ResumeView {
  return makeView({
    style: { ...DEFAULT_VIEW_STYLE, ...style },
    sections: [
      { key: 'projects', detail: 'full', sort_order: 0, style: {} },
      { key: 'educations', detail: 'summary', sort_order: 1, style: {} },
    ],
  }) as ResumeView
}

// ─── Reading each adapter back as one comparable string ─────────────────────

let lastBlob: Blob | null = null

/** One part of the DOCX package, tags and all — this suite is about markup. */
async function docxPart(s: ResumeStore, v: ResumeView, part = 'document'): Promise<string> {
  lastBlob = null
  await exportDocx(s, v, 'en')
  const buf = new Uint8Array(await lastBlob!.arrayBuffer())
  const files = unzipSync(buf)
  // The document as it LOOKS: its styles hold what the runs no longer repeat.
  return part === 'document'
    ? effectiveDocumentXml(strFromU8(files['word/document.xml']), strFromU8(files['word/styles.xml']))
    : strFromU8(files[`word/${part}.xml`])
}

const docxXml = (s: ResumeStore, v: ResumeView): Promise<string> => docxPart(s, v)

/**
 * pdfmake table layouts are FUNCTIONS, so `JSON.stringify` drops them and a
 * dashed rule serialises identically to a solid one. Call each with the
 * arguments pdfmake would, and fold the answers into the string.
 */
function fnFingerprint(fn: (...a: unknown[]) => unknown): string {
  const node = { table: { body: [[{}], [{}], [{}]] } }
  return [0, 1, 2, 3].map((i) => {
    try { return JSON.stringify(fn(i, node)) } catch { return 'err' }
  }).join('|')
}

async function renderAll(s: ResumeStore, v: ResumeView): Promise<Record<string, string>> {
  const dd = await buildPdfDocDefinition(s, v, 'en')
  return {
    'HTML preview': buildViewHtml(s, v, 'en'),
    'ATS text': buildViewText(s, v, 'en'),
    PDF: JSON.stringify(dd, (_k, val) => (typeof val === 'function' ? fnFingerprint(val) : val)),
    DOCX: await docxXml(s, v),
  }
}

/** The paged targets — everything that draws rather than lists. */
const PAGED = ['HTML preview', 'PDF', 'DOCX'] as const
/** Plus the linear one, for controls that change what is SAID, not just drawn. */
const ALL = [...PAGED, 'ATS text'] as const

describe('export visual parity — every style control reaches every target', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    // exportDocx triggers a download; capture the blob instead of writing one.
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { lastBlob = b as Blob; return 'blob:x' })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  })

  /**
   * Flip one control and report which targets' output moved. Tests assert the
   * EXACT set, so an over-reaction (a purely visual choice leaking into the ATS
   * text) fails as loudly as a missing one.
   */
  const moved = async (a: Partial<ViewStyle>, b: Partial<ViewStyle>): Promise<string[]> => {
    const store = populatedStore()
    const before = await renderAll(store, viewWith(a))
    const after = await renderAll(store, viewWith(b))
    return ALL.filter((t) => before[t] !== after[t])
  }

  // ── The seven that were preview-only ────────────────────────────────────────

  it('draws skill tags as chips or as an inline list in every paged target', async () => {
    expect(await moved({ tag_style: 'chips' }, { tag_style: 'inline' })).toEqual([...PAGED])
  })

  it('draws the chosen divider rule in every paged target', async () => {
    expect(await moved(
      { item_divider: true, divider_style: 'line' },
      { item_divider: true, divider_style: 'dashed' },
    )).toEqual([...PAGED])
  })

  it('drops the divider everywhere when the view turns it off', async () => {
    expect(await moved(
      { item_divider: true, divider_style: 'line' }, { item_divider: false },
    )).toEqual([...PAGED])
  })

  it('orders the summary slots the same way in every target', async () => {
    // Order is a fact about how the CV READS, so the ATS text follows it too.
    expect(await moved(
      { summary_layout: 'title-org-date' }, { summary_layout: 'date-org-title' },
    )).toEqual([...ALL])
  })

  it('applies the full-item layout in every target', async () => {
    expect(await moved(
      { date_position: 'title-org-date' }, { date_position: 'lead-date-org' },
    )).toEqual([...ALL])
  })

  it('flows summary items into side-by-side columns in every paged target, not the ATS text', async () => {
    expect(await moved({}, { summary_columns: 2 })).toEqual([...PAGED])
    // A section sets its own count (two items: two columns at most), and Full mode ignores it.
    expect(await movedSection('educations', 'summary', { summary_columns: 1 }, { summary_columns: 2 })).toEqual([...PAGED])
    expect(await movedSection('educations', 'full', {}, { summary_columns: 3 })).toEqual([])
    // In Tabulated mode the items are rows of one grid; columns do not apply.
    expect(await movedSection('educations', 'summary', { tabulate: true }, { tabulate: true, summary_columns: 3 })).toEqual([])
  })

  it('lays summaries out in aligned columns in every paged target', async () => {
    expect(await moved({ tabulate: false }, { tabulate: true })).toEqual([...PAGED])
  })

  it('draws the section icon in every paged target', async () => {
    expect(await moved({ section_icons: false }, { section_icons: true })).toEqual([...PAGED])
  })

  it('carries density into Word as line spacing, not only as gaps', async () => {
    // Word took the item gaps but never the line height, so `spacious` and
    // `compact` sat far closer together there than in the preview or the PDF.
    const store = populatedStore()
    const line = async (density: ViewStyle['density']): Promise<number> => {
      // It rides the document's DEFAULT paragraph style, not each paragraph.
      const m = /<w:spacing[^>]*w:line="(\d+)"[^>]*w:lineRule="auto"/
        .exec(await docxPart(store, viewWith({ density }), 'styles'))
      return m ? Number(m[1]) : 0
    }
    expect(await line('compact')).toBeLessThan(await line('normal'))
    expect(await line('normal')).toBeLessThan(await line('spacious'))
  })

  // ── The ones that already worked, kept so they cannot regress ─────────────

  it('applies the purely visual controls to every paged target and no other', async () => {
    expect(await moved({ density: 'normal' }, { density: 'spacious' })).toEqual([...PAGED])
    expect(await moved({ accent_color: '#002E6E' }, { accent_color: '#AA1122' })).toEqual([...PAGED])
    expect(await moved({}, { heading_color: '#118844' })).toEqual([...PAGED])
    expect(await moved({ page_margin: 'normal' }, { page_margin: 'generous' })).toEqual([...PAGED])
    expect(await moved({ body_size: 'normal' }, { body_size: 'large' })).toEqual([...PAGED])
  })

  // ── Per-section controls ──────────────────────────────────────────────────

  /** As `moved`, but flipping one SECTION's style, in the given detail mode. */
  const movedSection = async (
    key: 'projects' | 'educations', detail: 'summary' | 'full',
    a: Record<string, unknown>, b: Record<string, unknown>,
  ): Promise<string[]> => {
    const store = populatedStore()
    store.projects[0].roles = [
      { id: 'r1', role_id: 'x1', name: { en: 'Architect' }, sort_order: 0, disabled: false } as never,
      { id: 'r2', role_id: 'x2', name: { en: 'Lead' }, sort_order: 1, disabled: false } as never,
    ]
    store.projects[0].short_description = { en: 'One line.' }
    const view = (style: Record<string, unknown>) => makeView({
      style: { ...DEFAULT_VIEW_STYLE },
      sections: [{ key, detail, sort_order: 0, style }],
    }) as ResumeView
    const before = await renderAll(store, view(a))
    const after = await renderAll(store, view(b))
    return ALL.filter((t) => before[t] !== after[t])
  }

  it('sets the chosen summary slots in bold in every paged target', async () => {
    // Bold is drawing, not saying: the plain ATS text has no weight to carry.
    expect(await movedSection('educations', 'summary', {}, { bold_slots: ['title', 'date'] })).toEqual([...PAGED])
    expect(await movedSection('educations', 'summary', {}, { bold_slots: ['title', 'date'], tabulate: true }))
      .toEqual([...PAGED])
  })

  it('bolds the role on its own, and hides any part, in the targets that can', async () => {
    expect(await movedSection('projects', 'summary', {}, { bold_slots: ['title', 'role'] })).toEqual([...PAGED])
    expect(await movedSection('projects', 'summary', {}, { hidden_slots: ['role'] })).toEqual([...ALL])
    expect(await movedSection('projects', 'summary', {}, { summary_layout: 'date-role-title-org' })).toEqual([...ALL])
  })

  it('bolds only the client when Org is bold — not the project name or the role', async () => {
    const store = populatedStore()
    store.projects[0].roles = [{ id: 'r1', role_id: 'x1', name: { en: 'Architect' }, sort_order: 0, disabled: false } as never]
    const view = makeView({
      style: { ...DEFAULT_VIEW_STYLE },
      sections: [{ key: 'projects', detail: 'summary', sort_order: 0, style: { bold_slots: ['org'] } }],
    }) as ResumeView
    const html = buildViewHtml(store, view, 'en')
    expect(html).toContain('<strong class="ve-meta-inline">Acme</strong>')
    expect(html).not.toContain('<strong>Payments</strong>')
    expect(html).not.toMatch(/<strong[^>]*>Architect/)
  })

  it('joins a project’s roles with the chosen separator in every target', async () => {
    expect(await movedSection('projects', 'summary', {}, { role_separator: '{and}' })).toEqual([...ALL])
  })

  it('joins the heading with the chosen separator in every target, a bullet by default', async () => {
    // A summary line shows it only where the title leads the line.
    const titleFirst = { summary_layout: 'title-org-date' }
    expect(await movedSection('projects', 'summary', titleFirst, { ...titleFirst, heading_separator: ' | ' })).toEqual([...ALL])
    // A full heading shows it once a second part joins the heading row.
    const twoPartHead = { full_parts: [
      { key: 'customer', show: true, head: true, bold: true },
      { key: 'name', show: true, head: true, bold: true },
    ] }
    expect(await movedSection('projects', 'full', twoPartHead, { ...twoPartHead, heading_separator: ' | ' })).toEqual([...ALL])
    // Choosing the default by name changes nothing.
    expect(await movedSection('projects', 'full', twoPartHead, { ...twoPartHead, heading_separator: ' • ' })).toEqual([])
  })

  it('takes the view-wide heading separator when the section sets none', async () => {
    const store = populatedStore()
    const view = (style: Partial<ViewStyle>) => makeView({
      style: { ...DEFAULT_VIEW_STYLE, ...style },
      sections: [{ key: 'projects', detail: 'summary', sort_order: 0 }],
    }) as ResumeView
    const before = await renderAll(store, view({ summary_layout: 'title-org-date' }))
    const after = await renderAll(store, view({ summary_layout: 'title-org-date', heading_separator: ' – ' }))
    expect(ALL.filter((t) => before[t] !== after[t])).toEqual([...ALL])
  })

  it('draws a section page break in every paged target, and says nothing different in the text', async () => {
    // A break is layout, not content: the ATS text has no pages to break.
    expect(await movedSection('educations', 'full', {}, { page_break_before: true })).toEqual([...PAGED])
    expect(await movedSection('projects', 'full', {}, { role_separator: ' / ' })).toEqual([...ALL])
  })

  it('hides the summary short description in every target', async () => {
    expect(await movedSection('projects', 'summary', {}, { short_desc_line: 'off' })).toEqual([...ALL])
  })

  // ── The item-parts list ──────────────────────────────────────────────────

  it('moves the client into the heading in every target', async () => {
    expect(await movedSection('projects', 'full', {}, {
      full_parts: [{ key: 'customer', show: true, head: true }, { key: 'name', show: true, head: true }],
    })).toEqual([...ALL])
  })

  it('hides a part in every target', async () => {
    expect(await movedSection('projects', 'full', {}, {
      full_parts: [{ key: 'name', show: true, head: true }, { key: 'customer', show: false }],
    })).toEqual([...ALL])
  })

  it('bolds a details-line part in every paged target', async () => {
    expect(await movedSection('projects', 'full', {}, {
      full_parts: [
        { key: 'name', show: true, head: true }, { key: 'customer', show: true, bold: true },
        { key: 'roles', show: true }, { key: 'industries', show: true }, { key: 'dates', show: true },
        { key: 'description', show: true }, { key: 'skills', show: true },
      ],
    })).toEqual([...PAGED])
  })

  it('drops a heading part to plain weight in every paged target', async () => {
    const heading = (bold: boolean) => ({
      full_parts: [
        { key: 'customer', show: true, head: true, bold }, { key: 'name', show: true, head: true, bold: true },
      ],
    })
    expect(await movedSection('projects', 'full', heading(true), heading(false))).toEqual([...PAGED])
  })

  it('puts a fact placed after a block on its own line in every target', async () => {
    const base = [{ key: 'name', show: true, head: true }, { key: 'customer', show: true }]
    expect(await movedSection('projects', 'full',
      { full_parts: [...base, { key: 'dates', show: true }, { key: 'description', show: true }] },
      { full_parts: [...base, { key: 'description', show: true }, { key: 'dates', show: true }] },
    )).toEqual([...ALL])
  })

  it('reorders the blocks in every target', async () => {
    const base = [
      { key: 'name', show: true, head: true }, { key: 'customer', show: true }, { key: 'roles', show: true },
      { key: 'industries', show: true }, { key: 'dates', show: true },
    ]
    expect(await movedSection('projects', 'full',
      { full_parts: [...base, { key: 'description', show: true }, { key: 'skills', show: true }] },
      { full_parts: [...base, { key: 'skills', show: true }, { key: 'description', show: true }] },
    )).toEqual([...ALL])
  })

  it('moves a fact to line two of a summary in every target', async () => {
    expect(await movedSection('projects', 'summary', {}, {
      summary_parts: [
        { key: 'name', show: true, head: true }, { key: 'customer', show: true, head: true },
        { key: 'dates', show: true }, { key: 'short', show: true },
      ],
    })).toEqual([...ALL])
  })

  it('puts every section\u2019s organisation in the heading from the view-wide default', async () => {
    expect(await moved({}, {
      default_full_parts: [{ role: 'org', show: true, head: true }, { role: 'title', show: true }],
    })).toEqual([...ALL])
  })

  it('draws item bullets on Summary lines too, in every target', async () => {
    const summaryOnly = (style: Partial<ViewStyle>): ResumeView => makeView({
      style: { ...DEFAULT_VIEW_STYLE, ...style },
      sections: [{ key: 'educations', detail: 'summary', sort_order: 0, style: {} }],
    }) as ResumeView
    const store = populatedStore()
    const before = await renderAll(store, summaryOnly({ item_bullets: false }))
    const after = await renderAll(store, summaryOnly({ item_bullets: true, bullet_style: 'arrow' }))
    expect(ALL.filter((t) => before[t] !== after[t])).toEqual([...ALL])
  })

  it('draws no bullets in a tabulated grid — the control is inactive there', async () => {
    const tab = (style: Partial<ViewStyle>): ResumeView => makeView({
      style: { ...DEFAULT_VIEW_STYLE, ...style },
      sections: [{ key: 'educations', detail: 'summary', sort_order: 0, style: { tabulate: true } }],
    }) as ResumeView
    const html = buildViewHtml(populatedStore(), tab({ item_bullets: true, bullet_style: 'arrow' }), 'en')
    expect(html).not.toContain('class="ve-bullet ve-bullet-line"')
  })

  it('puts the bullet inside the first tab-stop column, so the columns stay in line', async () => {
    const v = makeView({
      style: { ...DEFAULT_VIEW_STYLE, item_bullets: true },
      sections: [{
        key: 'educations', detail: 'summary', sort_order: 0,
        style: { summary_parts: [{ key: 'degree', show: true, head: true, tab: true }, { key: 'school', show: true, head: true }] },
      }],
    }) as ResumeView
    const html = buildViewHtml(populatedStore(), v, 'en')
    expect(html).toMatch(/<span class="ve-tcol"><span class="ve-bullet ve-bullet-line"/)
  })

  it('draws item bullets in every target, the ATS text included', async () => {
    expect(await moved(
      { item_bullets: false }, { item_bullets: true, bullet_style: 'arrow' },
    )).toEqual([...ALL])
  })
})
