/**
 * Resume Studio — DOCX export
 *
 * Renders a ResumeView as a .docx file using the `docx` library. The view
 * filter (lib/views/viewFilter) is applied first to drop hidden sections and
 * excluded items; this exporter then walks the surviving content in the
 * view's section order, honouring per-section detail (off/summary/full)
 * and style overrides, and emits one paragraph stream that mirrors the
 * structure of the HTML export in buildViewHtml().
 *
 * Visual style is derived from `view.style` via `lib/views/viewStyle.ts`. The
 * defaults match the Cartavio brand so an untouched view exports the same
 * navy/Open Sans Condensed/Ubuntu look as before.
 *
 * This module is intentionally heavy (~400 kB of docx) so it should be
 * lazy-imported by the caller, e.g.:
 *   const { exportDocx } = await import('./exporter')
 */

import {
  Document, Packer, Paragraph, TextRun, AlignmentType,
  PageOrientation, BorderStyle, ImageRun, Table, TableRow, TableCell,
  TableBorders, WidthType, VerticalAlign, TableLayoutType,
  ExternalHyperlink, Tab, TabStopType,
  type IRunOptions, type IParagraphOptions,
} from 'docx'
import type {
  ResumeStore, ResumeView, Resume, SectionDetail,
  ViewHeaderConfig, FooterSeparator, CoverLetter,
} from '../../../shared/types'
import { resolveLetterParts } from './coverLetter'
import { localizedSectionHeading } from '../core/sections'
import { resolve, type DateFormat } from '../core/locales'
import {
  type ItemView, type ItemRow, type BlockLook,
  type SummaryView, type ItemLink, type LinkLine, type TextRun as SummaryRun,
} from '../views/sectionCatalog'
import {
  headingSep,
  tabulatedColumns, tabulatedShares, orderedSegments, orderedColumns, columnChunks, SUMMARY_COLUMN_GAP_EM,
  segmentColumns, tabStopsEm, attributionRuns, mergeRuns, summaryRows, lineView, joinedRuns, POINT_LABEL_SEP,
  type SummarySegment,
} from '../views/itemLayout'
import { matrixCells, matrixRowStyle, type SkillMatrixRow, type MatrixRowStyle } from '../views/skillMatrix'
import { applyView, viewIntroParagraphs, viewTitle } from '../views/viewFilter'
import { planViewSections } from '../views/viewSectionPlan'
import { planSectionBody, unhandledBody, type SectionBody } from '../views/sectionBody'
import { NO_FIT, type SpillFit } from '../views/pageBreaks'
import { parseRichBlocks, inlineListMarker, type RichRun } from '../core/richText'
import { sectionIconDataUri, BLANK_PNG_URI } from './sectionIcon'
import { deriveTokens, dividerSpec, tagChipHex, sectionHeadingText, sectionNote, bulletGlyph, withDefaults, withResolvedFonts, resolveFontDocx, stepPt, type ResolvedSectionStyle, type StyleTokens, type SectionNote, type DividerSpec, type DividerKind } from '../views/viewStyle'
import type { GlobalFonts } from '../views/fonts'
import { withHeaderDefaults, withFooterDefaults, buildHeaderLines, buildCopyrightLine, footerLines } from '../views/viewHeader'
import { imageInfoFromDataUrl, applyShapeMaskToDataUrl, exportableImage, DOCX_IMAGE_TYPES, type ImageInfo } from '../core/image'
import { exportFilename } from './exportFilename'
import { downloadBlob } from '../core/download'
import { quoteRich } from '../views/itemParts'
import {
  cvStyleSheet, letterStyleSheet, styleOptions, runOptions, paraOptions, greyStyle, corePropertiesXml,
  SUBTLE_HEX, FAINT_HEX,
  type StyleSheet, type ParaStyleKey, type CharStyleKey, type RunLook, type ParaLook, type Align,
} from './docxStyles'

// ─── Context plumbed through every renderer ─────────────────────────────────

