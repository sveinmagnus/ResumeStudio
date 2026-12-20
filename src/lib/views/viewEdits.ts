/**
 * PURE: the edits the view editor makes to a view's section list and item
 * selection, each returning the next value for `onUpdate`. They lived as
 * closures inside ViewEditor, where nothing could test them without mounting
 * the whole editor.
 */
import type { ResumeStore, ResumeView, SectionStyle, SortMode, ViewSection } from '../../../shared/types'
import { VIEW_ORDER } from './viewOrder'
import { planViewSections } from './viewSectionPlan'
import { applyView } from './viewFilter'

/**
 * A section's sort. `seed` is the order on screen when switching to the view's
 * own order, so arranging starts from what the person was looking at; a stored
 * order is kept when switching away, so switching back restores it. The
 * default ('custom') is dropped so the view stays lean.
 */
export function withSectionSort(sections: ViewSection[], key: string, sort: SortMode, seed?: string[]): ViewSection[] {
  return sections.map((s) => {
    if (s.key !== key) return s
    const next = { ...s, sort: sort === 'custom' ? undefined : sort }
    if (sort === VIEW_ORDER && !s.order?.length && seed?.length) next.order = seed
    return next
  })
}

/** The view's own order for a section's items; undefined goes back to the master order. */
export function withSectionOrder(sections: ViewSection[], key: string, order: string[] | undefined): ViewSection[] {
  return sections.map((s) => (s.key === key ? { ...s, order } : s))
}

/** Merge a style patch into a section's overrides; null drops them all (Reset). */
export function withSectionStyle(sections: ViewSection[], key: string, patch: SectionStyle | null): ViewSection[] {
  return sections.map((s) => {
    if (s.key !== key) return s
    if (patch === null) {
      const { style: _drop, ...rest } = s
      void _drop
      return rest
    }
    return { ...s, style: { ...(s.style ?? {}), ...patch } }
  })
}

/** Move a section to where another one is (a drag), renumbering the list. */
export function withSectionMoved(sections: ViewSection[], fromKey: string, toKey: string): ViewSection[] | null {
  const from = sections.findIndex((s) => s.key === fromKey)
  const to = sections.findIndex((s) => s.key === toKey)
  if (from < 0 || to < 0 || from === to) return null
  const next = [...sections]
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved)
  return next.map((s, i) => ({ ...s, sort_order: i }))
}

/** Tick an item in or out of the view. */
export function toggledExclusion(excluded: readonly string[], id: string): string[] {
  return excluded.includes(id) ? excluded.filter((x) => x !== id) : [...excluded, id]
}

/**
 * How many items the view prints — what applyView keeps in each section it
 * shows. The toolbar used to report every enabled item minus the length of
 * the exclusion list, which also subtracted ids that were disabled, deleted,
 * in a switched-off section or never in the view at all, and ignored the star
 * filter and the single-profile rule.
 */
export function countPrintedItems(store: ResumeStore, view: ResumeView): number {
  const filtered = applyView(store, view)
  return planViewSections(view).reduce((n, s) => {
    if (!s.storeKey || s.virtual) return n
    return n + ((filtered[s.storeKey] as unknown[] | undefined)?.length ?? 0)
  }, 0)
}
