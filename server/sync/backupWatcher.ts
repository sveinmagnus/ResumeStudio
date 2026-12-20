/**
 * Inbound sync-folder watcher for the desktop build — the read-side mirror of
 * `BackupScheduler`.
 *
 * The boot restore in the launcher pulls newer edits from the sync folder ONCE,
 * at startup. But the normal way this app runs is a server left open in the
 * background for days: launches are rare, so a launch-only restore means edits
 * a *sync service* drops into the folder (from another machine) never land here
 * until the next restart. This watcher closes that gap — it re-runs the same
 * non-destructive merge whenever anything in the folder changes.
 *
 * Detection is deliberately HYBRID:
 *  - `fs.watch` on the folder gives a near-immediate reaction when it fires, but
 *    it is unreliable exactly where this feature lives — Drive/Dropbox/OneDrive
 *    and network shares frequently deliver a synced file without emitting a
 *    usable event (or emit a burst mid-write).
 *  - a periodic fingerprint poll is the correctness guarantee: even if every
 *    watch event is missed, the next tick notices the changed folder and merges.
 * The watch is thus a latency optimisation layered over a poll that is always
 * right within one interval.
 *
 * Since the folder became one file PER RESUME (`backupFiles.ts`), the change
 * gate is a fingerprint of every JSON file's name/size/mtime rather than one
 * file's mtime — otherwise a second machine adding a new person's file, which
 * touches no existing file, would go unnoticed.
 *
 * Feedback-loop guard: our own `BackupScheduler` writes these same files, which
 * would otherwise trip the watcher. Before merging, the watcher compares the
 * folder's content signature to the LIVE DB signature; when they match (our own
 * write, or data we already merged) it does nothing. Only a folder that carries
 * state the DB doesn't reflect triggers a restore.
 *
 * Errors are logged, never thrown — a failing read (e.g. a half-written file
 * caught mid-sync) must not take down the editor; the next tick retries.
 */

import fs from 'fs'
import { storeSignature } from './backupScheduler.js'
import { folderFingerprint, scanBackupDir, type ScannedFolder, type Tombstone } from './backupFiles.js'
import { SYSTEM_VIEWER, type ResumeBackupEntry, type ResumeDb } from '../persistence/db.js'
import { recordProblem } from '../platform/diagnostics.js'

export interface BackupWatcherOptions {
  db: ResumeDb
  /** Sync folder holding the resume files (e.g. a Google Drive path). */
  dir: string
  /** Poll-backstop interval in ms. Default 60s. */
  intervalMs?: number
  /** Diagnostic sink — defaults to console.log. */
  log?: (msg: string) => void
  /** Called after a merge that actually changed the DB. */
  onMerged?: (summary: {
    inserted: number
    updated: number
    deleted: number
    registry: { added: number; updated: number }
  }) => void
}

/** Debounce window for coalescing an fs.watch event burst before checking. */
const WATCH_DEBOUNCE_MS = 750

/**
 * Reconcile scanned files against erasure tombstones.
 *
 * A tombstone is only honoured for a copy whose `saved_at` is at or before the
 * deletion. An edit made AFTER the delete is a deliberate revival and is never
 * silently thrown away — the same "newest wins" rule the rest of the merge uses,
 * with a delete treated as just another timestamped change.
 *
 * Returns the entries still safe to merge, plus the tombstones that survived
 * (i.e. no newer file revived them). Those still have to be checked against the
 * LOCAL row before anything is deleted — a resume this machine edited but hasn't
 * published yet has no file here to speak for it. Pure, so the rule is directly
 * testable.
 */
export function applyTombstoneRules(
  entries: ResumeBackupEntry[],
  tombstones: Tombstone[],
): { keep: ResumeBackupEntry[]; pending: Tombstone[] } {
  if (!tombstones.length) return { keep: entries, pending: [] }
  const deletedAtById = new Map(tombstones.map((t) => [t.id, t.deleted_at]))
  const keep: ResumeBackupEntry[] = []
  for (const e of entries) {
    const deletedAt = deletedAtById.get(e.id)
    if (deletedAt === undefined || e.saved_at > deletedAt) keep.push(e)
  }
  const revived = new Set(keep.map((e) => e.id))
  return { keep, pending: tombstones.filter((t) => !revived.has(t.id)) }
}