interface ExportCtx {
  locale: string
  detail: SectionDetail
  /** The section's lucide icon name, drawn before the heading when enabled. */
  icon: string
  /** Resolved style for this section (view defaults overlaid with section overrides). */
  resolved: ResolvedSectionStyle
  /** Tokens derived from `resolved` — pre-computed for cheap reads. */
  tokens: StyleTokens
  /** The document's named styles (lib/export/docxStyles): what a paragraph or run need not repeat. */
  sheet: StyleSheet
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

interface PStyle {
  italic?: boolean; bold?: boolean; color?: string; after?: number; before?: number
  /** Paragraph left / hanging indent in twips (used by the item-bullet layout). */
  indent?: { left?: number; hanging?: number }
}

type RunWant = RunLook & { text?: string; children?: IRunOptions['children']; break?: number }

/**
 * A run in a paragraph of style `key`, stating only what its styles do not
 * already say. Give it the WHOLE look the run should have.
 */
function styledRun(sheet: StyleSheet, key: ParaStyleKey | null, o: RunWant, char?: CharStyleKey): TextRun {
  const { text, children, break: br, ...look } = o
  const blank = children ? true : text !== undefined && text.trim() === ''
  return new TextRun({
    ...(text !== undefined ? { text } : {}),
    ...(children ? { children } : {}),
    ...(br ? { break: br } : {}),
    ...runOptions(sheet, key, look, blank ? char : char ?? greyStyle(sheet, key, look.color), blank),
  })
}

type ParaWant = ParaLook & {
  /** An exact line height in twips: only spacers and rules set one. */
  line?: number
  tabStops?: IParagraphOptions['tabStops']
  children: IParagraphOptions['children']
}

/** A paragraph of style `key`, stating only what the style does not already say. */
function styledPara(sheet: StyleSheet, key: ParaStyleKey | null, o: ParaWant): Paragraph {
  const { line, tabStops, children, ...look } = o
  const direct = paraOptions(sheet, key, look)
  return new Paragraph({
    ...direct,
    ...(line ? { spacing: { ...direct.spacing, line } } : {}),
    ...(tabStops ? { tabStops } : {}),
    children,
  })
}

function para(key: ParaStyleKey, text: string, ctx: ExportCtx, opts: PStyle = {}): Paragraph {
  return styledPara(ctx.sheet, key, {
    before: opts.before, after: opts.after ?? 60, left: opts.indent?.left, hanging: opts.indent?.hanging,
    children: [styledRun(ctx.sheet, key, {
      text,
      italics: opts.italic,
      bold: opts.bold,
      color: opts.color,
      size: ctx.tokens.bodyFontSizePt * 2,
      font: ctx.tokens.bodyFontDocx,
    })],
  })
}

/**
 * Render a rich-text value (or plain text) as docx paragraphs.
 * Plain text becomes a single paragraph; markup becomes a stream of
 * paragraphs / bullet- or number-prefixed list-item paragraphs.
 */
function richParagraphs(key: ParaStyleKey, html: string, ctx: ExportCtx, opts: PStyle = {}): Paragraph[] {
  const blocks = parseRichBlocks(html)
  if (!blocks.length) return []
  const out: Paragraph[] = []
  const fontSize = ctx.tokens.bodyFontSizePt * 2
  blocks.forEach((block, i) => {
    // Between two paragraphs of the same body: the shared 1.5-line gap. After
    // the LAST one: the caller's gap to whatever follows the block (the DOCX
    // twin of `p:last-child { margin-bottom: 0 }` plus a container margin).
    const last = i === blocks.length - 1
    if (block.kind === 'paragraph') {
      out.push(styledPara(ctx.sheet, key, {
        before: i === 0 ? opts.before : undefined,
        after: last ? (opts.after ?? ctx.tokens.paraGapTwips) : ctx.tokens.paraGapTwips,
        left: opts.indent?.left, hanging: opts.indent?.hanging,
        children: renderRuns(key, block.runs, ctx, opts, fontSize),
      }))
      return
    }
    const list: ParaStyleKey = block.ordered ? 'listNumber' : 'listBullet'
    const marker = block.ordered ? `${block.index}. ` : '• '
    out.push(styledPara(ctx.sheet, list, {
      after: 30,
      left: (opts.indent?.left ?? 0) + 360 + block.level * 360,
      children: [
        styledRun(ctx.sheet, list, { text: marker, font: ctx.tokens.bodyFontDocx, color: opts.color, size: fontSize }),
        ...renderRuns(list, block.runs, ctx, opts, fontSize),
      ],
    }))
  })
  return out
}

/**
 * Runs → docx TextRuns. A newline inside a run (a `<br>` in a list item, the
 * only place one survives canonicalisation) becomes a REAL Word break. A raw
 * "\n" in `<w:t>` is just XML whitespace: Word renders it as a SPACE while the
 * preview and the PDF show a line break.
 */
function renderRuns(key: ParaStyleKey, runs: RichRun[], ctx: ExportCtx, opts: PStyle, fontSize: number): TextRun[] {
  const out: TextRun[] = []
  for (const r of runs) {
    const common: RunLook = {
      bold: r.bold ?? opts.bold,
      italics: r.italic ?? opts.italic,
      underline: !!r.underline,
      color: opts.color,
      size: fontSize,
      font: ctx.tokens.bodyFontDocx,
    }
    r.text.split('\n').forEach((piece, i) => {
      if (!i && !piece) return
      out.push(styledRun(ctx.sheet, key, { ...common, text: piece, ...(i ? { break: 1 } : {}) }))
    })
  }
  return out
}

/** Every block's runs as one inline sequence, paragraphs joined by a space. */
function flattenBlocks(blocks: ReturnType<typeof parseRichBlocks>): RichRun[] {
  const out: RichRun[] = []
  for (const block of blocks) {
    if (out.length) out.push({ text: ' ' })
    const marker = inlineListMarker(block)
    if (marker) out.push({ text: marker })
    out.push(...block.runs)
  }
  return out
}

function sectionHeading(
  label: string, tokens: StyleTokens, sheet: StyleSheet, icon: string | null = null, aside: SectionNote | null = null,
): Paragraph {
  const svg = icon ? sectionIconDataUri(icon, tokens.accentHex) : null
  const heading: RunLook = { bold: true, color: tokens.headingHex, size: tokens.h2Pt * 2, font: tokens.headingFontDocx, allCaps: true }
  // Word draws the vector from Office 2016 on; the required raster fallback
  // is blank because an older Word has no way to draw the glyph at all, and
  // a missing icon beats a wrong-looking bitmap.
  const iconRuns = svg
    ? [
      new ImageRun({
        type: 'svg',
        data: svg,
        fallback: { type: 'png', data: BLANK_PNG_URI },
        transformation: { width: tokens.h2Pt, height: tokens.h2Pt },
      }),
      styledRun(sheet, 'heading1', { ...heading, text: '  ' }),
    ]
    : []
  return styledPara(sheet, 'heading1', {
    before: tokens.itemGapTwips * 2, after: tokens.sectionHeadingAfterTwips,
    border: { color: tokens.accentHex, space: 1, style: 'single', size: 8 },
    children: [
      ...iconRuns,
      // Upper case is the STYLE's (all caps), so it can be switched off in Word.
      styledRun(sheet, 'heading1', { ...heading, text: label }),
      ...(aside
        ? [styledRun(sheet, 'heading1', { text: `   ${aside.text}`, italics: aside.italic, bold: aside.bold, color: SUBTLE_HEX, size: tokens.metaFontSizePt * 2, font: tokens.bodyFontDocx })]
        : []),
    ],
  })
}

/** A section note as its own paragraph — below the heading or after the items. */
function sectionNotePara(note: SectionNote, tokens: StyleTokens, sheet: StyleSheet, where: 'below' | 'after'): Paragraph {
  const gap = Math.round(tokens.itemGapTwips * note.gapScale)
  return styledPara(sheet, 'sectionNote', {
    ...(where === 'below' ? { after: gap } : { before: Math.round(gap / 2) }),
    align: note.align,
    children: [styledRun(sheet, 'sectionNote', {
      text: note.text, italics: note.italic, bold: note.bold,
      color: SUBTLE_HEX, size: tokens.metaFontSizePt * 2, font: tokens.bodyFontDocx,
    })],
  })
}

/**
 * The page break before a section that starts on a new page: an empty,
 * near-zero-height paragraph rather than a flag on the heading, because the
 * first paragraph of a section differs by shape (heading, spacer, table) and
 * a Paragraph cannot be changed once built.
 */
function pageBreakParagraph(): Paragraph {
  return new Paragraph({
    pageBreakBefore: true,
    spacing: { before: 0, after: 0, line: 20 },
    children: [new TextRun({ text: '', size: 2 })],
  })
}

/**
 * A near-invisible paragraph that only contributes `beforeTwips` of top space —
 * used when a section's heading is hidden, so the section keeps the top margin
 * the heading would have provided instead of crowding the previous one. The tiny
 * empty run keeps the spacer's own line height negligible.
 */
function topSpacer(beforeTwips: number): Paragraph {
  return new Paragraph({
    spacing: { before: beforeTwips, after: 0 },
    children: [new TextRun({ text: '', size: 2 })],
  })
}

/** A tag list as chips: shaded runs, the full item's look (see the tag block). */
function chipRunsDocx(key: ParaStyleKey, list: readonly string[], tokens: StyleTokens, sheet: StyleSheet, size: number, look?: BlockLook): TextRun[] {
  const chip = tagChipHex(tokens.accentHex)
  const font = tokens.bodyFontDocx
  return list.flatMap((t, i) => [
    ...(i ? [styledRun(sheet, key, { text: ' ', font, size })] : []),
    styledRun(sheet, key, {
      text: ` ${t} `, color: tokens.accentHex, font, size,
      bold: look?.bold, italics: look?.italic, shading: chip,
    }, 'chip'),
  ])
}

/** The hanging indent of a bulleted summary line, in twips. */
const SUMMARY_BULLET_IND = 220

/** Bullet and tab that open a bulleted summary's first paragraph; the glyph hangs in the indent. */
const summaryBullet = (sheet: StyleSheet, key: ParaStyleKey, bullet: string, size: number, font: string): TextRun[] =>
  [styledRun(sheet, key, { text: bullet, bold: true, size, font }), styledRun(sheet, key, { children: [new Tab()], size, font })]

/** One line of a summary's heading group as a paragraph, `pt` points tall. */
function summaryLine(
  v: SummaryView, stopsEm: readonly number[] | null, pt: number, ctx: ExportCtx,
  /** The item's bullet on its first paragraph, '' on the ones under it, null without bullets. */
  bullet: string | null,
): Paragraph {
  const size = pt * 2
  const font = ctx.tokens.bodyFontDocx
  const { sheet } = ctx
  const ind = bullet === null ? 0 : SUMMARY_BULLET_IND
  const children: TextRun[] = bullet ? summaryBullet(sheet, 'summary', bullet, size, font) : []
  const pushSegs = (segs: readonly SummarySegment[]) => {
    for (const g of segs) {
      if (g.joiner) children.push(styledRun(sheet, 'summary', { text: g.joiner, color: g.trail ? SUBTLE_HEX : undefined, size, font }))
      if (g.list && ctx.tokens.tagStyle === 'chips') { children.push(...chipRunsDocx('summary', g.list, ctx.tokens, sheet, size)); continue }
      children.push(styledRun(sheet, 'summary', {
        text: g.text, size, font,
        bold: g.bold,
        italics: g.italic,
        color: g.anchor ? undefined : SUBTLE_HEX,
      }))
    }
  }
  // Tab stops are Word's own: a left stop per column boundary, and a tab
  // character where each column starts, so Word lines the columns up.
  const segments = orderedSegments(v)
  const cols = stopsEm ? segmentColumns(v, segments) : null
  const stops = cols && stopsEm ? stopsEm : null
  if (cols && stops) {
    cols.forEach((c, i) => {
      if (i) children.push(styledRun(sheet, 'summary', { children: [new Tab()], size, font }))
      pushSegs(c)
    })
  } else {
    pushSegs(segments)
  }
  return styledPara(sheet, 'summary', {
    after: Math.max(30, ctx.tokens.itemGapTwips / 3),
    ...(ind ? { left: ind, hanging: bullet ? ind : 0 } : {}),
    ...(stops || ind ? {
      tabStops: [
        ...(ind ? [{ type: TabStopType.LEFT, position: ind }] : []),
        ...(stops ?? []).map((em) => ({ type: TabStopType.LEFT, position: ind + Math.round(em * pt * 20) })),
      ],
    } : {}),
    children,
  })
}

/** A summary's rows, each at its group's size; the bullet rides the first. */
function summaryParas(s: SummaryView, stopsEm: readonly number[] | null, ctx: ExportCtx, bullet: string | null): Paragraph[] {
  return summaryRows(s).map((r, i) => {
    const pt = stepPt(ctx.tokens, r.size)
    const mark = bullet && i ? '' : bullet
    if (r.kind === 'line') return summaryLine(lineView(s, r), stopsEm, pt, ctx, mark)
    const font = ctx.tokens.bodyFontDocx
    return styledPara(ctx.sheet, 'summaryDetail', {
      after: 60,
      ...(mark !== null ? { left: SUMMARY_BULLET_IND, hanging: mark ? SUMMARY_BULLET_IND : 0 } : {}),
      children: [
        ...(mark ? summaryBullet(ctx.sheet, 'summaryDetail', mark, pt * 2, font) : []),
        ...joinedRuns(r.segs, r.sep).map((x) => styledRun(ctx.sheet, 'summaryDetail', {
          text: x.text, bold: x.bold, italics: x.italic, color: SUBTLE_HEX, size: pt * 2, font,
        })),
      ],
    })
  })
}

// ─── Header image / identity helpers ─────────────────────────────────────────

/** Build an ImageRun scaled to fit within maxW × maxH px, preserving aspect. */
function imageRunScaled(info: ImageInfo, maxW: number, maxH: number): ImageRun {
  const safeW = info.width > 0 ? info.width : maxW
  const safeH = info.height > 0 ? info.height : maxH
  const scale = Math.min(1, maxW / safeW, maxH / safeH)
  return new ImageRun({
    type: info.type,
    data: info.bytes,
    transformation: {
      width: Math.max(1, Math.round(safeW * scale)),
      height: Math.max(1, Math.round(safeH * scale)),
    },
  })
}

function logoAlign(placement: 'left' | 'center' | 'right'): (typeof AlignmentType)[keyof typeof AlignmentType] {
  if (placement === 'center') return AlignmentType.CENTER
  if (placement === 'right') return AlignmentType.RIGHT
  return AlignmentType.LEFT
}

/** Build the name / title / contact-line paragraphs for the header. */
function buildIdentityParagraphs(
  r: Resume,
  header: ViewHeaderConfig,
  store: ResumeStore,
  view: ResumeView,
  locale: string,
  baseTokens: StyleTokens,
  sheet: StyleSheet,
): { lead: Paragraph[]; contact: Paragraph[] } {
  const out: Paragraph[] = []
  out.push(styledPara(sheet, 'title', {
    after: 60,
    children: [styledRun(sheet, 'title', {
      text: r.full_name,
      bold: true,
      size: (header.name_style.size_pt ?? baseTokens.h1Pt) * 2,
      font: resolveFontDocx(header.name_style.font, baseTokens.bodyFontId),
      color: baseTokens.headingHex,
    })],
  }))
  const titleText = viewTitle(store, view, locale)
  if (titleText) {
    out.push(styledPara(sheet, 'subtitle', {
      after: 120,
      children: [styledRun(sheet, 'subtitle', {
        text: titleText,
        size: (header.title_style.size_pt ?? baseTokens.smallFontSizePt + 1) * 2,
        font: resolveFontDocx(header.title_style.font, baseTokens.bodyFontId),
        color: '444444',
      })],
    }))
  }
  const contact: Paragraph[] = []
  const lines = buildHeaderLines(header, r, store, locale, view.excluded_item_ids)
  const look: RunLook = { size: baseTokens.metaFontSizePt * 2, font: baseTokens.bodyFontDocx }
  lines.forEach((line, li) => {
    const runs: TextRun[] = []
    line.forEach((seg, i) => {
      if (i > 0) runs.push(styledRun(sheet, 'contact', { ...look, text: header.separator, color: FAINT_HEX }))
      if (seg.label) runs.push(styledRun(sheet, 'contact', { ...look, text: seg.label, color: FAINT_HEX }))
      runs.push(styledRun(sheet, 'contact', { ...look, text: seg.value, color: SUBTLE_HEX }))
    })
    contact.push(styledPara(sheet, 'contact', { after: li === lines.length - 1 ? 200 : 30, children: runs }))
  })
  return { lead: out, contact }
}

/** Lay identity text beside a photo using a borderless 2-cell table. */
function photoSideTable(photoRun: ImageRun, identity: Paragraph[], placement: 'left' | 'right'): Table {
  const photoCell = new TableCell({
    width: { size: 22, type: WidthType.PERCENTAGE },
    verticalAlign: VerticalAlign.TOP,
    margins: { right: placement === 'left' ? 200 : 0, left: placement === 'right' ? 200 : 0 },
    children: [new Paragraph({ children: [photoRun] })],
  })
  const textCell = new TableCell({
    width: { size: 78, type: WidthType.PERCENTAGE },
    verticalAlign: VerticalAlign.TOP,
    children: identity,
  })
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: TableBorders.NONE,
    rows: [new TableRow({ children: placement === 'right' ? [textCell, photoCell] : [photoCell, textCell] })],
  })
}

