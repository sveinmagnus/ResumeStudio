/**
 * Instance-level registry store (cross-resume registries, Stage 3 / Increment 1).
 *
 * The CANONICAL half of the instance-registry split (CLAUDE.md §14): a
 * skill/role/industry/category's shared IDENTITY (localized name + normalized
 * key + skill-only classification/category link), owned by the instance rather
 * than any one resume, with its own optimistic-concurrency `version`. Per-person
 * facts (proficiency, experience, showcase highlight, per-resume ordering) are
 * NOT here — they stay on the resume.
 *
 * This module is ADDITIVE and not yet consumed by the client: it's the bedrock
 * the store-projection rewire (Increment 2) will build on. `promoteFromResumes`
 * is the read-only half of the one-time migration — it unions every resume's
 * existing registries into the canonical table WITHOUT touching resume data
 * (the reference-rewrite is Increment 2, landed together with the client so
 * `main` never breaks).
 *
 * Shares the caller's SQLite connection (createResumeDb wires it in), so
 * registry + resume writes can share a transaction later.
 */

import type { SqliteDatabase } from './sqlite.js'
import { randomUUID } from 'crypto'
import { registryKey, registryKeyOf } from '../../shared/skillKey.js'
import type { RegistryEntryRecord } from '../../shared/contracts.js'

export type RegistryKind = 'skill' | 'role' | 'industry' | 'category'
const KINDS: readonly RegistryKind[] = ['skill', 'role', 'industry', 'category']

/** A localized name, matching the client's `LocalizedString`. */
export type Localized = Record<string, string>

/** `extra` holds the kind-specific canonical extras (skill: `{ classification?, category_id? }`, others `{}`), stored as written. */
export type RegistryEntry = RegistryEntryRecord

export interface RegistryUpsert {
  /** Omit to create; supply to update an existing entry. */
  id?: string
  kind: RegistryKind
  name: Localized
  extra?: Record<string, unknown>
  /** Optimistic-concurrency guard on UPDATE; ignored on create. */
  expectedVersion?: number
}

export type RegistryResult =
  | { ok: true; entry: RegistryEntry; created?: boolean }
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'conflict'; current: RegistryEntry }

export interface PromoteSummary {
  /** New canonical entries created, per kind. */
  created: Record<RegistryKind, number>
  /** Existing entries whose localized name was extended, per kind. */
  merged: Record<RegistryKind, number>
}

export { registryKey }

const keyForLocalized = (kind: string, name: Localized): string => registryKeyOf(kind, name)

/**
 * The key of an entry whose own key another entry already holds. Two entries
 * with one name can exist (two machines each published it before they synced,
 * or the key rule changed under them), and resumes link to both by id, so
 * neither is deleted: the spare keeps its id and stands aside under a key no
 * name can produce, where a lookup by name never finds it.
 */
const spareKey = (id: string): string => `dup:${id}`

/** Merge localized b into a (a wins on conflict), returning a new object. */
function unionNames(a: Localized, b: Localized): Localized {
  const out: Localized = { ...a }
  for (const [loc, val] of Object.entries(b)) {
    if (!out[loc]?.trim() && (val ?? '').trim()) out[loc] = val
  }
  return out
}

interface Row {
  id: string; kind: string; name: string; key: string
  extra: string | null; version: number; updated_at: string
}

function rowToEntry(r: Row): RegistryEntry {
  return {
    id: r.id,
    kind: r.kind as RegistryKind,
    name: JSON.parse(r.name) as Localized,
    key: r.key,
    extra: r.extra ? (JSON.parse(r.extra) as Record<string, unknown>) : {},
    version: r.version,
    updated_at: r.updated_at,
  }
}

export interface RegistryStore {
  listRegistry(kind?: RegistryKind): RegistryEntry[]
  getRegistryEntry(id: string): RegistryEntry | null
  upsertRegistryEntry(input: RegistryUpsert): RegistryResult
  deleteRegistryEntry(id: string): boolean
  /**
   * Populate the canonical registry from a set of resume data blobs, unioning by
   * key. Read-only w.r.t. the resumes. Idempotent: re-running only extends
   * localized names, never duplicates. Returns per-kind created/merged counts.
   */
  promoteFromResumes(resumeDatas: unknown[]): PromoteSummary
  /**
   * Merge canonical entries from a whole-store backup (desktop cross-machine
   * sync). Union by (kind, key), newest-wins by `updated_at`, NEVER deletes —
   * the same safe-by-design merge as resumes. A key match KEEPS the existing
   * entry's id (so a resume synced from another machine that linked a DIFFERENT
   * id for the same key just falls back to per-resume display until re-published
   * — harmless; the boot overlay tolerates a dangling link). A new key inserts
   * with the incoming id, so the common case (publish on one machine, sync to
   * another) resolves every link. The key is worked out from the incoming NAME,
   * never read from the file: a computer on an older version writes the key it
   * knows, under which C# is "c".
   */
  mergeRegistry(entries: RegistryEntry[]): { added: number; updated: number }
}

