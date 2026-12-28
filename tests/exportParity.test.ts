/**
 * @vitest-environment jsdom
 *
 * WHOLE-DOCUMENT parity: one view, rendered through every adapter, must state
 * the same facts.
 *
 * `sectionCatalog.test.ts` pins parity at the descriptor level — that the data
 * view is the same object whichever target asks. This suite pins the other
 * half: that each adapter actually RENDERS what the descriptor handed it. Both
 * halves failed once, independently, and each was invisible from the other:
 *
 *   - the catalog set `tagsLabel` only on the shape the paged exports asked
 *     for, so the ATS text printed "Go, Kubernetes" with nothing saying what
 *     those words were;
 *   - the HTML renderer never drew `plainBody` or `extraLines` at all, so a
 *     grade or a credential URL reached the PDF and the Word file while the
 *     preview the consultant checked first showed neither.
 *
 * The second is the one that matters: a preview that under-reports is worse
 * than no preview, because it is believed. So the assertions below are about
 * the FACTS a reader can find, never about markup or spacing — the adapters
 * are supposed to look different.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { buildViewHtml } from '../src/lib/export/viewHtml'
import { buildViewText, buildViewMarkdown } from '../src/lib/export/viewText'
import { buildPdfDocDefinition } from '../src/lib/export/pdfExporter'
import { exportDocx } from '../src/lib/export/exporter'
import { unzipSync, strFromU8 } from 'fflate'
import {
  emptyStore, makeResume, makeProject, makeProjectRole, makeView, makeCertification, makeEducation, makeRecommendation,
} from './fixtures'
import type { ResumeStore, ResumeView, SectionStyle } from '../shared/types'
import { resolveSectionStyle, withDefaults, deriveTokens } from '../src/lib/views/viewStyle'

// ─── The document under test ────────────────────────────────────────────────

/** A CV whose items fill every optional group the three sections declare. */
function populatedStore(): ResumeStore {
  const s = emptyStore()
  s.resume = makeResume({ full_name: 'Test Person' })
  s.projects = [makeProject({
    id: 'p1',
    customer: { en: 'Acme' },
    description: { en: 'Payments platform' },
    long_description: { en: '<p>Rebuilt the settlement engine.</p>' },
    highlights: [{ en: 'Cut settlement time by 40%' }],
    team_size: 5,
    percent_allocated: 80,
    external_url: 'https://case.example/acme',
    location_country_code: 'NO',
    contacts: [
      { id: 'pc1', name: 'Ola Other', role: {}, phone: null, email: 'ola@acme.example', primary: false },
      { id: 'pc2', name: 'Kari Nordmann', role: { en: 'Project owner' }, phone: '+47 900 00 000', email: null, primary: true },
    ],
    skills: [{ id: 'ps1', skill_id: 'k1', name: { en: 'Kotlin' }, sort_order: 0 }],
  })]
  s.educations = [makeEducation({
    id: 'e1', school: { en: 'NTNU' }, degree: { en: 'MSc' }, grade: 'A', exchange: true,
  })]
  s.certifications = [makeCertification({
    id: 'c1', name: { en: 'AWS SA' }, organiser: { en: 'Amazon' },
    issued: { year: 2024, month: 1 }, expires: { year: 2027, month: 1 },
    credential_url: 'https://verify.example/abc',
  })]
  return s
}

const SECTION_KEYS = ['projects', 'educations', 'certifications'] as const

/** Every group each of those sections declares, so nothing is left off. */
const ALL_GROUPS: Record<string, string[]> = {
  projects: ['lead', 'metrics', 'highlights', 'links', 'location', 'contacts'],
  educations: ['grade', 'exchange'],
  certifications: ['expiry', 'links'],
}

function viewWith(groups: boolean): ResumeView {
  return makeView({
    sections: SECTION_KEYS.map((key, i) => ({
      key, detail: 'full' as const, sort_order: i,
      style: groups ? { extras: ALL_GROUPS[key] } : {},
    })),
  }) as ResumeView
}

// ─── Reading each adapter back as plain findable text ───────────────────────

/** Collect every `text` string in a pdfmake content tree. */
function pdfText(node: unknown, out: string[] = []): string[] {
  if (typeof node === 'string') { if (node) out.push(node); return out }
  if (Array.isArray(node)) { for (const n of node) pdfText(n, out); return out }
  if (node && typeof node === 'object') {
    const rec = node as Record<string, unknown>
    for (const v of Object.values(rec)) pdfText(v, out)
  }
  return out
}

let lastBlob: Blob | null = null

/** The DOCX document part, with the XML tags stripped back to readable text. */
async function docxText(store: ResumeStore, view: ResumeView): Promise<string> {
  lastBlob = null
  await exportDocx(store, view, 'en')
  const buf = new Uint8Array(await lastBlob!.arrayBuffer())
  const files = unzipSync(buf)
  const xml = strFromU8(files['word/document.xml'])
  // A hyperlink's address lives in the relationships part, not the text: the
  // fact "the case-study link reaches the Word file" is its external target.
  const rels = strFromU8(files['word/_rels/document.xml.rels'] ?? new Uint8Array())
  const targets = [...rels.matchAll(/Target="([^"]+)"[^>]*TargetMode="External"/g)].map((m) => m[1])
  // Runs are split across elements, so drop the tags and keep the text.
  return [xml.replace(/<[^>]+>/g, ''), ...targets].join(' ')
}

async function renderAll(store: ResumeStore, view: ResumeView): Promise<Record<string, string>> {
  const dd = await buildPdfDocDefinition(store, view, 'en')
  return {
    'HTML preview': buildViewHtml(store, view, 'en'),
    'ATS text': buildViewText(store, view, 'en'),
    'Markdown': buildViewMarkdown(store, view, 'en'),
    PDF: pdfText(dd.content).join('\n'),
    DOCX: await docxText(store, view),
  }
}

/**
 * Facts that must reach EVERY adapter once their groups are on. Each is a
 * substring a reader would look for, not a rendering.
 */
