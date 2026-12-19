/**
 * Resume Studio — PDF export (vector, client-side)
 *
 * Renders a ResumeView straight to a downloadable .pdf using `pdfmake`, so the
 * user gets a one-click file instead of the browser print dialog. It mirrors
 * the DOCX exporter (lib/export/exporter.ts): the view filter (lib/views/viewFilter) is
 * applied first, then the surviving content is walked in the view's section
 * order — honouring per-section detail (off/summary/full) and style overrides —
 * through the SAME section-descriptor catalog (lib/views/sectionCatalog). Section
 * semantics live in the catalog; this module only owns pdfmake layout.
 *
 * Like the DOCX path, the PDF is its OWN rendering engine (pdfmake, not the
 * browser), so the layout is close to but not pixel-identical with the HTML
 * preview — the same deliberate divergence DOCX has. Text stays vector and
 * selectable. Fonts use pdfmake's bundled Roboto (the brand's Open Sans
 * Condensed / Ubuntu aren't embedded); headings still carry the brand navy and
 * weight so the document reads on-brand.
 *
 * This module pulls in pdfmake (~1.5 MB with its font vfs), so it MUST be
 * lazy-imported by the caller:
 *   const { exportPdf } = await import('./pdfExporter')
 */

import type {
  ResumeStore, ResumeView, Resume, LocalizedString, SectionDetail,
  ViewHeaderConfig, FooterSeparator, CoverLetter, FullLayout, SummaryLayout,
} from '../../../shared/types'
import { resolveLetterParts } from './coverLetter'
import { localizedSectionHeading } from '../core/sections'
import { resolve, type DateFormat } from '../core/locales'
import { xs, fmtYears } from './exportStrings'
import {
  SECTION_CATALOG,
  type AnyItem as CatalogItem, type CatalogCtx, type ItemView,
  type SummaryView, type ItemLink, type TextRun as SummaryRun, summaryRuns,
} from '../views/sectionCatalog'
import {
  headingSep,
  fullItemLayout, tabulatedColumns, columnChunks, SUMMARY_COLUMN_GAP_EM, tabulatedShares, lineSegments, gridColumns, blockOrderOf,
  segmentColumns, tabStopsEm, attributionRuns, mergeRuns,
  type SummarySegment, type Slot,
} from '../views/itemLayout'
import { skillMatrixRows, fmtLastUsed, fmtProficiency, matrixRowStyle, type SkillMatrixRow, type MatrixRowStyle } from '../views/skillMatrix'
import { applyView, viewIntroParagraphs, viewTitle } from '../views/viewFilter'
import { planViewSections, sectionItems, renderKeyFor } from '../views/viewSectionPlan'
import {
  withFitStep, breakKeys, spillBlocks, blockSpans, fitSpills, breakRecorder, BREAK_ID_PREFIX,
  NO_FIT, sameFit, type SpillFit, type BreakRecord,
} from '../views/pageBreaks'
import { parseRichBlocks } from '../core/richText'
import {
  deriveTokens, dividerSpec, tagChipHex, resolveSectionStyle, sectionHeadingText, sectionNote, kqVisibility, bulletGlyph,
  withDefaults, withResolvedFonts, resolveFontPdf,
  type ResolvedSectionStyle, type StyleTokens, type DividerSpec,
} from '../views/viewStyle'
import type { GlobalFonts } from '../views/fonts'
import { sectionIconSvg } from './sectionIcon'
// Type-only: erased at compile time, so this does NOT pull pdfmake into any
// bundle that imports this module — the library stays behind the lazy imports
// in loadPdfMake().
import type { FontContainer, FooterFn, PdfMakeStatic } from 'pdfmake/build/pdfmake'
import { withHeaderDefaults, withFooterDefaults, buildHeaderLines, buildCopyrightLine, footerLines } from '../views/viewHeader'
import { imageInfoFromDataUrl, applyShapeMaskToDataUrl, type ImageInfo } from '../core/image'
import { exportFilename } from './exportFilename'
import { quoteRich } from '../views/itemParts'

// ─── Colors (match the DOCX exporter's subtle/faint greys) ──────────────────
const INK = '#222222'
const META = '#333333'
const SUBTLE = '#666666'
const FAINT = '#888888'
const TITLE_INK = '#444444'

// A4 width in points; content width is derived from the page margins.
const A4_WIDTH_PT = 595.28

// pdfmake's doc definition is a loose, self-validating shape — model nodes as
// records rather than pulling in @types/pdfmake for its sprawling union.
type PdfNode = Record<string, unknown> | string
type Margin = [number, number, number, number]

interface ExportCtx {
  locale: string
  detail: SectionDetail
  resolved: ResolvedSectionStyle
  tokens: StyleTokens
  /** The section's lucide icon name, drawn before the heading when enabled. */
  icon: string
}

// The style tokens are twips; pdfmake measures in points.
const twip = (t: number): number => t / 20

function L(ls: LocalizedString | undefined, locale: string): string {
  return resolve(ls, locale)
}

// ─── Text helpers ───────────────────────────────────────────────────────────

interface PStyle { italics?: boolean; bold?: boolean; color?: string; bottom?: number; size?: number }

function para(text: string, tokens: StyleTokens, opts: PStyle = {}): PdfNode {
  return {
    text,
    italics: opts.italics,
    bold: opts.bold,
    color: opts.color ?? INK,
    fontSize: opts.size ?? tokens.bodyFontSizePt,
    margin: [0, 0, 0, opts.bottom ?? 4] as Margin,
  }
}

/** A summary's line two: `para` with each run keeping its own bold. */
function runsPara(runs: readonly SummaryRun[], tokens: StyleTokens): PdfNode {
  return {
    text: runs.map((r) => ({ text: r.text, ...(r.bold ? { bold: true } : {}) })),
    color: SUBTLE,
    fontSize: tokens.bodyFontSizePt,
    margin: [0, 0, 0, 3] as Margin,
  }
}

/** Rich-text value → pdfmake paragraphs / bullet lines (mirrors richParagraphs). */
function richToPdf(html: string, tokens: StyleTokens, opts: PStyle = {}): PdfNode[] {
  const blocks = parseRichBlocks(html)
  if (!blocks.length) return []
  const out: PdfNode[] = []
  const fontSize = tokens.bodyFontSizePt
  blocks.forEach((block, i) => {
    const runs = block.runs.map((r) => ({
      text: r.text,
      bold: r.bold ?? opts.bold,
      italics: r.italic ?? opts.italics,
      decoration: r.underline ? 'underline' : undefined,
    }))
    if (block.kind === 'paragraph') {
      // Shared 1.5-line gap between paragraphs; the caller's gap after the last
      // one (mirrors richParagraphs in the DOCX exporter).
      const last = i === blocks.length - 1
      const bottom = last ? (opts.bottom ?? tokens.paraGapPt) : tokens.paraGapPt
      out.push({ text: runs, fontSize, color: opts.color ?? INK, margin: [0, 0, 0, bottom] as Margin })
      return
    }
    const marker = block.ordered ? `${block.index}. ` : '• '
    out.push({
      text: [{ text: marker }, ...runs],
      fontSize,
      color: opts.color ?? INK,
      margin: [10 + block.level * 12, 0, 0, 3] as Margin,
    })
  })
  return out
}