const FOOTER_BORDER: Record<Exclude<FooterSeparator, 'none'>, (typeof BorderStyle)[keyof typeof BorderStyle]> = {
  line:   BorderStyle.SINGLE,
  double: BorderStyle.DOUBLE,
  dotted: BorderStyle.DOTTED,
  dashed: BorderStyle.DASHED,
  thick:  BorderStyle.SINGLE,
}

function footerBorderStyle(sep: FooterSeparator): (typeof BorderStyle)[keyof typeof BorderStyle] {
  return sep === 'none' ? BorderStyle.NONE : FOOTER_BORDER[sep]
}

// ─── Public entry point ──────────────────────────────────────────────────────

/**
 * Render a ResumeView to a .docx blob and trigger a browser download.
 * Caller decides the export locale (typically one of the resume's
 * supported_locales). `fit` is the spill fit the PDF layout computed
 * (lib/views/pageBreaks): Word lays pages out itself and cannot be measured
 * from here, so it borrows the PDF's.
 */
export async function exportDocx(
  store: ResumeStore, view: ResumeView, locale: string, globalFonts?: GlobalFonts, fit: SpillFit = NO_FIT,
): Promise<void> {
  const viewStyle = withResolvedFonts(withDefaults(view.style), globalFonts)
  const baseTokens = deriveTokens(viewStyle)
  const header = withHeaderDefaults(view.header)
  const footer = withFooterDefaults(view.footer)
  const sheet = cvStyleSheet(baseTokens, header)
  const filtered = applyView(store, view)
  const children: Array<Paragraph | Table> = []

  // ── Header (configurable identity block + images) ───────────────────────
  const r = filtered.resume
  if (r) {
    // Word can't apply a CSS-style border-radius to an ImageRun, so for the
    // 'rounded' / 'circle' shapes we pre-mask the source data URL into a
    // transparent PNG via canvas. 'square' is the original bytes (no work).
    // Mask failures are tolerated — we fall back to the raw image rather
    // than blocking the whole export.
    // A format Word cannot embed is re-encoded (or left out), never dropped silently.
    const rawPhotoUrl = header.photo_placement === 'none' ? null : await exportableImage(header.photo_override ?? r.profile_photo, DOCX_IMAGE_TYPES)
    let maskedPhotoUrl = rawPhotoUrl
    if (rawPhotoUrl && header.photo_placement !== 'none' && header.photo_shape !== 'square') {
      try {
        maskedPhotoUrl = await applyShapeMaskToDataUrl(rawPhotoUrl, header.photo_shape)
      } catch {
        maskedPhotoUrl = rawPhotoUrl
      }
    }
    const photoInfo = imageInfoFromDataUrl(maskedPhotoUrl)
    const logoInfo  = header.logo_placement === 'none' ? null
      : imageInfoFromDataUrl(await exportableImage(header.logo_override ?? r.company_logo, DOCX_IMAGE_TYPES))

    // Logo banner sits at the very top, aligned per its placement.
    if (header.logo_placement !== 'none' && logoInfo) {
      children.push(new Paragraph({
        alignment: logoAlign(header.logo_placement),
        spacing: { after: 140 },
        children: [imageRunScaled(logoInfo, 240, 64)],
      }))
    }

    const { lead, contact } = buildIdentityParagraphs(r, header, store, view, locale, baseTokens, sheet)
    const identity = [...lead, ...contact]

    if (header.photo_placement !== 'none' && photoInfo) {
      const photoRun = imageRunScaled(photoInfo, 132, 156)
      const p = header.photo_placement
      if (p === 'left' || p === 'right') {
        children.push(photoSideTable(photoRun, identity, p))
      } else if (p === 'left_of_name' || p === 'right_of_name') {
        // Beside the name and title only; the contact lines run the full width
        // under both — as in the preview and the PDF.
        children.push(photoSideTable(photoRun, lead, p === 'right_of_name' ? 'right' : 'left'), ...contact)
      } else if (header.photo_placement === 'above') {
        children.push(new Paragraph({ spacing: { after: 100 }, children: [photoRun] }), ...identity)
      } else {
        // photo_placement === 'below'
        children.push(...identity, new Paragraph({ spacing: { before: 100, after: 120 }, children: [photoRun] }))
      }
    } else {
      children.push(...identity)
    }
  }

  // ── Introduction (view-specific) ────────────────────────────────────────
  const introParas = viewIntroParagraphs(store, view, locale)
  introParas.forEach((text, i) => {
    children.push(styledPara(sheet, 'intro', {
      before: i === 0 ? 80 : undefined,
      after: i === introParas.length - 1 ? 220 : baseTokens.paraGapTwips,
      children: [styledRun(sheet, 'intro', {
        text,
        italics: true,
        font: baseTokens.bodyFontDocx,
        color: '333333',
        size: baseTokens.bodyFontSizePt * 2,
      })],
    }))
  })

  // ── Content sections in the view's chosen order ─────────────────────────
  for (const def of planViewSections(view)) {
    const plan = planSectionBody(store, view, filtered, def, locale, viewStyle, { fit })
    if (!plan) continue
    const { resolved } = plan
    const ctx: ExportCtx = { locale, detail: def.detail, resolved, tokens: deriveTokens(resolved), icon: def.icon, sheet }
    const block = renderSection(plan, sectionHeadingText(resolved, localizedSectionHeading(def.key, locale), locale), ctx)
    if (block.length) {
      if (resolved.page_break_before) children.push(pageBreakParagraph())
      children.push(...block)
    }
  }

  // ── Footer (closing visual) ─────────────────────────────────────────────
  if (r) {
    const lines = footerLines(footer, buildCopyrightLine(footer, r, new Date().getFullYear(), locale), resolve(footer.note, locale))
    const footerText = lines.length > 0
    if (footer.separator !== 'none') {
      children.push(new Paragraph({
        spacing: { before: 280, after: footerText ? 60 : 0 },
        border: {
          top: {
            style: footerBorderStyle(footer.separator),
            color: baseTokens.accentHex,
            space: 1,
            size: footer.separator === 'thick' ? 18 : 6,
          },
        },
        children: [],
      }))
    }
    // One paragraph per line: 'above'/'below' put the note on its own line.
    lines.forEach((line, i) => {
      children.push(styledPara(sheet, 'footer', {
        align: 'center',
        before: i === 0 && footer.separator === 'none' ? 280 : 0,
        children: [styledRun(sheet, 'footer', {
          text: line,
          size: baseTokens.metaFontSizePt * 2,
          color: FAINT_HEX,
          font: baseTokens.bodyFontDocx,
        })],
      }))
    })
  }

  // ── Page setup — A4 with style-driven margins ───────────────────────────
  const doc = new Document({
    // Density sets line height in the preview and the PDF; Word takes it as a
    // multiple of single spacing (240 twips), so the same three densities read
    // the same in all three rather than only two.
    styles: styleOptions(sheet, Math.round(baseTokens.lineHeight * 240)),
    sections: [{
      properties: {
        page: {
          // A4 in twips.
          size: { orientation: PageOrientation.PORTRAIT, width: 11906, height: 16838 },
          margin: baseTokens.pageMarginTwips,
        },
      },
      children,
    }],
  })

  const blob = await Packer.toBlob(doc, undefined, [coreProperties([store.resume?.full_name, view.name])])
  downloadBlob(blob, exportFilename(store.resume?.full_name, view.name, 'docx'))
}

