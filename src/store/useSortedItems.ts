import { useStore } from './useStore'
import { useStableExpanded } from './useStableExpanded'
import { sortItems } from '../lib/editor/sectionSort'
import { itemsMatchingTypeFilter, type SelectableItem } from '../lib/views/viewItemSelect'
import { sectionItemsOf, type SectionItem } from '../lib/core/sectionRows'
import type { SectionKey } from '../../shared/types'

/**
 * Return a section's items ordered by its current display sort mode.
 *
 * Replaces the editors' previous inline `[...data.x].sort((a,b)=>a.sort_order-b.sort_order)`.
 * The returned array is fresh each render (sortItems copies), so it is safe to
 * map over and to derive the `ids` passed to SortableList.
 *
 * The currently-expanded item is pinned in place while it's open
 * (`useStableExpanded`) so a per-keystroke re-sort (e.g. editing a date in a
 * date-sorted section) can't move the card out from under the user.
 */
export function useSortedItems<K extends SectionKey>(section: K): SectionItem<K>[] {
  const items = useStore((s) => sectionItemsOf(s.data, section))
  const mode = useStore((s) => s.sectionSort[section] ?? 'custom')
  const locale = useStore((s) => s.primaryLocale)
  // Editor-only type filter (never affects views/exports). Needs the role +
  // profile registries to name/resolve facet values.
  const filterKey = useStore((s) => s.sectionTypeFilter[section] ?? '')
  const roles = useStore((s) => s.data.roles)
  const sorted = sortItems(section, items, mode, locale)
  let filtered = sorted
  if (filterKey) {
    const match = itemsMatchingTypeFilter(
      section, sorted as unknown as SelectableItem[], locale, { roles }, filterKey,
    )
    if (match) filtered = sorted.filter((it) => match.has(it.id))
  }
  return useStableExpanded(section, filtered)
}