const OPTIONAL_FACTS: Array<[string, string]> = [
  ['project team size', 'Team of 5'],
  ['project allocation', '80% allocation'],
  ['project highlight', 'Cut settlement time by 40%'],
  ['project case-study link', 'case.example/acme'],
  ['project country', 'Norway'],
  ['project lead-in', 'Payments platform'],
  ['project primary contact', 'Contact: Kari Nordmann, Project owner · +47 900 00 000'],
  ['project other contact', 'ola@acme.example'],
  ['education grade', 'Grade: A'],
  ['education exchange', 'Study abroad'],
  ['certification expiry', '2027'],
  ['certification credential link', 'verify.example/abc'],
]

/** Facts that are core content and must appear whatever the view enables. */
const CORE_FACTS: Array<[string, string]> = [
  ['project customer', 'Acme'],
  ['project description', 'Rebuilt the settlement engine.'],
  ['project skill', 'Kotlin'],
  ['school', 'NTNU'],
  ['certification name', 'AWS SA'],
]

describe('export parity — every adapter states the same facts', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    // exportDocx triggers a download; capture the blob instead of writing one.
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { lastBlob = b as Blob; return 'blob:x' })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  })

  it('labels the skill list wherever the tags render as a run of words', async () => {
    // A bare comma list of technologies with nothing saying what they are is
    // the defect this suite was built around. Chips are the one exception —
    // the reader can SEE those words are tags — so a chip carries the
    // affordance visually instead of in a word. The three targets that can
    // DRAW a chip do; the two linear ones cannot, and keep the label.
    const out = await renderAll(populatedStore(), viewWith(false))
    for (const adapter of ['ATS text', 'Markdown']) {
      expect(out[adapter], `${adapter} lost the skills label`).toContain('Skills:')
    }
    expect(out['HTML preview']).toContain('ve-tag')
    for (const adapter of ['PDF', 'DOCX']) {
      expect(out[adapter], `${adapter} drew no chip`).toContain('Kotlin')
      expect(out[adapter], `${adapter} labelled a chip list`).not.toContain('Skills:')
    }
  })

  it('labels the tags in every paged export once the view lists them inline', async () => {
    // Inline turns the chips into the same run of words the linear exports
    // label, in all three of the targets that were drawing chips.
    const inline = makeView({
      sections: SECTION_KEYS.map((key, i) => ({
        key, detail: 'full' as const, sort_order: i, style: { tag_style: 'inline' as const },
      })),
    }) as ResumeView
    const out = await renderAll(populatedStore(), inline)
    for (const adapter of ['ATS text', 'Markdown', 'PDF', 'DOCX']) {
      expect(out[adapter], `${adapter} lost the skills label`).toContain('Skills:')
    }
    expect(out['HTML preview']).toContain('Skills: </span>Kotlin')
  })

  it('labels the preview tags too when the view renders them inline', async () => {
    // Switching a view to inline tags turns the chips into exactly the run of
    // words the other adapters label, so the preview must label them as well —
    // otherwise the same view reads "Kotlin" in the preview and "Skills:
    // Kotlin" in its own PDF.
    const inlineView = makeView({
      sections: [{ key: 'projects', detail: 'full', sort_order: 0, style: { tag_style: 'inline' } }],
    }) as ResumeView
    const html = buildViewHtml(populatedStore(), inlineView, 'en')
    expect(html).not.toContain('ve-tag"')
    expect(html).toContain('<span class="ve-tags-label">Skills: </span>Kotlin')
  })

  it('carries every core fact into all five outputs', async () => {
    const out = await renderAll(populatedStore(), viewWith(false))
    for (const [adapter, text] of Object.entries(out)) {
      for (const [label, fact] of CORE_FACTS) {
        expect(text, `${adapter} is missing the ${label}`).toContain(fact)
      }
    }
  })

  it('carries every optional fact into all five outputs once its group is on', async () => {
    // The regression this suite exists for: these used to reach the PDF and the
    // Word file while the preview and the ATS text dropped them silently.
    const out = await renderAll(populatedStore(), viewWith(true))
    for (const [adapter, text] of Object.entries(out)) {
      for (const [label, fact] of OPTIONAL_FACTS) {
        expect(text, `${adapter} is missing the ${label}`).toContain(fact)
      }
    }
  })

  it('withholds every optional fact from all five outputs by default', async () => {
    // Symmetry matters as much as presence: a group left off must be off
    // everywhere, or "default off" just moves the surprise to another button.
    const out = await renderAll(populatedStore(), viewWith(false))
    for (const [adapter, text] of Object.entries(out)) {
      for (const [label, fact] of OPTIONAL_FACTS) {
        // The lead-in is the one exception: with no group on it still stands in
        // for a missing long description, and this project HAS a long one.
        if (label === 'project lead-in') continue
        expect(text, `${adapter} leaked the ${label}`).not.toContain(fact)
      }
    }
  })
})

