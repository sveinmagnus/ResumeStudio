/**
 * Item layout — where the parts of an item sit, shared by every render adapter.
 *
 * Two view controls live here. `summary_layout` orders the slots of a one-line
 * summary (title / org / dates); `date_position` orders a full item's details
 * line and says whether it sits above or below the title. This module owns that
 * ordering and nothing else — the adapters keep their own idea of what a bold
 * run or a column is.
 *
 * It lives here rather than in the HTML adapter because it used to live there,
 * and the consequence was a view control that moved the preview and left the
 * PDF, the Word file and the ATS text stating the same facts in a different
 * order. A CV's dates are the first thing a reader looks for; "where the date
 * sits" is not a preview-only concern.
 *
 * Pure module — no React, no DOM, no markup.
 */

import type { FullLayout, SummaryLayout, SummarySlot } from '../../../shared/types'
import type { SummaryPartKey, SummaryView, ItemView, TextRun } from './sectionCatalog'
import { lookup } from '../../../shared/lookup'

/**
 * The joiner between the parts of a heading ("Name • Customer") and between a
 * summary's title and what follows it, when the view chose none. One constant
 * because every adapter draws it, and a view that says nothing must read the
 * same in all of them.
 */
export const DEFAULT_HEADING_SEPARATOR = ' • '

/** The heading joiner an item or summary carries, else the default. */
export const headingSep = (v: { headSep?: string }): string => v.headSep ?? DEFAULT_HEADING_SEPARATOR

/**
 * The ordered groups a summary line is built from. `role` is its own slot:
 * a project line carries a name, the role held, the client and a date, and
 * folding the role into the org slot meant it could neither be placed nor
 * set in bold on its own.
 */
export type Slot = SummarySlot

const SLOTS: readonly Slot[] = ['title', 'role', 'org', 'date']
const NONE_HIDDEN: ReadonlySet<Slot> = new Set<Slot>()
const DEFAULT_SLOTS: Slot[] = ['title', 'role', 'org', 'date']

/** Which slot each part belongs to. */
export const SLOT_OF: Record<SummaryPartKey, Slot> = {
  title: 'title', role: 'role', org: 'org', start: 'date', end: 'date', date: 'date',
}

/** Per-slot column order for tabulation (each key becomes its own column). */
export const SLOT_KEYS: Record<Slot, SummaryPartKey[]> = {
  title: ['title'], role: ['role'], org: ['org'], date: ['start', 'end', 'date'],
}

/**
 * The slot order a layout asks for, always all four slots.
 *
 * A stored layout is untrusted (it arrives in imported views), so it is
 * parsed, not looked up: each token must be a known slot, none repeated, and
 * the count three or four. A three-slot layout predates the role slot and puts
 * the role directly before the org, which is where it sat when it was part of
 * the org slot, so saved views render exactly as before. Anything else falls
 * back to the default order.
 */
export function slotsFor(layout: SummaryLayout | string | null | undefined): Slot[] {
  const parts = typeof layout === 'string' ? layout.split('-') : []
  const valid = parts.every((p): p is Slot => (SLOTS as readonly string[]).includes(p))
    && new Set(parts).size === parts.length
  if (!valid) return DEFAULT_SLOTS
  if (parts.length === 4) return parts as Slot[]
  if (parts.length === 3 && !parts.includes('role')) {
    const out = [...parts] as Slot[]
    out.splice(out.indexOf('org'), 0, 'role')
    return out
  }
  return DEFAULT_SLOTS
}

/** A layout as the picker writes it: "Date → Title → Role → Org". */
export function summaryLayoutLabel(layout: SummaryLayout): string {
  const name: Record<Slot, string> = { title: 'Title', role: 'Role', org: 'Org', date: 'Date' }
  const parts = layout.split('-')
  return parts.map((p) => lookup(name, p as Slot, p)).join(' → ')
}


/**
 * One rendered piece of a summary line: the text of a slot, and the separator
 * that precedes it. `joiner` is empty on the first segment.
 */
