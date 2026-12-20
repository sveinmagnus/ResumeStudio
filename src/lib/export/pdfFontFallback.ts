/**
 * PDF text outside Windows-1252 falls back to the embedded Roboto.
 *
 * Every catalog font but the two brand ones maps onto a PDF standard-14 font
 * (lib/views/fonts.ts → `pdfFont`), and pdfmake encodes standard-14 text in
 * WinAnsi only: a character outside that set is written as a code the font
 * does not have, so Polish (ł, ą, ę), Russian and Ukrainian came out as
 * garbage under Arial, Georgia, Courier and the rest — three of the fifteen
 * offered locales, including the export's own Polish month names. Roboto is
 * already embedded (it is the brand fonts' PDF stand-in) and covers Latin
 * Extended and Cyrillic, so a text node that needs it takes it, and only that
 * node: the rest of the document keeps the font the view chose. No font
 * binary is added (fonts.ts records why).
 *
 * Pure: takes and returns a pdfmake doc definition, never loads pdfmake.
 */

/** The fonts pdfmake encodes as WinAnsi (registered in pdfExporter's loader). */
const STANDARD_FONTS = new Set(['Times', 'Helvetica', 'Courier'])

/** The embedded Unicode font every standard-font node falls back to. */
export const UNICODE_PDF_FONT = 'Roboto'

/** The characters Windows-1252 places in 0x80–0x9F (pdfmake's WIN_ANSI_MAP keys). */
const WIN_ANSI_HIGH = new Set([
  0x0152, 0x0153, 0x0160, 0x0161, 0x0178, 0x017d, 0x017e, 0x0192, 0x02c6, 0x02dc,
  0x2013, 0x2014, 0x2018, 0x2019, 0x201a, 0x201c, 0x201d, 0x201e, 0x2020, 0x2021,
  0x2022, 0x2026, 0x2030, 0x2039, 0x203a, 0x20ac, 0x2122,
])

/** Whether a standard-14 font can draw every character of `s`. */
export function fitsWinAnsi(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c < 0x80 || (c >= 0xa0 && c <= 0xff) || WIN_ANSI_HIGH.has(c)) continue
    return false
  }
  return true
}

type Node = Record<string, unknown>

function isNode(v: unknown): v is Node {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** A bare string in a content or inline array, as a node in the fallback font when it needs one. */
function fixString(s: string, font: string): unknown {
  return STANDARD_FONTS.has(font) && !fitsWinAnsi(s) ? { text: s, font: UNICODE_PDF_FONT } : s
}

function fixArray(arr: unknown[], font: string): unknown[] {
  return arr.map((v) => (typeof v === 'string' ? fixString(v, font) : walk(v, font)))
}

function walk(v: unknown, inherited: string): unknown {
  if (Array.isArray(v)) return fixArray(v, inherited)
  if (!isNode(v)) return v
  const font = typeof v.font === 'string' ? v.font : inherited
  const out: Node = {}
  for (const [k, x] of Object.entries(v)) {
    if (k === 'text' && typeof x === 'string') out[k] = x
    else if (k === 'svg' || k === 'image' || typeof x === 'function') out[k] = x
    else out[k] = Array.isArray(x) || isNode(x) ? walk(x, font) : x
  }
  if (typeof v.text === 'string' && STANDARD_FONTS.has(font) && !fitsWinAnsi(v.text)) out.font = UNICODE_PDF_FONT
  return out
}

/**
 * The doc definition with every text node a standard-14 font cannot encode set
 * in Roboto. The root font is `defaultStyle.font`; a node's own `font` wins for
 * it and everything inside it, as in pdfmake.
 */
export function withUnicodeFallback<T extends Record<string, unknown>>(def: T): T {
  const root = isNode(def.defaultStyle) && typeof def.defaultStyle.font === 'string' ? def.defaultStyle.font : UNICODE_PDF_FONT
  return { ...def, content: walk(def.content, root) }
}