function sectionHeading(
  label: string, tokens: StyleTokens, icon: string | null = null, aside: string | null = null,
): PdfNode {
  const accent = `#${tokens.accentHex}`
  const upper = label.toUpperCase()
  const text: PdfNode = {
    text: aside
      ? [{ text: upper }, { text: `   ${aside}`, bold: false, italics: true, color: SUBTLE, fontSize: tokens.metaFontSizePt, font: tokens.bodyPdfFont }]
      : upper,
    bold: true, color: `#${tokens.headingHex}`, fontSize: tokens.h2Pt, font: tokens.headingPdfFont, border: [false, false, false, true],
  }
  const svg = icon ? sectionIconSvg(icon, tokens.accentHex) : null
  // Sized to the heading text and nudged onto its baseline, so the icon reads
  // as part of the word rather than a picture beside it.
  const cell: PdfNode = svg
    ? {
      columns: [
        { svg, width: tokens.h2Pt, height: tokens.h2Pt, margin: [0, 1, 0, 0] as Margin },
        { width: '*', ...(text as Record<string, unknown>) },
      ],
      columnGap: tokens.h2Pt * 0.35,
      border: [false, false, false, true],
    }
    : text
  return {
    table: {
      widths: ['*'],
      body: [[cell]],
    },
    layout: {
      hLineWidth: (i: number) => (i === 1 ? 0.8 : 0),
      vLineWidth: () => 0,
      hLineColor: () => accent,
      paddingLeft: () => 0, paddingRight: () => 0, paddingTop: () => 0, paddingBottom: () => 2,
    },
    margin: [0, twip(tokens.itemGapTwips), 0, twip(tokens.sectionHeadingAfterTwips) + 2] as Margin,
  }
}

/** A clickable PDF link. `href` already passed safeUrl.exportHref. */
function linkNode(l: ItemLink): PdfNode {
  return { text: l.text, link: l.href, color: SUBTLE, decoration: 'underline' }
}

/** A tag list as chips: filled runs, the full item's look (see tagNodes). */
function chipRuns(list: readonly string[], tokens: StyleTokens): PdfNode[] {
  return list.flatMap((t, i) => [
    ...(i ? [{ text: ' ' }] : []),
    { text: ` ${t} `, background: `#${tagChipHex(tokens.accentHex)}`, color: `#${tokens.accentHex}` },
  ])
}

function summaryLine(
  segments: SummarySegment[], trail: readonly SummaryRun[], sep: string, tokens: StyleTokens,
  tabs?: { view: SummaryView; stopsEm: readonly number[] | null },
): PdfNode {
  const chips = tokens.tagStyle === 'chips'
  const runsOf = (segs: readonly SummarySegment[]): PdfNode[] => segs.flatMap((g): PdfNode[] => [
    ...(g.joiner ? [{ text: g.joiner }] : []),
    ...(chips && g.list ? chipRuns(g.list, tokens)
      : [{ text: g.text, ...(g.bold ? { bold: true } : {}), ...(g.anchor ? {} : { color: SUBTLE }) }]),
  ])
  // One run for a plain trail, as it always was; split only to draw a bold part.
  const withTrail = (runs: PdfNode[]): PdfNode[] => {
    if (!trail.length) return runs
    const lead = runs.length ? sep : ''
    if (!trail.some((r) => r.bold)) return [...runs, { text: `${lead}${trail.map((r) => r.text).join('')}`, color: SUBTLE }]
    return [
      ...runs,
      ...(lead ? [{ text: lead, color: SUBTLE }] : []),
      ...trail.map((r) => ({ text: r.text, color: SUBTLE, ...(r.bold ? { bold: true } : {}) })),
    ]
  }
  const fs = tokens.smallFontSizePt
  // Tab stops: each column a fixed width up to the next stop, the last one
  // the rest of the line, so a column starts at the same x in every item.
  const cols = tabs?.stopsEm ? segmentColumns(tabs.view, segments) : null
  if (cols && tabs?.stopsEm) {
    const stops = tabs.stopsEm
    return {
      columns: cols.map((c, i) => {
        const runs = i === cols.length - 1 ? withTrail(runsOf(c)) : runsOf(c)
        const text = runs.length ? runs : ''
        if (i >= stops.length) return { width: '*', text }
        return { width: (stops[i] - (i ? stops[i - 1] : 0)) * fs, text }
      }),
      columnGap: 0, fontSize: fs, margin: [0, 0, 0, 2] as Margin,
    }
  }
  return { text: withTrail(runsOf(segments)), fontSize: fs, margin: [0, 0, 0, 2] as Margin }
}

// ─── Item rendering (mirrors renderItemDocx) ────────────────────────────────