// ─── Cover letter (DOCX) ──────────────────────────────────────────────────────

/**
 * A cover letter as a `.docx`. Reuses the referenced view's resolved fonts +
 * accent (like the PDF letter path) so letter and CV match, but it's a plain
 * letter layout that shares only `resolveLetterParts` and this module's docx
 * plumbing — not the CV section renderer. `docx` XML-escapes every `TextRun`,
 * so this is XSS-safe by construction (see the security skill).
 */
export async function exportCoverLetterDocx(
  store: ResumeStore, letter: CoverLetter, locale: string, globalFonts?: GlobalFonts,
): Promise<void> {
  const parts = resolveLetterParts(store, letter, locale)
  const style = withResolvedFonts(withDefaults(parts.view?.style ?? {} as ResumeView['style']), globalFonts)
  const tokens = deriveTokens(style)
  const font = tokens.bodyFontDocx
  // Doubled because docx sizes are half-points.
  const sz = tokens.bodyFontSizePt * 2
  const accent = tokens.accentHex
  const sheet = letterStyleSheet(tokens)

  const line = (key: ParaStyleKey, text: string, o: { bold?: boolean; color?: string; size?: number; after?: number; align?: Align } = {}) =>
    styledPara(sheet, key, {
      after: o.after ?? 120, align: o.align,
      children: [styledRun(sheet, key, { text, bold: o.bold, color: o.color, size: o.size ?? sz, font })],
    })

  const children: Paragraph[] = []

  if (parts.senderName) children.push(line('letterSender', parts.senderName, { bold: true, color: accent, size: sz + 10, after: 40 }))
  if (parts.senderContact.length) children.push(line('letterContact', parts.senderContact.join('  ·  '), { color: '333333', size: sz - 2, after: 320 }))
  if (parts.dateline) children.push(line('date', parts.dateline, { after: 320 }))
  parts.recipient.forEach((rl, i) => children.push(line('recipient', rl, { after: i === parts.recipient.length - 1 ? 320 : 40 })))
  if (parts.subject) children.push(line('subject', parts.subject, { bold: true, after: 280 }))
  if (parts.greeting) children.push(line('salutation', parts.greeting, { after: 200 }))
  for (const p of parts.paragraphs) children.push(line('body', p, { after: 200, align: 'both' }))
  if (parts.closing) children.push(line('closing', parts.closing, { after: 40 }))
  if (parts.senderName) children.push(line('signature', parts.senderName, { bold: true }))

  const doc = new Document({
    styles: styleOptions(sheet),
    sections: [{
      // A4, with ~2 cm margins all round. Letters use a fixed margin rather
      // than the view's page-margin token — a letter is not a CV page.
      properties: { page: {
        size: { orientation: PageOrientation.PORTRAIT, width: 11906, height: 16838 },
        margin: { top: 1134, right: 1134, bottom: 1134, left: 1134 },
      } },
      children,
    }],
  })
  const title = [store.resume?.full_name, letter.name || 'Cover letter']
  const blob = await Packer.toBlob(doc, undefined, [coreProperties(title)])
  downloadBlob(blob, exportFilename(store.resume?.full_name, letter.name || 'cover-letter', 'docx'))
}

