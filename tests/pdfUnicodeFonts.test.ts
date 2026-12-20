/**
 * PDF text outside Windows-1252 under a standard-14 font (E1).
 *
 * Twelve of the fourteen catalog fonts map onto Times / Helvetica / Courier,
 * which pdfmake encodes as WinAnsi only — Polish, Russian and Ukrainian came
 * out as garbage under every one of them. Every such text node must reach the
 * embedded Roboto instead, the user's content and the export's own chrome
 * (month names) alike.
 */
import { describe, it, expect } from 'vitest'
import { buildPdfDocDefinition, buildCoverLetterPdfDef } from '../src/lib/export/pdfExporter'
import { fitsWinAnsi, withUnicodeFallback } from '../src/lib/export/pdfFontFallback'
import { FONT_CATALOG } from '../src/lib/views/fonts'
import { DEFAULT_VIEW_STYLE } from '../src/lib/views/viewStyle'
import { emptyStore, makeResume, makeProject, makeWork, makeView, makeCoverLetter } from './fixtures'
import type { ResumeStore, ResumeView } from '../shared/types'

const SAMPLES: Record<string, { customer: string; body: string }> = {
  pl: { customer: 'Zakład Łódź', body: 'Wdrożenie systemu płatności — zażółć gęślą jaźń.' },
  ru: { customer: 'Сбербанк', body: 'Разработка платёжной системы для банка.' },
  uk: { customer: 'Приватбанк', body: 'Розробка їхньої платіжної системи, ґанок, єдність.' },
}

/** Latin Extended + Cyrillic: what WinAnsi cannot encode in these three languages. */
const OUTSIDE = /[\u0100-\u024f\u0400-\u04ff]/

function store(locale: string): ResumeStore {
  const { customer, body } = SAMPLES[locale]
  const s = { ...emptyStore(), resume: makeResume({ full_name: locale === 'pl' ? 'Michał Żółkiewski' : 'Іван Петренко' }) }
  s.projects = [makeProject({
    id: 'p1', customer: { [locale]: customer }, description: { [locale]: `<p>${body}</p>` },
    start: { year: 2023, month: 2 }, end: { year: 2024, month: 11 },
  })]
  s.work_experiences = [makeWork({ id: 'w1', employer: { [locale]: customer }, start: { year: 2020, month: 7 }, end: null })]
  return s
}

const view = (font: string): ResumeView => makeView({
  style: { ...DEFAULT_VIEW_STYLE, heading_font: font, body_font: font },
  sections: [
    { key: 'projects', detail: 'full', sort_order: 0 },
    { key: 'work_experiences', detail: 'summary', sort_order: 1 },
  ],
}) as ResumeView

/** Every text leaf with the font it renders in, inheriting as pdfmake does. */
function leaves(v: unknown, font: string, out: Array<{ text: string; font: string }> = []): Array<{ text: string; font: string }> {
  if (typeof v === 'string') out.push({ text: v, font })
  else if (Array.isArray(v)) for (const x of v) leaves(x, font, out)
  else if (v && typeof v === 'object') {
    const n = v as Record<string, unknown>
    const f = typeof n.font === 'string' ? n.font : font
    for (const [k, x] of Object.entries(n)) {
      if (k === 'svg' || k === 'image' || typeof x === 'function') continue
      if (k === 'text' || Array.isArray(x) || (x && typeof x === 'object')) leaves(x, f, out)
    }
  }
  return out
}

const STANDARD = new Set(['Times', 'Helvetica', 'Courier'])

describe('PDF text a standard-14 font cannot encode falls back to Roboto (E1)', () => {
  for (const locale of Object.keys(SAMPLES)) {
    it(`${locale}: no Latin-Extended or Cyrillic text is left on a standard font, under any catalog font`, async () => {
      for (const f of FONT_CATALOG) {
        const def = await buildPdfDocDefinition(store(locale), view(f.id), locale)
        const root = (def.defaultStyle as { font: string }).font
        const all = leaves(def.content, root)
        expect(all.some((l) => OUTSIDE.test(l.text)), `${f.id}: the sample reached the PDF`).toBe(true)
        const broken = all.filter((l) => STANDARD.has(l.font) && OUTSIDE.test(l.text))
        expect(broken, `${f.id} (${locale})`).toEqual([])
      }
    })
  }

  it('keeps the chosen font on every node it can draw (the fallback is per node)', async () => {
    const def = await buildPdfDocDefinition(store('pl'), view('arial'), 'pl')
    const all = leaves(def.content, 'Helvetica').filter((l) => l.text.trim())
    const drawable = all.filter((l) => fitsWinAnsi(l.text))
    expect(drawable.length).toBeGreaterThan(0)
    expect(drawable.filter((l) => l.font !== 'Helvetica')).toEqual([])
  })

  it('applies to the cover letter too', () => {
    const s = store('ru')
    s.views = [view('times')]
    const def = buildCoverLetterPdfDef(s, makeCoverLetter({ view_id: s.views[0].id, body: { ru: 'Здравствуйте, коллеги.' } }), 'ru')
    const broken = leaves(def.content, 'Times').filter((l) => STANDARD.has(l.font) && OUTSIDE.test(l.text))
    expect(broken).toEqual([])
  })

  it('the real pdfmake embeds Roboto exactly when the text needs it', async () => {
    const pdfMake = (await import('pdfmake/build/pdfmake')).default
    for (const m of await Promise.all([
      import('pdfmake/build/fonts/Roboto'), import('pdfmake/build/standard-fonts/Helvetica'),
    ])) {
      const c = m as unknown as { default?: unknown }
      pdfMake.addFontContainer((c.default ?? c) as never)
    }
    const bytes = async (def: Record<string, unknown>) =>
      Buffer.from(await (await pdfMake.createPdf(def as never).getBlob()).arrayBuffer()).toString('latin1')
    const latin = await bytes(withUnicodeFallback({ defaultStyle: { font: 'Helvetica' }, content: ['Plain café text'] }))
    const polish = await bytes(withUnicodeFallback({ defaultStyle: { font: 'Helvetica' }, content: ['Plain text', 'Zażółć gęślą jaźń'] }))
    expect(latin).not.toMatch(/Roboto/)
    expect(polish).toMatch(/Roboto/)
    expect(polish).toMatch(/Helvetica/)
  }, 60000)
})

describe('fitsWinAnsi', () => {
  it('accepts Windows-1252, including its 0x80–0x9F punctuation', () => {
    expect(fitsWinAnsi('Café – “quoted” • €5 … Œuvre žluť? no: ž is in, ť is not')).toBe(false)
    expect(fitsWinAnsi('Café – “quoted” • €5 … Œuvre Šž ™')).toBe(true)
    expect(fitsWinAnsi('Łódź')).toBe(false)
    expect(fitsWinAnsi('Привет')).toBe(false)
    expect(fitsWinAnsi('■')).toBe(false)
  })
})
