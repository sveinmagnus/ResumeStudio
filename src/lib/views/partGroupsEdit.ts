/**
 * PURE: the parts editor's grouped list (.claude/architecture/views-and-exports.md) — the flat
 * order it shows, what a drag in it does, and the view-wide role list's groups.
 * Editor-only, so it stays out of the first load with the editor that uses it;
 * what a group means for an export lives in `itemParts`.
 */

import type { FullGroupId } from '../../../shared/types'
import { PART_ROLES, assignSummaryGroups, groupFor, type ResolvedGroup, type ResolvedRole } from './itemParts'

/** A grouped list entry the editor moves: a part (or role) with its group. */
export interface GroupedEntry { key: string; group?: FullGroupId; head: boolean; bold: boolean; italic?: boolean }

/** The id a group's header row carries in the editor's flat list. */
export const groupRowId = (id: FullGroupId): string => `group:${id}`

/** The editor's flat list: each group's header, then its parts in order. */
export function groupedIds(entries: readonly GroupedEntry[], groups: readonly ResolvedGroup[]): string[] {
  return groups.flatMap((g) => [groupRowId(g.id), ...entries.filter((p) => p.group === g.id).map((p) => p.key)])
}

/**
 * A drag in the grouped list, as the new parts and groups, or null for a move
 * that changes nothing or is refused. Dragging a header moves the group (and
 * so its parts) to where it was dropped; dragging a part moves it there, into
 * whichever group's header sits above that spot. Into the heading a part reads
 * as heading (bold), out of it as a detail (plain), unless `keepLook` (a
 * summary, whose line one bolds only its title). A block in the heading is
 * refused; a part dropped into a hidden group turns the group on.
 */
export function moveInGroups<E extends GroupedEntry>(
  entries: readonly E[], groups: readonly ResolvedGroup[], activeId: string, overId: string,
  isBlock: (key: string) => boolean, keepLook = false,
): { entries: E[]; groups: ResolvedGroup[] } | null {
  if (activeId === overId) return null
  const ids = groupedIds(entries, groups)
  const from = ids.indexOf(activeId)
  const to = ids.indexOf(overId)
  if (from < 0 || to < 0) return null
  const groupAt = (order: readonly string[], i: number): FullGroupId => {
    for (let j = i; j >= 0; j--) {
      const g = groups.find((x) => groupRowId(x.id) === order[j])
      if (g) return g.id
    }
    return groups[0].id
  }
  const header = groups.findIndex((g) => groupRowId(g.id) === activeId)
  if (header >= 0) {
    const target = groups.findIndex((g) => g.id === groupAt(ids, to))
    if (target === header) return null
    const next = [...groups]
    next.splice(target, 0, next.splice(header, 1)[0])
    return { entries: [...entries], groups: next }
  }
  // A header gives way to a part dragged up onto it, which puts the part in
  // the group above; an empty group has only its header to drop on, so there
  // the part goes under it.
  const over = groups.find((g) => groupRowId(g.id) === overId)
  const intoEmpty = !!over && from > to && !entries.some((p) => p.group === over.id)
  const order = [...ids]
  order.splice(intoEmpty ? to + 1 : to, 0, order.splice(from, 1)[0])
  const byKey = new Map(entries.map((p) => [p.key, p]))
  const next = order.filter((k) => byKey.has(k)).map((k) => {
    const p = byKey.get(k)!
    const group = groupAt(order, order.indexOf(k))
    if (group === p.group) return p
    // Into the heading a part takes the heading's look (bold, upright); out of
    // it, a fact's (plain, italic). Between the other groups it keeps its own.
    const head = group === 'heading'
    if (keepLook) return { ...p, group, head }
    const fromHeading = p.group === 'heading'
    return {
      ...p, group, head,
      bold: head ? true : fromHeading ? false : p.bold,
      italic: head ? false : fromHeading ? !isBlock(k) : p.italic,
    }
  })
  if (next.some((p) => isBlock(p.key) && p.group === 'heading')) return null
  const landed = next.find((p) => p.key === activeId)?.group
  // A drop that leaves every part where it was stores nothing: writing the lists
  // would stop a section following the view's defaults for no change.
  const shown = groups.find((g) => g.id === landed)?.show !== false
  if (shown && next.length === entries.length && next.every((p, i) => p === entries[i])) return null
  return { entries: next, groups: groups.map((g) => (g.id === landed && !g.show ? { ...g, show: true } : g)) }
}

/**
 * The view-wide role list's groups, as `assignGroups` reads a section's: the
 * stored group where valid, else the fold — heading roles in Heading, the
 * facts before the first shown block in Details, blocks in Content.
 */
export function assignRoleGroups(roles: readonly ResolvedRole[], mode: 'full' | 'summary' = 'full'): ResolvedRole[] {
  if (mode === 'summary') {
    // The optional facts are off in nearly every section, so that role alone
    // does not put facts on line two.
    const facts = roles.some((r) => r.show && !r.head && r.role !== 'other' && r.role !== 'short')
    return assignSummaryGroups(roles, (r) => r.role === 'short', facts)
  }
  const block = new Map(PART_ROLES.map((r) => [r.role as string, r.block]))
  let blockSeen = false
  return roles.map((r) => {
    const isBlock = !!block.get(r.role)
    const group = groupFor(r, isBlock, blockSeen)
    if (isBlock && r.show) blockSeen = true
    const { br, ...rest } = r
    const italic = r.italic ?? (!isBlock && group !== 'heading')
    return { ...rest, group, head: group === 'heading', italic, ...(br && !isBlock ? { br: true } : {}) }
  })
}