export interface SummarySegment {
  slot: Slot | string; text: string; joiner: string; bold?: boolean
  /** The line's anchor (the title, or whatever stands in for it): drawn in
   *  the ink colour where the other segments are subtle. */
  anchor?: boolean
  /** The tab column it sits in (see SummaryView.tabCols); 0 when absent. */
  col?: number
  /** A tag list's members, for targets that draw them as chips. */
  list?: string[]
}

/** The block order every adapter draws when an item does not carry its own. */
export const DEFAULT_BLOCK_ORDER = ['lead', 'body', 'points', 'tags', 'lines', 'links'] as const
/** A block an adapter draws; each 'facts' draws the item's next fact line. */
export type DrawBlock = typeof DEFAULT_BLOCK_ORDER[number] | 'facts'

/** An item's block order — its own when it has one, else the classic order. */
export function blockOrderOf(v: { blockOrder?: readonly string[] }): DrawBlock[] {
  const known = [...DEFAULT_BLOCK_ORDER, 'facts'] as readonly string[]
  const own = (v.blockOrder ?? []).filter((b): b is DrawBlock => known.includes(b))
  // Anything the item did not order still draws, after the ordered ones.
  return [...own, ...DEFAULT_BLOCK_ORDER.filter((b) => !own.includes(b))]
}

/**
 * Order a summary's parts into the segments a line is composed of.
 *
 * The joiners are keyed off what actually RENDERED first, not the configured
 * slot order: a section with no dates (Languages) still leads with its title
 * under a date-first layout, and should read "Norwegian — Native" rather than
 * "· Native".
 */
export function summarySegments(
  v: SummaryView, layout: SummaryLayout, hidden: ReadonlySet<Slot> = NONE_HIDDEN,
): SummarySegment[] {
  const groups = slotsFor(layout)
    .filter((slot) => !hidden.has(slot))
    .map((slot) => ({
      slot,
      // Within a slot, distinct parts are joined with a middot — EXCEPT the
      // date slot, whose from/to dates read as a range and use a short dash.
      text: v.parts.filter((p) => SLOT_OF[p.key] === slot).map((p) => p.value)
        .filter(Boolean).join(slot === 'date' ? ' – ' : ' · '),
    }))
    .filter((g) => g.text)
  const titleFirst = groups[0]?.slot === 'title'
  return groups.map((g, i) => ({
    ...g,
    // Keep the classic "Title — meta" / "Category: skills" look when the title
    // leads; otherwise a neutral middot between reordered slots.
    joiner: i === 0 ? '' : i === 1 && titleFirst ? (v.sep === ':' ? ': ' : headingSep(v)) : ' · ',
  }))
}

/** The tabulation columns for a set of summaries: every part key present, in slot order. */
export function summaryColumns(
  summaries: SummaryView[], layout: SummaryLayout, hidden: ReadonlySet<Slot> = NONE_HIDDEN,
): SummaryPartKey[] {
  const present = new Set<SummaryPartKey>()
  for (const s of summaries) for (const p of s.parts) if (p.value) present.add(p.key)
  const cols: SummaryPartKey[] = []
  for (const slot of slotsFor(layout)) {
    if (hidden.has(slot)) continue
    for (const k of SLOT_KEYS[slot]) if (present.has(k)) cols.push(k)
  }
  return cols
}

/**
 * Insert a dedicated separator column between adjacent start & end date
 * columns, so the range markers line up down the grid.
 */
export function tabulatedColumns(partCols: SummaryPartKey[]): Array<SummaryPartKey | 'sep'> {
  const cols: Array<SummaryPartKey | 'sep'> = []
  for (let i = 0; i < partCols.length; i++) {
    cols.push(partCols[i])
    if (partCols[i] === 'start' && partCols[i + 1] === 'end') cols.push('sep')
  }
  return cols
}


// ─── Full items ──────────────────────────────────────────────────