function renderItemPdf(
  v: ItemView, tokens: StyleTokens, layout: FullLayout, bullet: string | null = null,
): PdfNode[] {
  const fs = tokens.bodyFontSizePt
  const out: PdfNode[] = []

  if (v.layout === 'inline') {
    const runs: PdfNode[] = [{ text: v.title, bold: true }]
    if (v.meta.length) runs.push({ text: `${headingSep(v)}${v.meta.join(' · ')}` })
    const extra = v.extraLines.filter(Boolean)
    out.push({ text: runs, fontSize: fs, color: INK, margin: [0, 0, 0, extra.length ? 1 : 3] as Margin })
    // A split Europass passport drops below the line, one level per line.
    extra.forEach((l, i) => out.push({
      text: l, fontSize: tokens.metaFontSizePt, color: SUBTLE,
      margin: [12, 0, 0, i === extra.length - 1 ? 3 : 0] as Margin,
    }))
    return out
  }

  if (v.layout === 'quote') {
    const quoted = quoteRich(v)
    const name = attributionRuns(v)
    // Signed with a dash after the quote; a leading attribution has none.
    const dash = v.quoteFirst ? '— ' : ''
    const hasAttrib = name.length > 0 || v.links.length > 0
    const attrib = (bottom: number): PdfNode => ({
      text: [
        ...(name.length ? mergeRuns([{ text: dash, bold: false }, ...name]).map((r) => ({ text: r.text, ...(r.bold ? { bold: true } : {}) })) : []),
        ...v.links.flatMap((l, i) => [{ text: name.length || i ? ' · ' : dash }, linkNode(l)]),
      ],
      color: SUBTLE, fontSize: fs, margin: [0, 0, 0, bottom] as Margin,
    })
    if (v.quoteFirst) {
      if (quoted) out.push(...richToPdf(quoted, tokens, { italics: true, bottom: hasAttrib ? 3 : 8 }))
      if (hasAttrib) out.push(attrib(8))
    } else {
      if (hasAttrib) out.push(attrib(quoted ? 3 : 8))
      if (quoted) out.push(...richToPdf(quoted, tokens, { italics: true, bottom: 8 }))
    }
    return out
  }

  // The date rides the details line, in the slot the view's full-item layout
  // asks for — not hung off the end of the title, which ignored the setting.
  const { metaSegs, metaFirst } = fullItemLayout(v, layout)
  const head: PdfNode[] = []
  if (v.title) {
    const titleSize = v.titleStyle === 'large' ? tokens.h3Pt + 1 : fs
    head.push({
      text: v.titleSegs
        ? v.titleSegs.flatMap((t, i) => [
          ...(i ? [{ text: headingSep(v), bold: true, fontSize: titleSize }] : []),
          { text: t.text, bold: t.bold, fontSize: titleSize },
        ])
        : [{ text: v.title, bold: true, fontSize: titleSize }],
      color: INK,
      margin: [0, v.spacingBefore ? twip(v.spacingBefore) : 0, 0, 3] as Margin,
    })
  }
  const metaNode: PdfNode[] = !metaSegs.length ? []
    : !metaSegs.some((m) => m.bold)
      ? [para(metaSegs.map((m) => m.text).join(' · '), tokens, { italics: true, color: SUBTLE, bottom: 5 })]
      : [{
      text: metaSegs.flatMap((m, i) => [
        ...(i ? [{ text: ' · ' }] : []),
        { text: m.text, ...(m.bold ? { bold: true } : {}) },
      ]),
      italics: true, color: SUBTLE, fontSize: tokens.bodyFontSizePt, margin: [0, 0, 0, 5] as Margin,
    }]
  out.push(...(metaFirst ? [...metaNode, ...head] : [...head, ...metaNode]))
  // The blocks, in the order the view's part list put them.
  let factIdx = 0
  for (const block of blockOrderOf(v)) {
    switch (block) {
      case 'lead': if (v.plainBody) out.push(para(v.plainBody, tokens, { bottom: 5 })); break
      case 'body': if (v.body) out.push(...richToPdf(v.body, tokens, { bottom: 6 })); break
      case 'points': out.push(...pointNodes(v, tokens)); break
      case 'tags': out.push(...tagNodes(v, tokens)); break
      case 'lines': for (const line of v.extraLines) out.push(para(line, tokens, { color: SUBTLE, bottom: 3 })); break
      case 'links':
        for (const l of v.links) out.push({ text: [linkNode(l)], fontSize: tokens.bodyFontSizePt, margin: [0, 0, 0, 3] as Margin })
        break
      case 'facts': {
        // A run of facts placed between blocks: styled like the details line.
        const segs = v.factLines?.[factIdx++] ?? []
        if (segs.length) {
          out.push({
            text: segs.flatMap((m, i) => [
              ...(i ? [{ text: ' · ' }] : []),
              { text: m.text, ...(m.bold ? { bold: true } : {}) },
            ]),
            italics: true, color: SUBTLE, fontSize: tokens.bodyFontSizePt, margin: [0, 0, 0, 5] as Margin,
          })
        }
        break
      }
    }
  }
  return finishItem(out, bullet, tokens)
}

/** A full item's points, one bullet line each. */
function pointNodes(v: ItemView, tokens: StyleTokens): PdfNode[] {
  const fs = tokens.bodyFontSizePt
  const out: PdfNode[] = []
  for (const p of v.points) {
    // A point is one bullet line — flatten every paragraph of its body into it.
    const runs = parseRichBlocks(p.body).flatMap((b, i) => [
      ...(i ? [{ text: ' ' }] : []),
      ...b.runs.map((r) => ({ text: r.text, bold: r.bold, italics: r.italic, decoration: r.underline ? 'underline' : undefined })),
    ])
    const line: PdfNode[] = [{ text: p.label ? `• ${p.label}` : '• ', bold: !!p.label }]
    if (p.label && runs.length) line.push({ text: ' — ' })
    line.push(...runs)
    out.push({ text: line, fontSize: fs, color: INK, margin: [0, 0, 0, 4] as Margin })
  }
  return out
}

/** A full item's tags: filled chips, or the labelled inline list. */
function tagNodes(v: ItemView, tokens: StyleTokens): PdfNode[] {
  const out: PdfNode[] = []
  if (v.tags.length) {
    // Chips carry the affordance visually, so they drop the label the inline
    // list needs — the same trade the preview makes. pdfmake has no box around
    // a run, so a chip is a filled run with hair spaces for padding.
    const runs: PdfNode[] = tokens.tagStyle === 'chips'
      ? chipRuns(v.tags, tokens)
      : [
        ...(v.tagsLabel ? [{ text: v.tagsLabel, italics: true }] : []),
        { text: v.tags.join(', ') },
      ]
    out.push({ text: runs, color: SUBTLE, fontSize: tokens.metaFontSizePt, margin: [0, 3, 0, 6] as Margin })
  }
  return out
}

/** A summary line (and its line below) in the bullet column, sized to the line. */
function bulletLine(out: PdfNode[], bullet: string | null, tokens: StyleTokens): PdfNode[] {
  if (!bullet) return out
  const fs = tokens.smallFontSizePt
  return [{
    columns: [
      { width: fs * 0.9, text: bullet, bold: true, fontSize: fs, color: `#${tokens.headingHex}` },
      { width: '*', stack: out },
    ],
    columnGap: 3,
  }]
}

/** Wrap a default-layout item's nodes in the bullet column when the view asks. */
function finishItem(out: PdfNode[], bullet: string | null, tokens: StyleTokens): PdfNode[] {
  const fs = tokens.bodyFontSizePt
  // Item bullets (opt-in): a two-column row places the glyph in a fixed left
  // column and stacks the content in the flexible right column, so every line
  // aligns under the heading (a hanging indent). Default layout only — the
  // inline/quote layouts returned earlier.
  if (bullet) {
    return [{
      columns: [
        { width: fs * 0.9, text: bullet, bold: true, fontSize: tokens.h3Pt, color: `#${tokens.headingHex}` },
        { width: '*', stack: out },
      ],
      columnGap: 4,
    }]
  }
  return out
}

/**
 * The rule drawn between two items, from the same {@link dividerSpec} the
 * preview and the Word file read.
 *
 * pdfmake has no standalone rule, so it is a borderless table whose only
 * horizontal line is the one we want: `widths` gives a short rule its fixed
 * width, and a second empty row gives the double rule its second line.
 */
