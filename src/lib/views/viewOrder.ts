/**
 * PURE: a view's own order for one section's items — "Custom (this view)".
 *
 * The master order (`sort_order`) is the default every view inherits and what
 * the editor shows; a view that wants the same items in a different order
 * keeps a list of item ids on its section (`ViewSection.order`) and sorts by
 * it (`sort: 'view'`). Nothing about the items changes, so arranging one view
 * never moves another and never renumbers a whole section the way a master
 * drag does.
 *
 * The list is kept for EVERY item of the section, excluded ones included, so
 * re-including an item puts it back where it was. It is never assumed complete:
 * an item added to the CV after the view was arranged is placed beside its
 * master-order neighbour, and an id that no longer exists is ignored.
 */
import type { SortMode } from '../../../shared/types'
import type { SectionRow } from '../core/sectionRows'

/** Sections whose items a view can arrange by hand: they have their own items in a list. */
const NO_VIEW_ORDER = new Set([
  // Grouped by category: the category order IS the order.
  'technology_categories', 'skill_matrix',
  // A profile's bundle is the order, and a view shows exactly one profile.
  'key_competencies', 'key_qualifications',
])

export function supportsViewOrder(sectionKey: string): boolean {
  return !NO_VIEW_ORDER.has(sectionKey)
}

/** The sort mode that reads the view's own order. */
export const VIEW_ORDER: SortMode = 'view'

/** The longest list kept: far above any real section, low enough to bound a crafted import. */
const MAX_IDS = 2000

/**
 * A stored order made safe (it rides in imported view JSON): strings only, each
 * once, length-capped. Null when nothing usable is there.
 */
export function normalizeOrder(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null
  const seen = new Set<string>()
  const out: string[] = []
  for (const v of raw) {
    if (typeof v !== 'string' || !v || v.length > 200 || seen.has(v)) continue
    seen.add(v)
    out.push(v)
    if (out.length >= MAX_IDS) break
  }
  return out.length ? out : null
}

type Item = SectionRow

/**
 * `items` in the view's order. Listed items come in list order; an item the
 * list does not know goes right after its nearest master-order predecessor that
 * is placed (first, if it has none). With no usable list this is the master
 * order.
 */
export function applyViewOrder<T extends Item>(items: readonly T[], order: unknown): T[] {
  const master = [...items].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
  const ids = normalizeOrder(order)
  if (!ids) return master
  const byId = new Map(items.map((it) => [it.id, it]))
  const out: T[] = ids.map((id) => byId.get(id)).filter((it): it is T => !!it)
  const placed = new Set(out.map((it) => it.id))
  master.forEach((it, i) => {
    if (placed.has(it.id)) return
    let at = 0
    for (let j = i - 1; j >= 0; j--) {
      const k = out.findIndex((x) => x.id === master[j].id)
      if (k >= 0) { at = k + 1; break }
    }
    out.splice(at, 0, it)
    placed.add(it.id)
  })
  return out
}

/** Move `id` to where `overId` stands, in a full ordered id list. */
export function moveId(ids: readonly string[], id: string, overId: string): string[] {
  const from = ids.indexOf(id)
  const to = ids.indexOf(overId)
  if (from < 0 || to < 0 || from === to) return [...ids]
  const next = [...ids]
  next.splice(from, 1)
  next.splice(to, 0, id)
  return next
}
