/**
 * When something last changed a résumé on this server. A plain fact about the
 * instance, recorded by `app.ts` on every non-GET `/api/resumes` request and
 * read by whatever needs a quiet spell — today the web-host package's
 * automatic install, which waits for one before it restarts the app.
 */

let lastWriteAt = 0

/** A request changed something. */
export function noteWriteActivity(now = Date.now()): void {
  lastWriteAt = now
}

/** Milliseconds since the last change; infinite when nothing has changed since start. */
export function msSinceWriteActivity(now = Date.now()): number {
  return lastWriteAt === 0 ? Number.POSITIVE_INFINITY : now - lastWriteAt
}

/** Test seam. */
export function __resetActivityForTests(): void {
  lastWriteAt = 0
}