function itemDivider(spec: DividerSpec, gapPt: number): PdfNode | null {
  if (spec.kind === 'none') return null
  const color = `#${spec.colorHex}`
  const rows = spec.kind === 'double' ? 2 : 1
  const lastLine = spec.kind === 'double' ? 2 : 1
  const dash = spec.kind === 'dashed' ? { length: 3, space: 2 }
    : spec.kind === 'dotted' ? { length: 1, space: 2 } : undefined
  const weight = spec.kind === 'double' ? Math.max(0.5, spec.weightPt / 3) : spec.weightPt * 0.75
  return {
    table: {
      widths: [spec.widthPt ?? '*'],
      body: Array.from({ length: rows }, () => [{ text: '', fontSize: 1 }]),
    },
    layout: {
      hLineWidth: (i: number) => (i === 0 ? 0 : i <= lastLine ? weight : 0),
      vLineWidth: () => 0,
      hLineColor: () => color,
      hLineStyle: () => (dash ? { dash } : null),
      paddingLeft: () => 0, paddingRight: () => 0, paddingTop: () => 0, paddingBottom: () => 0,
    },
    margin: [0, gapPt, 0, gapPt] as Margin,
  }
}

/**
 * A summary section laid out as aligned columns — one column per present part,
 * in the view's slot order, from the same helpers the preview's CSS grid uses.
 *
 * A borderless table, because that is what pdfmake aligns with. The divider, if
 * the view draws one, becomes the table's horizontal rule rather than a node
 * between rows, so the rules line up across the full width like the preview's.
 */
function tabulatedSummary(
  summaries: SummaryView[], tokens: StyleTokens, layout: SummaryLayout, hidden: ReadonlySet<Slot>,
  divider: DividerSpec,
): PdfNode | null {
  const gridCols = gridColumns(summaries, layout, hidden)
  if (!gridCols.length) return null
  const bold = new Set(gridCols.filter((c) => c.bold).map((c) => c.key))
  const cols = tabulatedColumns(gridCols.map((c) => c.key))
  const body = summaries.map((sum) => {
    const map = new Map(sum.parts.map((pt) => [pt.key, pt.value]))
    const lists = new Map(sum.parts.filter((pt) => pt.list?.length).map((pt) => [pt.key, pt.list!]))
    return cols.map((c): PdfNode => {
      if (c === 'sep') return { text: map.get('start') && map.get('end') ? '·' : '', fontSize: tokens.smallFontSizePt }
      const list = tokens.tagStyle === 'chips' ? lists.get(c) : undefined
      if (list) return { text: chipRuns(list, tokens), fontSize: tokens.smallFontSizePt }
      // pdfmake honours a real newline inside a cell, so the multi-line part
      // (Languages' Europass column) needs no splitting here.
      const text = map.get(c) ?? ''
      return {
        text, fontSize: tokens.smallFontSizePt,
        ...(bold.has(c) ? { bold: true } : {}),
        ...(c === 'title' ? {} : { color: SUBTLE }),
      }
    })
  })
  const weight = divider.kind === 'none' ? 0 : divider.weightPt * 0.75
  const dash = divider.kind === 'dashed' ? { length: 3, space: 2 }
    : divider.kind === 'dotted' ? { length: 1, space: 2 } : undefined
  return {
    // Each column's width follows what it holds (see tabulatedShares).
    table: { widths: tabulatedShares(cols, summaries).map((f) => `${(f * 100).toFixed(2)}%`), body },
    layout: {
      // A rule under every row but the last — the preview's `:last-child` rule.
      hLineWidth: (i: number) => (i === 0 || i === body.length ? 0 : weight),
      vLineWidth: () => 0,
      hLineColor: () => `#${divider.colorHex}`,
      hLineStyle: () => (dash ? { dash } : null),
      paddingLeft: (i: number) => (i === 0 ? 0 : 6),
      paddingRight: () => 0,
      paddingTop: () => 1,
      paddingBottom: () => 2,
    },
    margin: [0, 0, 0, 4] as Margin,
  }
}

// ─── Section dispatcher (mirrors renderSection) ─────────────────────────────

function renderSection(key: string, label: string, items: unknown[], ctx: ExportCtx): PdfNode[] {
  const desc = SECTION_CATALOG[key]
  if (!desc || (!desc.full && !desc.summary)) return []
  const cctx: CatalogCtx = {
    locale: ctx.locale, hideDates: !!ctx.resolved.hide_dates, dateFormat: ctx.resolved.date_format,
    target: 'docx', extras: ctx.resolved.extras, roleSep: ctx.resolved.role_separator, headSep: ctx.resolved.heading_separator, teamFormat: ctx.resolved.team_format, ongoing: ctx.resolved.ongoing_label, duration: ctx.resolved.duration,
    kq: kqVisibility(ctx.resolved),
    itemMode: ctx.detail === 'summary' ? 'summary' : 'full',
    fullParts: ctx.resolved.full_parts ?? undefined,
    summaryParts: ctx.resolved.summary_parts ?? undefined,
  }
  // Items arrive already ordered by the caller (the view's per-section sort).
  const list = items as CatalogItem[]
  const spec = dividerSpec(ctx.resolved, ctx.tokens.accentHex)
  if (ctx.detail === 'summary' && !desc.alwaysFull && ctx.resolved.tabulate && desc.summary) {
    const summaries = list.map((it) => desc.summary!(it, { ...cctx, detail: 'tabulated' }))
      .filter((v): v is SummaryView => !!v)
    const table = summaries.length
      ? tabulatedSummary(summaries, ctx.tokens, ctx.resolved.summary_layout, ctx.resolved.hidden_slots,
        ctx.resolved.item_divider ? spec : { ...spec, kind: 'none' })
      : null
    if (!table) return []
    return withHeading(label, [table], ctx)
  }
  // One item's nodes per entry, so a divider can go BETWEEN items rather
  // than after every paragraph.
  const blocks: PdfNode[][] = []
  // The section's tab stops, from every summary line it will draw.
  const stopsEm = ctx.detail === 'summary' && !desc.alwaysFull && desc.summary
    ? tabStopsEm(list.map((it) => desc.summary!(it, cctx)).filter((v): v is SummaryView => !!v))
    : null
  for (const it of list) {
    const body: PdfNode[] = []
    if (ctx.detail === 'summary' && !desc.alwaysFull) {
      const s = desc.summary?.(it, cctx)
      if (s) {
        const segments = lineSegments(s, ctx.resolved.summary_layout, ctx.resolved.hidden_slots)
        const line: PdfNode[] = [summaryLine(segments, summaryRuns(s.trail, s.trailSegs), headingSep(s), ctx.tokens, { view: s, stopsEm })]
        const below = summaryRuns(s.below, s.belowSegs)
        if (below.some((r) => r.bold)) line.push(runsPara(below, ctx.tokens))
        else if (below.length) line.push(para(below[0].text, ctx.tokens, { color: SUBTLE, bottom: 3 }))
        body.push(...bulletLine(line, ctx.resolved.item_bullets ? bulletGlyph(ctx.resolved) : null, ctx.tokens))
      }
      if (body.length) blocks.push(body)
      continue
    }
    const v = desc.full?.(it, cctx)
    if (v) {
      body.push(...renderItemPdf(
        v, ctx.tokens, ctx.resolved.date_position,
        ctx.resolved.item_bullets ? bulletGlyph(ctx.resolved) : null,
      ))
    }
    if (body.length) blocks.push(body)
  }
  if (!blocks.length) return []
  const divider = ctx.resolved.item_divider
    ? itemDivider(spec, twip(ctx.tokens.itemGapTwips) / 2)
    : null
  const joined = (bs: PdfNode[][]): PdfNode[] => bs.flatMap((b, i) =>
    divider && i < bs.length - 1 ? [...b, divider] : b)
  // Plain summary items can flow into 2–3 side-by-side columns, the same
  // chunks the preview and the Word file lay out (itemLayout → columnChunks).
  const sumCols = ctx.detail === 'summary' && !desc.alwaysFull && desc.summary ? ctx.resolved.summary_columns : 1
  const body: PdfNode[] = sumCols > 1
    ? [{
        columns: columnChunks(blocks, sumCols).map((c) => ({ width: '*', stack: joined(c) })),
        columnGap: SUMMARY_COLUMN_GAP_EM * ctx.tokens.bodyFontSizePt,
      }]
    : joined(blocks)
  return withHeading(label, body, ctx)
}

