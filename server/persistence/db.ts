import { openDatabase } from './sqlite.js'
import { randomUUID } from 'crypto'
import fs from 'fs'
import { payloadStats } from './storage.js'
import {
  createRegistryStore, type RegistryStore,
} from './registryDb.js'
import { localIdentity } from '../auth/auth.js'
import { createAccountsStore, type AccountsStore, type Viewer } from '../auth/accounts.js'
import {
  canRead, canWrite, canReshare, canSetAgentAccess, isUnrestricted, normaliseVisibility,
  readableWhere, writableWhere, type OwnedRow, type Visibility,
} from '../auth/access.js'
import { createAgentTokenStore, type AgentTokenStore } from '../agents/agentTokens.js'
import { createAgentStore, type AgentStore } from '../agents/agentStore.js'
import { createOAuthStore, type OAuthStore } from '../agents/oauthStore.js'
import type {
  ResumeMeta, SnapshotMeta, SnapshotSource, LocaleUpdate, RestoreSummary, SectionSortRecord,
  ResumeStorageStats, StorageStats,
} from '../../shared/contracts.js'
import { runtimeConfig } from '../platform/runtimeConfig.js'
import { CHECKOUT_DATA_DIR, resolvePaths } from '../platform/config.js'
import { clampInboundStamp, nextSavedAt, TOMBSTONE_TTL_MS } from './stamps.js'
import { migrateStore } from '../../shared/migrate.js'
import type { ResumeStore } from '../../shared/types/index.js'
import { followedName } from '../../shared/resumeName.js'
export type { ResumeMeta, SnapshotMeta, SnapshotSource, LocaleUpdate, RestoreSummary }

/** Where the dev/VPS database lives when RESUME_DB_PATH is unset: the repo's data/ (platform/config.ts). */
export const DATA_DIR = CHECKOUT_DATA_DIR

/** How many recent snapshots to retain per resume. Older ones are pruned on each save. */
export const MAX_SNAPSHOTS = 50

/**
 * Saves by the same author within this window share ONE snapshot, updated in
 * place. Auto-save fires after every pause in typing, so one snapshot per save
 * made "the last 50 saves" about ten minutes of work — History was thinnest
 * exactly when a sync or a merge had just gone wrong. The window runs from the
 * snapshot's FIRST save, not its last, so an hour of steady typing still leaves
 * one restore point per window rather than one for the whole hour.
 */
export const SNAPSHOT_COALESCE_MS = 10 * 60 * 1000

/**
 * States something REPLACED wholesale — a sync or import merge, the losing side
 * of a conflict, a History restore — are kept under this cap of their own, so
 * ordinary edits afterwards never push the state you might want back out of
 * History.
 */
export const MAX_REPLACED_SNAPSHOTS = 20

/**
 * Snapshots written by AGENT saves, kept under their own cap. An agent can save
 * far more often than a person, and under the shared cap a busy afternoon of
 * agent edits would have pushed every one of the person's own snapshots out of
 * History. Pruning counts each kind separately, so agent work never evicts a
 * human snapshot.
 */
export const MAX_AGENT_SNAPSHOTS = 20

/**
 * The viewer for work no request initiated: the backup scheduler, the folder
 * watcher, the desktop launcher's boot restore.
 *
 * They act for the machine rather than for a person, so they take the same
 * shape as a service credential — unrestricted, but owning nothing, which is
 * what keeps a resume merged in by a background sync unowned rather than
 * silently attributed to whoever happened to be signed in.
 */
export const SYSTEM_VIEWER: Viewer = { userId: null, role: 'owner', name: null }

/**
 * Snapshots are *content* history — embedded base64 images (profile photo,
 * company logo, per-view overrides) would otherwise be duplicated into up to
 * MAX_SNAPSHOTS rows per resume (hundreds of kB each) and make image-only
 * edits churn history. Strip them from the snapshot copy; the live `resumes`
 * row always keeps the images, and the client re-attaches the current images
 * on restore (`src/lib/sync/snapshotImages.ts`). Shallow-copies only the mutated
 * paths so the caller's object is never modified.
 */
function stripSnapshotImages(data: unknown): unknown {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return data
  const d = { ...(data as Record<string, unknown>) }
  if (d.resume && typeof d.resume === 'object' && !Array.isArray(d.resume)) {
    const r = { ...(d.resume as Record<string, unknown>) }
    delete r.profile_photo
    delete r.company_logo
    d.resume = r
  }
  if (Array.isArray(d.views)) {
    d.views = d.views.map((v) => {
      if (typeof v !== 'object' || v === null || Array.isArray(v)) return v
      const view = { ...(v as Record<string, unknown>) }
      if (view.header && typeof view.header === 'object' && !Array.isArray(view.header)) {
        const h = { ...(view.header as Record<string, unknown>) }
        delete h.photo_override
        delete h.logo_override
        view.header = h
      }
      return view
    })
  }
  return d
}

export interface ResumeFull {
  meta: ResumeMeta
  data: Record<string, unknown>
  /** The editor's sort modes; null when none has ever been saved for this resume. */
  section_sort?: SectionSortRecord | null
}

/** Most sections a stored sort record may name — there are ~20; this only bounds junk. */
const MAX_SORT_SECTIONS = 64
/** A section key or a mode name: lower-case words joined by `_`, never `__proto__`. */
const SORT_TOKEN = /^[a-z][a-z_]{0,39}$/

/**
 * The usable part of a sort-mode map that came from outside (a request body, a
 * sync file, the column itself). Drops anything that is not a plain
 * token → token pair rather than rejecting the whole record: the client
 * ignores a mode it does not know, so an extra entry is harmless and a lost
 * record is not.
 */
export function cleanSortModes(value: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out
  for (const [section, mode] of Object.entries(value as Record<string, unknown>)) {
    if (Object.keys(out).length >= MAX_SORT_SECTIONS) break
    // Not a name Object.prototype already has: the client reads this map by key.
    if (SORT_TOKEN.test(section) && !(section in Object.prototype) && typeof mode === 'string' && SORT_TOKEN.test(mode) && mode !== 'custom') {
      out[section] = mode
    }
  }
  return out
}

/** A sort record off a sync file, or null when it carries none usable. */
function cleanSortRecord(value: unknown): SectionSortRecord | null {
  if (!value || typeof value !== 'object') return null
  const { modes, at } = value as { modes?: unknown; at?: unknown }
  if (typeof at !== 'string' || !at) return null
  return { modes: cleanSortModes(modes), at }
}

/**
 * A full resume row as it travels in a portable store-backup (see
 * `server/sync/backup.ts`). Carries everything needed to recreate the row on another
 * machine — note there is no `version` field: optimistic-concurrency tokens are
 * per-machine sequences and meaningless across devices, so cross-machine
 * merging keys on `saved_at` instead.
 */
