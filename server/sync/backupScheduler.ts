/**
 * Periodic sync-folder writer for the desktop build.
 *
 * Polls the DB on an interval; when the store's signature has moved since the
 * last write, it publishes one file per resume plus `resume-studio-registry.json` (see
 * `backupFiles.ts` for the layout and why it is split per person). Signature-
 * gating means an idle app never rewrites anything (no pointless Drive churn),
 * while an actively-edited app keeps the synced copy current within one tick.
 *
 * Kept deliberately small and dependency-light so the launcher can own one
 * instance and call `flush()` on shutdown. Errors are logged, never thrown —
 * a failing backup must not take down the editor.
 */

import { backupSignature } from './backup.js'
import { writeResumeFiles } from './backupFiles.js'
import { SYSTEM_VIEWER, type ResumeDb, type ResumeTombstone } from '../persistence/db.js'
import { recordProblem, recordSuccess } from '../platform/diagnostics.js'
import type { RegistryEntry } from '../persistence/registryDb.js'

export interface BackupSchedulerOptions {
  db: ResumeDb
  /** Sync folder to write into (e.g. a Google Drive path). */
  dir: string
  /** Poll interval in ms. Default 60s. */
  intervalMs?: number
  /** Diagnostic sink — defaults to console.log. */
  log?: (msg: string) => void
}

/**
 * The write gate: resumes AND the registry. `resume-studio-registry.json` is its own file, so
 * a canonical rename can land without any resume's `saved_at` moving — gating on
 * resume timestamps alone would leave the registry stale.
 */
export function storeSignature(
  entries: Parameters<typeof backupSignature>[0],
  registry: RegistryEntry[],
  tombstones: ResumeTombstone[] = [],
): string {
  const reg = registry
    .map((e) => `${e.id}:${e.updated_at}`)
    .sort()
    .join('|')
  const tombs = tombstones.map((t) => `${t.id}:${t.deleted_at}`).sort().join('|')
  return `${backupSignature(entries)}#${reg}${tombs ? `#${tombs}` : ''}`
}

export class BackupScheduler {
  private readonly db: ResumeDb
  private readonly dir: string
  private readonly intervalMs: number
  private readonly log: (msg: string) => void
  private timer: NodeJS.Timeout | null = null
  private lastSignature: string | null = null

  constructor(opts: BackupSchedulerOptions) {
    this.db = opts.db
    this.dir = opts.dir
    this.intervalMs = opts.intervalMs ?? 60_000
    this.log = opts.log ?? ((m) => console.log(m))
  }

  /** Begin polling. The first tick runs immediately so a freshly-launched app
   * publishes its current state, then it settles into the interval. */
  start(): void {
    if (this.timer) return
    this.tick()
    this.timer = setInterval(() => this.tick(), this.intervalMs)
    // Don't keep the process alive solely for the backup timer.
    this.timer.unref?.()
  }

  /**
   * Write now if (and only if) the store changed since the last write. A pass
   * that had to defer a resume (the folder holds a newer or unreadable copy)
   * leaves the gate open, so the next tick tries again once the watcher has
   * merged or the file has finished arriving.
   */
  private tick(): void {
    try {
      const entries = this.db.dumpResumes(SYSTEM_VIEWER)
      const registry = this.db.listRegistry()
      const tombstones = this.db.listTombstones()
      const sig = storeSignature(entries, registry, tombstones)
      if (sig === this.lastSignature) return
      const { written, bytes, removed, deferred } = writeResumeFiles(this.dir, entries, registry, tombstones)
      if (!deferred) this.lastSignature = sig
      if (!bytes && !removed.length && !deferred) return
      this.log(
        `[backup] wrote ${written} resume file(s), ${bytes} bytes → ${this.dir}` +
        (removed.length ? ` (removed ${removed.length} superseded file(s))` : '') +
        (deferred ? ` (${deferred} held back: the folder has a newer or unreadable copy)` : ''),
      )
      recordSuccess('sync', `wrote ${written} resume file(s)`)
    } catch (err) {
      this.log(`[backup] write failed: ${(err as Error).message}`)
      recordProblem('sync', `write to the sync folder failed: ${(err as Error).message}`)
    }
  }

  /** Force a final write regardless of signature (used on graceful shutdown). */
  flush(): void {
    try {
      const entries = this.db.dumpResumes(SYSTEM_VIEWER)
      const registry = this.db.listRegistry()
      const tombstones = this.db.listTombstones()
      const { written } = writeResumeFiles(this.dir, entries, registry, tombstones)
      this.lastSignature = storeSignature(entries, registry, tombstones)
      this.log(`[backup] final flush → ${written} resume file(s) in ${this.dir}`)
    } catch (err) {
      this.log(`[backup] final flush failed: ${(err as Error).message}`)
      recordProblem('sync', `final write to the sync folder failed: ${(err as Error).message}`)
    }
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }
}