/** The section's heading and its note (lib/views/viewStyle → sectionNote) around `body`. */
function withHeading(label: string, body: PdfNode[], ctx: ExportCtx): PdfNode[] {
  const note = sectionNote(ctx.resolved, ctx.locale)
  const noteNode = (text: string, top: number, bottom: number): PdfNode => ({
    text, italics: true, color: SUBTLE, fontSize: ctx.tokens.metaFontSizePt,
    margin: [0, top, 0, bottom] as Margin,
  })
  const gap = twip(ctx.tokens.itemGapTwips)
  const nodes = [
    ...(note?.position === 'below' ? [noteNode(note.text, 0, gap)] : []),
    ...body,
    ...(note?.position === 'after' ? [noteNode(note.text, gap / 2, 0)] : []),
  ]
  if (ctx.resolved.hide_heading) {
    // No heading node to carry the section's top margin — put it on the first
    // node so the section keeps a sensible gap from the previous one (mirrors
    // the HTML `.ve-section-noheading` fix). Matches the heading's own top margin.
    return [withTopMargin(nodes[0], gap), ...nodes.slice(1)]
  }
  const aside = note?.position === 'beside' ? note.text : null
  return [sectionHeading(label, ctx.tokens, ctx.resolved.show_icon ? ctx.icon : null, aside), ...nodes]
}

/** Return a copy of `node` with `topPt` added to its top margin. */
function withTopMargin(node: PdfNode, topPt: number): PdfNode {
  if (typeof node === 'string') return { text: node, margin: [0, topPt, 0, 0] as Margin }
  const m = node.margin as Margin | undefined
  const base: Margin = Array.isArray(m) ? [m[0], m[1], m[2], m[3]] : [0, 0, 0, 0]
  return { ...node, margin: [base[0], base[1] + topPt, base[2], base[3]] as Margin }
}

// ─── Skill matrix table (mirrors skillMatrixTable) ──────────────────────────

function skillMatrixTable(
  rows: SkillMatrixRow[], showDates: boolean, tokens: StyleTokens,
  locale: string, dateFormat: DateFormat, rowStyle: MatrixRowStyle,
): PdfNode {
  const showCategory = rows.some((r) => r.category)
  const cols: Array<{ key: 'skill' | 'category' | 'exp' | 'prof' | 'date'; label: string }> = [
    { key: 'skill', label: xs('matrix_skill', locale) },
    ...(showCategory ? [{ key: 'category' as const, label: xs('matrix_category', locale) }] : []),
    { key: 'exp', label: xs('matrix_experience', locale) },
    { key: 'prof', label: xs('matrix_proficiency', locale) },
    ...(showDates ? [{ key: 'date' as const, label: xs('matrix_last_used', locale) }] : []),
  ]
  const accent = `#${tokens.accentHex}`
  const cellText = (key: typeof cols[number]['key'], r: SkillMatrixRow): string => {
    switch (key) {
      case 'skill':    return r.name
      case 'category': return r.category
      case 'exp':      return fmtYears(r.years, locale)
      case 'prof':     return fmtProficiency(r.proficiency)
      case 'date':     return fmtLastUsed(r, locale, dateFormat)
    }
  }
  const headerRow: PdfNode[] = cols.map((c) => ({ text: c.label, bold: true, color: accent, fontSize: tokens.smallFontSizePt }))
  const bodyRows: PdfNode[][] = rows.map((r) =>
    cols.map((c) => ({ text: cellText(c.key, r), color: '#374151', fontSize: tokens.smallFontSizePt } as PdfNode)),
  )
  // The header keeps its own rule; between body rows, the section's divider.
  const { padPt, rule } = rowStyle
  const isBodyRule = (i: number, n: number | undefined) => i > 1 && n !== undefined && i < n
  return {
    table: { headerRows: 1, widths: cols.map(() => '*'), body: [headerRow, ...bodyRows] },
    layout: {
      hLineWidth: (i: number, node?: { table: { body: unknown[] } }) => (i === 0 || i === 1 || i === node?.table.body.length ? 0.5
        : isBodyRule(i, node?.table.body.length) && rule.kind !== 'none' ? rule.weightPt * 0.5 : 0),
      vLineWidth: () => 0,
      hLineColor: (i: number, node?: { table: { body: unknown[] } }) => (isBodyRule(i, node?.table.body.length) ? `#${rule.colorHex}` : '#d1d5db'),
      hLineStyle: (i: number, node?: { table: { body: unknown[] } }) => (isBodyRule(i, node?.table.body.length) && (rule.kind === 'dashed' || rule.kind === 'dotted')
        ? { dash: { length: rule.kind === 'dotted' ? 1 : 3, space: 2 } } : null),
      paddingLeft: () => 0, paddingRight: (i: number) => (i === cols.length - 1 ? 0 : 8), paddingTop: () => padPt, paddingBottom: () => padPt,
    },
    margin: [0, 0, 0, 6] as Margin,
  }
}

// ─── Header identity / images ───────────────────────────────────────────────