/** What a pull decided, before anything is written. */
interface PullPlan {
  keep: ResumeBackupEntry[]
  /** Local rows a deletion is newer than; empty while any file is unreadable. */
  erase: Tombstone[]
}

/** Newest deletion per id across the folder's tombstones and the DB's own. */
function knownTombstones(db: ResumeDb, folder: Tombstone[]): Tombstone[] {
  const byId = new Map<string, Tombstone>()
  for (const t of [...folder, ...db.listTombstones()]) {
    const seen = byId.get(t.id)
    if (!seen || t.deleted_at > seen.deleted_at) byId.set(t.id, t)
  }
  return [...byId.values()]
}

function planPull(db: ResumeDb, scan: ScannedFolder): PullPlan {
  const { keep, pending } = applyTombstoneRules(scan.resumes, knownTombstones(db, scan.tombstones))
  // A tombstone only erases a LOCAL row the deletion is newer than. Without
  // this, a resume edited here but not yet published (so no file argues for
  // it) would be destroyed by another machine's older delete. And nothing is
  // erased while a file will not read: it may be the newer copy that revives
  // the resume.
  if (scan.unreadable.length) return { keep, erase: [] }
  const local = new Map(db.dumpResumes(SYSTEM_VIEWER).map((e) => [e.id, e.saved_at]))
  const erase = pending.filter((t) => {
    const savedAt = local.get(t.id)
    return savedAt !== undefined && Date.parse(savedAt) <= Date.parse(t.deleted_at)
  })
  return { keep, erase }
}

export interface PullSummary {
  inserted: number
  updated: number
  skipped: number
  deleted: number
  registry: { added: number; updated: number }
}

/**
 * Merge the sync folder into the DB: the ONE inbound path both the launcher's
 * boot restore and the running watcher use.
 *
 * The folder's tombstones are recorded in the DB first, so a deletion learned
 * once is remembered even if its file later disappears; the merge then honours
 * every deletion either side knows, which is what stops a stale file brought
 * back by a folder that was offline at delete time from restoring the resume.
 * Merge before erasure, so a stale file for a deleted resume cannot re-insert
 * it. Files that would not read are simply absent from `scan` — the readable
 * rest still merges.
 */
export function pullFromFolder(db: ResumeDb, scan: ScannedFolder, plan = planPull(db, scan)): PullSummary {
  db.recordTombstones(scan.tombstones)
  const summary = db.restoreResumes(SYSTEM_VIEWER, plan.keep, { honourTombstones: true })
  const registry = db.mergeRegistry(scan.registry)
  let deleted = 0
  for (const t of plan.erase) {
    if (db.deleteResume(SYSTEM_VIEWER, t.id, { deletedAt: t.deleted_at })) deleted++
  }
  return { inserted: summary.inserted, updated: summary.updated, skipped: summary.skipped, deleted, registry }
}

export class BackupWatcher {
  private readonly db: ResumeDb
  private readonly dir: string
  private readonly intervalMs: number
  private readonly log: (msg: string) => void
  private readonly onMerged?: BackupWatcherOptions['onMerged']
  private timer: NodeJS.Timeout | null = null
  private watcher: fs.FSWatcher | null = null
  private debounce: NodeJS.Timeout | null = null
  /** Fingerprint of the folder as we last read it — the poll's change gate. */
  private lastFingerprint = ''

  constructor(opts: BackupWatcherOptions) {
    this.db = opts.db
    this.dir = opts.dir
    this.intervalMs = opts.intervalMs ?? 60_000
    this.log = opts.log ?? ((m) => console.log(m))
    this.onMerged = opts.onMerged
  }

