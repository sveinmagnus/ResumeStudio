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

import type { FullLayout, SummaryLayout, SummarySlot } from '../types'
import type { SummaryPartKey, SummaryView } from './sectionCatalog'
import { lookup } from './lookup'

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

/** Every four-slot order, for the editor's layout picker. */
export function fourSlotLayouts(): SummaryLayout[] {
  const out: SummaryLayout[] = []
  const walk = (rest: Slot[], acc: Slot[]) => {
    if (!rest.length) { out.push(acc.join('-') as SummaryLayout); return }
    for (const s of rest) walk(rest.filter((x) => x !== s), [...acc, s])
  }
  walk([...SLOTS], [])
  return out
}

/** A layout as the picker writes it: "Date → Title → Role → Org". */
export function summaryLayoutLabel(layout: SummaryLayout): string {
  const name: Record<Slot, string> = { title: 'Title', role: 'Role', org: 'Org', date: 'Date' }
  const parts = layout.split('-')
  return parts.map((p) => lookup(name, p as Slot, p)).join(' → ')
}

/**
 * Sections whose summary carries a separate role part (by render key), so
 * the editor offers them the four-slot orders and a Role bold choice.
 */
const ROLE_SECTIONS = new Set(['projects', 'spoken_languages'])
export function hasRoleSlot(renderKey: string): boolean {
  return ROLE_SECTIONS.has(renderKey)
}

/**
 * One rendered piece of a summary line: the text of a slot, and the separator
 * that precedes it. `joiner` is empty on the first segment.
 */
export interface SummarySegment { slot: Slot; text: string; joiner: string }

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
    joiner: i === 0 ? '' : i === 1 && titleFirst ? (v.sep === ':' ? ': ' : ' — ') : ' · ',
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
  v: { meta: readonly string[]; date: string }, layout: FullLayout,
): FullItemLayout {
  const dateFirst = layout === 'title-date-org' || layout === 'lead-date-org'
  return {
    metaParts: (dateFirst ? [v.date, ...v.meta] : [...v.meta, v.date]).filter(Boolean),
    metaFirst: layout === 'lead-org-date' || layout === 'lead-date-org',
  }
}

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
  const text = (c: SummaryPartKey | 'sep') => c === 'title' || c === 'role' || c === 'org'
  const weights = cols.map((c) => {
    if (c === 'sep') return 1.5
    const n = longest(c)
    return text(c) ? Math.min(Math.max(n, 8), 48) : Math.max(n, 4) + 1
  })
  const total = weights.reduce((a, b) => a + b, 0) || 1
  return weights.map((w) => w / total)
}