function scaleImage(info: ImageInfo, maxW: number, maxH: number): { width: number; height: number } {
  const w = info.width > 0 ? info.width : maxW
  const h = info.height > 0 ? info.height : maxH
  const scale = Math.min(1, maxW / w, maxH / h)
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) }
}

function buildIdentity(
  r: Resume, header: ViewHeaderConfig, store: ResumeStore, view: ResumeView, locale: string,
  tokens: StyleTokens,
): { lead: PdfNode[]; contact: PdfNode[] } {
  const accent = `#${tokens.headingHex}`
  const out: PdfNode[] = [{
    text: r.full_name, bold: true, color: accent, font: resolveFontPdf(header.name_style.font, tokens.bodyFontId),
    fontSize: header.name_style.size_pt ?? tokens.h1Pt, margin: [0, 0, 0, 3] as Margin,
  }]
  const titleText = viewTitle(store, view, locale)
  if (titleText) {
    out.push({
      text: titleText, color: TITLE_INK, font: resolveFontPdf(header.title_style.font, tokens.bodyFontId),
      fontSize: header.title_style.size_pt ?? tokens.smallFontSizePt + 1, margin: [0, 0, 0, 6] as Margin,
    })
  }
  const contact: PdfNode[] = []
  const lines = buildHeaderLines(header, r, store, locale)
  lines.forEach((line, li) => {
    const runs: PdfNode[] = []
    line.forEach((seg, i) => {
      if (i > 0) runs.push({ text: header.separator, color: FAINT })
      if (seg.label) runs.push({ text: seg.label, color: FAINT })
      runs.push({ text: seg.value, color: SUBTLE })
    })
    contact.push({ text: runs, fontSize: tokens.metaFontSizePt, margin: [0, 0, 0, li === lines.length - 1 ? 10 : 1.5] as Margin })
  })
  return { lead: out, contact }
}

const FOOTER_LINE_WIDTH: Record<Exclude<FooterSeparator, 'none'>, number> = {
  line: 0.6, double: 0.6, dotted: 0.6, dashed: 0.6, thick: 1.6,
}
const FOOTER_DASH: Partial<Record<FooterSeparator, { length: number; space?: number }>> = {
  dotted: { length: 1, space: 2 }, dashed: { length: 4, space: 3 },
}

// ─── Public entry points ─────────────────────────────────────────────────────

/**
 * Build the pdfmake document definition for a view. Pure enough to unit-test
 * (only touches the DOM for rich-text parsing and, when a shaped photo is
 * present, canvas masking). Exported so tests can assert structure without
 * loading pdfmake itself.
 */
export async function buildPdfDocDefinition(
  store: ResumeStore, view: ResumeView, locale: string, globalFonts?: GlobalFonts, fit: SpillFit = NO_FIT,
): Promise<Record<string, unknown>> {
  return (await buildPdfDoc(store, view, locale, globalFonts, fit)).def
}