/** The package's document properties, replacing the library's (see corePropertiesXml). */
const coreProperties = (title: ReadonlyArray<string | null | undefined>): { path: string; data: string } =>
  ({ path: 'docProps/core.xml', data: corePropertiesXml(title.filter(Boolean).join(' - '), new Date()) })

const DIVIDER_BORDER: Record<Exclude<DividerKind, 'none'>, (typeof BorderStyle)[keyof typeof BorderStyle]> = {
  solid: BorderStyle.SINGLE,
  dashed: BorderStyle.DASHED,
  dotted: BorderStyle.DOTTED,
  double: BorderStyle.DOUBLE,
}

/** A divider as a Word border, or none. Word measures a border in EIGHTHS of a point. */
function wordBorder(spec: DividerSpec) {
  if (spec.kind === 'none') return undefined
  return { style: DIVIDER_BORDER[spec.kind], size: Math.max(1, Math.round(spec.weightPt * 8)), color: spec.colorHex, space: 1 }
}

/**
 * The rule drawn between two items, from the same {@link dividerSpec} the
 * preview and the PDF read.
 *
 * Word has no free-standing rule either: it is an empty paragraph carrying a
 * bottom border. The run is 1 half-point so the paragraph adds a hairline of
 * height rather than a blank line. A SHORT rule can't be a paragraph border
 * (those span the column), so it becomes a fixed-width one-cell table.
 */
function itemDivider(spec: DividerSpec, gapTwips: number): Paragraph | Table | null {
  const border = wordBorder(spec)
  if (!border) return null
  const gap = Math.round(gapTwips / 2)
  if (spec.widthPt !== null) {
    return new Table({
      width: { size: Math.round(spec.widthPt * 20), type: WidthType.DXA },
      borders: { ...TableBorders.NONE, bottom: border },
      rows: [new TableRow({
        children: [new TableCell({
          margins: { top: 0, bottom: 0, left: 0, right: 0 },
          children: [new Paragraph({ spacing: { before: gap, after: gap, line: 20 }, children: [new TextRun({ text: '', size: 1 })] })],
        })],
      })],
    })
  }
  return new Paragraph({
    border: { bottom: border },
    spacing: { before: gap, after: gap, line: 20 },
    children: [new TextRun({ text: '', size: 1 })],
  })
}

/** The separator glyph between a start and end date column. */
const MIDDOT = '·'
/** A hard line break inside a tabulated cell (Languages' Europass column). */
const NEWLINE = '\n'

/**
 * A summary section laid out as aligned columns — one column per present part,
 * in the view's slot order, from the same helpers the preview's CSS grid uses.
 *
 * A borderless Word table, because that is what aligns. The divider, if the
 * view draws one, becomes the row's bottom border rather than a paragraph
 * between rows, so the rules span the full width like the preview's.
 */
