/**
 * PURE: what in an agent's changesets still needs a person — the header
 * badge's count and the ids marked as unreviewed additions. Its own module
 * because the store reads it on first load, while the rest of the inbox
 * (lib/agents/agentInbox, which re-exports these) loads with its panel.
 */

import type { Changeset } from './agentApi'
import { touchedId } from '../../../shared/agentPatchIds'

export function isPending(c: Changeset): boolean {
  return c.status === 'pending'
}

export function isUnreviewed(c: Changeset): boolean {
  return (c.status === 'applied' || c.status === 'partial') && c.reviewed_at === null
    && c.entries.some((e) => e.state === 'applied')
}

/** What the header badge counts: decisions waiting plus live, unchecked additions. */
export function attentionCount(list: readonly Changeset[]): number {
  return list.filter((c) => isPending(c) || isUnreviewed(c)).length
}

/**
 * Ids of the items and views that carry an agent's addition nobody has
 * reviewed yet. Not only what the agent CREATED: a highlight, a filled field or
 * a link added to an existing item lands just as directly, and a view that
 * exports that item has to warn about it the same way. A registry entry made
 * for a link is counted too.
 */
export function unreviewedIds(list: readonly Changeset[]): Set<string> {
  const out = new Set<string>()
  for (const c of list) {
    if (!isUnreviewed(c)) continue
    for (const e of c.entries) {
      if (e.state !== 'applied') continue
      for (const p of e.patches) {
        out.add(touchedId(p))
        if (p.kind === 'add_link' && p.registry) out.add(String(p.registry.entry.id))
      }
    }
  }
  return out
}