/** How a full item's title and details line are arranged. */
export interface FullItemLayout {
  /** The details line's parts, dates included, in reading order. */
  metaParts: string[]
  /** The same parts with their bold flags — what the adapters draw. */
  metaSegs: Array<{ text: string; bold: boolean }>
  /** Whether the details line is drawn ABOVE the title (the `lead-*` layouts). */
  metaFirst: boolean
}

/**
 * Place a full item's date among its meta parts, and say which of the title and
 * the details line comes first.
 *
 * The catalog keeps `date` separate from `meta` precisely so this choice can be
 * made per view, and EVERY adapter must make it here. An adapter that hangs the
 * date off the end of the title line instead collapses two of the four layouts
 * into one rendering and leaves a third moving nothing at all.
 */
export function fullItemLayout(
  v: {
    meta: readonly string[]; date: string
    metaBold?: readonly boolean[]; dateBold?: boolean; dateFirst?: boolean; metaFirst?: boolean
  },
  layout: FullLayout,
): FullItemLayout {
  // An item built from the view's part list says where its date goes; the
  // layout setting only speaks for a view that never arranged its parts.
  const dateFirst = v.dateFirst ?? (layout === 'title-date-org' || layout === 'lead-date-org')
  const meta = v.meta.map((text, i) => ({ text, bold: !!v.metaBold?.[i] }))
  const date = { text: v.date, bold: !!v.dateBold }
  const metaSegs = (dateFirst ? [date, ...meta] : [...meta, date]).filter((x) => x.text)
  return {
    metaParts: metaSegs.map((x) => x.text),
    metaSegs,
    metaFirst: v.metaFirst ?? (layout === 'lead-org-date' || layout === 'lead-date-org'),
  }
}

// ─── A quote's name line ────────────────────────────────────────────────────

/**
 * A quote's name line as runs: the attribution's parts joined with ', ', then
 * each trailing part after ' · ', every part with its own weight. One reading
 * for every target — the preview once joined the trailing parts with a bare
 * space where the paged and text exports used ' · '.
 */
export function attributionRuns(v: Pick<ItemView, 'attribution' | 'attributionMeta' | 'attributionSegs' | 'attributionMetaBold'>): TextRun[] {
  const head = v.attributionSegs ?? (v.attribution ? [{ text: v.attribution, bold: false }] : [])
  const out: TextRun[] = []
  for (const r of head) {
    if (!r.text) continue
    if (out.length) out.push({ text: ', ', bold: false })
    out.push(r)
  }
  v.attributionMeta.forEach((text, i) => {
    if (!text) return
    if (out.length) out.push({ text: ' · ', bold: false })
    out.push({ text, bold: !!v.attributionMetaBold?.[i] })
  })
  return out
}

/** Runs with adjacent same-weight neighbours joined — one run of text where nothing changes weight. */
export function mergeRuns(runs: readonly TextRun[]): TextRun[] {
  const out: TextRun[] = []
  for (const r of runs) {
    if (!r.text) continue
    const last = out[out.length - 1]
    if (last && last.bold === r.bold) out[out.length - 1] = { text: last.text + r.text, bold: r.bold }
    else out.push({ ...r })
  }
  return out
}

// ─── Ordered summaries (the view's part list) ───────────────────────────────

/**
 * The segments of a summary built from a part list: parts already in order,
 * one segment per part (a date range's two ends together), each with its own
 * bold. The title separator introduces the second segment only when the first
 * is the line's anchor — the rule `summarySegments` keeps for slot layouts.
 */