function tabulatedSummary(summaries: SummaryView[], tokens: StyleTokens, sheet: StyleSheet, divider: DividerSpec): Table | null {
  const gridCols = orderedColumns(summaries)
  if (!gridCols.length) return null
  const bold = new Set(gridCols.filter((c) => c.bold).map((c) => c.key))
  const italic = new Set(gridCols.filter((c) => c.italic).map((c) => c.key))
  const cols = tabulatedColumns(gridCols.map((c) => c.key))
  // Each column's width follows what it holds (see tabulatedShares).
  const pct = tabulatedShares(cols, summaries).map((f) => Math.max(1, Math.round(f * 100)))
  const size = tokens.smallFontSizePt * 2
  const border = wordBorder(divider)
  const rows = summaries.map((sum, ri) => {
    const map = new Map(sum.parts.map((pt) => [pt.key, pt.value]))
    const lists = new Map(sum.parts.filter((pt) => pt.list?.length).map((pt) => [pt.key, pt.list!]))
    const last = ri === summaries.length - 1
    return new TableRow({
      children: cols.map((c, ci) => {
        const text = c === 'sep'
          ? (map.get('start') && map.get('end') ? MIDDOT : '')
          : map.get(c) ?? ''
        return new TableCell({
          width: { size: pct[ci], type: WidthType.PERCENTAGE },
          borders: last || !border ? TableBorders.NONE : { ...TableBorders.NONE, bottom: border },
          margins: { top: 20, bottom: 40, left: 0, right: 120 },
          children: c !== 'sep' && tokens.tagStyle === 'chips' && lists.get(c)
            ? [styledPara(sheet, 'tableText', { children: chipRunsDocx('tableText', lists.get(c)!, tokens, sheet, size) })]
            : text.split(NEWLINE).map((line) => styledPara(sheet, 'tableText', {
            children: [styledRun(sheet, 'tableText', {
              text: line, size, font: tokens.bodyFontDocx,
              bold: c !== 'sep' && bold.has(c),
              italics: c !== 'sep' && italic.has(c),
              color: c === 'title' ? undefined : SUBTLE_HEX,
            })],
          })),
        })
      }),
    })
  })
  // Fixed layout + an explicit grid: under Word's default autofit the cell
  // widths are only a hint, and the columns came out evenly spread.
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE }, borders: TableBorders.NONE, rows,
    layout: TableLayoutType.FIXED,
    columnWidths: pct.map((x) => Math.round(x * contentTwips(tokens) / 100)),
  })
}

/** The A4 text width (in twips) between the view's page margins. */
function contentTwips(tokens: StyleTokens): number {
  return 11906 - tokens.pageMarginTwips.left - tokens.pageMarginTwips.right
}

/** What a section contributes to the document: paragraphs, plus the tables a
 *  short divider rule and the skill matrix need. */
type DocBlock = Paragraph | Table

// ─── Section dispatcher ───────────────────────────────────────────────────────

/**
 * Generic DOCX section renderer: walks the section's catalog
 * descriptor (lib/views/sectionCatalog.ts) and lays out the returned data views.
 * Section semantics (which fields, fallbacks, per-path drift) live in the
 * catalog; this file only owns DOCX layout. The skill/role registries have no
 * `full` renderer in the catalog, so they fall through to [] as before.
 */
function renderSection(plan: SectionBody, label: string, ctx: ExportCtx): DocBlock[] {
  const spec = dividerSpec(ctx.resolved, ctx.tokens.accentHex)
  const bullet = ctx.resolved.item_bullets ? bulletGlyph(ctx.resolved) : null
  // One item's paragraphs per entry, so a divider can go BETWEEN items
  // rather than after every paragraph.
  let blocks: Paragraph[][]
  switch (plan.kind) {
    case 'matrix': {
      // A real Word table over the skill registry.
      const head = ctx.resolved.hide_heading
        ? topSpacer(ctx.tokens.itemGapTwips * 2)
        : sectionHeading(label, ctx.tokens, ctx.sheet, ctx.resolved.show_icon ? ctx.icon : null)
      return [head, skillMatrixTable(plan.rows, !ctx.resolved.hide_dates, ctx.tokens, ctx.sheet, ctx.locale, ctx.resolved.date_format, matrixRowStyle(ctx.resolved, ctx.tokens))]
    }
    case 'tabulated': {
      // Null when no part has a column to draw.
      const table = tabulatedSummary(plan.summaries, ctx.tokens, ctx.sheet, ctx.resolved.item_divider ? spec : { ...spec, kind: 'none' })
      return table ? wrap(label, [table], ctx) : []
    }
    case 'summary': {
      // The section's tab stops, from every summary line it draws.
      const stopsEm = tabStopsEm(plan.lines)
      blocks = plan.lines.map((s) => summaryParas(s, stopsEm, ctx, bullet))
      break
    }
    case 'full':
      blocks = plan.items.map((v) => renderItemDocx(v, ctx, bullet))
      break
    default: return unhandledBody(plan)
  }
  blocks = blocks.filter((b) => b.length)
  const divider = ctx.resolved.item_divider
    ? itemDivider(spec, ctx.tokens.itemGapTwips)
    : null
  const joined = (bs: Paragraph[][]): DocBlock[] => bs.flatMap((b, i) =>
    divider && i < bs.length - 1 ? [...b, divider] : b)
  // Plain summary items can flow into 2–3 side-by-side columns, the same
  // chunks the preview and the PDF lay out (itemLayout → columnChunks).
  const sumCols = plan.kind === 'summary' ? plan.columns : 1
  if (sumCols > 1 && blocks.length) {
    return wrap(label, [summaryColumnsTable(columnChunks(blocks, sumCols).map(joined), ctx.tokens)], ctx)
  }
  return wrap(label, joined(blocks), ctx)
}

/**
 * Summary items side by side: a borderless one-row table, one cell per column,
 * equal widths. A table rather than Word's own section columns, which are
 * page-wide and would carry every following section into columns too.
 */
function summaryColumnsTable(columns: DocBlock[][], tokens: StyleTokens): Table {
  const total = contentTwips(tokens)
  const gap = Math.round(SUMMARY_COLUMN_GAP_EM * tokens.bodyFontSizePt * 20)
  const width = Math.floor(total / columns.length)
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE }, borders: TableBorders.NONE,
    layout: TableLayoutType.FIXED,
    columnWidths: columns.map(() => width),
    rows: [new TableRow({
      children: columns.map((children, i) => new TableCell({
        width: { size: width, type: WidthType.DXA },
        borders: TableBorders.NONE,
        margins: { top: 0, bottom: 0, left: 0, right: i < columns.length - 1 ? gap : 0 },
        // A cell must end in a paragraph; an empty column still needs one.
        children: children.length ? children : [new Paragraph({})],
      })),
    })],
  })
}