export interface ResumeBackupEntry {
  id: string
  name: string
  primary_locale: string
  secondary_locale: string | null
  saved_at: string
  created_at: string
  data: Record<string, unknown>
  /**
   * WHO wrote this CV, in human terms, when the instance knows.
   *
   * `owner_id` is a UUID and is meaningless anywhere but the instance that
   * minted it, so on its own a resume arrives at a new instance anonymous.
   * These are the same three fields an account carries, so a move can be a
   * match rather than a re-entry — and on a desktop install, which has no
   * accounts at all, they come from Settings and are the ONLY record of
   * authorship the file would otherwise have.
   *
   * Descriptive, never authorising: an importing instance may use this to
   * suggest an owner, but a file cannot prove who wrote it, so nothing here is
   * trusted to assign anything on its own.
   */
  author?: { username: string; display_name: string; email: string } | null
  /**
   * The editor's sort modes. Merged on its OWN timestamp, not `saved_at`: a
   * sort change touches no content, so a content-gated merge would never carry
   * it to another machine. Absent in files written before it existed.
   */
  section_sort?: SectionSortRecord | null
  /**
   * The owning account on the instance that wrote the file. Optional: files
   * written before accounts existed carry none, and one from another firm's
   * instance names an account that does not exist here. `restoreResumes`
   * honours it only for an unrestricted viewer, and only when the id resolves
   * to a real user — otherwise the importer becomes the owner.
   */
  owner_id?: string | null
}

export interface RestoreOptions {
  /**
   * 'merge' (default): union of local + incoming, newest `saved_at` wins per
   *   id; nothing is ever deleted. Safe for the multi-machine sync flow.
   * 'replace': as merge, but also deletes local resumes absent from the
   *   incoming set (snapshots cascade). Destructive — only for an explicit
   *   "make this machine match the backup" action.
   */
  mode?: 'merge' | 'replace'
  /**
   * Skip an entry this DB holds a deletion for, unless the entry was saved
   * after it (a revival). The sync paths set it: a stale file returning with a
   * folder that was offline when the delete happened must not bring the
   * resume back. A manual import leaves it off — choosing a file to import is
   * itself the decision to have that resume.
   */
  honourTombstones?: boolean
}

/** A deletion, as the DB remembers it: an id and a time, nothing personal. */
export interface ResumeTombstone {
  id: string
  deleted_at: string
}

/**
 * Outcome of a save attempt. `not-found` → the id is unknown; `conflict` →
 * the caller's `expectedVersion` was stale (someone else wrote in between) and
 * nothing was written — `current` is the live server state for diffing; `saved`
 * → written, with the new version.
 */
export type SaveResult =
  | { status: 'saved'; saved_at: string; version: number }
  | { status: 'conflict'; current: ResumeFull }
  | { status: 'not-found' }

export type { ResumeStorageStats, StorageStats }

export interface CreateResumeInput {
  name: string
  data?: unknown
  primary_locale?: string
  secondary_locale?: string | null
}

/**
 * Storage, scoped.
 *
 * Every resume operation takes a `Viewer` as its FIRST argument, and it is
 * required rather than optional on purpose: a missed scope is a silent
 * cross-user data leak, so forgetting one has to be a compile error rather than
 * a runtime surprise. Same discipline as `mutate()` in the client store and
 * `shared/lookup.ts` for map reads — put the safe path where the unsafe one
 * used to be.
 *
 * The rules themselves live in `server/auth/access.ts` and are not restated here.
 * Single-row operations read the row's `owner_id`/`visibility` and ask; list
 * operations take a WHERE fragment from `readableWhere`, which is null for an
 * unrestricted viewer so their queries stay exactly what they were.
 *
 * A row the viewer may not touch reports as ABSENT — `null`, `false`,
 * `not-found` — never as a distinct refusal, because a refusal would tell a
 * member which resume ids exist.
 */
export interface ResumeDb extends RegistryStore {
  /** Users, sessions, grants and recovery codes on this same connection. */
  accounts: AccountsStore
  /** Agent (MCP) credentials. */
  agentTokens: AgentTokenStore
  /** Agent changesets + audit log. */
  agents: AgentStore
  /** OAuth clients and codes for MCP connectors (they issue agent tokens). */
  oauth: OAuthStore
  listResumes(viewer: Viewer): ResumeMeta[]
  createResume(viewer: Viewer, input: CreateResumeInput): ResumeMeta
  getResume(viewer: Viewer, id: string): ResumeFull | null
  /**
   * The current `version` of one resume, or null when it is absent or not the
   * viewer's to read. Reads no document: it is what an open editor polls to
   * notice a write from elsewhere, and the list query it replaces ran
   * json_extract over every readable document on every poll from every tab.
   */
  getResumeVersion(viewer: Viewer, id: string): number | null
  /**
   * Replace `data` (and optionally locales) on an existing resume, bumping its
   * version. Appends a snapshot in the same transaction (deduped, pruned per
   * resume). If `expectedVersion` is supplied and no longer matches, nothing is
   * written and a `conflict` result is returned with the live server state.
   * Omit `expectedVersion` to force-write (used after the user resolves a
   * conflict "keep mine"). A record name that still follows the person's name
   * (`shared/resumeName`) takes the saved person's name in the same write.
   */
  saveResume(
    viewer: Viewer,
    id: string,
    data: unknown,
    locales?: LocaleUpdate,
    expectedVersion?: number,
    savedBy?: string | null,
    opts?: { source?: SnapshotSource },
  ): SaveResult
  /**
   * Hard delete (snapshots cascade), recording a tombstone so the deletion
   * outlives a sync folder that was unreachable at the time. `deletedAt`
   * carries another machine's deletion time when that is what is being applied.
   */
  deleteResume(viewer: Viewer, id: string, opts?: { deletedAt?: string }): boolean
  /** Every live tombstone (expired ones are pruned on read). */
  listTombstones(): ResumeTombstone[]
  /** Remember deletions learned from elsewhere (the sync folder); newest time per id wins. */
  recordTombstones(tombstones: ResumeTombstone[]): void
  renameResume(viewer: Viewer, id: string, name: string): boolean
  /**
   * Set ONE section's editor sort mode ('custom' clears it), merged into what is
   * stored so concurrent tabs cannot erase each other's choices. Bumps neither
   * `version` nor `saved_at`. Writers only: a colleague reading a shared CV
   * sorts it for themselves, in their browser. Null when not found/writable.
   */
  setSectionSort(viewer: Viewer, id: string, section: string, mode: string): SectionSortRecord | null
  /** Change who else may read a resume. Only whoever may write it may reshare it. */
  setVisibility(viewer: Viewer, id: string, visibility: Visibility): boolean
  /** Hand a resume to another account. Owner only; null returns it to unowned. */
  setOwner(viewer: Viewer, id: string, ownerId: string | null): boolean
  /** Allow or refuse external agents on one resume. The resume's owner (or an owner), never an agent. */
  setAgentAccess(viewer: Viewer, id: string, access: 'allowed' | 'blocked'): boolean
  listSnapshots(viewer: Viewer, resumeId: string): SnapshotMeta[]
  getSnapshot(viewer: Viewer, resumeId: string, snapshotId: number): Record<string, unknown> | null
  /**
   * Keep the current state in History before something replaces it wholesale
   * (a History restore): its snapshot is sealed and counted against
   * MAX_REPLACED_SNAPSHOTS instead of the ordinary cap. Writers only; false
   * when the resume is absent or not this viewer's to change.
   */
  keepCurrentState(viewer: Viewer, resumeId: string): boolean
  /**
   * Per-resume payload weights (live JSON size, embedded-image share, snapshot
   * totals) plus the DB file size. Read-only measurement — scans every row, so
   * call it on demand (a picker load), not per save.
   */
  storageStats(viewer: Viewer): StorageStats
  /**
   * Every resume as portable backup entries, oldest-created first. The source
   * for a store-backup written to the sync folder.
   */
  dumpResumes(viewer: Viewer): ResumeBackupEntry[]
  /**
   * Merge a set of backup entries into this DB (see `RestoreOptions`). Runs in
   * a single transaction; appends a snapshot for each inserted/updated resume
   * so a surprising restore is itself reversible from History.
   *
   * An entry naming a resume the viewer may not write is counted as skipped:
   * merging by id is a write primitive, and an uploaded file must not become a
   * way to rewrite a colleague's CV.
   */
  restoreResumes(viewer: Viewer, entries: ResumeBackupEntry[], opts?: RestoreOptions): RestoreSummary
  /**
   * Give every ownerless resume to `userId`, returning how many moved. The
   * bootstrap's second half: on an upgrade those rows are the existing CVs, and
   * an unowned row is visible to nobody but an owner.
   *
   * The ONE resume method without a `Viewer`, deliberately. It is reachable
   * from `POST /api/auth/bootstrap` — but only while `hasAnyUser()` is false,
   * checked inside `createFirstOwner`'s transaction, so there is nobody yet to
   * scope against (CLAUDE.md §16).
   */
  claimUnownedResumes(userId: string): number
  /**
   * Checkpoint the WAL into the main DB file and close the connection. Call on
   * graceful shutdown so the `.db` file is self-contained at rest (important
   * when it — or its backup — lives in a cloud-synced folder). No-op-safe to
   * call once; the instance must not be used afterwards.
   */
  close(): void
}