export function orderedSegments(v: SummaryView): SummarySegment[] {
  const groups: Array<{ part: string; texts: string[]; bold: boolean; anchor: boolean; range: boolean; col: number; list?: string[] }> = []
  for (const p of v.parts) {
    const part = p.part ?? p.key
    const last = groups[groups.length - 1]
    if (last && last.part === part) { last.texts.push(p.value); continue }
    groups.push({
      part, texts: [p.value], bold: !!p.bold, anchor: !!p.anchor, range: p.key === 'start' || p.key === 'end',
      col: p.col ?? 0, ...(p.list?.length ? { list: p.list } : {}),
    })
  }
  const segs = groups
    .map((g) => ({ ...g, text: g.texts.filter(Boolean).join(g.range ? ' – ' : ' · ') }))
    .filter((g) => g.text)
  return segs.map((g, i) => ({
    slot: g.part,
    text: g.text,
    bold: g.bold,
    anchor: g.anchor,
    joiner: i === 0 ? '' : i === 1 && segs[0].anchor ? (v.sep === ':' ? ': ' : headingSep(v)) : ' · ',
    ...(g.col ? { col: g.col } : {}),
    ...(g.list ? { list: g.list } : {}),
  }))
}

// ─── Tab stops in a summary line ────────────────────────────────────────────

/**
 * A summary line split at its tab stops: one list of segments per column, or
 * null when the line has none. The tab replaces the joiner where a column
 * starts, and each column joins its own segments as a line would — so a
 * column that opens with the title still reads "Title • Client". The text
 * export keeps the flat line (`lineSegments`): a tab is a visual choice and a
 * reader of plain text, or an ATS, gains nothing from it.
 */
export function segmentColumns(v: SummaryView, segments: readonly SummarySegment[]): SummarySegment[][] | null {
  const n = v.tabCols ?? 1
  if (!(n > 1)) return null
  const cols: SummarySegment[][] = Array.from({ length: n }, () => [])
  for (const g of segments) cols[Math.min(Math.max(g.col ?? 0, 0), n - 1)].push(g)
  return cols.map((c) => c.map((g, i) => ({
    ...g,
    joiner: i === 0 ? '' : i === 1 && c[0].anchor ? (v.sep === ':' ? ': ' : headingSep(v)) : ' · ',
  })))
}

/** Rough advance widths, in em, by character class — see `estimateTextWidthEm`. */
const NARROW = new Set("iljtfrI.,;:!|'`()[]/- ")
const WIDE = new Set('mwMW@%')

/**
 * The width of a run of text in em, estimated from its characters. The PDF
 * and the Word file need a tab position as a number before anything is laid
 * out, and neither offers a way to measure; the HTML preview lays the columns
 * out for real. Errs wide on purpose: a stop a little far out costs a little
 * space, one too close breaks the alignment it exists for.
 */
export function estimateTextWidthEm(text: string, bold = false): number {
  let w = 0
  for (const ch of text) {
    if (NARROW.has(ch)) w += 0.3
    else if (WIDE.has(ch)) w += 0.85
    else if (/[0-9]/.test(ch)) w += 0.56
    else if (ch !== ch.toLowerCase()) w += 0.68
    else w += 0.53
  }
  return bold ? w * 1.08 : w
}

/** The space between a column's widest entry and the next tab stop, in em. */
export const TAB_GAP_EM = 1

/**
 * Where a section's tab stops fall, in em from the line start: one per column
 * boundary, each past the widest entry of every column before it. Null when the
 * section's summaries carry no stops.
 */
export function tabStopsEm(summaries: readonly SummaryView[]): number[] | null {
  const n = Math.max(1, ...summaries.map((s) => s.tabCols ?? 1))
  if (n < 2) return null
  const widths = new Array<number>(n - 1).fill(0)
  for (const s of summaries) {
    const cols = segmentColumns({ ...s, tabCols: n }, orderedSegments(s))
    if (!cols) continue
    for (let c = 0; c < n - 1; c++) {
      const w = cols[c].reduce((sum, g) => sum + estimateTextWidthEm(g.joiner) + estimateTextWidthEm(g.text, !!g.bold), 0)
      widths[c] = Math.max(widths[c], w)
    }
  }
  const stops: number[] = []
  let at = 0
  for (const w of widths) { at += w + TAB_GAP_EM; stops.push(at) }
  return stops
}