/** Lay out one catalog ItemView as DOCX paragraphs. All text rides in TextRun (XML-escaped by docx). */
function renderItemDocx(v: ItemView, ctx: ExportCtx, bullet: string | null = null): Paragraph[] {
  const sz = ctx.tokens.bodyFontSizePt * 2
  const font = ctx.tokens.bodyFontDocx
  const { sheet } = ctx
  const out: Paragraph[] = []

  if (v.layout === 'inline') {
    out.push(styledPara(sheet, 'compact', {
      after: 30,
      children: [
        styledRun(sheet, 'compact', { text: v.title, bold: true, font, size: sz }),
        ...(v.meta?.length ? [styledRun(sheet, 'compact', { text: `${headingSep(v)}${v.meta.join(' · ')}`, font, size: sz })] : []),
      ],
    }))
    // A split Europass passport drops below the line, one level per line.
    for (const l of v.extraLines.filter(Boolean)) {
      out.push(styledPara(sheet, 'line', {
        after: 20, left: 240,
        children: [styledRun(sheet, 'line', { text: l, font, size: ctx.tokens.metaFontSizePt * 2, color: SUBTLE_HEX })],
      }))
    }
    return out
  }

  if (v.layout === 'quote') {
    const quoted = quoteRich(v)
    const name = attributionRuns(v)
    // Signed with a dash after the quote; a leading attribution has none.
    const dash = v.quoteFirst ? '— ' : ''
    const attrib = (after: number) => styledPara(sheet, 'attribution', {
      after,
      children: [
        ...(name.length
          ? mergeRuns([{ text: dash, bold: false }, ...name])
            .map((r) => styledRun(sheet, 'attribution', { text: r.text, bold: r.bold, italics: r.italic, color: SUBTLE_HEX, font, size: sz }))
          : []),
        ...v.links.flatMap((l, i) => [
          styledRun(sheet, 'attribution', { text: name.length || i ? ' · ' : dash, color: SUBTLE_HEX, font, size: sz }),
          ...linkLineRuns('attribution', l, v.linkLine, ctx, sz),
        ]),
      ],
    })
    const hasAttrib = name.length > 0 || v.links.length > 0
    if (v.quoteFirst) {
      if (quoted) out.push(...richParagraphs('quote', quoted, ctx, { italic: true, after: hasAttrib ? 40 : 120 }))
      if (hasAttrib) out.push(attrib(120))
    } else {
      if (hasAttrib) out.push(attrib(quoted ? 40 : 120))
      if (quoted) out.push(...richParagraphs('quote', quoted, ctx, { italic: true, after: 120 }))
    }
    return out
  }

  // Item bullets (opt-in): a hanging indent puts the glyph in the margin and
  // indents every content paragraph so it lines up under the heading. `IND` is
  // ~0.18". The glyph rides the title line via a leading run + tab; with no
  // title (rare — only a heading-less profile block) the content is still
  // indented, just without a glyph.
  const IND = bullet ? 260 : 0
  // An item is drawn from its rows alone (lib/views/itemParts → buildFull).
  return [...out, ...rowsDocx(v, v.rows ?? [], ctx, bullet, IND)]
}

/** One link as the view words it: its lead-in, then the link, each with its own emphasis. */
function linkLineRuns(key: ParaStyleKey, l: ItemLink, line: LinkLine | undefined, ctx: ExportCtx, size: number): Array<TextRun | ExternalHyperlink> {
  return [
    ...(line?.lead ? [styledRun(ctx.sheet, key, {
      text: `${line.lead} `, color: SUBTLE_HEX, size, font: ctx.tokens.bodyFontDocx,
      bold: line.leadBold, italics: line.leadItalic,
    })] : []),
    linkRun(key, l, ctx, size, { bold: line?.bold, italic: line?.italic }),
  ]
}

/** An item's link lines: the view's lead-in, then the link, spaced by the density. */
function linkParas(v: ItemView, ctx: ExportCtx, size: number, indent: { left: number } | undefined): Paragraph[] {
  return v.links.map((l) => styledPara(ctx.sheet, 'link', {
    before: ctx.tokens.paraGapTwips, after: Math.round(ctx.tokens.paraGapTwips / 2), left: indent?.left,
    children: linkLineRuns('link', l, v.linkLine, ctx, size),
  }))
}

/**
 * A grouped full item's rows (lib/views/itemParts → buildFull), each at its
 * group's size. A part set to start a new line breaks its row inside the same
 * paragraph, so a two-line heading keeps together. The bullet rides the heading.
 */
function rowsDocx(v: ItemView, rows: readonly ItemRow[], ctx: ExportCtx, bullet: string | null, IND: number): Paragraph[] {
  const font = ctx.tokens.bodyFontDocx
  const { sheet } = ctx
  const bodyIndent = IND ? { left: IND } : undefined
  const sized = (pt: number): ExportCtx => ({ ...ctx, tokens: { ...ctx.tokens, bodyFontSizePt: pt } })
  // A line of facts whose parts are ALL italic is set italic as a whole,
  // joiners included, as it always printed; otherwise each run carries its own.
  const allItalic = (lines: ReadonlyArray<readonly SummaryRun[]>) => lines.every((l) => l.every((t) => t.italic))
  const lineRuns = (key: ParaStyleKey, lines: ReadonlyArray<readonly SummaryRun[]>, sep: string, run: { size: number; italics?: boolean; color?: string; sepBold?: boolean }) =>
    lines.flatMap((line, li) => line.flatMap((t, i) => [
      ...(i ? [styledRun(sheet, key, { text: sep, bold: run.sepBold, italics: run.italics, color: run.color, size: run.size, font })] : []),
      styledRun(sheet, key, { text: t.text, bold: t.bold, italics: run.italics || t.italic, color: run.color, size: run.size, font, ...(li && !i ? { break: 1 } : {}) }),
    ]))
  const out: Paragraph[] = []
  let bulletDrawn = false
  for (const r of rows) {
    switch (r.kind) {
      case 'heading': {
        const size = (stepPt(ctx.tokens, r.size, true) + (v.titleStyle === 'large' ? 1 : 0)) * 2
        const glyph = bullet && !bulletDrawn
        bulletDrawn = true
        out.push(styledPara(sheet, 'heading2', {
          before: v.spacingBefore || undefined, after: 40,
          ...(IND ? { left: IND, hanging: glyph ? IND : 0 } : {}),
          children: [
            ...(glyph ? [styledRun(sheet, 'heading2', { text: `${bullet}\t`, bold: true, size, font })] : []),
            ...lineRuns('heading2', r.lines, r.sep, { size, sepBold: true }),
          ],
        }))
        break
      }
      case 'details':
        // One plain italic line is one run, as the details line always was.
        out.push(r.lines.length === 1 && r.lines[0].every((t) => !t.bold && t.italic)
          ? para('details', r.lines[0].map((t) => t.text).join(r.sep), sized(stepPt(ctx.tokens, r.size)), { italic: true, color: SUBTLE_HEX, after: 80, indent: bodyIndent })
          : styledPara(sheet, 'details', {
            after: 80, left: bodyIndent?.left,
            children: lineRuns('details', r.lines, r.sep, { size: stepPt(ctx.tokens, r.size) * 2, italics: allItalic(r.lines) || undefined, color: SUBTLE_HEX }),
          }))
        break
      case 'facts':
        out.push(styledPara(sheet, 'facts', {
          after: 80, left: bodyIndent?.left,
          children: lineRuns('facts', [r.segs], r.sep, { size: stepPt(ctx.tokens, r.size - 1) * 2, italics: allItalic([r.segs]) || undefined, color: SUBTLE_HEX }),
        }))
        break
      case 'block': {
        const at = sized(stepPt(ctx.tokens, r.size))
        const small = sized(stepPt(ctx.tokens, r.small))
        switch (r.block) {
          case 'lead': if (v.plainBody) out.push(para('body', v.plainBody, at, { after: 80, indent: bodyIndent, ...lookOpts(v.blockLook?.lead) })); break
          case 'body': if (v.body) out.push(...richParagraphs('body', v.body, at, { after: 100, indent: bodyIndent })); break
          case 'points': out.push(...pointParas(v, at, bodyIndent, v.blockLook?.points)); break
          case 'tags': out.push(...tagParas(v, ctx, bodyIndent, v.blockLook?.tags, stepPt(ctx.tokens, r.small))); break
          case 'lines':
            v.extraLines.forEach((line, i) => {
              if (r.lines && (i < r.lines[0] || i >= r.lines[1])) return
              out.push(para('line', line, small, { color: SUBTLE_HEX, after: 40, indent: bodyIndent, ...lookOpts(v.lineLooks?.[i]) }))
            })
            break
          case 'links': out.push(...linkParas(v, ctx, stepPt(ctx.tokens, r.small) * 2, bodyIndent)); break
        }
        break
      }
    }
  }
  return out
}

