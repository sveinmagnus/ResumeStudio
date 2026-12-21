/**
 * Style derivation for Resume Views.
 *
 * The editor stores high-level choices (density, body size, accent, etc.) on
 * a ViewStyle. The HTML and DOCX renderers need concrete values (pt sizes,
 * twip spacing, hex colors) — this module is the single place that maps the
 * choices to those concrete values.
 *
 * Per-section overrides are resolved here too: `resolveSectionStyle(view,
 * section)` returns a fully-populated style for that one section. The
 * renderers only consume resolved styles.
 *
 * Pure module — no React, no DOM. Used by both viewFilter (HTML/PDF) and
 * exporter (DOCX).
 */

import { resolveDuration, type DurationStyle } from './duration'
import { TEAM_FORMAT_PRESETS, ONGOING_PRESETS, LINK_LEAD_PRESETS } from '../export/exportStrings'
import type {
  ViewStyle, SectionStyle, Density, BodySize, PageMargin, TagStyle, DividerStyle,
  SummaryLayout, SummarySlot, FullLayout, DateFormat, LocalizedString, BulletStyle,
  SectionNotePosition, SectionNoteAlign, SectionNoteSpace, SizeStep,
} from '../../../shared/types'
import {
  fontById, resolveFontId, CATALOG_DEFAULT_FONTS,
  DEFAULT_HEADING_FONT, DEFAULT_BODY_FONT,
  type GlobalFonts, type PdfBaseFont,
} from './fonts'
import { PARA_GAP_LINES, paraGapEm } from '../core/richText'
import { normalizeExtras, NO_EXTRAS } from './sectionExtras'
import { lookup } from '../../../shared/lookup'
import { resolveParts, normalizeSizeStep, type PartLayout } from './itemParts'
import { DEFAULT_HEADING_SEPARATOR } from './itemLayout'

// ─── Defaults ───────────────────────────────────────────────────────────────

/**
 * Cartavio brand defaults — what every view inherits unless the user changed
 * something. Match the original hardcoded styling so a fresh view looks
 * identical to the pre-styling-options output.
 */
export const DEFAULT_VIEW_STYLE: ViewStyle = {
  density: 'normal',
  body_size: 'normal',
  // Fonts inherit the app-wide default (which defaults to the brand fonts), so
  // changing the global default in Settings flows through to views that didn't
  // pick their own. `withResolvedFonts` maps 'inherit' → the concrete id.
  heading_font: 'inherit',
  body_font: 'inherit',
  accent_color: '#002E6E',
  page_margin: 'normal',
  tag_style: 'chips',
  item_divider: true,
  divider_style: 'line',
  item_bullets: false,
  bullet_style: 'disc',
}

/**
 * Merge a possibly-undefined ViewStyle with defaults. Used at the boundary
 * (e.g. loading legacy data, defensive renderers) so the rest of the code
 * sees a populated style.
 */
export function withDefaults(style: Partial<ViewStyle> | undefined): ViewStyle {
  return { ...DEFAULT_VIEW_STYLE, ...(style ?? {}) }
}

/**
 * Validate an accent color down to a safe 6-hex-digit string (no leading '#').
 * Accepts '#rgb' / '#rrggbb' (with or without '#'); anything else falls back
 * to the Cartavio navy default.
 *
 * SECURITY: `accent_color` flows verbatim into the `<style>` block of the
 * exported / previewed document (see lib/export/viewHtml.buildViewHtml). The editor UI
 * constrains it to a hex value, but a crafted backup / snapshot import does
 * not — an unvalidated value such as `</style><img src=x onerror=…>` would
 * break out of the `<style>` element. Validating at this single render-boundary
 * chokepoint neutralises that for every interpolation site (HTML + DOCX).
 */
