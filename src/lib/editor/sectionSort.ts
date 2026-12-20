/**
 * Section sort modes — how the editor orders the items in a section.
 *
 * The persisted ordering is always `sort_order` ("Custom"); the other modes
 * are computed views layered on top. A manual reorder while a computed mode
 * is active bakes that view back into `sort_order` and returns the section to
 * Custom (handled in the store) — so the user's hand-tuned order is the only
 * thing that ever persists.
 *
 * Pure module — no React, no DOM. Consumed by the store (mode-aware
 * moveItem/reorderItem) and the editor hooks/components.
 */

import type { YearMonth, SortMode } from '../../../shared/types'
import type { SectionRow } from '../core/sectionRows'
import { SECTION_CATALOG, type AnyItem } from '../views/sectionCatalog'
import { lookup } from '../../../shared/lookup'

// The canonical definition lives in `types` so `ViewSection` can reference it
// without a runtime import; re-exported here for importers that reach for it
// alongside the sort helpers.
export type { SortMode }

/** An item's display title for the alphabetical sort — via the section catalog
 *  directly (not viewFilter) so this module has no import cycle with it. */
function titleOf(section: string, item: unknown, locale: string): string {
  const it = item as AnyItem
  const desc = SECTION_CATALOG[section]
  if (desc) return desc.title(it, locale)
  // Resume Views have no export descriptor; their title is a plain name.
  const name = (item as { name?: unknown }).name
  return typeof name === 'string' ? name : String(it.id ?? 'Item')
}

export const SORT_LABELS: Record<SortMode, string> = {
  custom:    'Custom order',
  alpha:     'Alphabetical (A–Z)',
  alpha_desc: 'Alphabetical (Z–A)',
  created:   'Created (newest)',
  created_asc: 'Created (oldest)',
  start:     'Start date (newest)',
  start_asc: 'Start date (oldest)',
  end:       'End date (newest)',
  end_asc:   'End date (oldest)',
  date:      'Date (newest)',
  date_asc:  'Date (oldest)',
  view:      'Custom (this view)',
}

/**
 * Per-section date capabilities. Sections with a `start`/`end` range get the
 * Start/End modes; single-date sections get one `date` mode mapped to the
 * relevant field. Sections absent here only support Custom + Alphabetical.
 */
const DATE_CAPS: Record<string, { start?: boolean; end?: boolean; single?: string }> = {
  projects:         { start: true, end: true },
  // A synthetic view section that renders project items, so it sorts like one.
  promoted_projects: { start: true, end: true },
  work_experiences: { start: true, end: true },
  educations:       { start: true, end: true },
  positions:        { start: true, end: true },
  courses:          { start: true, end: true },
  certifications:   { single: 'issued' },
  presentations:    { start: true, end: true },
  publications:     { single: 'date' },
  honor_awards:     { single: 'date' },
  recommendations:  { single: 'date' },
}

/**
 * A section's date capabilities, `{}` for one we don't list.
 *
 * Through `lookup` because `section` comes from stored view/resume config: a
 * bare `DATE_CAPS[section]` on an inherited key ('toString') reads a FUNCTION,
 * which is truthy — so `?.single ?? 'date'` below would sort on a field named
 * after a function rather than falling back. See shared/lookup.ts.
 */
function capsFor(section: string): { start?: boolean; end?: boolean; single?: string } {
  return lookup(DATE_CAPS, section, {})
}

/** Which sort modes a section offers, in display order. Each date mode is
 *  offered newest-first then oldest-first. */
export function availableSortModes(section: string): SortMode[] {
  if (section === 'views') return ['custom', 'created', 'created_asc', 'alpha', 'alpha_desc']
  const modes: SortMode[] = ['custom', 'alpha']
  const cap = capsFor(section)
  if (cap.start)  modes.push('start', 'start_asc')
  if (cap.end)    modes.push('end', 'end_asc')
  if (cap.single) modes.push('date', 'date_asc')
  return modes
}

// Only the id is required; `sort_order` is absent on registry skills and on views
// written before they had one (custom order ranks those by position). The date
// fields are per-section and read through `field()`, which keeps a plain interface
// (which carries no index signature) assignable here.
type Sortable = SectionRow

function field(item: Sortable, name: string): unknown {
  return (item as Record<string, unknown>)[name]
}