  /**
   * Begin watching + polling. Seeds the fingerprint from what's already there so
   * the first tick doesn't redundantly re-merge what the launcher's boot restore
   * just applied — only a CHANGE from here on triggers work.
   */
  start(): void {
    if (this.timer || this.watcher) return
    this.lastFingerprint = folderFingerprint(this.dir)

    // Poll backstop.
    this.timer = setInterval(() => this.check(), this.intervalMs)
    // Unref'd so a poll timer can't be the only thing holding the process open.
    this.timer.unref?.()

    // Low-latency layer. Watch the FOLDER, not a file: a sync client (and our
    // own atomic write) replaces files via rename, which detaches a file-level
    // watch from the new inode; a folder watch survives it — and with one file
    // per resume, the folder is the unit that matters anyway.
    try {
      this.watcher = fs.watch(this.dir, (_event, filename) => {
        // filename can be null on some platforms — treat that as "something in
        // the folder changed" and check anyway. Our own temp files (dot-
        // prefixed) are the one thing worth ignoring.
        if (filename === null || !filename.startsWith('.')) this.scheduleCheck()
      })
      this.watcher.on('error', (err) => {
        // A watch error (folder removed, FS doesn't support it) must not be
        // fatal — the poll keeps correctness. Drop the watcher and log once.
        this.log(`[backup-watch] fs.watch error, falling back to polling: ${(err as Error).message}`)
        try { this.watcher?.close() } catch { /* ignore */ }
        this.watcher = null
      })
    } catch (err) {
      this.log(`[backup-watch] fs.watch unavailable, polling only: ${(err as Error).message}`)
      this.watcher = null
    }
  }

  /** Debounce a burst of watch events into a single check. */
  private scheduleCheck(): void {
    if (this.debounce) clearTimeout(this.debounce)
    this.debounce = setTimeout(() => {
      this.debounce = null
      this.check()
    }, WATCH_DEBOUNCE_MS)
    this.debounce.unref?.()
  }

  /**
   * Merge the folder into the DB IFF it changed on disk AND carries state the DB
   * doesn't already reflect. Cheap-exits on an unchanged fingerprint so an idle
   * app does almost no work.
   */
  private check(): void {
    const fingerprint = folderFingerprint(this.dir)
    if (fingerprint === this.lastFingerprint) return

    const scan = scanBackupDir(this.dir)
    if (scan.unreadable.length) {
      // Half-written files caught mid-sync. Merge what DOES read — one bad file
      // used to hold back every other machine's edits — but don't advance the
      // gate, so the next tick looks again once the sync client has finished.
      this.log(`[backup-watch] ${scan.unreadable.length} file(s) unreadable, will retry: ${scan.unreadable.join(', ')}`)
    } else {
      this.lastFingerprint = fingerprint
    }

    const plan = planPull(this.db, scan)

    // Feedback-loop guard: if the folder already matches the live store (our own
    // BackupScheduler write, or data we merged earlier), there's nothing to pull.
    // The comparison must include the REGISTRY, exactly as the scheduler's write
    // gate does: `resume-studio-registry.json` is its own file, so another
    // machine's canonical rename lands without any resume's `saved_at` moving —
    // a resumes-only guard returned here AFTER advancing the fingerprint, and
    // the rename never merged until some resume happened to change too. Found
    // by the mutation audit; regression-tested in backupWatcher.test.ts.
    const local = this.db.dumpResumes(SYSTEM_VIEWER)
    if (!plan.erase.length
      && storeSignature(plan.keep, scan.registry) === storeSignature(local, this.db.listRegistry())) {
      // Still remember the folder's deletions, even when nothing else moved.
      this.db.recordTombstones(scan.tombstones)
      return
    }

    try {
      const summary = pullFromFolder(this.db, scan, plan)
      const { registry, deleted } = summary
      const changed = summary.inserted + summary.updated + deleted
      if (changed > 0 || registry.added + registry.updated > 0) {
        this.log(
          `[backup-watch] merged from sync folder: +${summary.inserted} new, ` +
          `${summary.updated} updated, ${deleted} erased, ${summary.skipped} already current; ` +
          `registry +${registry.added}/${registry.updated}`,
        )
        if (changed > 0) {
          this.onMerged?.({ inserted: summary.inserted, updated: summary.updated, deleted, registry })
        }
      }
    } catch (err) {
      this.log(`[backup-watch] merge failed: ${(err as Error).message}`)
      recordProblem('sync', `merge from the sync folder failed: ${(err as Error).message}`)
    }
  }

  stop(): void {
    if (this.debounce) { clearTimeout(this.debounce); this.debounce = null }
    if (this.timer) { clearInterval(this.timer); this.timer = null }
    if (this.watcher) {
      try { this.watcher.close() } catch { /* ignore */ }
      this.watcher = null
    }
  }
}