/** The doc definition plus the log its page breaks write as pdfmake lays it out. */
async function buildPdfDoc(
  store: ResumeStore, view: ResumeView, locale: string, globalFonts: GlobalFonts | undefined, fit: SpillFit,
): Promise<{ def: Record<string, unknown>; log: Map<string, BreakRecord> }> {
  const viewStyle = withResolvedFonts(withDefaults(view.style), globalFonts)
  const baseTokens = deriveTokens(viewStyle)
  const header = withHeaderDefaults(view.header)
  const footer = withFooterDefaults(view.footer)
  const filtered = applyView(store, view)
  const accent = `#${baseTokens.accentHex}`

  const margins = baseTokens.pageMarginTwips
  const pageMargins: Margin = [twip(margins.left), twip(margins.top), twip(margins.right), twip(margins.bottom)]
  const contentWidth = A4_WIDTH_PT - twip(margins.left) - twip(margins.right)

  const content: PdfNode[] = []

  // ── Header (logo, identity, photo) ──────────────────────────────────────
  const r = filtered.resume
  if (r) {
    const rawPhotoUrl = header.photo_override ?? r.profile_photo ?? null
    let photoUrl = rawPhotoUrl
    if (rawPhotoUrl && header.photo_placement !== 'none' && header.photo_shape !== 'square') {
      try { photoUrl = await applyShapeMaskToDataUrl(rawPhotoUrl, header.photo_shape) } catch { photoUrl = rawPhotoUrl }
    }
    const photoInfo = imageInfoFromDataUrl(photoUrl)
    const logoUrl = header.logo_override ?? r.company_logo ?? null
    const logoInfo = imageInfoFromDataUrl(logoUrl)

    if (header.logo_placement !== 'none' && logoInfo && logoUrl) {
      const { width, height } = scaleImage(logoInfo, 160, 48)
      content.push({ image: logoUrl, width, height, alignment: header.logo_placement, margin: [0, 0, 0, 10] as Margin })
    }

    const { lead, contact } = buildIdentity(r, header, store, view, locale, baseTokens)
    const identity = [...lead, ...contact]
    const p = header.photo_placement

    if (p !== 'none' && photoInfo && photoUrl) {
      const { width, height } = scaleImage(photoInfo, 100, 120)
      const photoNode: PdfNode = { image: photoUrl, width, height }
      // "…of name & title": the photo sits beside the name and title only, and
      // the contact details run the full width under both — as in the preview.
      const beside = p === 'left_of_name' || p === 'right_of_name' ? lead : identity
      const after = beside === lead ? contact : []
      if (p === 'left' || p === 'left_of_name') {
        content.push({ columns: [{ width, stack: [photoNode] }, { width: '*', stack: beside }], columnGap: 14, margin: [0, 0, 0, 6] as Margin }, ...after)
      } else if (p === 'right' || p === 'right_of_name') {
        content.push({ columns: [{ width: '*', stack: beside }, { width, stack: [photoNode] }], columnGap: 14, margin: [0, 0, 0, 6] as Margin }, ...after)
      } else if (p === 'above') {
        content.push({ ...photoNode, margin: [0, 0, 0, 8] as Margin }, ...identity)
      } else {
        // photo_placement === 'below'
        content.push(...identity, { ...photoNode, margin: [0, 6, 0, 8] as Margin })
      }
    } else {
      content.push(...identity)
    }
  }

  // ── Introduction ────────────────────────────────────────────────────────
  const introParas = viewIntroParagraphs(store, view, locale)
  introParas.forEach((text, i) => {
    const last = i === introParas.length - 1
    content.push({
      text, italics: true, color: META, fontSize: baseTokens.bodyFontSizePt,
      margin: [0, i === 0 ? 4 : 0, 0, last ? 12 : baseTokens.paraGapPt] as Margin,
    })
  })

  // ── Content sections in the view's chosen order ─────────────────────────
  // A section starting on a new page has its first node tagged; the break
  // itself happens in `pageBreakBefore`, which also records where it landed.
  const pushSection = (key: string, resolved: ResolvedSectionStyle, nodes: PdfNode[]) => {
    if (!nodes.length) return
    if (resolved.page_break_before) {
      const first = nodes[0]
      nodes[0] = { ...(typeof first === 'string' ? { text: first } : first), id: `${BREAK_ID_PREFIX}${key}` }
    }
    // A section whose line height differs from the document's (its own
    // density, or a spill-fit step) carries it on a wrapping stack, which
    // pdfmake passes down to every line inside. Only then: every other
    // section keeps the flat structure it always had.
    const lh = deriveTokens(resolved).lineHeight
    if (lh !== baseTokens.lineHeight) content.push({ stack: nodes, lineHeight: lh })
    else content.push(...nodes)
  }
  for (const def of planViewSections(view)) {
    if (!def.storeKey) continue
    if (def.key === 'skill_matrix') {
      const resolved = withFitStep(resolveSectionStyle(viewStyle, def.sectionStyle), fit, def.key)
      const rows = skillMatrixRows(store, view, locale, { highlightedOnly: def.detail === 'summary', sort: def.sort })
      if (!rows.length) continue
      const tokens = deriveTokens(resolved)
      const matrix = skillMatrixTable(rows, !resolved.hide_dates, tokens, locale, resolved.date_format, matrixRowStyle(resolved, tokens))
      pushSection(def.key, resolved, resolved.hide_heading
        ? [withTopMargin(matrix, twip(tokens.itemGapTwips))]
        : [sectionHeading(sectionHeadingText(resolved, localizedSectionHeading(def.key, locale), locale), tokens, resolved.show_icon ? def.icon : null), matrix])
      continue
    }
    // Item source + the view's per-section sort — see lib/views/viewSectionPlan.
    const items = sectionItems(store, view, filtered, def, locale)
    if (!items.length) continue
    const resolved = withFitStep(resolveSectionStyle(viewStyle, def.sectionStyle, renderKeyFor(def.key)), fit, def.key)
    const ctx: ExportCtx = { locale, detail: def.detail, resolved, tokens: deriveTokens(resolved), icon: def.icon }
    const renderKey = renderKeyFor(def.key)
    pushSection(def.key, resolved, renderSection(renderKey, sectionHeadingText(resolved, localizedSectionHeading(def.key, locale), locale), items, ctx))
  }

  // ── Footer (closing visual at the end of the document) ──────────────────
  if (r) {
    const lines = footerLines(footer, buildCopyrightLine(footer, r, new Date().getFullYear(), locale), L(footer.note, locale))
    const footerText = lines.length > 0
    if (footer.separator !== 'none') {
      content.push({
        canvas: [{
          type: 'line', x1: 0, y1: 0, x2: contentWidth, y2: 0,
          lineWidth: FOOTER_LINE_WIDTH[footer.separator], lineColor: accent,
          ...(FOOTER_DASH[footer.separator] ? { dash: FOOTER_DASH[footer.separator] } : {}),
        }],
        margin: [0, 16, 0, footerText ? 6 : 0] as Margin,
      })
    }
    // One block per line: 'above'/'below' put the note on its own line.
    lines.forEach((line, i) => {
      content.push({
        text: line, alignment: 'center', color: FAINT, fontSize: baseTokens.metaFontSizePt,
        margin: [0, i === 0 && footer.separator === 'none' ? 16 : 0, 0, 0] as Margin,
      })
    })
  }

  const breaks = breakRecorder()
  const hasBreaks = content.some((n) => typeof n !== 'string' && typeof n.id === 'string' && n.id.startsWith(BREAK_ID_PREFIX))
  return {
    def: {
      pageSize: 'A4',
      pageMargins,
      defaultStyle: { font: baseTokens.bodyPdfFont, fontSize: baseTokens.bodyFontSizePt, lineHeight: baseTokens.lineHeight, color: INK },
      content,
      // Only when a section asks for one, so every other document is the
      // definition it always was.
      ...(hasBreaks ? { pageBreakBefore: breaks.pageBreakBefore } : {}),
    },
    log: breaks.log,
  }
}

/**
 * Load + configure pdfmake. Cached: the library and its font vfs are ~2 MB, so
 * a session pays for them once no matter how many times it exports or
 * re-counts pages.
 */
let pdfMakePromise: Promise<PdfMakeStatic> | null = null
function loadPdfMake(): Promise<PdfMakeStatic> {
  pdfMakePromise ??= (async () => {
    const [pdfMakeMod, ...fontMods] = await Promise.all([
      import('pdfmake/build/pdfmake'),
      // Roboto is the embedded default. Times / Helvetica / Courier are the PDF
      // standard-14 base fonts a view's font choice maps onto (see lib/views/fonts.ts),
      // so the PDF matches the family's look without shipping font binaries of
      // our own. They are separate imports because pdfmake 0.3's browser build
      // does NOT bundle the standard-14 metrics — it ships each family's .afm as
      // its own font container, and an unregistered family is a hard "font not
      // found" at layout time rather than a silent substitution.
      import('pdfmake/build/fonts/Roboto'),
      import('pdfmake/build/standard-fonts/Times'),
      import('pdfmake/build/standard-fonts/Helvetica'),
      import('pdfmake/build/standard-fonts/Courier'),
    ])
    const pdfMake = pdfMakeMod.default
    // Each container carries BOTH the font files and the style→filename map, so
    // registering it is the whole job — pdfmake 0.3 replaced the assignable
    // `pdfMake.vfs`/`pdfMake.fonts` pair with these accumulating registrations.
    // Taking the map from the container rather than hardcoding it also means the
    // style→file names can't drift from the files actually loaded.
    for (const mod of fontMods) {
      // Tolerate a namespace wrapper so a bundler interop quirk can't break it.
      const container = (mod as { default?: FontContainer } & FontContainer)
      pdfMake.addFontContainer(container.default ?? container)
    }
    return pdfMake
  })()
  return pdfMakePromise
}

/** Test seam: drop the cached module so a suite can re-stub the import. */
export function __resetPdfMakeForTests(): void { pdfMakePromise = null }

/**
 * The REAL number of pages this view renders to, from pdfmake's own pagination.
 *
 * Worth the round-trip because the alternative measures the wrong document.
 * The old estimate divided the HTML preview's scroll height by an A4 page — but
 * the preview and the PDF are different render engines with different fonts and
 * metrics (brand webfonts at 96 dpi vs Roboto/standard-14 at 72 pt), so its
 * height was never a proxy for PDF pagination. It is not off by a rounding
 * error and it is not biased in a predictable direction: on a real 46-project
 * CV it read 13 pages for a document pdfmake lays out in 10. That number drives
 * the over-limit warning and the AI's what-to-cut advice, both of which are
 * worthless — actively harmful, if it makes you cut content that already fit —
 * unless it is true.
 *
 * The doc definition has no page `footer` of its own (its "footer" is trailing
 * content in the flow), so we can attach one purely to read `pageCount` — the
 * only public way pdfmake exposes it. Footers render in the page margin, not
 * the content box, so an empty one cannot change the pagination it reports.
 */