describe('links are real links in every format that can hold one', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { lastBlob = b as Blob; return 'blob:x' })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  })

  const store = (url: string, label?: string) => {
    const s = populatedStore()
    s.projects[0].external_url = url
    if (label) s.projects[0].external_url_label = { en: label }
    return s
  }

  it('uses the link text when there is one, and the address underneath it', async () => {
    const out = await renderAll(store('https://case.example/acme', 'Read the case study'), viewWith(true))
    expect(out['HTML preview']).toContain('href="https://case.example/acme"')
    expect(out['HTML preview']).toContain('>Read the case study</a>')
    expect(out.Markdown).toContain('[Read the case study](https://case.example/acme)')
    expect(out['ATS text']).toContain('Read the case study: case.example/acme')
    expect(out.DOCX).toContain('Read the case study')
    expect(out.DOCX).toContain('https://case.example/acme')
  })

  it('makes the PDF text clickable', async () => {
    const dd = await buildPdfDocDefinition(store('https://case.example/acme'), viewWith(true), 'en')
    expect(JSON.stringify(dd.content)).toContain('"link":"https://case.example/acme"')
  })

  it('prints the view\'s lead-in before the link, with its emphasis, in every format', async () => {
    const base = viewWith(true)
    const view = { ...base, sections: base.sections.map((sec) => sec.key === 'projects'
      ? { ...sec, style: { ...sec.style, link_lead: '{read_more}', link_bold: true, link_italic: true } } : sec) }
    const out = await renderAll(store('https://case.example/acme', 'The case study'), view)
    for (const [adapter, text] of Object.entries(out)) {
      expect(text, adapter).toMatch(/Read more:(<\/span>)?\s*(#666666\s*)?(<a[^>]*>|\**\[)?The case study/)
    }
    expect(out['HTML preview']).toContain('<div class="ve-extra ve-linkline ve-b ve-i"><span class="ve-link-lead">Read more:</span> <a')
    // The lead-in takes its own look, whatever the link's.
    const leadView = { ...view, sections: view.sections.map((sec) => (sec.key === 'projects'
      ? { ...sec, style: { ...sec.style, link_bold: false, link_italic: false, link_lead_bold: true } } : sec)) }
    expect(buildViewHtml(store('https://case.example/acme', 'The case study'), leadView, 'en'))
      .toContain('<div class="ve-extra ve-linkline"><span class="ve-link-lead ve-b">Read more:</span> <a')
    const leadPdf = await buildPdfDocDefinition(store('https://case.example/acme'), leadView, 'en')
    expect(JSON.stringify(leadPdf.content)).toMatch(/\{"text":"Read more: ","bold":true,"italics":false,"color":"#[0-9A-Fa-f]{6}"\}/)
    // The link takes the link's emphasis; the lead-in keeps its own (plain here).
    const dd = await buildPdfDocDefinition(store('https://case.example/acme'), view, 'en')
    expect(JSON.stringify(dd.content)).toMatch(/\{"text":\[\{"text":"Read more: ","bold":false,"italics":false,"color":"#[0-9A-Fa-f]{6}"\},\{[^}]*"link":"https:\/\/case\.example\/acme"[^}]*"bold":true,"italics":true\}\]/)
  })

  it('words a recommendation\'s link as the view asks, in every format', async () => {
    // The quote layout prints its link on the attribution line, not on a link
    // line of its own, and so read none of the link's wording or emphasis.
    const s = populatedStore()
    s.recommendations = [makeRecommendation({ id: 'rec1', recommender_name: 'Jane Colleague', contact_url: 'https://www.linkedin.com/in/jane' })]
    const base = viewWith(true)
    const styled = (style: SectionStyle): ResumeView => ({
      ...base,
      sections: [...base.sections, { key: 'recommendations', detail: 'full', sort_order: 9, style: { extras: ['links'], ...style } }],
    } as ResumeView)
    const view = styled({ link_lead: '{linkedin}', link_bold: true })
    const out = await renderAll(s, view)
    for (const [adapter, text] of Object.entries(out)) expect(text, adapter).toContain('LinkedIn:')
    expect(out['HTML preview']).toContain('<span class="ve-linkline ve-b"><span class="ve-link-lead">LinkedIn:</span> <a')
    expect(out.Markdown).toMatch(/Jane Colleague.* · LinkedIn: \*\*\[[^\]]+\]\(https:\/\/www\.linkedin\.com\/in\/jane\)\*\*/)
    const dd = await buildPdfDocDefinition(s, view, 'en')
    expect(JSON.stringify(dd.content)).toMatch(/\{"text":"LinkedIn: ","bold":false,"italics":false,"color":"#666666"\},\{[^}]*"link":"https:\/\/www\.linkedin\.com\/in\/jane"[^}]*"bold":true\}/)
    lastBlob = null
    await exportDocx(s, view, 'en')
    const xml = strFromU8(unzipSync(new Uint8Array(await lastBlob!.arrayBuffer()))['word/document.xml'])
    const link = [...xml.matchAll(/<w:hyperlink[^>]*>(.*?)<\/w:hyperlink>/g)].map((m) => m[1]).find((h) => h.includes('linkedin.com/in/jane'))!
    expect(link).toContain('<w:b/>')
    expect(xml.indexOf('LinkedIn: ')).toBeGreaterThan(-1)
    expect(xml.indexOf('LinkedIn: ')).toBeLessThan(xml.indexOf('linkedin.com/in/jane'))
    // Nothing asked for: the link alone, as before.
    const plain = await renderAll(s, styled({}))
    for (const [adapter, text] of Object.entries(plain)) expect(text, adapter).not.toContain('LinkedIn:')
    expect(plain['HTML preview']).not.toContain('<span class="ve-linkline')
  })

  it('escapes a crafted lead-in and keeps it to one capped line', () => {
    const base = viewWith(true)
    const view = { ...base, sections: base.sections.map((sec) => sec.key === 'projects'
      ? { ...sec, style: { ...sec.style, link_lead: '</div><img src=x onerror=alert(1)>\n' + 'x'.repeat(80) } } : sec) }
    const html = buildViewHtml(store('https://case.example/acme'), view, 'en')
    expect(html).not.toContain('<img src=x')
    expect(html).toContain('&lt;/div&gt;&lt;img src=x')
    expect(html).not.toMatch(/x{41}/)
  })

  it('spaces the link line by the section density', () => {
    const base = viewWith(true)
    const css = (density: 'compact' | 'spacious') => buildViewHtml(store('https://case.example/acme'), {
      ...base, sections: base.sections.map((sec) => sec.key === 'projects' ? { ...sec, style: { ...sec.style, density } } : sec),
    }, 'en').match(/\.ve-sec-projects \.ve-linkline \{ margin: ([\d.]+)pt/)![1]
    expect(Number(css('compact'))).toBeLessThan(Number(css('spacious')))
  })

  it('drops a script URL entirely, in every format', async () => {
    const out = await renderAll(store('javascript:alert(1)'), viewWith(true))
    for (const [adapter, text] of Object.entries(out)) {
      expect(text.toLowerCase(), adapter).not.toContain('javascript:')
    }
  })

  it('an anonymized project prints no case-study link in any format — its address and words name the client', async () => {
    const anonymized = store('https://acme.example/case', 'How Acme cut settlement time')
    anonymized.projects[0].use_anonymized = true
    anonymized.projects[0].customer_anonymized = { en: 'A Nordic bank' }
    const forced = store('https://acme.example/case', 'How Acme cut settlement time')
    for (const [label, s, view] of [
      ['its own flag', anonymized, viewWith(true)],
      ['the view forcing it', forced, { ...viewWith(true), force_anonymized: true }],
    ] as const) {
      const out = await renderAll(s, view)
      for (const [adapter, text] of Object.entries(out)) {
        expect(text, `${adapter}, ${label}`).not.toContain('acme.example/case')
        expect(text, `${adapter}, ${label}`).not.toContain('How Acme cut')
      }
      const dd = await buildPdfDocDefinition(s, view, 'en')
      expect(JSON.stringify(dd.content), label).not.toContain('acme.example/case')
    }
    // The same project, not anonymized, keeps its link.
    const out = await renderAll(store('https://acme.example/case', 'How Acme cut settlement time'), viewWith(true))
    expect(out['HTML preview']).toContain('href="https://acme.example/case"')
  })

  it('cannot break out of the href or the link text in the preview', () => {
    const html = buildViewHtml(store('https://case.example/"><script>x</script>', '<img src=x onerror=alert(1)>'), viewWith(true), 'en')
    expect(html).not.toContain('<script>x')
    expect(html).not.toContain('<img src=x')
  })
})

