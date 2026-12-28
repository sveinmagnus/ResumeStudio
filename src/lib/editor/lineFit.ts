/**
 * PURE: how much text fits on ONE printed line, for the short-description
 * length hint in the editor.
 *
 * The budget is the app-wide master style: the default body font (Settings)
 * at the size a full item's Content group prints in, across the A4 content
 * width between the default page margins. That is the LARGEST a short
 * description prints at on a line of its own (a summary's is a step smaller),
 * so text that fits here fits in both. A view may pick another font, size or
 * margin; this is the line most exports start from, so the hint is a target,
 * never a limit.
 *
 * Width is measured when the caller can (a canvas in the browser) and
 * estimated from the font's category otherwise (jsdom, no canvas).
 */

import { DEFAULT_VIEW_STYLE, BODY_SCALE, PAGE_MARGIN_MAP, DEFAULT_GROUP_SIZE } from '../views/styleScales'
import { CATALOG_DEFAULT_FONTS, DEFAULT_BODY_FONT, fontById, resolveFontId, type FontCategory, type GlobalFonts } from '../views/fonts'
import { lookup } from '../../../shared/lookup'

const A4_WIDTH_PT = 595.28
const TWIPS_PER_PT = 20

/** Average glyph advance in em per category, for when nothing can be measured. */
const FALLBACK_EM: Record<FontCategory, number> = { sans: 0.5, serif: 0.47, mono: 0.6 }

/**
 * Mixed-case prose with spaces and punctuation, close to a real short
 * description, so its average advance stands in for a typical character.
 */
export const SAMPLE_TEXT = 'Led the migration of a national payments platform to the cloud, cutting release time by half.'

export interface LineBudget {
  /** CSS font-family stack, for measuring. */
  fontCss: string
  category: FontCategory
  sizePt: number
  /** Printable width of one line. */
  widthPt: number
}

/** Width of `text` in points at the budget's font and size, or null when it cannot be measured. */
export type MeasurePt = (text: string, budget: LineBudget) => number | null

export function defaultLineBudget(fonts: GlobalFonts = CATALOG_DEFAULT_FONTS): LineBudget {
  // The same lookups deriveTokens makes, without the renderers it brings.
  const font = fontById(resolveFontId(DEFAULT_VIEW_STYLE.body_font, fonts.body), DEFAULT_BODY_FONT)
  const m = lookup(PAGE_MARGIN_MAP, DEFAULT_VIEW_STYLE.page_margin, PAGE_MARGIN_MAP.normal).marginTwips
  return {
    fontCss: font.cssStack,
    category: font.category,
    sizePt: lookup(BODY_SCALE, DEFAULT_VIEW_STYLE.body_size, BODY_SCALE.normal).bodyPt + DEFAULT_GROUP_SIZE.content,
    widthPt: A4_WIDTH_PT - (m.left + m.right) / TWIPS_PER_PT,
  }
}

function widthOf(text: string, budget: LineBudget, measure?: MeasurePt): number {
  const measured = measure?.(text, budget)
  if (measured != null && Number.isFinite(measured) && measured >= 0) return measured
  return text.length * budget.sizePt * lookup(FALLBACK_EM, budget.category, FALLBACK_EM.sans)
}

export interface LineFit {
  chars: number
  /** Suggested character budget for one line (an estimate: glyphs differ in width). */
  maxChars: number
  /** Printed lines the text takes, at least 1. */
  lines: number
  /** The text runs past one line. */
  over: boolean
}

export function lineFit(text: string, budget: LineBudget, measure?: MeasurePt): LineFit {
  const clean = text.replace(/\s+/g, ' ').trim()
  const perChar = widthOf(SAMPLE_TEXT, budget, measure) / SAMPLE_TEXT.length
  const maxChars = perChar > 0 ? Math.max(1, Math.floor(budget.widthPt / perChar)) : 0
  const width = clean ? widthOf(clean, budget, measure) : 0
  const lines = Math.max(1, Math.ceil(width / budget.widthPt))
  return { chars: clean.length, maxChars, lines, over: width > budget.widthPt }
}
