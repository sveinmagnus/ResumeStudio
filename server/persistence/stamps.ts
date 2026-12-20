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
 * An inbound stamp, normalised: parsed, re-serialised in the one canonical ISO
 * form (string comparison is only chronological within one form —
 * `…T10:00:00Z` sorts after `…T10:00:00.500Z`), and clamped to `now` so a file
 * from a machine whose clock runs ahead cannot win every merge until that
 * moment arrives. Null when the value is not a date at all.
 */
export function clampInboundStamp(value: unknown, now: number = Date.now()): string | null {
  if (typeof value !== 'string' || !value) return null
  const at = Date.parse(value)
  if (!Number.isFinite(at)) return null
  return new Date(Math.min(at, now)).toISOString()
}
