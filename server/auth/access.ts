/**
 * Who may see and change which resume. The ONE place that answers it.
 *
 * This is deliberately a tiny pure module rather than a WHERE clause repeated
 * across eleven query sites, for the same reason `shared/lookup.ts` exists: a
 * rule spread across eleven call sites is a rule that will eventually be
 * written ten times. Here it is written once, unit-tested against a table, and
 * the query layer asks rather than remembers.
 *
 * THE MODEL (plan Phase 2):
 *
 *  - **owner** sees and changes everything. Needed to run backups, to staff
 *    work across the firm, and to recover a departed colleague's CV.
 *  - **member** owns what they created: full read and write. They may READ a
 *    resume marked `visibility: 'instance'`, and may never write one they do
 *    not own.
 *  - A viewer with `userId: null` is a service credential or the desktop
 *    build. Both carry `role: 'owner'`, so they pass through unchanged — which
 *    is how the desktop build keeps behaving exactly as it always has while the
 *    same code enforces ownership on a server.
 *
 * WHY `owner_id IS NULL` READS AS SHARED-TO-OWNERS-ONLY. Resumes created before
 * accounts existed have no owner. The bootstrap claims them for the first
 * account, so in practice this is a window of one request; but a row that
 * slipped through must not become readable by every member, so an unowned
 * resume is visible only to an owner.
 */

import type { Viewer } from './accounts.js'
import type { Visibility } from '../../shared/contracts.js'
export type { Visibility }

/** The access-relevant columns of a resume row. */
export interface OwnedRow {
  owner_id: string | null
  visibility: string
  /** Needed only to check an agent's explicit resume allowlist; absent fails closed. */
  id?: string
  /** 'blocked' = the resume's owner has refused external agents (per-resume opt-out). */
  agents?: string | null
}

/** Anything not recognised reads as `private` — the safe direction. */
export function normaliseVisibility(value: unknown): Visibility {
  return value === 'instance' ? 'instance' : 'private'
}

/**
 * True when `viewer` is unrestricted: the owner role, however it was obtained —
 * and NOT acting through an agent. An agent always works inside a grant, so
 * every "unrestricted" shortcut (ownership transfer, restoring ownership from a
 * file, unscoped list queries) is closed to it even when its issuer is an owner.
 */
export function isUnrestricted(viewer: Viewer): boolean {
  return viewer.role === 'owner' && !viewer.grant
}

/** True when `viewer` created this row. False for a service viewer, which owns nothing. */
export function isOwnRow(viewer: Viewer, row: OwnedRow): boolean {
  return viewer.userId !== null && row.owner_id === viewer.userId
}

/**
 * Does the AGENT grant (if any) cover this row? The person's own rights are
 * checked separately; this only ever narrows them.
 */
function grantCovers(viewer: Viewer, row: OwnedRow): boolean {
  const g = viewer.grant
  if (!g) return true
  if (row.agents === 'blocked') return false
  if (g.resumeIds === 'own') {
    // The desktop build has no accounts: every resume there is the user's own.
    return viewer.userId === null ? true : row.owner_id === viewer.userId
  }
  return typeof row.id === 'string' && g.resumeIds.includes(row.id)
}

function personCanRead(viewer: Viewer, row: OwnedRow): boolean {
  if (viewer.role === 'owner') return true
  if (isOwnRow(viewer, row)) return true
  // An unowned row is never "shared with everyone" — see the header note.
  if (row.owner_id === null) return false
  return normaliseVisibility(row.visibility) === 'instance'
}

function personCanWrite(viewer: Viewer, row: OwnedRow): boolean {
  if (viewer.role === 'owner') return true
  return isOwnRow(viewer, row)
}

/** May `viewer` read this resume? */
export function canRead(viewer: Viewer, row: OwnedRow): boolean {
  return grantCovers(viewer, row) && personCanRead(viewer, row)
}

/**
 * May `viewer` change this resume?
 *
 * Sharing grants READ only. A member who could write a shared resume could
 * silently rewrite a colleague's CV, and "shared" has to be safe to switch on.
 * An agent additionally needs a tier above `read`.
 */
export function canWrite(viewer: Viewer, row: OwnedRow): boolean {
  if (viewer.grant && viewer.grant.tier === 'read') return false
  return grantCovers(viewer, row) && personCanWrite(viewer, row)
}

/**
 * May `viewer` change who can see this resume?
 *
 * Same rule as writing its content: the person who owns it decides, and an
 * owner can always intervene. Never an agent.
 */
export function canReshare(viewer: Viewer, row: OwnedRow): boolean {
  return !viewer.grant && canWrite(viewer, row)
}

/** May `viewer` change whether agents may touch this resume? The owner of it, never an agent. */
export function canSetAgentAccess(viewer: Viewer, row: OwnedRow): boolean {
  return !viewer.grant && personCanWrite(viewer, row)
}

/**
 * A SQL fragment restricting a `resumes` query to what `viewer` may read, and
 * its parameters.
 *
 * Returns `null` for an unrestricted viewer so the caller uses its existing
 * unscoped statement rather than paying for a tautological predicate — and so
 * the desktop build's queries are byte-for-byte what they were.
 *
 * An agent's allowlist is bound as ONE JSON parameter (`json_each`), so the SQL
 * text stays fixed whatever the list's length and the prepare-once cache in
 * `db.ts` holds a handful of statements, not one per list size.
 */
export function readableWhere(viewer: Viewer): { sql: string; params: unknown[] } | null {
  const parts: string[] = []
  const params: unknown[] = []
  if (viewer.role !== 'owner') {
    parts.push("(owner_id = ? OR (owner_id IS NOT NULL AND visibility = 'instance'))")
    params.push(viewer.userId)
  }
  grantWhere(viewer, parts, params)
  return parts.length ? { sql: parts.join(' AND '), params } : null
}

/** As `readableWhere`, but for the rows a viewer may change. */
export function writableWhere(viewer: Viewer): { sql: string; params: unknown[] } | null {
  const parts: string[] = []
  const params: unknown[] = []
  if (viewer.role !== 'owner') {
    parts.push('owner_id = ?')
    params.push(viewer.userId)
  }
  if (viewer.grant?.tier === 'read') parts.push('0')
  grantWhere(viewer, parts, params)
  return parts.length ? { sql: parts.join(' AND '), params } : null
}

function grantWhere(viewer: Viewer, parts: string[], params: unknown[]): void {
  const g = viewer.grant
  if (!g) return
  parts.push("agents = 'allowed'")
  if (g.resumeIds === 'own') {
    if (viewer.userId !== null) {
      parts.push('owner_id = ?')
      params.push(viewer.userId)
    }
  } else {
    parts.push('id IN (SELECT value FROM json_each(?))')
    params.push(JSON.stringify(g.resumeIds))
  }
}