describe('export parity — bold survives the fold in a summary', () => {
  /*
   * A part moved below the fold of a summary line keeps its B setting, and every
   * adapter has to draw it: line two used to be one joined string, so the
   * preview, PDF, Word and Markdown all dropped the bold the editor still
   * showed as on. Same for a short description trailing line one.
   */
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { lastBlob = b as Blob; return 'blob:x' })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  })

  function summaryView(parts: Array<{ key: string; show: boolean; bold?: boolean; head?: boolean }>): ResumeView {
    return makeView({
      sections: [{ key: 'projects', detail: 'summary' as const, sort_order: 0, style: { summary_parts: parts } }],
    }) as ResumeView
  }

  type PdfRun = { text?: unknown; bold?: boolean }
  function pdfBoldTexts(node: unknown, out: string[] = []): string[] {
    if (Array.isArray(node)) { for (const n of node) pdfBoldTexts(n, out); return out }
    if (node && typeof node === 'object') {
      const r = node as PdfRun
      if (r.bold && typeof r.text === 'string') out.push(r.text)
      for (const v of Object.values(node as Record<string, unknown>)) pdfBoldTexts(v, out)
    }
    return out
  }

  async function docxXml(store: ResumeStore, view: ResumeView): Promise<string> {
    lastBlob = null
    await exportDocx(store, view, 'en')
    return strFromU8(unzipSync(new Uint8Array(await lastBlob!.arrayBuffer()))['word/document.xml'])
  }
  const docxBold = (xml: string, text: string) =>
    [...xml.matchAll(/<w:r>(.*?)<\/w:r>/g)].some((m) => m[1].includes('<w:b/>') && m[1].includes(`>${text}</w:t>`))

  it('draws a bold part on line two in bold in every adapter, and a plain one plain', async () => {
    const store = populatedStore()
    const view = summaryView([
      { key: 'name', show: true, head: true, bold: true },
      { key: 'customer', show: true, bold: true },
      { key: 'industries', show: false },
      { key: 'short', show: false },
    ])
    expect(buildViewHtml(store, view, 'en')).toMatch(/ve-summary-short-below">[^<]*<strong>Acme<\/strong>/)
    expect(buildViewMarkdown(store, view, 'en')).toContain('**Acme**')
    // Plain text has no bold to draw: the words alone, unchanged.
    expect(buildViewText(store, view, 'en')).toMatch(/^ {2}Acme$/m)
    const dd = await buildPdfDocDefinition(store, view, 'en')
    expect(pdfBoldTexts(dd.content)).toContain('Acme')
    expect(docxBold(await docxXml(store, view), 'Acme')).toBe(true)

    const plain = summaryView([{ key: 'name', show: true, head: true, bold: true }, { key: 'customer', show: true }])
    expect(buildViewHtml(store, plain, 'en')).not.toContain('<strong>Acme</strong>')
    expect(buildViewMarkdown(store, plain, 'en')).not.toContain('**Acme**')
    expect(pdfBoldTexts((await buildPdfDocDefinition(store, plain, 'en')).content)).not.toContain('Acme')
    expect(docxBold(await docxXml(store, plain), 'Acme')).toBe(false)
  })

  it('draws a bold short description trailing line one in bold', async () => {
    const store = populatedStore()
    store.projects[0].short_description = { en: 'Rebuilt settlement' }
    const view = summaryView([
      { key: 'name', show: true, head: true, bold: true },
      { key: 'short', show: true, head: true, bold: true },
    ])
    expect(buildViewHtml(store, view, 'en')).toContain('<strong class="ve-summary-short">Rebuilt settlement</strong>')
    expect(buildViewMarkdown(store, view, 'en')).toContain('**Rebuilt settlement**')
    expect(pdfBoldTexts((await buildPdfDocDefinition(store, view, 'en')).content)).toContain('Rebuilt settlement')
    expect(docxBold(await docxXml(store, view), 'Rebuilt settlement')).toBe(true)
  })
})

