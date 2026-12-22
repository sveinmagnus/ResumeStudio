/**
 * PURE: what in an agent's changesets still needs a person — the header
 * badge's count and the ids marked as unreviewed additions. Its own module
 * because the store reads it on first load, while the rest of the inbox
 * (lib/agents/agentInbox, which re-exports these) loads with its panel.
 */

import type { Changeset, ChangesetEntry } from './agentApi'
import { touchedId } from '../../../shared/agentPatchIds'

export function isPending(c: Changeset): boolean {
  return c.status === 'pending'
}

/** Applied by the agent and not yet checked by a person. */
export function isLive(e: ChangesetEntry): boolean {
  return e.state === 'applied' && !e.reviewed
}

export function isUnreviewed(c: Changeset): boolean {
  return (c.status === 'applied' || c.status === 'partial') && c.reviewed_at === null
    && c.entries.some(isLive)
}

/**
 * What the header badge counts: single changes waiting for a decision plus
 * live, unchecked additions. Changes, as the inbox itself counts them, not
 * changesets: an agent sends a whole session's work as one, which read as "1".
 */
export function attentionCount(list: readonly Changeset[]): number {
  return list.reduce((n, c) => {
    if (isPending(c)) return n + c.entries.filter((e) => e.state === 'pending').length
    return isUnreviewed(c) ? n + c.entries.filter(isLive).length : n
  }, 0)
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
      if (!isLive(e)) continue
      for (const p of e.patches) {
        out.add(touchedId(p))
        if (p.kind === 'add_link' && p.registry) out.add(String(p.registry.entry.id))
      }
    }
  }
  return out
}