export function sanitizeHexColor(input: string | null | undefined, fallback = '002E6E'): string {
  const raw = (input ?? '').trim().replace(/^#/, '')
  if (/^[0-9a-fA-F]{6}$/.test(raw)) return raw.toUpperCase()
  if (/^[0-9a-fA-F]{3}$/.test(raw)) return raw.split('').map((c) => c + c).join('').toUpperCase()
  return fallback
}

// ─── Concrete style tokens ──────────────────────────────────────────────────

/**
 * The values the renderers actually consume. The mapping from the user's
 * high-level ViewStyle to these tokens lives in `deriveTokens` below.
 */
export interface StyleTokens {
  // Typography (HTML uses pt strings; DOCX uses half-points (number) so we
  // expose both so each path picks the form it wants).
  bodyFontSizePt: number
  /** Dates and meta lines — usually `bodyFontSizePt - 1`. */
  smallFontSizePt: number
  /** `bodyFontSizePt - 2`, for `ve-meta` and tag chips. */
  metaFontSizePt: number
  /** The resume name. */
  h1Pt: number
  /** Section heading. */
  h2Pt: number
  /** Item heading. */
  h3Pt: number
  /** Ranges 1.35 – 1.6. */
  lineHeight: number
  // Resolved font catalog ids (for further per-element resolution).
  headingFontId: string
  bodyFontId: string
  // CSS family strings (HTML path)
  headingFontCss: string
  bodyFontCss: string
  // DOCX font names (the docx package expects bare names)
  headingFontDocx: string
  bodyFontDocx: string
  // pdfmake base fonts (standard-14, no embedding)
  headingPdfFont: PdfBaseFont
  bodyPdfFont: PdfBaseFont
  // Spacing
  /** Vertical gap between top-level items in the section (CSS px, DOCX twips). */
  itemGapPx: number
  itemGapTwips: number
  /**
   * Gap between PARAGRAPHS inside one item's body — `PARA_GAP_LINES` of a line
   * box, so paragraphs sit one-and-a-half lines apart in every target. `Em` is
   * for CSS (scales with whatever font size the element uses), `Pt` for pdfmake
   * and `Twips` for DOCX (both fixed to the body size the renderers set).
   */
  paraGapEm: number
  paraGapPt: number
  paraGapTwips: number
  /** Bottom margin under section headings. */
  sectionHeadingAfterPx: number
  sectionHeadingAfterTwips: number
  /** Page padding (HTML body padding / DOCX margins), e.g. "32px 48px". */
  pagePadCss: string
  pageMarginTwips: { top: number; bottom: number; left: number; right: number }
  // Colors
  /** 'RRGGBB' with no '#' — the DOCX form, used for underlines/icons/dividers. */
  accentHex: string
  /** '#RRGGBB' — the HTML form. */
  accentCss: string
  /** Heading TEXT colour; falls back to the accent. */
  headingHex: string
  headingCss: string
  // Tag rendering
  tagStyle: TagStyle
}

const DENSITY_SCALE: Record<Density, { lineHeight: number; itemGapPx: number; itemGapTwips: number; sectionGapPx: number; sectionGapTwips: number }> = {
  compact:  { lineHeight: 1.35, itemGapPx:  9, itemGapTwips:  90, sectionGapPx:  6, sectionGapTwips:  80 },
  normal:   { lineHeight: 1.55, itemGapPx: 14, itemGapTwips: 140, sectionGapPx: 10, sectionGapTwips: 120 },
  spacious: { lineHeight: 1.75, itemGapPx: 20, itemGapTwips: 200, sectionGapPx: 16, sectionGapTwips: 180 },
}

/**
 * How far the spill fit (lib/views/pageBreaks.ts) may tighten a section: each step
 * takes a little off the line height and the gaps. Three steps from Normal
 * land close to Compact, which is as tight as a CV still reads comfortably.
 */
export const MAX_FIT_STEP = 3

/** A section's spacing tightened by `step` fit steps (0 = unchanged). */
function tightened(d: typeof DENSITY_SCALE.normal, step: unknown): typeof DENSITY_SCALE.normal {
  // The step arrives on a style object, so it is read as untrusted.
  const k = typeof step === 'number' && Number.isInteger(step) ? Math.min(MAX_FIT_STEP, Math.max(0, step)) : 0
  if (!k) return d
  const gap = (v: number) => Math.round(v * (1 - 0.12 * k))
  return {
    lineHeight: Math.round(Math.max(1.2, d.lineHeight - 0.05 * k) * 100) / 100,
    itemGapPx: gap(d.itemGapPx),
    itemGapTwips: gap(d.itemGapTwips),
    sectionGapPx: gap(d.sectionGapPx),
    sectionGapTwips: gap(d.sectionGapTwips),
  }
}

const BODY_SCALE: Record<BodySize, { bodyPt: number; h1Pt: number; h2Pt: number; h3Pt: number }> = {
  small:  { bodyPt:  9, h1Pt: 24, h2Pt: 13, h3Pt: 10 },
  normal: { bodyPt: 11, h1Pt: 30, h2Pt: 15, h3Pt: 11 },
  large:  { bodyPt: 12, h1Pt: 34, h2Pt: 17, h3Pt: 12 },
}

const PAGE_MARGIN_MAP: Record<PageMargin, {
  cssPadding: string
  // twips for DOCX (1 inch = 1440 twips)
  marginTwips: { top: number; bottom: number; left: number; right: number }
}> = {
  // Vertical / horizontal in inches: 0.5/0.6, 0.75/0.85, 1/1.1.
  tight:    { cssPadding: '20px 36px', marginTwips: { top:  720, bottom:  720, left:  864, right:  864 } },
  normal:   { cssPadding: '32px 48px', marginTwips: { top: 1080, bottom: 1080, left: 1224, right: 1224 } },
  generous: { cssPadding: '48px 72px', marginTwips: { top: 1440, bottom: 1440, left: 1584, right: 1584 } },
}

/**
 * Resolve a header text-style font choice (a font id or the sentinel `'body'`)
 * to a CSS family string. `'body'` uses the view's body font. Used by the
 * configurable view header (name / title).
 */
export function resolveFontCss(font: string, bodyFontId: string): string {
  return fontById(font === 'body' ? bodyFontId : font).cssStack
}

/** DOCX equivalent of resolveFontCss — returns the bare font name docx expects. */
export function resolveFontDocx(font: string, bodyFontId: string): string {
  return fontById(font === 'body' ? bodyFontId : font).docxName
}

/** pdfmake equivalent — the standard-14 base font the choice renders as. */
export function resolveFontPdf(font: string, bodyFontId: string): PdfBaseFont {
  return fontById(font === 'body' ? bodyFontId : font).pdfFont
}

/**
 * Replace the `'inherit'` sentinel on a view style's fonts with the app-wide
 * defaults, so the pure renderers only ever see a concrete font id. Called at
 * the top of each export path with the caller's global-default fonts.
 */
export function withResolvedFonts(style: ViewStyle, globals: GlobalFonts = CATALOG_DEFAULT_FONTS): ViewStyle {
  return {
    ...style,
    heading_font: resolveFontId(style.heading_font, globals.heading),
    body_font: resolveFontId(style.body_font, globals.body),
  }
}

/**
 * Resolve a ViewStyle (or section override merged with view) to the concrete
 * tokens that renderers consume. Pure — same input gives the same tokens.
 */
export function deriveTokens(style: ViewStyle & { fit_step?: number }): StyleTokens {
  // `?? default` on every map lookup: a crafted import (or stale data) can carry
  // an out-of-enum value that would otherwise index to undefined and throw when
  // a property is read. Renderers must never crash on untrusted view config.
  const density = tightened(lookup(DENSITY_SCALE, style.density, DENSITY_SCALE.normal), style.fit_step)
  const sizes = lookup(BODY_SCALE, style.body_size, BODY_SCALE.normal)
  const headingFont = fontById(style.heading_font, DEFAULT_HEADING_FONT)
  const bodyFont = fontById(style.body_font, DEFAULT_BODY_FONT)
  const pageMargin = lookup(PAGE_MARGIN_MAP, style.page_margin, PAGE_MARGIN_MAP.normal)
  const accentHex = sanitizeHexColor(style.accent_color)
  // Heading text colour falls back to the accent when unset (back-compat).
  const headingHex = sanitizeHexColor(style.heading_color ?? style.accent_color, accentHex)
  const paraGapPt = Math.round(PARA_GAP_LINES * density.lineHeight * sizes.bodyPt * 10) / 10
  return {
    bodyFontSizePt: sizes.bodyPt,
    smallFontSizePt: Math.max(7, sizes.bodyPt - 1),
    metaFontSizePt: Math.max(7, sizes.bodyPt - 2),
    h1Pt: sizes.h1Pt,
    h2Pt: sizes.h2Pt,
    h3Pt: sizes.h3Pt,
    lineHeight: density.lineHeight,
    headingFontId: headingFont.id,
    bodyFontId: bodyFont.id,
    headingFontCss: headingFont.cssStack,
    bodyFontCss: bodyFont.cssStack,
    headingFontDocx: headingFont.docxName,
    bodyFontDocx: bodyFont.docxName,
    headingPdfFont: headingFont.pdfFont,
    bodyPdfFont: bodyFont.pdfFont,
    itemGapPx: density.itemGapPx,
    itemGapTwips: density.itemGapTwips,
    paraGapEm: paraGapEm(density.lineHeight),
    paraGapPt: paraGapPt,
    paraGapTwips: Math.round(paraGapPt * 20),
    sectionHeadingAfterPx: density.sectionGapPx,
    sectionHeadingAfterTwips: density.sectionGapTwips,
    pagePadCss: pageMargin.cssPadding,
    pageMarginTwips: pageMargin.marginTwips,
    accentHex,
    accentCss: `#${accentHex}`,
    headingHex,
    headingCss: `#${headingHex}`,
    tagStyle: style.tag_style,
  }
}

/**
 * Resolve a per-section style by merging the section override into the view
 * default. Result is a fully populated ViewStyle plus the section-only flags
 * (hide_heading, hide_dates, item_divider).
 */
export interface ResolvedSectionStyle extends ViewStyle {
  hide_heading: boolean
  hide_dates: boolean
  item_divider: boolean
  divider_style: DividerStyle
  /** Draw a bullet before each item heading (resolved: section → view → false). */
  item_bullets: boolean
  /** The bullet glyph (resolved: section → view → 'disc'). */
  bullet_style: BulletStyle
  /** Custom heading text (localized), or undefined to use the section label. */
  heading_text?: LocalizedString
  /** The section note (localized), or undefined for none. Read through `sectionNote`. */
  note_text?: LocalizedString
  /** Where the note sits (normalised: section → 'below'). */
  note_position: SectionNotePosition
  note_bold: boolean
  note_italic: boolean
  note_align: SectionNoteAlign
  note_space: SectionNoteSpace
  /** The link line's lead-in setting (normalised; undefined = none). Read through `linkLeadText`. */
  link_lead?: string
  link_bold: boolean
  link_italic: boolean
  /** A summary's two lines, in size steps from the body size (section → view → -1 / -2). */
  summary_sizes: { line1: SizeStep; line2: SizeStep }
  /** Summary-line slot order (resolved: section → view → 'date-title-org'). */
  summary_layout: SummaryLayout
  /** Full-item title/meta layout (resolved + legacy-normalised: section → view → 'title-org-date'). */
  date_position: FullLayout
  /** Lay summary items out in aligned columns (resolved: section → view → false). */
  tabulate: boolean
  /** Side-by-side columns for plain summary items, 1–3 (resolved: section → view → 1). */
  summary_columns: number
  /** Date format (resolved: section → view → 'month-year'). */
  date_format: DateFormat
  /** Plain-summary short-description placement (resolved: section → 'below'; 'off' hides it). */
  short_desc_line: 'inline' | 'below' | 'off'
  /** Summary slots drawn bold (resolved: section → title only). */
  bold_slots: ReadonlySet<SummarySlot>
  /** Summary slots left out of the line (resolved: section → none). */
  hidden_slots: ReadonlySet<SummarySlot>
  /** Joiner between a project's roles (sanitised; '{and}' = localized list). */
  role_separator: string
  /** Joiner between heading parts (resolved: section → view → ' • '; sanitised). */
  heading_separator: string
  /** The section's item parts in full mode (lib/views/itemParts), or null for a
   *  section without parts (the skill matrix). */
  full_parts: PartLayout | null
  /** The section's item parts in summary / tabulated mode. */
  summary_parts: PartLayout | null
  /** Show the section icon before its heading (resolved: section → view → false). */
  show_icon: boolean
  /** Start the section on a new page (resolved: section → false). */
  page_break_before: boolean
  /** Tighten the sections before a break to absorb a short spill (resolved: section → true). */
  spill_fit: boolean
  /** Spill-fit steps applied to this section at render time (0 = none); never stored. */
  fit_step: number
  /** Team-size wording (normalised; undefined = "Team of 5"). */
  team_format?: string
  /** Ongoing-end wording (normalised: section → view; undefined = "Present"). */
  ongoing_label?: string
  /** Duration after dates (lib/views/duration; section → view; undefined = none). */
  duration?: DurationStyle
  /** Profile tag-line toggle (see SectionStyle.kq_show_tagline). The deprecated
   *  kq_show_label / kq_show_short / kq_show_long stay on SectionStyle for parse
   *  tolerance but are never resolved — label is gone (the tag line is the
   *  profile's identity now) and short/long are owned by the section MODE. */
  kq_show_tagline?: boolean
  /** Optional content groups enabled for this section, already normalised
   *  against the keys the section declares. Empty = core facts only. */
  extras: ReadonlySet<string>
}

const SHORT_DESC_LINES = new Set<string>(['inline', 'below', 'off'])

/** A stored short-description placement, or 'below' for anything unknown. */
const NOTE_POSITIONS: ReadonlySet<string> = new Set<SectionNotePosition>(['below', 'beside', 'after'])

/** A stored note position, or 'below' for anything unknown. */
export function normalizeNotePosition(v: unknown): SectionNotePosition {
  return typeof v === 'string' && NOTE_POSITIONS.has(v) ? v as SectionNotePosition : 'below'
}

const NOTE_ALIGNS: ReadonlySet<string> = new Set<SectionNoteAlign>(['left', 'center', 'right'])
export function normalizeNoteAlign(v: unknown): SectionNoteAlign {
  return typeof v === 'string' && NOTE_ALIGNS.has(v) ? v as SectionNoteAlign : 'left'
}

const NOTE_SPACES: ReadonlySet<string> = new Set<SectionNoteSpace>(['tight', 'normal', 'loose'])
export function normalizeNoteSpace(v: unknown): SectionNoteSpace {
  return typeof v === 'string' && NOTE_SPACES.has(v) ? v as SectionNoteSpace : 'normal'
}

/** The note's gap as a share of the section's item gap. */
export const NOTE_SPACE_SCALE: Record<SectionNoteSpace, number> = { tight: 0.5, normal: 1, loose: 1.75 }

/** A stored link lead-in made safe, as `normalizeTeamFormat`. */
export function normalizeLinkLead(v: unknown): string | undefined {
  return normalizeWording(v, LINK_LEAD_PRESETS, 40)
}

export function normalizeShortDescLine(v: unknown): 'inline' | 'below' | 'off' {
  return typeof v === 'string' && SHORT_DESC_LINES.has(v) ? v as 'inline' | 'below' | 'off' : 'below'
}

/** A stored summary column count: an integer 1–3, or 1 for anything else. */
export function normalizeSummaryColumns(v: unknown): number {
  return v === 2 || v === 3 ? v : 1
}

const SUMMARY_SLOTS: readonly SummarySlot[] = ['title', 'role', 'org', 'date']
const TITLE_ONLY: ReadonlySet<SummarySlot> = new Set<SummarySlot>(['title'])
const NO_SLOTS: ReadonlySet<SummarySlot> = new Set<SummarySlot>()

/**
 * The summary slots to set in bold. Absent (or not an array) → the title only;
 * an array keeps just the three known slot names, so an empty array — or one
 * holding nothing valid — means nothing bold.
 */
export function normalizeBoldSlots(v: unknown): ReadonlySet<SummarySlot> {
  if (!Array.isArray(v)) return TITLE_ONLY
  return new Set(SUMMARY_SLOTS.filter((k) => v.includes(k)))
}

/** The summary slots to leave out: only known slot names; absent → none. */
export function normalizeHiddenSlots(v: unknown): ReadonlySet<SummarySlot> {
  if (!Array.isArray(v)) return NO_SLOTS
  return new Set(SUMMARY_SLOTS.filter((k) => v.includes(k)))
}

/**
 * A stored team-size wording made safe: a known preset token, or the user's
 * own text with control characters removed and its length capped; undefined
 * (the default wording) for anything else.
 */
export function normalizeTeamFormat(v: unknown): string | undefined {
  return normalizeWording(v, TEAM_FORMAT_PRESETS, 40)
}

/** A stored ongoing-end wording made safe, as `normalizeTeamFormat`. */
export function normalizeOngoingLabel(v: unknown): string | undefined {
  return normalizeWording(v, ONGOING_PRESETS, 24)
}

/** `v` without control characters (C0, DEL, C1), capped at `max` UTF-16 units. */
function printable(v: string, max: number): string {
  return Array.from(v).filter((ch) => {
    const c = ch.charCodeAt(0)
    return c >= 0x20 && c !== 0x7f && !(c >= 0x80 && c < 0xa0)
  }).join('').slice(0, max)
}

function normalizeWording(v: unknown, presets: readonly string[], max: number): string | undefined {
  if (typeof v !== 'string') return undefined
  if (presets.includes(v)) return v
  const clean = printable(v, max).trim()
  return clean || undefined
}

/** The sentinel meaning "a natural list in the export locale". */
export const ROLE_SEPARATOR_AND = '{and}'
const DEFAULT_ROLE_SEPARATOR = ', '
const ROLE_SEPARATOR_MAX = 12

/**
 * A stored role separator, made safe to print: control characters (a newline
 * would break a summary line in every format) are dropped and the length is
 * capped, since this is literal text between every pair of roles. Empty after
 * that → the default comma.
 */
export function normalizeRoleSeparator(v: unknown): string {
  if (typeof v !== 'string') return DEFAULT_ROLE_SEPARATOR
  if (v === ROLE_SEPARATOR_AND) return v
  const clean = printable(v, ROLE_SEPARATOR_MAX)
  return clean.trim() ? clean : DEFAULT_ROLE_SEPARATOR
}

/**
 * A stored heading separator, made safe to print — the same rule as the role
 * separator (no control characters, capped), since it is literal text between
 * every pair of heading parts. Empty after that → the bullet default.
 */
export function normalizeHeadingSeparator(v: unknown): string {
  if (typeof v !== 'string') return DEFAULT_HEADING_SEPARATOR
  const clean = printable(v, ROLE_SEPARATOR_MAX)
  return clean.trim() ? clean : DEFAULT_HEADING_SEPARATOR
}

/** The default full-item layout when nothing is set (title first, org then date). */
export const DEFAULT_FULL_LAYOUT: FullLayout = 'title-org-date'
/** The default summary-line slot order when nothing is set. */
export const DEFAULT_SUMMARY_LAYOUT: SummaryLayout = 'date-title-org'

const FULL_LAYOUTS = new Set<string>(['title-org-date', 'title-date-org', 'lead-org-date', 'lead-date-org'])

/**
 * Coerce a stored full-item layout to a valid {@link FullLayout}, mapping the
 * legacy `'default'`/`'leading'` values (and anything unknown) forward. The
 * render boundary calls this so old saved views keep working.
 */
export function normalizeFullLayout(v: string | null | undefined): FullLayout {
  if (v && FULL_LAYOUTS.has(v)) return v as FullLayout
  if (v === 'leading') return 'lead-org-date'
  // Catches the legacy 'default' as well as unknown/undefined.
  return DEFAULT_FULL_LAYOUT
}

/**
 * The profile block's older tag-line setting, which seeds the default of its
 * Title part. Everything else a profile block prints — its description and its
 * key points, in either detail — is decided by the part lists. The
 * introduction is never printed here: it is the view's, which opens the
 * document (`viewIntroParagraphs`).
 *
 * The tag line doubles as the resume title, so it is HIDDEN in the profile body
 * by default (`kq_show_tagline` absent/false).
 *
 * The deprecated `kq_show_label`/`kq_show_short`/`kq_show_long` style fields
 * stay on the type so pre-existing serialized views still parse; they're
 * simply ignored.
 */
export function kqVisibility(r: ResolvedSectionStyle): { tagline: boolean } {
  return { tagline: r.kq_show_tagline ?? false }
}

/**
 * The chip fill behind a skill tag, flattened onto white.
 *
 * The preview draws `accent` at 8% alpha; the PDF and the Word file have no
 * alpha behind a run, so they take the composited colour. One number, so a
 * chip is the same shade in all three rather than a preview-only affordance.
 */
export const TAG_CHIP_ALPHA = 0x14 / 255

export function tagChipHex(accentHex: string): string {
  return flattenOnWhite(accentHex, TAG_CHIP_ALPHA)
}

// ─── Item dividers ───────────────────────────────────────────────

/** The rule a divider draws, in terms every target can express. */
export type DividerKind = 'none' | 'solid' | 'dashed' | 'dotted' | 'double'

export interface DividerSpec {
  kind: DividerKind
  /** Rule thickness in points. */
  weightPt: number
  /** Rule width in points, or null to span the content column. */
  widthPt: number | null
  /** CSS colour, alpha included — what the preview draws. */
  colorCss: string
  /** The same colour flattened onto white, 'RRGGBB' with no '#'. PDF and Word
   *  have no alpha channel on a rule, so they take the composited result. */
  colorHex: string
}

/** Alpha each divider style draws its rule at, over the page. */
const DIVIDER_ALPHA: Record<DividerStyle, number> = {
  line: 0x1a / 255, thick: 0x1a / 255, dashed: 0x40 / 255,
  dotted: 0x55 / 255, double: 0x40 / 255, short: 0x55 / 255, space: 0,
}

const DIVIDER_KIND: Record<DividerStyle, DividerKind> = {
  line: 'solid', thick: 'solid', dashed: 'dashed',
  dotted: 'dotted', double: 'double', short: 'solid', space: 'none',
}

const DIVIDER_WEIGHT: Record<DividerStyle, number> = {
  line: 1, thick: 2, dashed: 1, dotted: 1, double: 3, short: 1, space: 0,
}

/** The short rule's fixed width, in points. */
const SHORT_RULE_PT = 48

/** Composite `hex` at `alpha` over white — the opaque twin of an rgba() rule. */
export function flattenOnWhite(hex: string, alpha: number): string {
  const ch = (i: number): string => {
    const v = parseInt(hex.slice(i, i + 2), 16)
    const mixed = Math.round(v * alpha + 255 * (1 - alpha))
    return Math.max(0, Math.min(255, mixed)).toString(16).padStart(2, '0').toUpperCase()
  }
  return `${ch(0)}${ch(2)}${ch(4)}`
}

/**
 * The between-items rule a resolved section style draws.
 *
 * One description, four targets: the preview builds CSS from it, the PDF a
 * table hairline, the Word file a paragraph border. Each is a rendering of this
 * spec, never its own opinion — a target that reads `divider_style` directly is
 * how eight choices come to move the preview and nothing else.
 */
export function dividerSpec(
  r: { item_divider: boolean; divider_style: DividerStyle }, accentHex: string,
): DividerSpec {
  // `lookup`, not `MAP[style]`: `divider_style` comes from stored view JSON, and
  // an inherited key reads a FUNCTION back out of each of these maps — which a
  // `??` would pass through, to be stringified into the `<style>` block below.
  const kind = r.item_divider ? lookup(DIVIDER_KIND, r.divider_style, 'solid') : 'none'
  const alpha = lookup(DIVIDER_ALPHA, r.divider_style, DIVIDER_ALPHA.line)
  const alphaHex = Math.round(alpha * 255).toString(16).padStart(2, '0')
  return {
    kind,
    weightPt: kind === 'none' ? 0 : lookup(DIVIDER_WEIGHT, r.divider_style, DIVIDER_WEIGHT.line),
    widthPt: r.divider_style === 'short' ? SHORT_RULE_PT : null,
    colorCss: `#${accentHex}${alphaHex}`,
    colorHex: flattenOnWhite(accentHex, alpha),
  }
}

/**
 * The concrete character for each bullet style. One source so HTML, PDF, DOCX
 * and ATS-text all draw the same glyph. Each must exist in the embedded Roboto:
 * the square is U+25A0, because the smaller U+25AA is in neither Roboto nor
 * WinAnsi and printed nothing in any PDF. It is outside WinAnsi, so under a
 * standard-14 font the PDF draws it in Roboto (lib/export/pdfFontFallback).
 */
const BULLET_GLYPHS: Record<BulletStyle, string> = {
  disc: '•',
  dash: '–',
  arrow: '›',
  square: '■',
}

/** The glyph a resolved section style draws before each item heading. */
export function bulletGlyph(r: { item_bullets: boolean; bullet_style: BulletStyle }): string {
  return lookup(BULLET_GLYPHS, r.bullet_style, BULLET_GLYPHS.disc)
}

/**
 * The heading text a section should render: the custom localized override when
 * set, else the canonical section label. All render paths (HTML/PDF, DOCX,
 * text) go through this so a view's custom heading is applied consistently.
 */
export function sectionHeadingText(
  resolved: ResolvedSectionStyle,
  fallbackLabel: string,
  locale: string,
): string {
  return resolveLocalized(resolved.heading_text, locale) || fallbackLabel
}

/** The smallest size a step may reach, the same floor deriveTokens gives the meta size. */
const MIN_STEP_PT = 7

/**
 * A text size from a step: the body size plus one point per step, or the item
 * heading size for a heading. Every adapter sizes a group or a summary line
 * through this, so the preview, the PDF and Word agree.
 */
export function stepPt(tokens: Pick<StyleTokens, 'bodyFontSizePt' | 'h3Pt'>, step: number, heading = false): number {
  return Math.max(MIN_STEP_PT, (heading ? tokens.h3Pt : tokens.bodyFontSizePt) + step)
}

/** A section note ready to draw: one line of plain text and where it goes. */
export interface SectionNote {
  text: string
  position: SectionNotePosition
  bold: boolean
  italic: boolean
  /** Ignored beside the heading, which has a line of its own to follow. */
  align: SectionNoteAlign
  /** Gap between the note and the items, in the section's item-gap units. */
  gapScale: number
}

/**
 * The note a section renders, or null when it has none. Every render path goes
 * through this. The note is one line — whitespace runs collapse — and a
 * 'beside' note falls to 'below' when there is no heading to sit beside.
 */
export function sectionNote(resolved: ResolvedSectionStyle, locale: string): SectionNote | null {
  const text = resolveLocalized(resolved.note_text, locale).replace(/\s+/g, ' ')
  if (!text) return null
  const position = resolved.note_position === 'beside' && resolved.hide_heading ? 'below' : resolved.note_position
  return {
    text, position, bold: resolved.note_bold, italic: resolved.note_italic, align: resolved.note_align,
    gapScale: lookup(NOTE_SPACE_SCALE, resolved.note_space, 1),
  }
}

// Tiny inline localized resolver (requested-locale → any non-empty) to avoid a
// dependency from this render-boundary module onto the locale UI helpers.
function resolveLocalized(ls: LocalizedString | undefined, locale: string): string {
  if (!ls) return ''
  const direct = (ls[locale] ?? '').trim()
  if (direct) return direct
  for (const v of Object.values(ls)) { const t = (v ?? '').trim(); if (t) return t }
  return ''
}

export function resolveSectionStyle(
  view: ViewStyle,
  section: SectionStyle | undefined,
  sectionKey?: string,
): ResolvedSectionStyle {
  const merged: ViewStyle = {
    density: section?.density ?? view.density,
    body_size: view.body_size,
    heading_font: view.heading_font,
    body_font: view.body_font,
    accent_color: view.accent_color,
    heading_color: view.heading_color,
    page_margin: view.page_margin,
    tag_style: section?.tag_style ?? view.tag_style,
  }
  const resolved: ResolvedSectionStyle = {
    ...merged,
    // Divider: section override → view-wide default → on/'line'.
    item_divider: section?.item_divider ?? view.item_divider ?? true,
    divider_style: section?.divider_style ?? view.divider_style ?? 'line',
    // Bullets: section override → view-wide default → off/'disc'.
    item_bullets: section?.item_bullets ?? view.item_bullets ?? false,
    bullet_style: section?.bullet_style ?? view.bullet_style ?? 'disc',
    hide_heading: section?.hide_heading ?? false,
    hide_dates: section?.hide_dates ?? false,
    heading_text: section?.heading_text,
    note_text: section?.note_text,
    note_position: normalizeNotePosition(section?.note_position),
    note_bold: section?.note_bold === true,
    note_italic: section?.note_italic !== false,
    note_align: normalizeNoteAlign(section?.note_align),
    note_space: normalizeNoteSpace(section?.note_space),
    link_lead: normalizeLinkLead(section?.link_lead),
    link_bold: section?.link_bold === true,
    link_italic: section?.link_italic === true,
    summary_sizes: {
      line1: normalizeSizeStep(section?.summary_sizes?.line1) ?? normalizeSizeStep(view.default_summary_sizes?.line1) ?? -1,
      line2: normalizeSizeStep(section?.summary_sizes?.line2) ?? normalizeSizeStep(view.default_summary_sizes?.line2) ?? -2,
    },
    // Item-layout controls resolve section override → view-wide default → base.
    summary_layout: section?.summary_layout ?? view.summary_layout ?? DEFAULT_SUMMARY_LAYOUT,
    date_position: normalizeFullLayout(section?.date_position ?? view.date_position),
    tabulate: section?.tabulate ?? view.tabulate ?? false,
    summary_columns: normalizeSummaryColumns(section?.summary_columns ?? view.summary_columns),
    date_format: section?.date_format ?? view.date_format ?? 'month-year',
    short_desc_line: normalizeShortDescLine(section?.short_desc_line),
    bold_slots: normalizeBoldSlots(section?.bold_slots),
    hidden_slots: normalizeHiddenSlots(section?.hidden_slots),
    role_separator: normalizeRoleSeparator(section?.role_separator ?? view.role_separator),
    heading_separator: normalizeHeadingSeparator(section?.heading_separator ?? view.heading_separator),
    show_icon: section?.show_icon ?? view.section_icons ?? false,
    // Strict comparisons: these arrive from imported view JSON.
    page_break_before: section?.page_break_before === true,
    spill_fit: section?.spill_fit !== false,
    fit_step: 0,
    team_format: normalizeTeamFormat(section?.team_format),
    ongoing_label: normalizeOngoingLabel(section?.ongoing_label ?? view.ongoing_label),
    duration: resolveDuration(section?.duration, view.duration),
    kq_show_tagline: section?.kq_show_tagline,
    // Without a section key there is nothing to validate the stored keys
    // against, so the safe reading is "nothing enabled" — matching the default.
    extras: sectionKey ? normalizeExtras(section?.extras, sectionKey) : NO_EXTRAS,
    full_parts: null,
    summary_parts: null,
  }
  if (sectionKey) {
    // The older settings seed the lists of a section the view never arranged,
    // so it renders exactly as it did before parts existed.
    const legacy = {
      extras: resolved.extras,
      hideDates: resolved.hide_dates,
      summaryLayout: resolved.summary_layout,
      boldSlots: resolved.bold_slots,
      hiddenSlots: resolved.hidden_slots,
      shortDescLine: resolved.short_desc_line,
      datePosition: resolved.date_position,
      kqTagline: resolved.kq_show_tagline,
      tabulate: resolved.tabulate,
    }
    resolved.full_parts = resolveParts(sectionKey, 'full', section, view, legacy)
    resolved.summary_parts = resolveParts(sectionKey, 'summary', section, view, legacy)
  }
  return resolved
}