/** A summary's segments: the part-list order when it has one, else the slot layout. */
export function lineSegments(v: SummaryView, layout: SummaryLayout, hidden?: ReadonlySet<Slot>): SummarySegment[] {
  if (v.ordered) return orderedSegments(v)
  return summarySegments(v, layout, hidden)
    .map((s) => ({ ...s, bold: s.slot === 'title', anchor: s.slot === 'title' }))
}

/**
 * The tabulated columns of summaries built from part lists: every key in the
 * order the rows carry them (rows share one list, so the first full row
 * decides), with each column's bold.
 */
export function orderedColumns(summaries: readonly SummaryView[]): Array<{ key: SummaryPartKey; bold: boolean }> {
  const out: Array<{ key: SummaryPartKey; bold: boolean }> = []
  const seen = new Set<string>()
  for (const s of summaries) {
    let at = -1
    for (const p of s.parts) {
      if (!p.value) continue
      const i = out.findIndex((c) => c.key === p.key)
      if (i >= 0) { at = i; continue }
      if (seen.has(p.key)) continue
      seen.add(p.key)
      out.splice(at + 1, 0, { key: p.key, bold: !!p.bold })
      at += 1
    }
  }
  return out
}

/** Columns for a set of summaries: the part-list columns, or the slot layout's. */
export function gridColumns(
  summaries: readonly SummaryView[], layout: SummaryLayout, hidden?: ReadonlySet<Slot>,
): Array<{ key: SummaryPartKey; bold: boolean }> {
  if (summaries.some((s) => s.ordered)) return orderedColumns(summaries)
  return summaryColumns([...summaries], layout, hidden).map((key) => ({ key, bold: key === 'title' }))
}

/** A column that holds text rather than a date — it wraps and takes the slack. */
export const isTextColumn = (c: SummaryPartKey | 'sep'): boolean =>
  c !== 'sep' && c !== 'start' && c !== 'end' && c !== 'date'

/**
 * Each tabulated column's share of the row width (sums to 1), from what the
 * column actually holds. The PDF and Word grids used to split the width
 * evenly between text columns and give dates a fixed slice, so a two-word
 * date column got as much room as the client names beside it and long text
 * wrapped needlessly. The HTML grid sizes by content already (max-content);
 * this is the same intent for the two formats that need numbers.
 *
 * A column weighs its longest line in characters, clamped: never below a
 * few characters (a short heading still needs room) and, for text, never so
 * wide that one long entry starves every other column.
 */
export function tabulatedShares(
  cols: ReadonlyArray<SummaryPartKey | 'sep'>, summaries: readonly SummaryView[],
): number[] {
  const longest = (c: SummaryPartKey): number => {
    let n = 0
    for (const s of summaries) {
      const v = s.parts.find((p) => p.key === c)?.value ?? ''
      for (const line of v.split('\n')) n = Math.max(n, line.length)
    }
    return n
  }
  const text = isTextColumn
  const weights = cols.map((c) => {
    if (c === 'sep') return 1.5
    const n = longest(c)
    return text(c) ? Math.min(Math.max(n, 8), 48) : Math.max(n, 4) + 1
  })
  const total = weights.reduce((a, b) => a + b, 0) || 1
  return weights.map((w) => w / total)
}

/** The gap between summary columns, in ems of body text (each renderer converts). */
export const SUMMARY_COLUMN_GAP_EM = 1.5

/**
 * Split a section's items into side-by-side columns for summary mode, reading
 * DOWN each column then across (newspaper order), so an alphabetical list stays
 * alphabetical column by column. Earlier columns take the extra item when the
 * count does not divide evenly; there are never more columns than items. The
 * HTML, PDF and Word renderers all lay out exactly these chunks.
 */
export function columnChunks<T>(items: readonly T[], columns: number): T[][] {
  const n = Math.max(1, Math.min(Math.floor(columns) || 1, items.length))
  const base = Math.floor(items.length / n)
  const extra = items.length % n
  const out: T[][] = []
  let at = 0
  for (let c = 0; c < n; c++) {
    const size = base + (c < extra ? 1 : 0)
    out.push(items.slice(at, at + size))
    at += size
  }
  return out
}
