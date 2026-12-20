/**
 * `saved_at` is the ONLY ordering cross-machine sync has: newest wins per
 * resume, and a tombstone loses to a copy saved after it. Wall clocks disagree,
 * so both halves of the comparison are guarded here.
 *
 * Zero imports so the DB layer and the sync-folder parsers can share it.
 */

/**
 * The stamp for a local write: now, but never at or before the row it
 * replaces. A row stamped by a clock that ran fast (this machine before an NTP
 * correction, or another machine's copy merged in) would otherwise outrank the
 * edit derived from it, and the next merge would hand the old content back.
 */
export function nextSavedAt(previous: string | null | undefined, now: number = Date.now()): string {
  const prev = previous ? Date.parse(previous) : Number.NaN
  return new Date(Number.isFinite(prev) && prev >= now ? prev + 1 : now).toISOString()
}

/**
 * How far ahead of this clock an inbound stamp may be before it is clamped.
 *
 * Not zero, on purpose. Two machines a few minutes apart is ordinary, and the
 * fix for it is `nextSavedAt`: an edit made here over a copy stamped by the
 * faster machine must be stamped AFTER that copy, or the faster machine keeps
 * its own older version. Clamping inbound stamps to now would undo exactly
 * that — the edit here would be stamped before the copy it replaced. The bound
 * exists for the absurd case (a clock set years ahead, a hand-edited file),
 * which would otherwise outrank every honest edit until that date; within it,
 * a stamp is taken as written.
 */
export const MAX_FUTURE_SKEW_MS = 60 * 60 * 1000

/**
 * An inbound stamp, normalised: parsed, re-serialised in the one canonical ISO
 * form (string comparison is only chronological within one form —
 * `…T10:00:00Z` sorts after `…T10:00:00.500Z`), and clamped to
 * `now + MAX_FUTURE_SKEW_MS`. Null when the value is not a date at all.
 */
export function clampInboundStamp(value: unknown, now: number = Date.now()): string | null {
  if (typeof value !== 'string' || !value) return null
  const at = Date.parse(value)
  if (!Number.isFinite(at)) return null
  return new Date(Math.min(at, now + MAX_FUTURE_SKEW_MS)).toISOString()
}

/**
 * How long a deletion tombstone is kept before it is pruned: a year of a
 * machine being offline. Held here, beside the stamps it is compared with, so
 * the DB's copy and the sync folder's copy expire on the same rule.
 */
export const TOMBSTONE_TTL_MS = 365 * 24 * 60 * 60 * 1000