function ymKey(ym: unknown): number | null {
  const v = ym as YearMonth | null | undefined
  if (!v || typeof v.year !== 'number') return null
  return v.year * 12 + (v.month ?? 0)
}

/**
 * Comparison by date key. A missing date (`null`) always sorts to the TOP
 * regardless of direction: for end dates that means "ongoing = most recent",
 * and for start / single dates it means "not dated yet" — a freshly added item
 * stays on top until the user sets its date, at which point it drops into its
 * chronological place. `dir` only orders the *dated* items: 'desc' = newest
 * first, 'asc' = oldest first.
 */
function byDate(a: number | null, b: number | null, dir: 'asc' | 'desc' = 'desc'): number {
  if (a === null && b === null) return 0
  // Undated items float to the top until they are dated.
  if (a === null) return -1
  if (b === null) return 1
  if (a === b) return 0
  return dir === 'desc' ? (b - a > 0 ? 1 : -1) : (a - b > 0 ? 1 : -1)
}

/**
 * The start-sort key: the start date, or the end date standing in for it when
 * only that is known. The end sort needs no mirror of this — a missing END
 * means "ongoing", which already ranks as most recent.
 */
function startKey(item: Sortable): number | null {
  return ymKey(field(item, 'start')) ?? ymKey(field(item, 'end'))
}

/**
 * Return a new array of `items` ordered for the given mode. Does not mutate
 * the input. `locale` is used for the alphabetical title comparison.
 */
export function sortItems<T extends Sortable>(
  section: string,
  items: readonly T[],
  mode: SortMode,
  locale: string,
): T[] {
  const arr = [...items]
  const alpha = (a: T, b: T) => titleOf(section, a, locale).localeCompare(
    titleOf(section, b, locale), undefined, { sensitivity: 'base' },
  )
  switch (mode) {
    case 'alpha':
      return arr.sort(alpha)
    case 'alpha_desc':
      return arr.sort((a, b) => alpha(b, a))
    case 'created':
    case 'created_asc': {
      // ISO timestamps compare as strings; a missing one sorts last either way.
      const at = (x: T) => String(field(x, 'created_at') ?? '')
      const dir = mode === 'created' ? -1 : 1
      return arr.sort((a, b) => {
        const ka = at(a), kb = at(b)
        if (!ka || !kb) return ka ? -1 : kb ? 1 : 0
        return ka === kb ? 0 : (ka < kb ? -dir : dir)
      })
    }
    case 'start':
    case 'start_asc': {
      const dir = mode === 'start_asc' ? 'asc' : 'desc'
      // An item with only an end date sorts AT that end date. Treating it as
      // undated bunched every end-only item at one end of the list, away from
      // the period it belongs to. Only an item with no date at all floats to
      // the top (new items surface until dated).
      return arr.sort((a, b) => byDate(startKey(a), startKey(b), dir))
    }
    case 'end':
    case 'end_asc': {
      const dir = mode === 'end_asc' ? 'asc' : 'desc'
      // Ongoing items (null end) all rank as "most recent" by end date, so
      // they tie with each other. Without a secondary key the input order
      // wins — which means a freshly added ongoing role can hide below an
      // older one. Tie-break ongoing items by start date (same direction), so
      // the entry ordering is stable. Items with a real end date are still
      // compared purely by that end date.
      return arr.sort((a, b) => {
        const ae = ymKey(field(a, 'end')), be = ymKey(field(b, 'end'))
        const primary = byDate(ae, be, dir)
        if (primary !== 0) return primary
        if (ae === null && be === null) {
          return byDate(startKey(a), startKey(b), dir)
        }
        return 0
      })
    }
    case 'date':
    case 'date_asc': {
      const dir = mode === 'date_asc' ? 'asc' : 'desc'
      const dateKey = capsFor(section).single ?? 'date'
      // Undated items float to the top (new items surface until dated).
      return arr.sort((a, b) => byDate(ymKey(field(a, dateKey)), ymKey(field(b, dateKey)), dir))
    }
    case 'custom':
    default: {
      // An item without a sort_order (Resume Views created before they had
      // one) keeps its stored position: its index stands in for the order.
      const rank = new Map(items.map((it, i) => [it, typeof it.sort_order === 'number' ? it.sort_order : i]))
      return arr.sort((a, b) => rank.get(a)! - rank.get(b)!)
    }
  }
}