/**
 * Create the registry table (idempotent) and return the registry operations
 * bound to `db`. Called by createResumeDb with its own connection.
 */
export function createRegistryStore(db: SqliteDatabase): RegistryStore {
  db.exec(`
    CREATE TABLE IF NOT EXISTS registry_entries (
      id         TEXT PRIMARY KEY,
      kind       TEXT NOT NULL,
      name       TEXT NOT NULL,
      key        TEXT NOT NULL,
      extra      TEXT,
      version    INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_registry_kind_key
      ON registry_entries(kind, key);
  `)

  const selectAll = db.prepare('SELECT * FROM registry_entries ORDER BY kind, key')
  const selectByKind = db.prepare('SELECT * FROM registry_entries WHERE kind = ? ORDER BY key')
  const selectById = db.prepare('SELECT * FROM registry_entries WHERE id = ?')
  const selectByKindKey = db.prepare('SELECT * FROM registry_entries WHERE kind = ? AND key = ?')
  const insert = db.prepare(`
    INSERT INTO registry_entries (id, kind, name, key, extra, version, updated_at)
    VALUES (@id, @kind, @name, @key, @extra, 1, @updated_at)
  `)
  const update = db.prepare(`
    UPDATE registry_entries
       SET name = @name, key = @key, extra = @extra,
           version = version + 1, updated_at = @updated_at
     WHERE id = @id
  `)
  const del = db.prepare('DELETE FROM registry_entries WHERE id = ?')
  const setKey = db.prepare('UPDATE registry_entries SET key = ? WHERE id = ?')

  /**
   * Bring every stored key up to the current rule. The key is derived from the
   * name, so this changes no version and no timestamp, and a database already
   * in step is only read. Where two entries now share a key, the one already
   * holding it keeps it (else the lowest id, the same choice on every machine)
   * and the others become spares.
   */
  function rekey(): void {
    const rows = selectAll.all() as Row[]
    const groups = new Map<string, Row[]>()
    for (const r of rows) {
      // A row whose name will not parse keeps the key it has, and counts as
      // holding it: skipped, another row could be moved onto that key and the
      // unique index would stop the app from starting.
      let key: string
      try {
        key = keyForLocalized(r.kind, JSON.parse(r.name) as Localized)
      } catch {
        key = r.key
      }
      const group = `${r.kind}\n${key}`
      groups.set(group, [...(groups.get(group) ?? []), r])
    }
    const moves: Array<{ id: string; key: string }> = []
    for (const [group, members] of groups) {
      const key = group.slice(group.indexOf('\n') + 1)
      const holder = members.find((r) => r.key === key)
        ?? [...members].sort((a, b) => (a.id < b.id ? -1 : 1))[0]
      for (const r of members) {
        const next = r === holder ? key : spareKey(r.id)
        if (next !== r.key) moves.push({ id: r.id, key: next })
      }
    }
    if (!moves.length) return
    // Two steps, because the index is unique: an entry cannot take a key while
    // the entry leaving it still holds it.
    db.transaction(() => {
      for (const m of moves) setKey.run(spareKey(m.id), m.id)
      for (const m of moves) if (m.key !== spareKey(m.id)) setKey.run(m.key, m.id)
    })()
  }
  rekey()

  function listRegistry(kind?: RegistryKind): RegistryEntry[] {
    const rows = (kind ? selectByKind.all(kind) : selectAll.all()) as Row[]
    return rows.map(rowToEntry)
  }

  function getRegistryEntry(id: string): RegistryEntry | null {
    const row = selectById.get(id) as Row | undefined
    return row ? rowToEntry(row) : null
  }

  function upsertRegistryEntry(input: RegistryUpsert): RegistryResult {
    const now = new Date().toISOString()
    const key = keyForLocalized(input.kind, input.name)
    const extra = JSON.stringify(input.extra ?? {})

    if (input.id) {
      const existing = selectById.get(input.id) as Row | undefined
      if (!existing) return { ok: false, reason: 'not_found' }
      if (input.expectedVersion != null && existing.version !== input.expectedVersion) {
        return { ok: false, reason: 'conflict', current: rowToEntry(existing) }
      }
      // Renamed to a name another entry holds: both stay, since resumes link
      // to each by id, and this one stands aside as a spare.
      const holder = selectByKindKey.get(existing.kind, key) as Row | undefined
      const stored = holder && holder.id !== input.id ? spareKey(input.id) : key
      update.run({ id: input.id, name: JSON.stringify(input.name), key: stored, extra, updated_at: now })
      return { ok: true, entry: getRegistryEntry(input.id)! }
    }

    // Create: the registry dedups by (kind, key), so a repeat "create" of an
    // existing key is a REUSE, not an error. Return the existing entry rather
    // than letting the INSERT hit the UNIQUE(kind, key) index and surface as a
    // 500 — this matches the canonical-registry intent (one entry per key).
    // `created: false` lets the route answer 200 instead of a lying 201.
    const dup = selectByKindKey.get(input.kind, key) as Row | undefined
    if (dup) return { ok: true, entry: rowToEntry(dup), created: false }

    const id = randomUUID()
    insert.run({ id, kind: input.kind, name: JSON.stringify(input.name), key, extra, updated_at: now })
    return { ok: true, entry: getRegistryEntry(id)!, created: true }
  }

  function deleteRegistryEntry(id: string): boolean {
    return del.run(id).changes > 0
  }

  function promoteFromResumes(resumeDatas: unknown[]): PromoteSummary {
    const zero = (): Record<RegistryKind, number> => ({ skill: 0, role: 0, industry: 0, category: 0 })
    const summary: PromoteSummary = { created: zero(), merged: zero() }
    const now = new Date().toISOString()

    const promoteOne = (kind: RegistryKind, name: Localized) => {
      const key = keyForLocalized(kind, name)
      if (!key) return
      const existing = selectByKindKey.get(kind, key) as Row | undefined
      if (existing) {
        const merged = unionNames(JSON.parse(existing.name) as Localized, name)
        // Only write (and count) when the union actually added a locale.
        if (JSON.stringify(merged) !== existing.name) {
          update.run({ id: existing.id, name: JSON.stringify(merged), key, extra: existing.extra ?? '{}', updated_at: now })
          summary.merged[kind]++
        }
      } else {
        insert.run({ id: randomUUID(), kind, name: JSON.stringify(name), key, extra: '{}', updated_at: now })
        summary.created[kind]++
      }
    }

    const arraysFor: Record<RegistryKind, string> = {
      skill: 'skills', role: 'roles', industry: 'industries', category: 'skill_categories',
    }

    const run = db.transaction((datas: unknown[]) => {
      for (const data of datas) {
        if (!data || typeof data !== 'object') continue
        const store = data as Record<string, unknown>
        for (const kind of KINDS) {
          const arr = store[arraysFor[kind]]
          if (!Array.isArray(arr)) continue
          for (const item of arr) {
            const name = (item as { name?: unknown })?.name
            if (name && typeof name === 'object' && !Array.isArray(name)) {
              promoteOne(kind, name as Localized)
            }
          }
        }
      }
    })
    run(resumeDatas)
    return summary
  }

  const insertWithId = db.prepare(`
    INSERT INTO registry_entries (id, kind, name, key, extra, version, updated_at)
    VALUES (@id, @kind, @name, @key, @extra, @version, @updated_at)
  `)

  function mergeRegistry(entries: RegistryEntry[]): { added: number; updated: number } {
    let added = 0, updated = 0
    const run = db.transaction((rows: RegistryEntry[]) => {
      for (const e of rows) {
        if (!e || typeof e.id !== 'string' || !e.id || typeof e.kind !== 'string' || !e.kind) continue
        if (!e.name || typeof e.name !== 'object' || Array.isArray(e.name)) continue
        const key = keyForLocalized(e.kind, e.name)
        if (!key) continue
        const existing = selectByKindKey.get(e.kind, key) as Row | undefined
        if (existing) {
          // Newest-wins by updated_at; keep the EXISTING id (see the interface note).
          if ((e.updated_at ?? '') > (existing.updated_at ?? '')) {
            update.run({
              id: existing.id, name: JSON.stringify(e.name), key,
              extra: JSON.stringify(e.extra ?? {}), updated_at: e.updated_at,
            })
            updated++
          }
        } else {
          // New key → insert with the INCOMING id so synced resume links resolve.
          // A tampered/corrupt file could reuse an id that already belongs to a
          // DIFFERENT (kind, key); inserting it would violate the PRIMARY KEY and
          // abort the whole merge transaction. Skip such a row instead (normal
          // UUIDs never collide, so this only ever guards against a bad file).
          if (selectById.get(e.id)) continue
          insertWithId.run({
            id: e.id, kind: e.kind, name: JSON.stringify(e.name), key,
            extra: JSON.stringify(e.extra ?? {}), version: e.version ?? 1,
            updated_at: e.updated_at ?? new Date().toISOString(),
          })
          added++
        }
      }
    })
    run(entries)
    return { added, updated }
  }

  return { listRegistry, getRegistryEntry, upsertRegistryEntry, deleteRegistryEntry, promoteFromResumes, mergeRegistry }
}