/** A block's emphasis as paragraph options (only what is on). */
const lookOpts = (look: BlockLook | null | undefined): PStyle =>
  ({ ...(look?.bold ? { bold: true } : {}), ...(look?.italic ? { italic: true } : {}) })

/** A full item's points, one bullet paragraph each. */
function pointParas(v: ItemView, ctx: ExportCtx, bodyIndent: { left: number } | undefined, look?: BlockLook): Paragraph[] {
  const sz = ctx.tokens.bodyFontSizePt * 2
  const font = ctx.tokens.bodyFontDocx
  const { sheet } = ctx
  const lead = v.pointsLead
  const out: Paragraph[] = lead ? [styledPara(sheet, 'point', {
    keepNext: true, after: 40, left: bodyIndent?.left,
    children: [styledRun(sheet, 'point', { text: lead.text, bold: lead.bold, italics: lead.italic, font, size: sz })],
  })] : []
  for (const p of v.points) {
    // A point is one bullet line: flatten every paragraph of its body into it
    // rather than dropping all but the first.
    const runs = renderRuns('point', flattenBlocks(parseRichBlocks(p.body)), ctx, lookOpts(look), sz)
    out.push(styledPara(sheet, 'point', {
      after: 60,
      left: bodyIndent?.left,
      children: [
        styledRun(sheet, 'point', { text: p.label ? `• ${p.label}` : '• ', bold: !!p.label || look?.bold, italics: look?.italic, font, size: sz }),
        ...(p.label && runs.length ? [styledRun(sheet, 'point', { text: POINT_LABEL_SEP, bold: look?.bold, italics: look?.italic, font, size: sz })] : []),
        ...runs,
      ],
    }))
  }
  return out
}

/** A full item's tags: shaded chips, or the labelled inline list. */
function tagParas(
  v: ItemView, ctx: ExportCtx, bodyIndent: { left: number } | undefined, look?: BlockLook, sizePt = ctx.tokens.metaFontSizePt,
): Paragraph[] {
  const font = ctx.tokens.bodyFontDocx
  const { sheet } = ctx
  if (!v.tags.length) return []
  const szm = sizePt * 2
  // Chips carry the affordance visually, so they drop the label the inline
  // list needs — the same trade the preview makes. Word shades a RUN rather
  // than drawing a box, so a chip is a shaded run padded with spaces.
  const children = ctx.tokens.tagStyle === 'chips'
    ? chipRunsDocx('tags', v.tags, ctx.tokens, sheet, szm, look)
    : [
      ...(v.tagsLabel ? [styledRun(sheet, 'tags', { text: v.tagsLabel, italics: true, color: SUBTLE_HEX, font, size: szm })] : []),
      styledRun(sheet, 'tags', { text: v.tags.join(', '), bold: look?.bold, italics: look?.italic, color: SUBTLE_HEX, font, size: szm }),
    ]
  return [styledPara(sheet, 'tags', { before: 60, after: 100, left: bodyIndent?.left, children })]
}

/**
 * A real Word hyperlink. `href` already passed safeUrl.exportHref; the docx
 * library writes it as an external relationship and escapes the text.
 * Underlined in the subtle colour rather than Word's built-in blue, which
 * would clash with the view's own palette: that look is the Hyperlink style's.
 */
function linkRun(key: ParaStyleKey, l: ItemLink, ctx: ExportCtx, size: number, emph: { bold?: boolean; italic?: boolean } = {}): ExternalHyperlink {
  return new ExternalHyperlink({
    link: l.href,
    children: [styledRun(ctx.sheet, key, {
      text: l.text, color: SUBTLE_HEX, underline: true, size, font: ctx.tokens.bodyFontDocx,
      bold: emph.bold, italics: emph.italic,
    }, 'hyperlink')],
  })
}

function wrap(label: string, body: DocBlock[], ctx: ExportCtx): DocBlock[] {
  if (!body.length) return []
  const note = sectionNote(ctx.resolved, ctx.locale)
  const blocks: DocBlock[] = [
    ...(note?.position === 'below' ? [sectionNotePara(note, ctx.tokens, ctx.sheet, 'below')] : []),
    ...body,
    ...(note?.position === 'after' ? [sectionNotePara(note, ctx.tokens, ctx.sheet, 'after')] : []),
  ]
  if (ctx.resolved.hide_heading) return [topSpacer(ctx.tokens.itemGapTwips * 2), ...blocks]
  const aside = note?.position === 'beside' ? note : null
  return [sectionHeading(label, ctx.tokens, ctx.sheet, ctx.resolved.show_icon ? ctx.icon : null, aside), ...blocks]
}

// ─── Skill matrix table ────────────────────────────────────────────────────────

function matrixCell(
  text: string, tokens: StyleTokens, sheet: StyleSheet,
  opts: { bold?: boolean; width: number; padPt?: number; rule?: DividerSpec | null },
): TableCell {
  const pad = Math.round((opts.padPt ?? 2) * 20)
  const rule = opts.rule && opts.rule.kind !== 'none' ? opts.rule : null
  return new TableCell({
    width: { size: opts.width, type: WidthType.PERCENTAGE },
    margins: { top: pad, bottom: pad, right: 120 },
    ...(rule ? { borders: { bottom: {
      style: DIVIDER_BORDER[rule.kind as Exclude<DividerKind, 'none'>],
      size: Math.max(2, Math.round(rule.weightPt * 4)), color: rule.colorHex,
    } } } : {}),
    children: [styledPara(sheet, opts.bold ? 'tableHead' : 'matrixText', {
      children: [styledRun(sheet, opts.bold ? 'tableHead' : 'matrixText', {
        text,
        bold: opts.bold,
        size: tokens.smallFontSizePt * 2,
        font: tokens.bodyFontDocx,
        color: opts.bold ? tokens.accentHex : '374151',
      })],
    })],
  })
}

/** The competency-matrix table: skill × [category] × experience × proficiency × last used. */
function skillMatrixTable(
  rows: SkillMatrixRow[], showDates: boolean, tokens: StyleTokens, sheet: StyleSheet,
  locale: string, dateFormat: DateFormat, rowStyle: MatrixRowStyle,
): Table {
  const { header: labels, cells } = matrixCells(rows, locale, showDates, dateFormat)
  // Equal widths over the columns actually shown.
  const width = Math.round(100 / labels.length)
  const header = new TableRow({
    tableHeader: true,
    children: labels.map((label) => matrixCell(label, tokens, sheet, { bold: true, width })),
  })
  // Between body rows, the section's divider; never under the last row.
  const body = cells.map((row, i) => new TableRow({
    children: row.map((text) => matrixCell(text, tokens, sheet, {
      width, padPt: rowStyle.padPt, rule: i < rows.length - 1 ? rowStyle.rule : null,
    })),
  }))
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: TableBorders.NONE,
    rows: [header, ...body],
  })
}