describe('export parity — a section note sits where the view places it', () => {
  /*
   * Promoted Projects can carry a line such as "Full descriptions follow under
   * Projects", below the heading, beside it, or after the list. Every adapter
   * has to print it, and on the right side of the items.
   */
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { lastBlob = b as Blob; return 'blob:x' })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  })

  const NOTE = 'Full descriptions follow under Projects'

  function noteStore(): ResumeStore {
    const s = populatedStore()
    s.projects = s.projects.map((p) => ({ ...p, starred: true }))
    return s
  }

  function noteView(note_position?: 'below' | 'beside' | 'after'): ResumeView {
    return makeView({
      sections: [{
        key: 'promoted_projects', detail: 'summary' as const, sort_order: 0,
        style: { note_text: { en: NOTE }, note_position },
      }],
    }) as ResumeView
  }

  const body = (out: string) => out.replace(/<style[\s\S]*?<\/style>/g, '')

  for (const position of ['below', 'beside', 'after'] as const) {
    it(`prints the note ${position === 'after' ? 'after' : 'before'} the items when placed ${position}`, async () => {
      const out = await renderAll(noteStore(), noteView(position))
      for (const [adapter, text] of Object.entries(out)) {
        const t = body(text)
        expect(t, `${adapter} lost the note`).toContain(NOTE)
        const noteAt = t.indexOf(NOTE)
        const itemAt = t.indexOf('Acme')
        expect(itemAt, `${adapter} lost the item`).toBeGreaterThan(-1)
        if (position === 'after') expect(noteAt, adapter).toBeGreaterThan(itemAt)
        else expect(noteAt, adapter).toBeLessThan(itemAt)
      }
    })
  }

  it('puts a beside note on the heading line in the preview, and below it once the heading is hidden', () => {
    expect(buildViewHtml(noteStore(), noteView('beside'), 'en'))
      .toMatch(/<h2>[^<]*<span class="ve-sec-note ve-sec-note-beside">Full descriptions/)
    const hidden = makeView({
      sections: [{
        key: 'promoted_projects', detail: 'summary' as const, sort_order: 0,
        style: { note_text: { en: NOTE }, note_position: 'beside', hide_heading: true },
      }],
    }) as ResumeView
    expect(buildViewHtml(noteStore(), hidden, 'en')).toContain(`<p class="ve-sec-note">${NOTE}</p>`)
  })

  it('draws the note bold, upright and centred when the view asks, in every format that can', async () => {
    const view = makeView({
      sections: [{
        key: 'promoted_projects', detail: 'summary' as const, sort_order: 0,
        style: { note_text: { en: NOTE }, note_bold: true, note_italic: false, note_align: 'center', note_space: 'loose' },
      }],
    }) as ResumeView
    const html = buildViewHtml(noteStore(), view, 'en')
    expect(html).toContain(`<p class="ve-sec-note ve-b ve-upright ve-al-center">${NOTE}</p>`)
    expect(buildViewMarkdown(noteStore(), view, 'en')).toContain(`**${NOTE}**`)
    const dd = await buildPdfDocDefinition(noteStore(), view, 'en')
    expect(JSON.stringify(dd.content)).toContain(`{"text":"${NOTE}","italics":false,"bold":true,"alignment":"center"`)
    const plain = buildViewHtml(noteStore(), noteView('below'), 'en')
    const gap = (out: string) => Number(out.match(/\.ve-sec-promoted_projects p\.ve-sec-note \{ margin: 0 0 (\d+)px/)![1])
    expect(gap(html)).toBeGreaterThan(gap(plain))
  })

  it('escapes the note and prints nothing for a blank one', () => {
    const view = makeView({
      sections: [{
        key: 'promoted_projects', detail: 'summary' as const, sort_order: 0,
        style: { note_text: { en: '<img src=x onerror=alert(1)>' } },
      }],
    }) as ResumeView
    const html = buildViewHtml(noteStore(), view, 'en')
    expect(html).not.toContain('<img src=x')
    expect(html).toContain('&lt;img src=x')
    const blank = makeView({
      sections: [{ key: 'promoted_projects', detail: 'summary' as const, sort_order: 0, style: { note_text: { en: '  ' } } }],
    }) as ResumeView
    expect(body(buildViewHtml(noteStore(), blank, 'en'))).not.toContain('ve-sec-note')
  })
})