export async function countPdfPages(
  store: ResumeStore, view: ResumeView, locale: string, globalFonts?: GlobalFonts,
): Promise<number> {
  return (await fitPdfLayout(store, view, locale, globalFonts)).pages
}

/** One full pdfmake layout: the page count and where each section break landed. */
async function layoutPdf(
  store: ResumeStore, view: ResumeView, locale: string, globalFonts: GlobalFonts | undefined, fit: SpillFit,
): Promise<{ pages: number; log: Map<string, BreakRecord> }> {
  const { def, log } = await buildPdfDoc(store, view, locale, globalFonts, fit)
  const pdfMake = await loadPdfMake()
  let pages = 1
  const probe: FooterFn = (_current, pageCount) => { pages = pageCount; return '' }
  // getBlob forces a full layout; the blob itself is thrown away. This is the
  // cost of an honest number (tens of ms for a CV), so callers debounce.
  await pdfMake.createPdf({ ...def, footer: probe }).getBlob()
  return { pages: Math.max(1, pages), log }
}

/**
 * The view's real pagination AND the spill fit its page breaks call for (see
 * lib/views/pageBreaks). One layout when the view has no break with the fit on; a
 * few more when it does — one per fit step tried, plus the final count.
 * The fit is what the preview and the Word export apply too.
 */
export async function fitPdfLayout(
  store: ResumeStore, view: ResumeView, locale: string, globalFonts?: GlobalFonts,
): Promise<{ pages: number; fit: SpillFit }> {
  const blocks = spillBlocks(view)
  if (!blocks.length) return { pages: (await layoutPdf(store, view, locale, globalFonts, NO_FIT)).pages, fit: NO_FIT }
  const order = breakKeys(view)
  let last: { fit: SpillFit; pages: number } | null = null
  const { fit } = await fitSpills(blocks, async (trial) => {
    const r = await layoutPdf(store, view, locale, globalFonts, trial)
    last = { fit: trial, pages: r.pages }
    return blockSpans(order, r.log)
  })
  // The last layout was a trial; count again unless it was this very fit.
  const settled = last as { fit: SpillFit; pages: number } | null
  const pages = settled && sameFit(settled.fit, fit)
    ? settled.pages
    : (await layoutPdf(store, view, locale, globalFonts, fit)).pages
  return { pages, fit }
}


/**
 * Render a ResumeView straight to a downloadable .pdf. Lazy-loads pdfmake and
 * its font vfs, then hands the browser the file — no print dialog.
 */
export async function exportPdf(store: ResumeStore, view: ResumeView, locale: string, globalFonts?: GlobalFonts): Promise<void> {
  const fit = spillBlocks(view).length ? (await fitPdfLayout(store, view, locale, globalFonts)).fit : NO_FIT
  const docDefinition = await buildPdfDocDefinition(store, view, locale, globalFonts, fit)
  const pdfMake = await loadPdfMake()
  // `download` lays the document out before it can hand over a file, so since
  // 0.3 it resolves rather than blocking — awaiting it is what lets a layout
  // failure reach the caller's error handling instead of becoming unhandled.
  await pdfMake.createPdf(docDefinition).download(exportFilename(store.resume?.full_name, view.name, 'pdf'))
}

// ─── Cover letter ─────────────────────────────────────────────────────────────

/**
 * A cover letter as a simple, on-brand A4 letter. It reuses the referenced
 * view's resolved fonts + accent (falling back to the view/global defaults) so
 * the letter and the CV it accompanies look like one submission — but it's a
 * letter layout, not the CV renderer, so it shares only `resolveLetterParts`
 * and this module's pdfmake plumbing (`loadPdfMake`).
 */
export function buildCoverLetterPdfDef(
  store: ResumeStore, letter: CoverLetter, locale: string, globalFonts?: GlobalFonts,
): Record<string, unknown> {
  const parts = resolveLetterParts(store, letter, locale)
  // Borrow the referenced view's fonts/accent; otherwise the app defaults.
  const style = withResolvedFonts(withDefaults(parts.view?.style ?? {} as ResumeView['style']), globalFonts)
  const tokens = deriveTokens(style)
  const accent = `#${tokens.accentHex}`
  const size = tokens.bodyFontSizePt

  const content: PdfNode[] = []
  const M = (t: number, b: number): Margin => [0, t, 0, b]

  // Letterhead: sender name (accent, bold) + contact lines.
  if (parts.senderName) {
    content.push({ text: parts.senderName, bold: true, color: accent, font: tokens.headingPdfFont, fontSize: size + 5, margin: M(0, 2) })
  }
  if (parts.senderContact.length) {
    content.push({ text: parts.senderContact.join('  ·  '), color: META, fontSize: size - 1, margin: M(0, 16) })
  }
  // Date, then recipient block.
  if (parts.dateline) content.push({ text: parts.dateline, fontSize: size, margin: M(0, 16) })
  if (parts.recipient.length) {
    content.push({ text: parts.recipient.join('\n'), fontSize: size, margin: M(0, 16) })
  }
  // Subject line (bold).
  if (parts.subject) content.push({ text: parts.subject, bold: true, fontSize: size, margin: M(0, 14) })
  // Salutation.
  if (parts.greeting) content.push({ text: parts.greeting, fontSize: size, margin: M(0, 10) })
  // Body paragraphs.
  for (const para of parts.paragraphs) {
    content.push({ text: para, fontSize: size, alignment: 'justify', margin: M(0, 10) })
  }
  // Closing + signature.
  if (parts.closing || parts.senderName) {
    content.push({ text: parts.closing, fontSize: size, margin: M(6, 0) })
    if (parts.senderName) content.push({ text: parts.senderName, fontSize: size, bold: true, margin: M(2, 0) })
  }

  return {
    pageSize: 'A4',
    pageMargins: [64, 64, 64, 64] as Margin,
    defaultStyle: { font: tokens.bodyPdfFont, fontSize: size, lineHeight: tokens.lineHeight, color: INK },
    content,
  }
}

/** Render a cover letter straight to a downloadable .pdf (lazy pdfmake). */
export async function exportCoverLetterPdf(
  store: ResumeStore, letter: CoverLetter, locale: string, globalFonts?: GlobalFonts,
): Promise<void> {
  const def = buildCoverLetterPdfDef(store, letter, locale, globalFonts)
  const pdfMake = await loadPdfMake()
  await pdfMake.createPdf(def).download(exportFilename(store.resume?.full_name, letter.name || 'cover-letter', 'pdf'))
}
