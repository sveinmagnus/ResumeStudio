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
  TableBorders, WidthType, VerticalAlign, LineRuleType, ShadingType, TableLayoutType,
  ExternalHyperlink, Tab, TabStopType,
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
  type SummaryView, type ItemLink, type TextRun as SummaryRun, summaryRuns,
} from '../views/sectionCatalog'
import {
  headingSep,
  fullItemLayout, tabulatedColumns, tabulatedShares, orderedSegments, orderedColumns, blockOrderOf, columnChunks, SUMMARY_COLUMN_GAP_EM,
  segmentColumns, tabStopsEm, attributionRuns, mergeRuns, POINT_LABEL_SEP,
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

const SUBTLE_HEX = '666666'
const FAINT_HEX  = '888888'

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
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

interface PStyle {
  italic?: boolean; bold?: boolean; color?: string; after?: number; before?: number
  /** Paragraph left / hanging indent in twips (used by the item-bullet layout). */
  indent?: { left?: number; hanging?: number }
}

function para(text: string, ctx: ExportCtx, opts: PStyle = {}): Paragraph {
  return new Paragraph({
    spacing: { before: opts.before, after: opts.after ?? 60 },
    indent: opts.indent,
    children: [new TextRun({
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
function richParagraphs(html: string, ctx: ExportCtx, opts: PStyle = {}): Paragraph[] {
  const blocks = parseRichBlocks(html)
  if (!blocks.length) return []
  const out: Paragraph[] = []
  const fontSize = ctx.tokens.bodyFontSizePt * 2
  blocks.forEach((block, i) => {
    const runs = renderRuns(block.runs, ctx, opts, fontSize)
    // Between two paragraphs of the same body: the shared 1.5-line gap. After
    // the LAST one: the caller's gap to whatever follows the block (the DOCX
    // twin of `p:last-child { margin-bottom: 0 }` plus a container margin).
    const last = i === blocks.length - 1
    if (block.kind === 'paragraph') {
      out.push(new Paragraph({
        spacing: {
          before: i === 0 ? opts.before : undefined,
          after: last ? (opts.after ?? ctx.tokens.paraGapTwips) : ctx.tokens.paraGapTwips,
        },
        indent: opts.indent,
        children: runs,
      }))
      return
    }
    const marker = block.ordered ? `${block.index}. ` : '• '
    out.push(new Paragraph({
      spacing: { after: 30 },
      indent: { left: (opts.indent?.left ?? 0) + 360 + block.level * 360 },
      children: [
        new TextRun({ text: marker, font: ctx.tokens.bodyFontDocx, color: opts.color, size: fontSize }),
        ...runs,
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
function renderRuns(runs: RichRun[], ctx: ExportCtx, opts: PStyle, fontSize: number): TextRun[] {
  const out: TextRun[] = []
  for (const r of runs) {
    const common = {
      bold: r.bold ?? opts.bold,
      italics: r.italic ?? opts.italic,
      underline: r.underline ? {} : undefined,
      color: opts.color,
      size: fontSize,
      font: ctx.tokens.bodyFontDocx,
    }
    r.text.split('\n').forEach((piece, i) => {
      if (!i && !piece) return
      out.push(new TextRun({ ...common, text: piece, ...(i ? { break: 1 } : {}) }))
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
  label: string, tokens: StyleTokens, icon: string | null = null, aside: SectionNote | null = null,
): Paragraph {
  const svg = icon ? sectionIconDataUri(icon, tokens.accentHex) : null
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
      new TextRun({ text: '  ', size: tokens.h2Pt * 2, font: tokens.headingFontDocx }),
    ]
    : []
  return new Paragraph({
    spacing: { before: tokens.itemGapTwips * 2, after: tokens.sectionHeadingAfterTwips },
    border: { bottom: { color: tokens.accentHex, space: 1, style: BorderStyle.SINGLE, size: 8 } },
    children: [
      ...iconRuns,
      new TextRun({
        text: label.toUpperCase(),
        bold: true,
        color: tokens.headingHex,
        size: tokens.h2Pt * 2,
        font: tokens.headingFontDocx,
      }),
      ...(aside
        ? [new TextRun({ text: `   ${aside.text}`, italics: aside.italic, bold: aside.bold || undefined, color: SUBTLE_HEX, size: tokens.metaFontSizePt * 2, font: tokens.bodyFontDocx })]
        : []),
    ],
  })
}

/** A section note as its own paragraph — below the heading or after the items. */
function sectionNotePara(note: SectionNote, tokens: StyleTokens, where: 'below' | 'after'): Paragraph {
  const gap = Math.round(tokens.itemGapTwips * note.gapScale)
  return new Paragraph({
    spacing: where === 'below' ? { after: gap } : { before: Math.round(gap / 2) },
    alignment: logoAlign(note.align),
    children: [new TextRun({
      text: note.text, italics: note.italic, bold: note.bold || undefined,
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
function chipRunsDocx(list: readonly string[], tokens: StyleTokens, size: number, look?: BlockLook): TextRun[] {
  const chip = tagChipHex(tokens.accentHex)
  const font = tokens.bodyFontDocx
  return list.flatMap((t, i) => [
    ...(i ? [new TextRun({ text: ' ', font, size })] : []),
    new TextRun({
      text: ` ${t} `, color: tokens.accentHex, font, size,
      bold: look?.bold || undefined, italics: look?.italic || undefined,
      shading: { type: ShadingType.SOLID, fill: chip, color: 'auto' },
    }),
  ])
}

/** The hanging indent of a bulleted summary line, in twips. */
const SUMMARY_BULLET_IND = 220

/** A summary line as one paragraph: its segments, then its trailing short description. */
function summaryLine(
  segments: SummarySegment[], trail: readonly SummaryRun[], sep: string, ctx: ExportCtx,
  tabs?: { view: SummaryView; stopsEm: readonly number[] | null },
  bullet: string | null = null,
): Paragraph {
  const size = ctx.tokens.smallFontSizePt * 2
  const font = ctx.tokens.bodyFontDocx
  const children: TextRun[] = []
  // A bullet hangs in the indent; the first tab carries the text to it.
  const ind = bullet ? SUMMARY_BULLET_IND : 0
  if (bullet) children.push(new TextRun({ text: bullet, bold: true, size, font }), new TextRun({ children: [new Tab()], size, font }))
  const pushSegs = (segs: readonly SummarySegment[]) => {
    for (const g of segs) {
      if (g.joiner) children.push(new TextRun({ text: g.joiner, size, font }))
      if (g.list && ctx.tokens.tagStyle === 'chips') { children.push(...chipRunsDocx(g.list, ctx.tokens, size)); continue }
      children.push(new TextRun({
        text: g.text, size, font,
        bold: g.bold || undefined,
        italics: g.italic || undefined,
        color: g.anchor ? undefined : SUBTLE_HEX,
      }))
    }
  }
  // Tab stops are Word's own: a left stop per column boundary, and a tab
  // character where each column starts, so Word lines the columns up.
  const cols = tabs?.stopsEm ? segmentColumns(tabs.view, segments) : null
  const stops = cols && tabs?.stopsEm ? tabs.stopsEm : null
  if (cols && stops) {
    cols.forEach((c, i) => {
      if (i) children.push(new TextRun({ children: [new Tab()], size, font }))
      pushSegs(c)
    })
  } else {
    pushSegs(segments)
  }
  if (trail.length) {
    const lead = children.length > (bullet ? 2 : 0) && !(cols && cols[cols.length - 1].length === 0)
    // One run for a plain trail, as it always was; split only to draw a bold part.
    if (!trail.some((r) => r.bold || r.italic)) {
      children.push(new TextRun({ text: `${lead ? sep : ''}${trail.map((r) => r.text).join('')}`, color: SUBTLE_HEX, size, font }))
    } else {
      if (lead) children.push(new TextRun({ text: sep, color: SUBTLE_HEX, size, font }))
      for (const r of trail) children.push(new TextRun({ text: r.text, bold: r.bold || undefined, italics: r.italic || undefined, color: SUBTLE_HEX, size, font }))
    }
  }
  return new Paragraph({
    spacing: { after: Math.max(30, ctx.tokens.itemGapTwips / 3) },
    ...(ind ? { indent: { left: ind, hanging: ind } } : {}),
    ...(stops || ind ? {
      tabStops: [
        ...(ind ? [{ type: TabStopType.LEFT, position: ind }] : []),
        ...(stops ?? []).map((em) => ({ type: TabStopType.LEFT, position: ind + Math.round(em * ctx.tokens.smallFontSizePt * 20) })),
      ],
    } : {}),
    children,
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
): { lead: Paragraph[]; contact: Paragraph[] } {
  const out: Paragraph[] = []
  out.push(new Paragraph({
    spacing: { after: 60 },
    children: [new TextRun({
      text: r.full_name,
      bold: true,
      size: (header.name_style.size_pt ?? baseTokens.h1Pt) * 2,
      font: resolveFontDocx(header.name_style.font, baseTokens.bodyFontId),
      color: baseTokens.headingHex,
    })],
  }))
  const titleText = viewTitle(store, view, locale)
  if (titleText) {
    out.push(new Paragraph({
      spacing: { after: 120 },
      children: [new TextRun({
        text: titleText,
        size: (header.title_style.size_pt ?? baseTokens.smallFontSizePt + 1) * 2,
        font: resolveFontDocx(header.title_style.font, baseTokens.bodyFontId),
        color: '444444',
      })],
    }))
  }
  const contact: Paragraph[] = []
  const lines = buildHeaderLines(header, r, store, locale, view.excluded_item_ids)
  const sz = baseTokens.metaFontSizePt * 2
  lines.forEach((line, li) => {
    const runs: TextRun[] = []
    line.forEach((seg, i) => {
      if (i > 0) runs.push(new TextRun({ text: header.separator, color: FAINT_HEX, size: sz, font: baseTokens.bodyFontDocx }))
      if (seg.label) runs.push(new TextRun({ text: seg.label, color: FAINT_HEX, size: sz, font: baseTokens.bodyFontDocx }))
      runs.push(new TextRun({ text: seg.value, color: SUBTLE_HEX, size: sz, font: baseTokens.bodyFontDocx }))
    })
    contact.push(new Paragraph({ spacing: { after: li === lines.length - 1 ? 200 : 30 }, children: runs }))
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

    const { lead, contact } = buildIdentityParagraphs(r, header, store, view, locale, baseTokens)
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
    children.push(new Paragraph({
      spacing: {
        before: i === 0 ? 80 : undefined,
        after: i === introParas.length - 1 ? 220 : baseTokens.paraGapTwips,
      },
      alignment: AlignmentType.LEFT,
      children: [new TextRun({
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
    const ctx: ExportCtx = { locale, detail: def.detail, resolved, tokens: deriveTokens(resolved), icon: def.icon }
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
      children.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: i === 0 && footer.separator === 'none' ? 280 : 0 },
        children: [new TextRun({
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
    styles: {
      default: {
        document: {
          run: { font: baseTokens.bodyFontDocx, size: baseTokens.bodyFontSizePt * 2 },
          // Density sets line height in the preview and the PDF; Word takes it
          // as a multiple of single spacing (240 twips), so the same three
          // densities read the same in all three rather than only two.
          paragraph: {
            spacing: { line: Math.round(baseTokens.lineHeight * 240), lineRule: LineRuleType.AUTO },
          },
        },
      },
    },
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

  const blob = await Packer.toBlob(doc)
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

  const run = (text: string, o: { bold?: boolean; color?: string; size?: number } = {}) =>
    new TextRun({ text, bold: o.bold, color: o.color, size: o.size ?? sz, font })
  const line = (text: string, o: { bold?: boolean; color?: string; size?: number; after?: number; align?: (typeof AlignmentType)[keyof typeof AlignmentType] } = {}) =>
    new Paragraph({ spacing: { after: o.after ?? 120 }, alignment: o.align, children: [run(text, o)] })

  const children: Paragraph[] = []

  if (parts.senderName) children.push(line(parts.senderName, { bold: true, color: accent, size: sz + 10, after: 40 }))
  if (parts.senderContact.length) children.push(line(parts.senderContact.join('  ·  '), { color: '333333', size: sz - 2, after: 320 }))
  if (parts.dateline) children.push(line(parts.dateline, { after: 320 }))
  for (const rl of parts.recipient) children.push(line(rl, { after: 40 }))
  if (parts.recipient.length) children[children.length - 1] = line(parts.recipient[parts.recipient.length - 1], { after: 320 })
  if (parts.subject) children.push(line(parts.subject, { bold: true, after: 280 }))
  if (parts.greeting) children.push(line(parts.greeting, { after: 200 }))
  for (const p of parts.paragraphs) children.push(line(p, { after: 200, align: AlignmentType.JUSTIFIED }))
  if (parts.closing) children.push(line(parts.closing, { after: 40 }))
  if (parts.senderName) children.push(line(parts.senderName, { bold: true }))

  const doc = new Document({
    styles: { default: { document: { run: { font, size: sz } } } },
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
  const blob = await Packer.toBlob(doc)
  downloadBlob(blob, exportFilename(store.resume?.full_name, letter.name || 'cover-letter', 'docx'))
}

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
function tabulatedSummary(summaries: SummaryView[], tokens: StyleTokens, divider: DividerSpec): Table | null {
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
            ? [new Paragraph({ spacing: { after: 0 }, children: chipRunsDocx(lists.get(c)!, tokens, size) })]
            : text.split(NEWLINE).map((line) => new Paragraph({
            spacing: { after: 0 },
            children: [new TextRun({
              text: line, size, font: tokens.bodyFontDocx,
              bold: (c !== 'sep' && bold.has(c)) || undefined,
              italics: (c !== 'sep' && italic.has(c)) || undefined,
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
        : sectionHeading(label, ctx.tokens, ctx.resolved.show_icon ? ctx.icon : null)
      return [head, skillMatrixTable(plan.rows, !ctx.resolved.hide_dates, ctx.tokens, ctx.locale, ctx.resolved.date_format, matrixRowStyle(ctx.resolved, ctx.tokens))]
    }
    case 'tabulated': {
      // Null when no part has a column to draw.
      const table = tabulatedSummary(plan.summaries, ctx.tokens, ctx.resolved.item_divider ? spec : { ...spec, kind: 'none' })
      return table ? wrap(label, [table], ctx) : []
    }
    case 'summary': {
      // The section's tab stops, from every summary line it draws.
      const stopsEm = tabStopsEm(plan.lines)
      // Each line at the section's size for it (viewStyle.stepPt).
      const line1: ExportCtx = { ...ctx, tokens: { ...ctx.tokens, smallFontSizePt: stepPt(ctx.tokens, ctx.resolved.summary_sizes.line1) } }
      const line2: ExportCtx = { ...ctx, tokens: { ...ctx.tokens, bodyFontSizePt: stepPt(ctx.tokens, ctx.resolved.summary_sizes.line2) } }
      blocks = plan.lines.map((s) => {
        const out: Paragraph[] = [summaryLine(orderedSegments(s), summaryRuns(s.trail, s.trailSegs), headingSep(s), line1, { view: s, stopsEm }, bullet)]
        const below = summaryRuns(s.below, s.belowSegs)
        if (below.length === 1 && !below[0].bold && !below[0].italic) {
          out.push(para(below[0].text, line2, { color: SUBTLE_HEX, after: 60, ...(bullet ? { indent: { left: SUMMARY_BULLET_IND } } : {}) }))
        } else if (below.length) {
          out.push(new Paragraph({
            spacing: { after: 60 },
            ...(bullet ? { indent: { left: SUMMARY_BULLET_IND } } : {}),
            children: below.map((r) => new TextRun({
              text: r.text, bold: r.bold || undefined, italics: r.italic || undefined, color: SUBTLE_HEX,
              size: line2.tokens.bodyFontSizePt * 2, font: ctx.tokens.bodyFontDocx,
            })),
          }))
        }
        return out
      })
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
  const out: Paragraph[] = []

  if (v.layout === 'inline') {
    out.push(new Paragraph({
      spacing: { after: 30 },
      children: [
        new TextRun({ text: v.title, bold: true, font, size: sz }),
        ...(v.meta.length ? [new TextRun({ text: `${headingSep(v)}${v.meta.join(' · ')}`, font, size: sz })] : []),
      ],
    }))
    // A split Europass passport drops below the line, one level per line.
    for (const l of v.extraLines.filter(Boolean)) {
      out.push(new Paragraph({
        spacing: { after: 20 }, indent: { left: 240 },
        children: [new TextRun({ text: l, font, size: ctx.tokens.metaFontSizePt * 2, color: '666666' })],
      }))
    }
    return out
  }

  if (v.layout === 'quote') {
    const quoted = quoteRich(v)
    const name = attributionRuns(v)
    // Signed with a dash after the quote; a leading attribution has none.
    const dash = v.quoteFirst ? '— ' : ''
    const attrib = (after: number) => new Paragraph({
      spacing: { after },
      children: [
        ...(name.length
          ? mergeRuns([{ text: dash, bold: false }, ...name])
            .map((r) => new TextRun({ text: r.text, bold: r.bold || undefined, italics: r.italic || undefined, color: SUBTLE_HEX, font, size: sz }))
          : []),
        ...v.links.flatMap((l, i) => [
          new TextRun({ text: name.length || i ? ' · ' : dash, color: SUBTLE_HEX, font, size: sz }),
          linkRun(l, ctx, sz),
        ]),
      ],
    })
    const hasAttrib = name.length > 0 || v.links.length > 0
    if (v.quoteFirst) {
      if (quoted) out.push(...richParagraphs(quoted, ctx, { italic: true, after: hasAttrib ? 40 : 120 }))
      if (hasAttrib) out.push(attrib(120))
    } else {
      if (hasAttrib) out.push(attrib(quoted ? 40 : 120))
      if (quoted) out.push(...richParagraphs(quoted, ctx, { italic: true, after: 120 }))
    }
    return out
  }

  // Item bullets (opt-in): a hanging indent puts the glyph in the margin and
  // indents every content paragraph so it lines up under the heading. `IND` is
  // ~0.18". The glyph rides the title line via a leading run + tab; with no
  // title (rare — only a heading-less profile block) the content is still
  // indented, just without a glyph.
  const IND = bullet ? 260 : 0
  const bodyIndent = IND ? { left: IND } : undefined
  if (v.rows) return [...out, ...rowsDocx(v, v.rows, ctx, bullet, IND)]

  // The date rides the details line, in the slot the view's full-item layout
  // asks for — not hung off the end of the title, which ignored the setting.
  const { metaSegs, metaFirst } = fullItemLayout(v)
  const head: Paragraph[] = []
  if (v.title) {
    const titleSize = v.titleStyle === 'large' ? (ctx.tokens.h3Pt + 1) * 2 : sz
    head.push(new Paragraph({
      spacing: { before: v.spacingBefore || undefined, after: 40 },
      indent: IND ? { left: IND, hanging: IND } : undefined,
      children: [
        ...(bullet ? [new TextRun({ text: `${bullet}\t`, bold: true, size: titleSize, font })] : []),
        ...(v.titleSegs
          ? v.titleSegs.flatMap((t, i) => [
            ...(i ? [new TextRun({ text: headingSep(v), bold: true, size: titleSize, font })] : []),
            new TextRun({ text: t.text, bold: t.bold, italics: t.italic || undefined, size: titleSize, font }),
          ])
          : [new TextRun({ text: v.title, bold: true, size: titleSize, font })]),
      ],
    }))
  }
  // A line of facts, each part with its own weight: the details line, and
  // any run of facts placed between blocks.
  const factsPara = (segs: ReadonlyArray<{ text: string; bold: boolean }>) => new Paragraph({
    spacing: { after: 80 }, indent: bodyIndent,
    children: segs.flatMap((m, i) => [
      ...(i ? [new TextRun({ text: ' · ', italics: true, color: SUBTLE_HEX, size: sz, font })] : []),
      new TextRun({ text: m.text, italics: true, bold: m.bold || undefined, color: SUBTLE_HEX, size: sz, font }),
    ]),
  })
  const metaPara = !metaSegs.length ? []
    : !metaSegs.some((m) => m.bold)
      ? [para(metaSegs.map((m) => m.text).join(' · '), ctx, { italic: true, color: SUBTLE_HEX, after: 80, indent: bodyIndent })]
      : [factsPara(metaSegs)]
  out.push(...(metaFirst ? [...metaPara, ...head] : [...head, ...metaPara]))
  // The blocks, in the order the view's part list put them.
  let factIdx = 0
  for (const block of blockOrderOf(v)) {
    switch (block) {
      case 'lead': if (v.plainBody) out.push(para(v.plainBody, ctx, { after: 80, indent: bodyIndent })); break
      case 'body': if (v.body) out.push(...richParagraphs(v.body, ctx, { after: 100, indent: bodyIndent })); break
      case 'points': out.push(...pointParas(v, ctx, bodyIndent)); break
      case 'tags': out.push(...tagParas(v, ctx, bodyIndent)); break
      case 'lines':
        for (const line of v.extraLines) out.push(para(line, ctx, { color: SUBTLE_HEX, after: 40, indent: bodyIndent }))
        break
      case 'links': out.push(...linkParas(v, ctx, ctx.tokens.bodyFontSizePt * 2, bodyIndent)); break
      case 'facts': {
        const segs = v.factLines?.[factIdx++] ?? []
        if (segs.length) out.push(factsPara(segs))
        break
      }
    }
  }
  return out
}

/** An item's link lines: the view's lead-in, then the link, spaced by the density. */
function linkParas(v: ItemView, ctx: ExportCtx, size: number, indent: { left: number } | undefined): Paragraph[] {
  const line = v.linkLine
  const emph = { bold: line?.bold, italic: line?.italic }
  return v.links.map((l) => new Paragraph({
    spacing: { before: ctx.tokens.paraGapTwips, after: Math.round(ctx.tokens.paraGapTwips / 2) }, indent,
    children: [
      ...(line?.lead ? [new TextRun({
        text: `${line.lead} `, color: SUBTLE_HEX, size, font: ctx.tokens.bodyFontDocx,
        bold: line.leadBold || undefined, italics: line.leadItalic || undefined,
      })] : []),
      linkRun(l, ctx, size, emph),
    ],
  }))
}

/**
 * A grouped full item's rows (lib/views/itemParts → buildFull), each at its
 * group's size. A part set to start a new line breaks its row inside the same
 * paragraph, so a two-line heading keeps together. The bullet rides the heading.
 */
function rowsDocx(v: ItemView, rows: readonly ItemRow[], ctx: ExportCtx, bullet: string | null, IND: number): Paragraph[] {
  const font = ctx.tokens.bodyFontDocx
  const bodyIndent = IND ? { left: IND } : undefined
  const sized = (pt: number): ExportCtx => ({ ...ctx, tokens: { ...ctx.tokens, bodyFontSizePt: pt } })
  // A line of facts whose parts are ALL italic is set italic as a whole,
  // joiners included, as it always printed; otherwise each run carries its own.
  const allItalic = (lines: ReadonlyArray<readonly SummaryRun[]>) => lines.every((l) => l.every((t) => t.italic))
  const lineRuns = (lines: ReadonlyArray<readonly SummaryRun[]>, sep: string, run: { size: number; italics?: boolean; color?: string; sepBold?: boolean }) =>
    lines.flatMap((line, li) => line.flatMap((t, i) => [
      ...(i ? [new TextRun({ text: sep, bold: run.sepBold || undefined, italics: run.italics, color: run.color, size: run.size, font })] : []),
      new TextRun({ text: t.text, bold: t.bold || undefined, italics: run.italics || t.italic || undefined, color: run.color, size: run.size, font, ...(li && !i ? { break: 1 } : {}) }),
    ]))
  const out: Paragraph[] = []
  let bulletDrawn = false
  for (const r of rows) {
    switch (r.kind) {
      case 'heading': {
        const size = (stepPt(ctx.tokens, r.size, true) + (v.titleStyle === 'large' ? 1 : 0)) * 2
        const glyph = bullet && !bulletDrawn
        bulletDrawn = true
        out.push(new Paragraph({
          spacing: { before: v.spacingBefore || undefined, after: 40 },
          indent: IND ? { left: IND, hanging: glyph ? IND : 0 } : undefined,
          children: [
            ...(glyph ? [new TextRun({ text: `${bullet}\t`, bold: true, size, font })] : []),
            ...lineRuns(r.lines, r.sep, { size, sepBold: true }),
          ],
        }))
        break
      }
      case 'details':
        // One plain italic line is one run, as the details line always was.
        out.push(r.lines.length === 1 && r.lines[0].every((t) => !t.bold && t.italic)
          ? para(r.lines[0].map((t) => t.text).join(r.sep), sized(stepPt(ctx.tokens, r.size)), { italic: true, color: SUBTLE_HEX, after: 80, indent: bodyIndent })
          : new Paragraph({
            spacing: { after: 80 }, indent: bodyIndent,
            children: lineRuns(r.lines, r.sep, { size: stepPt(ctx.tokens, r.size) * 2, italics: allItalic(r.lines) || undefined, color: SUBTLE_HEX }),
          }))
        break
      case 'facts':
        out.push(new Paragraph({
          spacing: { after: 80 }, indent: bodyIndent,
          children: lineRuns([r.segs], r.sep, { size: stepPt(ctx.tokens, r.size - 1) * 2, italics: allItalic([r.segs]) || undefined, color: SUBTLE_HEX }),
        }))
        break
      case 'block': {
        const at = sized(stepPt(ctx.tokens, r.size))
        const small = sized(stepPt(ctx.tokens, r.size - 1))
        switch (r.block) {
          case 'lead': if (v.plainBody) out.push(para(v.plainBody, at, { after: 80, indent: bodyIndent, ...lookOpts(v.blockLook?.lead) })); break
          case 'body': if (v.body) out.push(...richParagraphs(v.body, at, { after: 100, indent: bodyIndent })); break
          case 'points': out.push(...pointParas(v, at, bodyIndent, v.blockLook?.points)); break
          case 'tags': out.push(...tagParas(v, ctx, bodyIndent, v.blockLook?.tags)); break
          case 'lines':
            v.extraLines.forEach((line, i) => out.push(para(line, small, { color: SUBTLE_HEX, after: 40, indent: bodyIndent, ...lookOpts(v.lineLooks?.[i]) })))
            break
          case 'links': out.push(...linkParas(v, ctx, stepPt(ctx.tokens, r.size - 1) * 2, bodyIndent)); break
        }
        break
      }
    }
  }
  return out
}

/** A full item's points, one bullet paragraph each. */
/** A block's emphasis as paragraph options (only what is on). */
const lookOpts = (look: BlockLook | null | undefined): PStyle =>
  ({ ...(look?.bold ? { bold: true } : {}), ...(look?.italic ? { italic: true } : {}) })

function pointParas(v: ItemView, ctx: ExportCtx, bodyIndent: { left: number } | undefined, look?: BlockLook): Paragraph[] {
  const sz = ctx.tokens.bodyFontSizePt * 2
  const font = ctx.tokens.bodyFontDocx
  const out: Paragraph[] = []
  for (const p of v.points) {
    // A point is one bullet line: flatten every paragraph of its body into it
    // rather than dropping all but the first.
    const runs = renderRuns(flattenBlocks(parseRichBlocks(p.body)), ctx, lookOpts(look), sz)
    out.push(new Paragraph({
      spacing: { after: 60 },
      indent: bodyIndent,
      children: [
        new TextRun({ text: p.label ? `• ${p.label}` : '• ', bold: !!p.label || look?.bold || undefined, italics: look?.italic || undefined, font, size: sz }),
        ...(p.label && runs.length ? [new TextRun({ text: POINT_LABEL_SEP, bold: look?.bold || undefined, italics: look?.italic || undefined, font, size: sz })] : []),
        ...runs,
      ],
    }))
  }
  return out
}

/** A full item's tags: shaded chips, or the labelled inline list. */
function tagParas(v: ItemView, ctx: ExportCtx, bodyIndent: { left: number } | undefined, look?: BlockLook): Paragraph[] {
  const font = ctx.tokens.bodyFontDocx
  if (!v.tags.length) return []
  const szm = ctx.tokens.metaFontSizePt * 2
  // Chips carry the affordance visually, so they drop the label the inline
  // list needs — the same trade the preview makes. Word shades a RUN rather
  // than drawing a box, so a chip is a shaded run padded with spaces.
  const children = ctx.tokens.tagStyle === 'chips'
    ? chipRunsDocx(v.tags, ctx.tokens, szm, look)
    : [
      ...(v.tagsLabel ? [new TextRun({ text: v.tagsLabel, italics: true, color: SUBTLE_HEX, font, size: szm })] : []),
      new TextRun({ text: v.tags.join(', '), bold: look?.bold || undefined, italics: look?.italic || undefined, color: SUBTLE_HEX, font, size: szm }),
    ]
  return [new Paragraph({ spacing: { before: 60, after: 100 }, indent: bodyIndent, children })]
}

/**
 * A real Word hyperlink. `href` already passed safeUrl.exportHref; the docx
 * library writes it as an external relationship and escapes the text.
 * Underlined in the subtle colour rather than Word's built-in blue, which
 * would clash with the view's own palette.
 */
function linkRun(l: ItemLink, ctx: ExportCtx, size: number, emph: { bold?: boolean; italic?: boolean } = {}): ExternalHyperlink {
  return new ExternalHyperlink({
    link: l.href,
    children: [new TextRun({
      text: l.text, color: SUBTLE_HEX, underline: {}, size, font: ctx.tokens.bodyFontDocx,
      bold: emph.bold || undefined, italics: emph.italic || undefined,
    })],
  })
}

function wrap(label: string, body: DocBlock[], ctx: ExportCtx): DocBlock[] {
  if (!body.length) return []
  const note = sectionNote(ctx.resolved, ctx.locale)
  const blocks: DocBlock[] = [
    ...(note?.position === 'below' ? [sectionNotePara(note, ctx.tokens, 'below')] : []),
    ...body,
    ...(note?.position === 'after' ? [sectionNotePara(note, ctx.tokens, 'after')] : []),
  ]
  if (ctx.resolved.hide_heading) return [topSpacer(ctx.tokens.itemGapTwips * 2), ...blocks]
  const aside = note?.position === 'beside' ? note : null
  return [sectionHeading(label, ctx.tokens, ctx.resolved.show_icon ? ctx.icon : null, aside), ...blocks]
}

// ─── Skill matrix table ────────────────────────────────────────────────────────

function matrixCell(
  text: string, tokens: StyleTokens,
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
    children: [new Paragraph({
      children: [new TextRun({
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
  rows: SkillMatrixRow[], showDates: boolean, tokens: StyleTokens,
  locale: string, dateFormat: DateFormat, rowStyle: MatrixRowStyle,
): Table {
  const { header: labels, cells } = matrixCells(rows, locale, showDates, dateFormat)
  // Equal widths over the columns actually shown.
  const width = Math.round(100 / labels.length)
  const header = new TableRow({
    tableHeader: true,
    children: labels.map((label) => matrixCell(label, tokens, { bold: true, width })),
  })
  // Between body rows, the section's divider; never under the last row.
  const body = cells.map((row, i) => new TableRow({
    children: row.map((text) => matrixCell(text, tokens, {
      width, padPt: rowStyle.padPt, rule: i < rows.length - 1 ? rowStyle.rule : null,
    })),
  }))
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: TableBorders.NONE,
    rows: [header, ...body],
  })
}