describe('export parity — part groups and their sizes', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { lastBlob = b as Blob; return 'blob:x' })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  })

  /** The projects section with `style` added, the rest as `viewWith(true)`. */
  const withProjects = (style: SectionStyle, detail: 'full' | 'summary' = 'full'): ResumeView => {
    const base = viewWith(true)
    return {
      ...base,
      sections: base.sections.map((sec) => (sec.key === 'projects' ? { ...sec, detail, style: { ...sec.style, ...style } } : sec)),
    }
  }
  const projectParts = () =>
    resolveSectionStyle(withDefaults({}), { extras: ALL_GROUPS.projects }, 'projects').full_parts!.parts

  /** Every pdfmake node whose own text (or one of its runs) contains `needle`. */
  function pdfNodesWith(node: unknown, needle: string, out: Array<Record<string, unknown>> = []): Array<Record<string, unknown>> {
    if (Array.isArray(node)) { for (const n of node) pdfNodesWith(n, needle, out); return out }
    if (!node || typeof node !== 'object') return out
    const rec = node as Record<string, unknown>
    const t = rec.text
    if ((typeof t === 'string' && t.includes(needle))
      || (Array.isArray(t) && t.some((r) => typeof r === 'object' && r && String((r as { text?: unknown }).text).includes(needle)))) out.push(rec)
    for (const v of Object.values(rec)) if (v && typeof v === 'object') pdfNodesWith(v, needle, out)
    return out
  }
  const docxXml = async (view: ResumeView) => {
    lastBlob = null
    await exportDocx(populatedStore(), view, 'en')
    return strFromU8(unzipSync(new Uint8Array(await lastBlob!.arrayBuffer()))['word/document.xml'])
  }

  it('carries the bold and italic a view puts on highlights and skills into Markdown, and no marks into plain text', async () => {
    const s = populatedStore()
    s.projects[0].highlights = [{ en: 'Halved the lead time' }]
    const shown = projectParts().map((p) => (
      p.key === 'highlights' ? { ...p, show: true, bold: true }
        : p.key === 'skills' ? { ...p, show: true, italic: true } : p))
    const out = await renderAll(s, withProjects({ full_parts: shown }))
    expect(out.Markdown).toContain('- **Halved the lead time**')
    expect(out.Markdown).toMatch(/^\*Skills: [^*\n]+\*$/m)
    expect(out['ATS text']).toContain('- Halved the lead time')
    expect(out['ATS text']).toMatch(/^Skills: [^*\n]+$/m)
    const plain = await renderAll(s, withProjects({ full_parts: projectParts().map((p) => (p.key === 'highlights' ? { ...p, show: true } : p)) }))
    expect(plain.Markdown).toContain('- Halved the lead time')
  })

  it('prints the highlights\u2019 lead-in on a line above the list, with its own look, in every format', async () => {
    const lead = { highlights_lead: '{results}', highlights_lead_bold: true, highlights_lead_italic: true }
    const s = populatedStore()
    s.projects[0].highlights = [{ en: 'Halved the lead time' }]
    const shown = projectParts().map((p) => (p.key === 'highlights' ? { ...p, show: true } : p))
    const view = withProjects({ ...lead, full_parts: shown })
    const out = await renderAll(s, view)
    for (const [target, text] of Object.entries(out)) {
      const body = text.slice(Math.max(0, text.indexOf('<body')))
      expect(body.indexOf('Results:'), target).toBeGreaterThan(-1)
      expect(body.indexOf('Results:'), target).toBeLessThan(body.indexOf('Halved the lead time'))
    }
    expect(out['HTML preview']).toContain('<div class="ve-points-lead ve-b ve-i">Results:</div><ul class="ve-points">')
    expect(out['ATS text']).toContain('Results:\n- Halved the lead time')
    expect(out.Markdown).toContain('***Results:***\n')
    const dd = await buildPdfDocDefinition(s, view, 'en')
    const [node] = pdfNodesWith(dd.content, 'Results:')
    expect(node).toMatchObject({ bold: true, italics: true, fontSize: pdfNodesWith(dd.content, 'Halved the lead time')[0].fontSize })
    lastBlob = null
    await exportDocx(s, view, 'en')
    const xml = strFromU8(unzipSync(new Uint8Array(await lastBlob!.arrayBuffer()))['word/document.xml'])
    expect(xml).toMatch(/<w:keepNext\/>(?:(?!<\/w:p>).)*<w:b\/>(?:(?!<\/w:p>).)*<w:i\/>(?:(?!<\/w:p>).)*Results:/)
    // The PDF keeps it with the first point too: alone at the foot of a page it introduces nothing.
    const kept: Array<Record<string, unknown>> = []
    const walk = (n: unknown): void => {
      if (Array.isArray(n)) { n.forEach(walk); return }
      if (!n || typeof n !== 'object') return
      const rec = n as Record<string, unknown>
      if (rec.unbreakable === true && Array.isArray(rec.stack)) kept.push(rec)
      Object.values(rec).forEach(walk)
    }
    walk(dd.content)
    const together = kept.find((k) => pdfNodesWith(k.stack, 'Results:').length > 0)
    expect(together, 'lead-in kept with a point').toBeDefined()
    expect(pdfNodesWith(together!.stack, 'Halved the lead time').length).toBeGreaterThan(0)

    // No highlights, or highlights hidden: no line over nothing.
    s.projects[0].highlights = []
    for (const text of Object.values(await renderAll(s, view))) expect(text).not.toContain('Results:')
    const crafted = withProjects({ highlights_lead: '</div><img src=x>', full_parts: shown })
    s.projects[0].highlights = [{ en: 'One' }]
    expect(buildViewHtml(s, crafted, 'en')).not.toContain('<img src=x')
  })

  it('splits a heading over two lines in every format, and keeps it one heading', async () => {
    const view = withProjects({
      full_parts: projectParts().map((p) => (p.key === 'customer' ? { ...p, group: 'heading' as const, head: true, bold: true, italic: false, br: true } : p)),
    })
    const out = await renderAll(populatedStore(), view)
    expect(out['HTML preview']).toContain('<h3>Payments platform<br>Acme</h3>')
    expect(out['ATS text']).toContain('Payments platform\nAcme')
    expect(out.Markdown).toContain('### Payments platform\n**Acme**')
    const dd = await buildPdfDocDefinition(populatedStore(), view, 'en')
    const heading = pdfNodesWith(dd.content, 'Payments platform').find((n) => Array.isArray(n.text))!
    expect((heading.text as Array<{ text: string }>).map((r) => r.text).join('')).toBe('Payments platform\nAcme')
    const xml = await docxXml(view)
    expect(xml).toMatch(/Payments platform<\/w:t><\/w:r><w:r>(?:(?!<\/w:p>).)*<w:br\/>(?:(?!<\/w:p>).)*Acme/)
  })

  it('draws a block moved to the details above the heading, at the details\u2019 size, in every format', async () => {
    const view = withProjects({
      full_parts: projectParts().map((p) => (p.key === 'description' ? { ...p, group: 'details' as const } : p)),
      full_groups: [{ id: 'details' }, { id: 'heading' }, { id: 'content' }],
    })
    const out = await renderAll(populatedStore(), view)
    for (const [target, text] of Object.entries(out)) {
      const body = text.slice(Math.max(0, text.indexOf('<body')))
      expect(body.indexOf('Rebuilt the settlement engine.'), target).toBeGreaterThan(-1)
      expect(body.indexOf('Rebuilt the settlement engine.'), target).toBeLessThan(body.indexOf('Payments platform'))
    }
    const t = deriveTokens(withDefaults({}))
    const dd = await buildPdfDocDefinition(populatedStore(), view, 'en')
    expect(pdfNodesWith(dd.content, 'Rebuilt the settlement engine.')[0].fontSize).toBe(t.bodyFontSizePt - 2)
    expect(await docxXml(view)).toMatch(new RegExp(`<w:sz w:val="${(t.bodyFontSizePt - 2) * 2}"/>(?:(?!</w:r>).)*Rebuilt the settlement engine`))
    const html = buildViewHtml(populatedStore(), view, 'en')
    expect(html).toContain('<div class="ve-in-details"><div class="ve-desc">')
    expect(html).toMatch(new RegExp(`\\.ve-sec-projects \\.ve-in-details \\.ve-desc[^{]*\\{ font-size: ${t.bodyFontSizePt - 2}pt; \\}`))
  })

  const summaryGroups = (sep = ' / ') => withProjects({
    summary_parts: [
      { key: 'name', show: true, head: true, bold: true, group: 'heading' as const },
      { key: 'roles', show: true, head: true, group: 'heading' as const, br: true },
      { key: 'customer', show: true, group: 'details' as const }, { key: 'dates', show: true, group: 'details' as const },
      { key: 'short', show: true, group: 'content' as const },
    ],
    summary_groups: [{ id: 'details', sep, size: 1 }, { id: 'heading' }, { id: 'content' }],
  }, 'summary')

  it('draws a summary\u2019s groups in the view\u2019s order, broken lines and sizes included, in every format', async () => {
    const s = populatedStore()
    s.projects[0].short_description = { en: 'Rebuilt settlement' }
    s.projects[0].roles = [makeProjectRole({ id: 'pr1', name: { en: 'Architect' } })]
    const text = buildViewText(s, summaryGroups(), 'en')
    expect(text).toMatch(/- Acme \/ [^\n]+\n {2}Payments platform\n {2}Architect\n {2}Rebuilt settlement/)
    for (const [target, out] of Object.entries(await renderAll(s, summaryGroups()))) {
      const body = out.slice(Math.max(0, out.indexOf('<body')))
      const at = ['Acme', 'Payments platform', 'Architect', 'Rebuilt settlement'].map((x) => body.indexOf(x))
      expect(at, target).toEqual([...at].sort((a, b) => a - b))
      expect(at[0], target).toBeGreaterThan(-1)
    }
    const t = deriveTokens(withDefaults({}))
    const dd = await buildPdfDocDefinition(s, summaryGroups(), 'en')
    expect(pdfNodesWith(dd.content, 'Acme')[0].fontSize).toBe(t.bodyFontSizePt + 1)
    expect(await docxXml(summaryGroups())).toMatch(new RegExp(`<w:sz w:val="${(t.bodyFontSizePt + 1) * 2}"/>(?:(?!</w:r>).)*Acme`))
    const html = buildViewHtml(s, summaryGroups(), 'en')
    expect(html).toContain(`.ve-sec-projects .ve-summary-short-below:not(.ve-sum-content) { font-size: ${t.bodyFontSizePt + 1}pt; }`)
    expect(html).toContain('Payments platform</strong><br>')
  })

  it('escapes a crafted summary separator on line one and in the details', () => {
    const crafted = '<img src=x>'
    const view = summaryGroups(crafted)
    view.sections[0].style!.summary_groups![1].sep = crafted
    view.sections[0].style!.summary_parts![1].br = false
    const s = populatedStore()
    s.projects[0].roles = [makeProjectRole({ id: 'pr1', name: { en: 'Architect' } })]
    const html = buildViewHtml(s, view, 'en')
    expect(html).not.toContain('<img src=x')
    expect(html.split('&lt;img src=x&gt;')).toHaveLength(3)
  })

  it('escapes a crafted group separator and keeps it short', () => {
    const view = withProjects({
      full_parts: projectParts().map((p) => (p.key === 'customer' ? { ...p, group: 'heading' as const, head: true, bold: true } : p)),
      full_groups: [{ id: 'heading', sep: '</h3><img src=x onerror=alert(1)>' }, { id: 'details' }, { id: 'content' }],
    })
    const html = buildViewHtml(populatedStore(), view, 'en')
    expect(html).not.toContain('<img src=x')
    expect(html).toContain('Payments platform&lt;/h3&gt;&lt;img s')
  })

  it('sets a part the view made upright upright in every format, its neighbours still italic', async () => {
    const view = withProjects({ full_parts: projectParts().map((p) => (p.key === 'customer' ? { ...p, italic: false } : p)) })
    expect(buildViewHtml(populatedStore(), view, 'en')).toMatch(/<div class="ve-meta">Acme · <em>[^<]+<\/em>/)
    const dd = await buildPdfDocDefinition(populatedStore(), view, 'en')
    const row = pdfNodesWith(dd.content, 'Acme').find((n) => Array.isArray(n.text))!
    expect(row.italics).toBe(false)
    const runs = row.text as Array<{ text: string; italics?: boolean }>
    expect(runs.find((r) => r.text === 'Acme')!.italics).toBeUndefined()
    expect(runs.filter((r) => r.text !== 'Acme' && r.text !== ' · ').every((r) => r.italics)).toBe(true)
    expect(await docxXml(view)).toMatch(/<w:r><w:rPr>(?:(?!<w:i\/>)(?!<\/w:rPr>).)*<\/w:rPr><w:t[^>]*>Acme<\/w:t>/)
  })

  it('sets a block part bold and italic in every format', async () => {
    const s = populatedStore()
    s.projects[0].short_description = { en: 'Rebuilt settlement' }
    const view = withProjects({ full_parts: projectParts().map((p) => (p.key === 'short' ? { ...p, show: true, bold: true, italic: true } : p)) })
    expect(buildViewHtml(s, view, 'en')).toContain('<div class="ve-lead ve-b ve-i">Rebuilt settlement</div>')
    expect(buildViewMarkdown(s, view, 'en')).toContain('***Rebuilt settlement***')
    const dd = await buildPdfDocDefinition(s, view, 'en')
    expect(pdfNodesWith(dd.content, 'Rebuilt settlement')[0]).toMatchObject({ bold: true, italics: true })
    lastBlob = null
    await exportDocx(s, view, 'en')
    const xml = strFromU8(unzipSync(new Uint8Array(await lastBlob!.arrayBuffer()))['word/document.xml'])
    expect(xml).toMatch(/<w:b\/>(?:(?!<\/w:r>).)*<w:i\/>(?:(?!<\/w:r>).)*Rebuilt settlement/)
  })

  it('sets a summary part italic in every format', async () => {
    const view = withProjects({ summary_parts: [{ key: 'name', show: true, head: true, bold: true, italic: true }, { key: 'customer', show: true, head: true }] }, 'summary')
    expect(buildViewHtml(populatedStore(), view, 'en')).toContain('<em>Payments platform</em>')
    expect(buildViewMarkdown(populatedStore(), view, 'en')).toContain('***Payments platform***')
    const dd = await buildPdfDocDefinition(populatedStore(), view, 'en')
    expect(JSON.stringify(dd.content)).toMatch(/\{"text":"Payments platform","bold":true,"italics":true\}/)
    expect(await docxXml(view)).toMatch(/<w:b\/>(?:(?!<\/w:r>).)*<w:i\/>(?:(?!<\/w:r>).)*Payments platform/)
  })

  it('draws the groups in the view\u2019s order in every format', async () => {
    const view = withProjects({ full_groups: [{ id: 'details' }, { id: 'heading' }, { id: 'content' }] })
    const out = await renderAll(populatedStore(), view)
    for (const [adapter, text] of Object.entries(out)) {
      const t = text.replace(/<style[\s\S]*?<\/style>/g, '')
      const details = t.indexOf('Acme')
      const heading = t.indexOf('Payments platform')
      expect(details, adapter).toBeGreaterThan(-1)
      expect(details, adapter).toBeLessThan(heading)
    }
  })

  it('sizes the content and the details by the view\u2019s steps in the PDF, Word and the preview', async () => {
    const view = withProjects({ full_groups: [{ id: 'heading' }, { id: 'details', size: -1 }, { id: 'content', size: 1 }] })
    const t = deriveTokens(withDefaults({}))
    const dd = await buildPdfDocDefinition(populatedStore(), view, 'en')
    expect(pdfNodesWith(dd.content, 'Rebuilt the settlement engine.')[0].fontSize).toBe(t.bodyFontSizePt + 1)
    expect(pdfNodesWith(dd.content, 'Acme')[0].fontSize).toBe(t.bodyFontSizePt - 1)
    const xml = await docxXml(view)
    expect(xml).toMatch(new RegExp(`<w:sz w:val="${(t.bodyFontSizePt + 1) * 2}"/>(?:(?!</w:r>).)*Rebuilt the settlement engine`))
    const html = buildViewHtml(populatedStore(), view, 'en')
    expect(html).toContain(`.ve-sec-projects .ve-lead, .ve-sec-projects .ve-desc, .ve-sec-projects .ve-points, .ve-sec-projects .ve-points-lead { font-size: ${t.bodyFontSizePt + 1}pt; }`)
    expect(html).toContain(`.ve-sec-projects .ve-meta:not(.ve-meta2):not(.ve-facts) { font-size: ${t.bodyFontSizePt - 1}pt; }`)
  })

  it('sizes the skill chips with their group in the PDF, Word and the preview', async () => {
    const t = deriveTokens(withDefaults({}))
    const chipSize = async (view: ResumeView) => {
      const dd = await buildPdfDocDefinition(populatedStore(), view, 'en')
      const pdf = Number(pdfNodesWith(dd.content, ' Kotlin ')[0].fontSize)
      const word = Number(/<w:sz w:val="(\d+)"\/>(?:(?!<\/w:r>).)*> Kotlin </.exec(await docxXml(view))![1]) / 2
      return { pdf, word }
    }
    // Content's small print sits a step under the group: the default is the meta size.
    expect(await chipSize(viewWith(true))).toEqual({ pdf: t.metaFontSizePt, word: t.metaFontSizePt })
    const bigger = withProjects({ full_groups: [{ id: 'heading' }, { id: 'details' }, { id: 'content', size: 1 }] })
    expect(await chipSize(bigger)).toEqual({ pdf: t.bodyFontSizePt, word: t.bodyFontSizePt })
    expect(buildViewHtml(populatedStore(), bigger, 'en'))
      .toContain(`.ve-sec-projects .ve-extra, .ve-sec-projects .ve-tag, .ve-sec-projects .ve-tags-inline, .ve-sec-projects .ve-facts { font-size: ${t.bodyFontSizePt}pt; }`)
  })

  it('prints content smaller than its heading by default, in the PDF as in the preview', async () => {
    const t = deriveTokens(withDefaults({}))
    const dd = await buildPdfDocDefinition(populatedStore(), viewWith(true), 'en')
    const heading = pdfNodesWith(dd.content, 'Payments platform').find((n) => Array.isArray(n.text))!
    const headingSize = Number((heading.text as Array<{ fontSize?: number }>)[0].fontSize)
    const body = Number(pdfNodesWith(dd.content, 'Rebuilt the settlement engine.')[0].fontSize)
    expect(body).toBeLessThan(headingSize)
    expect(body).toBe(t.bodyFontSizePt - 1)
  })

  it('sizes a summary\u2019s line one by the view\u2019s step in the PDF, Word and the preview', async () => {
    const view = withProjects({ summary_sizes: { line1: 1 } }, 'summary')
    const t = deriveTokens(withDefaults({}))
    const dd = await buildPdfDocDefinition(populatedStore(), view, 'en')
    expect(pdfNodesWith(dd.content, 'Payments platform')[0].fontSize).toBe(t.bodyFontSizePt + 1)
    const xml = await docxXml(view)
    expect(xml).toMatch(new RegExp(`<w:sz w:val="${(t.bodyFontSizePt + 1) * 2}"/>(?:(?!</w:r>).)*Payments platform`))
    expect(buildViewHtml(populatedStore(), view, 'en')).toContain(`.ve-sec-projects .ve-item-line { font-size: ${t.bodyFontSizePt + 1}pt; }`)
  })
})