/**
 * Build a resume store bound to `dbPath`. Each instance owns its own
 * connection and prepared statements. Pass ':memory:' for isolated tests;
 * production uses the lazy singleton below.
 */
export function createResumeDb(dbPath: string): ResumeDb {
  const db = openDatabase(dbPath)
  // WAL improves concurrent reads on a file DB; it's a no-op for ':memory:'.
  // It's the right default for the normal case (DB in a local app-data dir).
  // A power user who relocates the live DB into a cloud-synced folder should
  // set RESUME_DB_JOURNAL=TRUNCATE: WAL leaves long-lived -wal/-shm sidecars
  // that a sync client can upload at an inconsistent moment and corrupt the DB.
  // TRUNCATE keeps everything in the single .db file between transactions.
  const journal = (runtimeConfig.dbJournal() || 'WAL')
  const allowedJournal = new Set(['WAL', 'TRUNCATE', 'DELETE', 'PERSIST', 'MEMORY', 'OFF'])
  db.pragma(`journal_mode = ${allowedJournal.has(journal) ? journal : 'WAL'}`)
  // CASCADE on resume delete depends on this — SQLite default is OFF.
  db.pragma('foreign_keys = ON')

  // Lock the DB file to owner-only (0600). The file holds every resume in
  // plaintext; on a shared host a world-readable file leaks the lot. Best-
  // effort: skip ':memory:' (no file), and never let a chmod failure (e.g.
  // Windows, where it only toggles the read-only bit) stop the server. The
  // WAL/SHM sidecars inherit the *directory* mode — see defaultDb() below,
  // which tightens DATA_DIR to 0700.
  if (dbPath !== ':memory:') {
    try {
      fs.chmodSync(dbPath, 0o600)
    } catch (err) {
      console.warn(`[db] could not chmod ${dbPath} to 0600:`, err)
    }
  }

  // Defensive: nuke the pre-multi-resume schema so a stale dev DB can't
  // shadow the new tables. No production data exists yet; this is one-way.
  db.exec(`
    DROP TABLE IF EXISTS resume_store;
  `)

  db.exec(`
    CREATE TABLE IF NOT EXISTS resumes (
      id               TEXT PRIMARY KEY,
      name             TEXT NOT NULL,
      data             TEXT NOT NULL,
      primary_locale   TEXT NOT NULL DEFAULT 'en',
      secondary_locale TEXT,
      saved_at         TEXT NOT NULL,
      created_at       TEXT NOT NULL,
      version          INTEGER NOT NULL DEFAULT 1,
      saved_by         TEXT,
      owner_id         TEXT,
      visibility       TEXT NOT NULL DEFAULT 'private'
    );
    CREATE TABLE IF NOT EXISTS resume_snapshots (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      resume_id  TEXT    NOT NULL REFERENCES resumes(id) ON DELETE CASCADE,
      data       TEXT    NOT NULL,
      saved_at   TEXT    NOT NULL,
      saved_by   TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_snapshots_resume
      ON resume_snapshots(resume_id, id DESC);
    -- Deletions, kept so an erasure survives a sync folder that was offline
    -- when it happened. Id + time only: the record of an erasure must not
    -- itself be personal data.
    CREATE TABLE IF NOT EXISTS resume_tombstones (
      id         TEXT PRIMARY KEY,
      deleted_at TEXT NOT NULL
    );
  `)

  // Additive migrations. `CREATE TABLE IF NOT EXISTS` won't add a column to an
  // existing table, so patch them here. Unlike the multi-resume cleanup these
  // must NOT drop data — real resumes may already live here.
  const addMissingColumns = (table: string, cols: [name: string, ddl: string][]) => {
    const have = new Set((db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name))
    for (const [name, ddl] of cols) {
      if (!have.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${ddl}`)
    }
  }
  addMissingColumns('resumes', [
    // Existing rows default to version 1 (any in-flight client sees a clean first save).
    ['version', 'INTEGER NOT NULL DEFAULT 1'],
    ['saved_by', 'TEXT'],
    // Existing rows stay NULL — the bootstrap hands them to the first account
    // (`claimUnownedResumes`), and until it does they read as owner-only rather
    // than as everybody's.
    ['owner_id', 'TEXT'],
    ['visibility', "TEXT NOT NULL DEFAULT 'private'"],
    // Per-resume agent opt-out (MCP). Default allowed, so nothing changes until
    // an owner refuses agents on a resume.
    ['agents', "TEXT NOT NULL DEFAULT 'allowed'"],
    // The editor's sort modes. NULL = never saved, which the client reads as
    // "adopt what this browser remembers"; '{}' = all Custom.
    ['section_sort', 'TEXT'],
    ['section_sort_at', 'TEXT'],
  ])
  db.exec('CREATE INDEX IF NOT EXISTS idx_resumes_owner ON resumes(owner_id)')

  // Accounts share this connection: `owner_id` points into `users`, and the two
  // have to be consistent within one transaction (the bootstrap creates the
  // first user and claims every unowned resume in one go).
  const accounts = createAccountsStore(db)
  const agentTokens = createAgentTokenStore(db)
  const agents = createAgentStore(db)
  const oauth = createOAuthStore(db)
  addMissingColumns('resume_snapshots', [
    ['saved_by', 'TEXT'],
    ['source', "TEXT NOT NULL DEFAULT 'human'"],
    // When the snapshot's coalescing window opened (its first save); NULL on
    // rows written before coalescing, which read their saved_at instead.
    ['opened_at', 'TEXT'],
    // 1 = no later save may be folded into it.
    ['sealed', 'INTEGER NOT NULL DEFAULT 0'],
    // 1 = a state something replaced; pruned under MAX_REPLACED_SNAPSHOTS.
    ['kept', 'INTEGER NOT NULL DEFAULT 0'],
  ])

  // ─── Prepared statements ───────────────────────────────────────────────────
  // `email` is extracted from the JSON document on read (see ResumeMeta.email)
  // — one source of truth, no column to keep in step with the data blob.
  // Guarded: json_extract RAISES on malformed JSON, so one damaged document
  // would fail the whole list, and every other resume with it.
  const extract = (path: string) => `CASE WHEN json_valid(data) THEN json_extract(data, '${path}') END`
  const META_COLS =
    'id, name, primary_locale, secondary_locale, saved_at, created_at, version, saved_by, owner_id, visibility, agents, '
    + `${extract('$.resume.email')} AS email`

  /**
   * Prepare-once cache for the composed queries, keyed on their SQL text.
   *
   * `readableWhere`/`writableWhere` return one fixed SQL fragment per rule, so
   * this holds a couple of statements for the whole process — but the fragment
   * is composed rather than constant, so it cannot be prepared up front beside
   * the others. Only the fragment is interpolated; the viewer's id is always a
   * bound parameter.
   */
  const scopedCache = new Map<string, ReturnType<typeof db.prepare>>()
  const scoped = (sql: string) => {
    let stmt = scopedCache.get(sql)
    if (!stmt) {
      stmt = db.prepare(sql)
      scopedCache.set(sql, stmt)
    }
    return stmt
  }

  /** `SELECT cols FROM resumes`, narrowed to the rows `where` (from access.ts) admits. */
  const selectScoped = (cols: string, where: { sql: string; params: unknown[] } | null, order = '') =>
    scoped(`SELECT ${cols} FROM resumes${where ? ` WHERE ${where.sql}` : ''}${order ? ` ORDER BY ${order}` : ''}`)
      .all(...(where?.params ?? []))

  const selectResumeVersion = db.prepare(
    'SELECT id, version, owner_id, visibility, agents, saved_at FROM resumes WHERE id = ?',
  )
  const selectRecordName = db.prepare(
    `SELECT name, ${extract('$.resume.full_name')} AS person FROM resumes WHERE id = ?`,
  )
  const selectResumeAccess = db.prepare('SELECT id, owner_id, visibility, agents FROM resumes WHERE id = ?')
  const updateAgentAccess = db.prepare('UPDATE resumes SET agents = ? WHERE id = ?')
  const selectResumeFull = db.prepare(`
    SELECT ${META_COLS}, data, section_sort, section_sort_at
    FROM resumes WHERE id = ?
  `)
  const updateSectionSort = db.prepare(
    'UPDATE resumes SET section_sort = ?, section_sort_at = ? WHERE id = ?',
  )
  // Restore inserts through this too, with the backup's id + saved_at rather
  // than minted ones, so a row keeps its identity and timestamp across machines.
  const insertResume = db.prepare(`
    INSERT INTO resumes (id, name, data, primary_locale, secondary_locale, saved_at, created_at, version, owner_id, visibility)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 'private')
  `)
  const updateVisibility = db.prepare('UPDATE resumes SET visibility = ? WHERE id = ?')
  const updateOwner = db.prepare('UPDATE resumes SET owner_id = ? WHERE id = ?')
  const claimUnowned = db.prepare('UPDATE resumes SET owner_id = ? WHERE owner_id IS NULL')
  const updateResumeData = db.prepare(`
    UPDATE resumes SET data = ?, saved_at = ?, saved_by = ?, version = version + 1 WHERE id = ?
  `)
  const updateResumeDataAndLocales = db.prepare(`
    UPDATE resumes
    SET data = ?, primary_locale = ?, secondary_locale = ?, saved_at = ?, saved_by = ?, version = version + 1
    WHERE id = ?
  `)
  const renameResumeStmt = db.prepare(`
    UPDATE resumes SET name = ? WHERE id = ?
  `)
  const deleteResumeStmt = db.prepare(`
    DELETE FROM resumes WHERE id = ?
  `)
  const DUMP_COLS =
    'id, name, data, primary_locale, secondary_locale, saved_at, created_at, version, owner_id, section_sort, section_sort_at'
  // saved_by is cleared on a restore-update: the content now comes from the
  // backup, not from whoever made the previous local edit.
  const updateResumeFromRestore = db.prepare(`
    UPDATE resumes
    SET name = ?, data = ?, primary_locale = ?, secondary_locale = ?, saved_at = ?, saved_by = NULL, version = version + 1
    WHERE id = ?
  `)

  const lastSnapshot = db.prepare(`
    SELECT id, data, saved_at, saved_by, source, opened_at, sealed, kept FROM resume_snapshots
    WHERE resume_id = ? ORDER BY id DESC LIMIT 1
  `)
  const insertSnapshot = db.prepare(`
    INSERT INTO resume_snapshots (resume_id, data, saved_at, saved_by, source, opened_at, sealed)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `)
  const foldIntoSnapshot = db.prepare('UPDATE resume_snapshots SET data = ?, saved_at = ? WHERE id = ?')
  const keepSnapshot = db.prepare('UPDATE resume_snapshots SET kept = 1, sealed = 1 WHERE id = ?')
  // Each source is pruned against its own cap (see MAX_AGENT_SNAPSHOTS); kept
  // states count against neither, only against MAX_REPLACED_SNAPSHOTS.
  const pruneSnapshots = db.prepare(`
    DELETE FROM resume_snapshots
    WHERE resume_id = ? AND source = ? AND kept = 0
      AND id NOT IN (
        SELECT id FROM resume_snapshots
        WHERE resume_id = ? AND source = ? AND kept = 0
        ORDER BY id DESC LIMIT ?
      )
  `)
  const pruneKeptSnapshots = db.prepare(`
    DELETE FROM resume_snapshots
    WHERE resume_id = ? AND kept = 1
      AND id NOT IN (
        SELECT id FROM resume_snapshots WHERE resume_id = ? AND kept = 1 ORDER BY id DESC LIMIT ?
      )
  `)
  interface LastSnapshotRow {
    id: number
    data: string
    saved_at: string
    saved_by: string | null
    source: string
    opened_at: string | null
    sealed: number
    kept: number
  }
  /**
   * Record `json` as this resume's newest state: nothing when it equals the
   * newest snapshot (deduped); folded into that snapshot when it is the same
   * author's open window (SNAPSHOT_COALESCE_MS); otherwise a new snapshot, then
   * that source is pruned to its cap. `seal` closes the new snapshot at once, for
   * a state that did not come from typing (a merge from the sync folder).
   */
  const appendSnapshot = (
    id: string, json: string, savedAt: string, by: string | null, source: SnapshotSource,
    opts?: { seal?: boolean },
  ) => {
    const last = lastSnapshot.get(id) as LastSnapshotRow | undefined
    if (last && last.data === json) return
    if (last && !opts?.seal && !last.sealed && !last.kept
      && last.source === source && (last.saved_by ?? null) === by
      && Date.parse(savedAt) - Date.parse(last.opened_at ?? last.saved_at) < SNAPSHOT_COALESCE_MS) {
      foldIntoSnapshot.run(json, savedAt, last.id)
      return
    }
    insertSnapshot.run(id, json, savedAt, by, source, savedAt, opts?.seal ? 1 : 0)
    pruneSnapshots.run(id, source, id, source, source === 'agent' ? MAX_AGENT_SNAPSHOTS : MAX_SNAPSHOTS)
  }
  /**
   * Mark the newest snapshot as a state about to be REPLACED: sealed, so what
   * replaces it starts its own snapshot rather than overwriting it, and kept
   * under its own cap. The newest snapshot holds the live state whenever one
   * exists (every content save records into it), except after an image-only
   * save, which changes nothing History shows.
   */
  const keepLatestSnapshot = (id: string) => {
    const last = lastSnapshot.get(id) as LastSnapshotRow | undefined
    if (!last || last.kept) return
    keepSnapshot.run(last.id)
    pruneKeptSnapshots.run(id, id, MAX_REPLACED_SNAPSHOTS)
  }
  const selectSnapshotList = db.prepare(`
    SELECT id, saved_at, LENGTH(data) AS size, saved_by, source, kept
    FROM resume_snapshots WHERE resume_id = ?
    ORDER BY id DESC
  `)
  const selectSnapshot = db.prepare(`
    SELECT data FROM resume_snapshots WHERE resume_id = ? AND id = ?
  `)
  // CAST AS BLOB so LENGTH counts bytes, not characters (TEXT LENGTH is chars).
  const selectSnapshotTotals = db.prepare(`
    SELECT resume_id, COUNT(*) AS count, SUM(LENGTH(CAST(data AS BLOB))) AS bytes
    FROM resume_snapshots GROUP BY resume_id
  `)

  // ─── Row coercion ─────────────────────────────────────────────────────────
  interface MetaRow {
    id: string
    name: string
    primary_locale: string
    secondary_locale: string | null
    saved_at: string
    created_at: string
    version: number
    saved_by: string | null
    owner_id: string | null
    visibility: string
    agents: string
    /** json_extract answers whatever the JSON holds — narrowed in metaOf. */
    email: unknown
  }
  interface SortCols { section_sort: string | null; section_sort_at: string | null }
  interface FullRow extends MetaRow, SortCols { data: string }
  interface DumpRow extends Omit<MetaRow, 'saved_by' | 'visibility' | 'agents'>, SortCols { data: string }

  /** The stored sort record, or null when none was ever saved (or it is unreadable). */
  const sortOf = (row: SortCols): SectionSortRecord | null => {
    if (row.section_sort == null || !row.section_sort_at) return null
    try {
      return { modes: cleanSortModes(JSON.parse(row.section_sort)), at: row.section_sort_at }
    } catch {
      return null
    }
  }

  /** The row's access columns, or null when there is no such resume. */
  const accessOf = (id: string): OwnedRow | null =>
    (selectResumeAccess.get(id) as OwnedRow | undefined) ?? null

  const metaOf = (row: MetaRow): ResumeMeta => ({
    id: row.id,
    name: row.name,
    primary_locale: row.primary_locale,
    secondary_locale: row.secondary_locale,
    saved_at: row.saved_at,
    created_at: row.created_at,
    version: row.version,
    saved_by: row.saved_by,
    owner_id: row.owner_id,
    visibility: normaliseVisibility(row.visibility),
    agents: row.agents === 'blocked' ? 'blocked' : 'allowed',
    // Imported JSON can hold anything at that path — a non-string is no email.
    email: typeof row.email === 'string' && row.email.trim() ? row.email : null,
  })

  // ─── Public API ───────────────────────────────────────────────────────────
  const listResumes = (viewer: Viewer): ResumeMeta[] => {
    return (selectScoped(META_COLS, readableWhere(viewer), 'saved_at DESC') as MetaRow[]).map(metaOf)
  }

  const createResume = (viewer: Viewer, input: CreateResumeInput): ResumeMeta => {
    const id = randomUUID()
    const now = new Date().toISOString()
    const json = JSON.stringify(input.data ?? {})
    const primary = input.primary_locale ?? 'en'
    const secondary = input.secondary_locale ?? null
    insertResume.run(id, input.name, json, primary, secondary, now, now, viewer.userId)
    const carried = (input.data as { resume?: { email?: unknown } } | undefined)?.resume?.email
    return {
      id,
      name: input.name,
      primary_locale: primary,
      secondary_locale: secondary,
      saved_at: now,
      created_at: now,
      version: 1,
      saved_by: null,
      owner_id: viewer.userId,
      visibility: 'private',
      agents: 'allowed',
      email: typeof carried === 'string' && carried.trim() ? carried : null,
    }
  }

  /**
   * Every document leaves the DB in the current shape. A resume no browser has
   * opened since an upgrade is still stored in its old one, and without this
   * the MCP tools read it as such and a 409 handed the editor an un-migrated
   * "theirs" to merge into a migrated base. Read-time only: the stored row
   * changes on the next real save. Ids a migration mints (an interned industry,
   * a competency lifted out of a key point) are therefore fresh on each read
   * until then — the same as two browsers each migrating it on load.
   */
  const currentShape = (id: string, data: Record<string, unknown>): Record<string, unknown> =>
    migrateStore(data as unknown as ResumeStore, (step, err) => {
      console.warn(`[db] resume ${id}: migration ${step} skipped — ${(err as Error)?.message ?? String(err)}`)
    }) as unknown as Record<string, unknown>

  const getResume = (viewer: Viewer, id: string): ResumeFull | null => {
    const row = selectResumeFull.get(id) as FullRow | undefined
    if (!row) return null
    if (!canRead(viewer, row)) return null
    let data: Record<string, unknown>
    try {
      data = JSON.parse(row.data) as Record<string, unknown>
    } catch (err) {
      // A corrupt stored blob (e.g. after a bad cloud-folder sync) shouldn't
      // masquerade as "not found" — surface it so the API's error handler
      // returns a clean 500 rather than the client silently losing the resume.
      throw new Error(`Corrupt data for resume ${id}: ${(err as Error).message}`, { cause: err })
    }
    return { meta: metaOf(row), data: currentShape(id, data), section_sort: sortOf(row) }
  }

  const getResumeVersion = (viewer: Viewer, id: string): number | null => {
    const row = selectResumeVersion.get(id) as (OwnedRow & { version: number }) | undefined
    if (!row || !canRead(viewer, row)) return null
    return row.version
  }

  /**
   * Persist resume JSON + optionally locales, bump the version, append a
   * snapshot (deduped), and prune to MAX_SNAPSHOTS — all in one transaction.
   * See the `ResumeDb.saveResume` doc for the conflict / not-found semantics.
   */
  const personOf = (data: unknown): unknown => {
    const resume = data && typeof data === 'object' ? (data as { resume?: unknown }).resume : undefined
    return resume && typeof resume === 'object' ? (resume as { full_name?: unknown }).full_name : undefined
  }

  const saveResume = (
    viewer: Viewer,
    id: string,
    data: unknown,
    locales?: LocaleUpdate,
    expectedVersion?: number,
    savedBy?: string | null,
    opts?: { source?: SnapshotSource },
  ): SaveResult => {
    const row = selectResumeVersion.get(id) as
      | (OwnedRow & { version: number; saved_at: string })
      | undefined
    if (!row) return { status: 'not-found' }
    // A resume this viewer may not change reports as absent rather than
    // refused: `SaveResult` has no third status, and of the two existing ones
    // "not found" is the one that answers nothing about which ids exist.
    if (!canWrite(viewer, row)) return { status: 'not-found' }
    // Optimistic concurrency: a stale base version means someone wrote in
    // between. Write nothing; hand back the live state so the caller can diff.
    if (expectedVersion !== undefined && expectedVersion !== row.version) {
      // Whatever resolves this conflict — a merge, or "keep mine" force-writing
      // over it — replaces the state the other writer saved. Keep it.
      keepLatestSnapshot(id)
      return { status: 'conflict', current: getResume(viewer, id)! }
    }
    const saved_at = nextSavedAt(row.saved_at)
    const by = savedBy ?? null
    const json = JSON.stringify(data)
    // Image-free copy for history. Comparing on the stripped JSON also means
    // an image-only change updates the live row without minting a snapshot.
    const snapJson = JSON.stringify(stripSnapshotImages(data))
    // Exact rather than optimistic: node:sqlite is one synchronous connection,
    // so no other write can land between this read and the UPDATE below.
    const newVersion = row.version + 1
    const tx = db.transaction(() => {
      const record = selectRecordName.get(id) as { name: string; person: unknown } | undefined
      const rename = record ? followedName(record.name, record.person, personOf(data)) : null
      if (rename) renameResumeStmt.run(rename, id)
      if (locales) {
        updateResumeDataAndLocales.run(
          json, locales.primary_locale, locales.secondary_locale, saved_at, by, id,
        )
      } else {
        updateResumeData.run(json, saved_at, by, id)
      }
      appendSnapshot(id, snapJson, saved_at, by, opts?.source ?? 'human')
    })
    tx()
    return { status: 'saved', saved_at, version: newVersion }
  }

  const setSectionSort = (
    viewer: Viewer, id: string, section: string, mode: string,
  ): SectionSortRecord | null => {
    const write = db.transaction((): SectionSortRecord | null => {
      const row = selectResumeFull.get(id) as FullRow | undefined
      if (!row || !canWrite(viewer, row)) return null
      const modes = { ...(sortOf(row)?.modes ?? {}) }
      delete modes[section]
      Object.assign(modes, cleanSortModes({ [section]: mode }))
      // Stamped like a content save: under a record from a machine whose clock
      // runs fast, a plain "now" would lose to it, and the write pass would hold
      // back this resume's file, content edits included, as older than the folder's.
      const at = nextSavedAt(row.section_sort_at)
      updateSectionSort.run(JSON.stringify(modes), at, id)
      return { modes, at }
    })
    return write()
  }

  const renameResume = (viewer: Viewer, id: string, name: string): boolean => {
    const row = accessOf(id)
    if (!row || !canWrite(viewer, row)) return false
    return renameResumeStmt.run(name, id).changes > 0
  }

  const upsertTombstone = db.prepare(`
    INSERT INTO resume_tombstones (id, deleted_at) VALUES (?, ?)
    ON CONFLICT(id) DO UPDATE SET deleted_at = excluded.deleted_at
    WHERE excluded.deleted_at > resume_tombstones.deleted_at
  `)
  const selectTombstone = db.prepare('SELECT deleted_at FROM resume_tombstones WHERE id = ?')
  const selectTombstones = db.prepare('SELECT id, deleted_at FROM resume_tombstones ORDER BY id')
  const dropTombstone = db.prepare('DELETE FROM resume_tombstones WHERE id = ?')
  const pruneTombstones = db.prepare('DELETE FROM resume_tombstones WHERE deleted_at < ?')

  const deleteResume = (viewer: Viewer, id: string, opts?: { deletedAt?: string }): boolean => {
    const row = accessOf(id)
    if (!row || !canWrite(viewer, row)) return false
    const remove = db.transaction((): boolean => {
      if (deleteResumeStmt.run(id).changes === 0) return false
      upsertTombstone.run(id, clampInboundStamp(opts?.deletedAt) ?? new Date().toISOString())
      return true
    })
    return remove()
  }

  const listTombstones = (): ResumeTombstone[] => {
    pruneTombstones.run(new Date(Date.now() - TOMBSTONE_TTL_MS).toISOString())
    return selectTombstones.all() as unknown as ResumeTombstone[]
  }

  const recordTombstones = (tombstones: ResumeTombstone[]): void => {
    const cutoff = Date.now() - TOMBSTONE_TTL_MS
    const write = db.transaction(() => {
      for (const t of tombstones) {
        const at = clampInboundStamp(t.deleted_at)
        if (!at || Date.parse(at) < cutoff || typeof t.id !== 'string' || !t.id) continue
        upsertTombstone.run(t.id, at)
      }
    })
    write()
  }

  const setVisibility = (viewer: Viewer, id: string, visibility: Visibility): boolean => {
    const row = accessOf(id)
    if (!row || !canReshare(viewer, row)) return false
    return updateVisibility.run(normaliseVisibility(visibility), id).changes > 0
  }

  /**
   * Hand a resume to a different account.
   *
   * OWNER ONLY, and deliberately not derived from anything a file says. An
   * import cannot assign ownership by claiming an author, because a file cannot
   * prove who wrote it — so this is the one way ownership moves after the fact,
   * and it takes a person deciding. It is what makes the import rule
   * ("whoever imported it owns it") safe to keep: a wrong guess is correctable
   * rather than permanent.
   *
   * `null` returns a resume to unowned, which is what a desktop-authored one
   * looks like before anybody claims it.
   */
  const setOwner = (viewer: Viewer, id: string, ownerId: string | null): boolean => {
    if (!isUnrestricted(viewer)) return false
    const row = accessOf(id)
    if (!row) return false
    // A resume owned by an account that does not exist is invisible to every
    // member and editable by none of them, which is not a state a UI can undo.
    if (ownerId !== null && !accounts.getUser(ownerId)) return false
    return updateOwner.run(ownerId, id).changes > 0
  }

  const setAgentAccess = (viewer: Viewer, id: string, access: 'allowed' | 'blocked'): boolean => {
    const row = accessOf(id)
    if (!row || !canRead(viewer, row) || !canSetAgentAccess(viewer, row)) return false
    return updateAgentAccess.run(access === 'blocked' ? 'blocked' : 'allowed', id).changes > 0
  }

  const listSnapshots = (viewer: Viewer, resumeId: string): SnapshotMeta[] => {
    const row = accessOf(resumeId)
    if (!row || !canRead(viewer, row)) return []
    return (selectSnapshotList.all(resumeId) as (Omit<SnapshotMeta, 'kept'> & { kept: number })[])
      .map(({ kept, ...meta }) => (kept ? { ...meta, kept: true } : meta))
  }

  const keepCurrentState = (viewer: Viewer, id: string): boolean => {
    const row = accessOf(id)
    if (!row || !canWrite(viewer, row)) return false
    keepLatestSnapshot(id)
    return true
  }

  const getSnapshot = (
    viewer: Viewer,
    resumeId: string,
    snapshotId: number,
  ): Record<string, unknown> | null => {
    const owner = accessOf(resumeId)
    if (!owner || !canRead(viewer, owner)) return null
    const row = selectSnapshot.get(resumeId, snapshotId) as { data: string } | undefined
    return row ? (JSON.parse(row.data) as Record<string, unknown>) : null
  }

  const storageStats = (viewer: Viewer): StorageStats => {
    const pageCount = db.pragma('page_count', { simple: true }) as number
    const pageSize = db.pragma('page_size', { simple: true }) as number
    const totals = new Map(
      (selectSnapshotTotals.all() as { resume_id: string; count: number; bytes: number | null }[])
        .map((r) => [r.resume_id, { count: r.count, bytes: r.bytes ?? 0 }]),
    )
    const rows = selectScoped('id, name, data', readableWhere(viewer), 'saved_at DESC')
    const resumes = (rows as { id: string; name: string; data: string }[])
      .map((row) => {
        const { bytes, image_bytes } = payloadStats(row.data)
        const snap = totals.get(row.id)
        return {
          id: row.id,
          name: row.name,
          bytes,
          image_bytes,
          snapshot_count: snap?.count ?? 0,
          snapshot_bytes: snap?.bytes ?? 0,
        }
      })
    return { db_bytes: pageCount * pageSize, resumes }
  }

  /**
   * The human identity behind a row's owner.
   *
   * An owned row resolves through the accounts table. An unowned one is a
   * desktop install, where Settings holds the only answer — that is what makes
   * a desktop resume transferable rather than anonymous. Null when neither
   * knows, which is every file written before this existed.
   */
  const authorOf = (ownerId: string | null): ResumeBackupEntry['author'] => {
    if (ownerId) {
      const user = accounts.getUser(ownerId)
      return user
        ? { username: user.username, display_name: user.display_name, email: user.email ?? '' }
        : null
    }
    const local = localIdentity()
    if (!local.username && !local.displayName && !local.email) return null
    return { username: local.username, display_name: local.displayName, email: local.email }
  }

  const dumpResumes = (viewer: Viewer): ResumeBackupEntry[] => {
    const rows = selectScoped(DUMP_COLS, readableWhere(viewer), 'created_at ASC')
    const out: ResumeBackupEntry[] = []
    for (const row of rows as DumpRow[]) {
      let data: Record<string, unknown>
      try {
        data = JSON.parse(row.data) as Record<string, unknown>
      } catch (err) {
        // One corrupt row must not sink the whole backup / sync dump. Skip it
        // (a warning in the log) so the rest of the resumes still back up.
        console.warn(`[db] skipping resume ${row.id} in dump — corrupt data:`, (err as Error).message)
        continue
      }
      out.push({
        id: row.id,
        name: row.name,
        primary_locale: row.primary_locale,
        secondary_locale: row.secondary_locale,
        saved_at: row.saved_at,
        created_at: row.created_at,
        owner_id: row.owner_id,
        author: authorOf(row.owner_id),
        section_sort: sortOf(row),
        data,
      })
    }
    return out
  }

  /**
   * Who a restored row belongs to.
   *
   * The importer, normally: a file carries no proof of who wrote it, and the
   * person who chose to import it is the one accountable for it being here. An
   * owner restoring a whole instance is the exception — there, the file's own
   * `owner_id` is the record of who each CV belonged to, and collapsing fifty
   * people's resumes onto the administrator who ran the restore would destroy
   * that. Honoured only when the id resolves to a user of THIS instance, so a
   * file from elsewhere cannot name an account that does not exist.
   */
  const restoreOwner = (viewer: Viewer, entry: ResumeBackupEntry): string | null => {
    const carried = entry.owner_id
    if (isUnrestricted(viewer) && typeof carried === 'string' && accounts.getUser(carried)) {
      return carried
    }
    return viewer.userId
  }

  const restoreResumes = (
    viewer: Viewer,
    entries: ResumeBackupEntry[],
    opts?: RestoreOptions,
  ): RestoreSummary => {
    const summary: RestoreSummary = { inserted: 0, updated: 0, skipped: 0, deleted: 0 }
    const incomingIds = new Set(entries.map((e) => e.id))
    // Restores carry no author → saved_by null. Sealed: a merged-in state is not
    // typing, so the next local edit must not overwrite it in History.
    const snapshot = (id: string, json: string, savedAt: string) =>
      appendSnapshot(id, json, savedAt, null, 'human', { seal: true })
    // The sort record merges on its own clock: a newer one is taken whether or
    // not the content beside it is. Called only once the row is known writable.
    const mergeSort = (id: string, incoming: unknown, existingAt: string | null) => {
      const rec = cleanSortRecord(incoming)
      if (rec && (!existingAt || rec.at > existingAt)) {
        updateSectionSort.run(JSON.stringify(rec.modes), rec.at, id)
      }
    }
    const tx = db.transaction(() => {
      for (const raw of entries) {
        const savedAt = clampInboundStamp(raw.saved_at)
        // An entry without a name or a locale has no row to become. Skipped by
        // itself: binding it would throw, and roll back every other entry too.
        if (!savedAt || typeof raw.name !== 'string' || typeof raw.primary_locale !== 'string') {
          summary.skipped++
          continue
        }
        const e = {
          ...raw,
          saved_at: savedAt,
          created_at: typeof raw.created_at === 'string' ? raw.created_at : savedAt,
          secondary_locale: typeof raw.secondary_locale === 'string' ? raw.secondary_locale : null,
        }
        const tomb = selectTombstone.get(e.id) as { deleted_at: string } | undefined
        if (tomb && opts?.honourTombstones && Date.parse(e.saved_at) <= Date.parse(tomb.deleted_at)) {
          summary.skipped++
          continue
        }
        // Saved after the deletion, or imported on purpose: once the row is
        // written, the resume is back and its tombstone goes.
        const revived = () => { if (tomb) dropTombstone.run(e.id) }
        const existing = selectResumeFull.get(e.id) as FullRow | undefined
        const json = JSON.stringify(e.data)
        const snapJson = JSON.stringify(stripSnapshotImages(e.data))
        if (!existing) {
          insertResume.run(
            e.id, e.name, json, e.primary_locale, e.secondary_locale, e.saved_at, e.created_at,
            restoreOwner(viewer, e),
          )
          mergeSort(e.id, e.section_sort, null)
          snapshot(e.id, snapJson, e.saved_at)
          revived()
          summary.inserted++
          continue
        }
        // Merging by id is a write, so an entry naming a resume this viewer may
        // not change is skipped — otherwise uploading a file would be a way to
        // rewrite a colleague's CV. Ownership of an existing row is never
        // reassigned by a merge.
        //
        // This does NOT hide which ids exist, and an earlier version of this
        // comment wrongly claimed it did: an unknown id inserts and a
        // known-but-unwritable one skips, so the counts distinguish them. Ids
        // are UUIDv4, so an attacker must already know the id to ask — which is
        // why this is an accepted residual rather than a fix that would have to
        // refuse legitimate imports of new resumes. Recorded in the security
        // skill's register.
        if (!canWrite(viewer, existing)) {
          summary.skipped++
          continue
        }
        mergeSort(e.id, e.section_sort, existing.section_sort_at)
        // Newest-wins by saved_at, compared as instants: a row stored before
        // stamps were normalised may hold another ISO spelling, and string order
        // is only chronological within one. A tie or older incoming row, or
        // identical content, is a no-op so the merge converges without churning
        // versions/snapshots/backups.
        if (Date.parse(e.saved_at) <= Date.parse(existing.saved_at) || existing.data === json) {
          summary.skipped++
          continue
        }
        keepLatestSnapshot(e.id)
        updateResumeFromRestore.run(
          e.name, json, e.primary_locale, e.secondary_locale, e.saved_at, e.id,
        )
        snapshot(e.id, snapJson, e.saved_at)
        revived()
        summary.updated++
      }
      if (opts?.mode === 'replace') {
        // "Make this machine match the backup" can only mean the part of the
        // machine this viewer speaks for; a member's replace must not sweep away
        // resumes they cannot even see.
        for (const { id } of selectScoped('id', writableWhere(viewer)) as { id: string }[]) {
          if (!incomingIds.has(id)) {
            // Snapshots go with it — the FK is ON DELETE CASCADE.
            deleteResumeStmt.run(id)
            summary.deleted++
          }
        }
      }
    })
    tx()
    return summary
  }

  const close = (): void => {
    // Fold the WAL back into the main file so the .db is self-contained at rest
    // (a no-op when not in WAL mode, e.g. ':memory:'). Best-effort: never let a
    // shutdown-time checkpoint failure mask the real exit.
    try { db.pragma('wal_checkpoint(TRUNCATE)') } catch { /* ignore */ }
    db.close()
  }

  const claimUnownedResumes = (userId: string): number => claimUnowned.run(userId).changes

  // Instance-level registry (cross-resume registries, Increment 1). Shares this
  // connection; creates its own table. Additive — not yet consumed by the
  // resume save path (see server/persistence/registryDb.ts and CLAUDE.md §14).
  const registry = createRegistryStore(db)

  return {
    accounts,
    agentTokens,
    agents,
    oauth,
    setOwner,
    setAgentAccess,
    listResumes, createResume, getResume, getResumeVersion, saveResume,
    deleteResume, renameResume, setSectionSort, setVisibility, listSnapshots, getSnapshot, keepCurrentState,
    listTombstones, recordTombstones,
    storageStats, dumpResumes, restoreResumes, claimUnownedResumes, close,
    ...registry,
  }
}

// ─── Lazy default singleton (production) ───────────────────────────────────
// Built on first use, not at import time, so merely importing this module
// (e.g. in a test) opens no database. Where it lives is platform/config.ts's
// answer, the same one every message about it quotes.

let _default: ResumeDb | null = null

function defaultDb(): ResumeDb {
  if (!_default) {
    const { dbPath, dbIsCheckoutDefault } = resolvePaths()
    if (dbIsCheckoutDefault) {
      if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true })
      // Owner-only directory (0700). This is what actually protects the
      // WAL/SHM sidecar files SQLite creates lazily — they inherit the dir
      // mode, not the main file's. Best-effort; chmod is a near-no-op on
      // Windows but harmless. Applied every boot so a pre-existing loose dir
      // gets tightened, not just a freshly-created one.
      try {
        fs.chmodSync(DATA_DIR, 0o700)
      } catch (err) {
        console.warn(`[db] could not chmod ${DATA_DIR} to 0700:`, err)
      }
    }
    _default = createResumeDb(dbPath)
  }
  return _default
}

/**
 * What to tell someone whose database will not open.
 *
 * One text, two entry points. The desktop launcher and the server both meet
 * this, and a person debugging it should not get a careful explanation on one
 * and an unhandled stack trace on the other — the cause is identical and so is
 * the recovery.
 *
 * The refusal itself is the important part: the app does NOT replace or repair
 * the file. Starting fresh would be indistinguishable from "the app deleted my
 * CVs", and the file may still be recoverable by hand.
 */
export function describeCorruptDb(
  dbPath: string,
  err: unknown,
  backupDir?: string | null,
): string[] {
  return [
    '',
    '  ERROR: the resume database is damaged and cannot be opened.',
    `    file   : ${dbPath}`,
    `    reason : ${(err as Error).message}`,
    '    Your data has NOT been changed or deleted, and this file is left as-is.',
    backupDir
      ? `    Recovery: your resumes are also in the sync folder (${backupDir}). Move the damaged file aside and restart to rebuild from it.`
      : '    Recovery: move the damaged file aside and restart, then import your most recent backup.',
    '',
  ]
}

/** The accounts store on the default connection — what `routes/auth.ts` signs people in against. */
export const getAccounts = (): AccountsStore => defaultDb().accounts

/**
 * Is this the failure of a DAMAGED database file, rather than an ordinary
 * error?
 *
 * SQLite reports the whole class as plain `Error`, so the message is the only
 * discriminator available. Pure and exported so the classification is testable
 * without corrupting a file, and so the launcher can tell the one failure a
 * user cannot act on ("something threw") from the one they can ("the file at
 * this path is damaged; your data is in the sync folder").
 *
 * Deliberately narrow. A missing directory, a permissions problem or a locked
 * file are NOT this: they are fixable in place and must keep their own errors.
 */
export function isCorruptDbError(err: unknown): boolean {
  const message = err instanceof Error ? err.message.toLowerCase() : ''
  return (
    message.includes('file is not a database') ||
    message.includes('disk image is malformed') ||
    message.includes('database corruption') ||
    message.includes('malformed database schema')
  )
}

/**
 * The shared singleton DB instance (same one the routes use). The desktop
 * launcher needs the real handle — not just the free-function wrappers — for
 * the boot-time restore, the backup scheduler, and `close()` on shutdown.
 */
export const getDefaultDb = (): ResumeDb => defaultDb()

/** Close + null the singleton so a fresh one is built on next use (shutdown). */
export const closeDefaultDb = (): void => {
  if (_default) {
    _default.close()
    _default = null
  }
}
