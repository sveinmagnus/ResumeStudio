import { describe, it, expect } from 'vitest'
import { createResumeDb } from '../../../server/persistence/db'
import { registryKey, createRegistryStore } from '../../../server/persistence/registryDb'
import { openDatabase } from '../../../server/persistence/sqlite'

const freshDb = () => createResumeDb(':memory:')

describe('registryKey()', () => {
  it('applies the js-alias to skills but not to other kinds', () => {
    expect(registryKey('skill', 'React.js')).toBe(registryKey('skill', 'React'))
    // A role literally named with a trailing "js" token keeps it (no alias).
    expect(registryKey('role', 'Foo js')).toBe('foo js')
  })
})

describe('registry CRUD', () => {
  it('creates an entry at version 1 with a normalized key', () => {
    const db = freshDb()
    const r = db.upsertRegistryEntry({ kind: 'skill', name: { en: 'React.js' } })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.entry.version).toBe(1)
    expect(r.entry.key).toBe('react')
    expect(r.entry.kind).toBe('skill')
  })

  it('lists entries, optionally filtered by kind', () => {
    const db = freshDb()
    db.upsertRegistryEntry({ kind: 'skill', name: { en: 'Go' } })
    db.upsertRegistryEntry({ kind: 'role', name: { en: 'Architect' } })
    expect(db.listRegistry()).toHaveLength(2)
    expect(db.listRegistry('skill')).toHaveLength(1)
    expect(db.listRegistry('role')[0].name.en).toBe('Architect')
  })

  it('updates a name and bumps the version', () => {
    const db = freshDb()
    const created = db.upsertRegistryEntry({ kind: 'skill', name: { en: 'Kubernetes' } })
    if (!created.ok) throw new Error('setup')
    const upd = db.upsertRegistryEntry({ id: created.entry.id, kind: 'skill', name: { en: 'Kubernetes', no: 'Kubernetes' } })
    expect(upd.ok).toBe(true)
    if (!upd.ok) return
    expect(upd.entry.version).toBe(2)
    expect(upd.entry.name.no).toBe('Kubernetes')
  })

  it('rejects an update with a stale expectedVersion (optimistic concurrency)', () => {
    const db = freshDb()
    const created = db.upsertRegistryEntry({ kind: 'role', name: { en: 'SRE' } })
    if (!created.ok) throw new Error('setup')
    // Someone else already bumped it to v2.
    db.upsertRegistryEntry({ id: created.entry.id, kind: 'role', name: { en: 'SRE!' } })
    const stale = db.upsertRegistryEntry({ id: created.entry.id, kind: 'role', name: { en: 'nope' }, expectedVersion: 1 })
    expect(stale.ok).toBe(false)
    if (stale.ok) return
    expect(stale.reason).toBe('conflict')
    if (stale.reason === 'conflict') expect(stale.current.version).toBe(2)
  })

  it('accepts an update whose expectedVersion MATCHES', () => {
    // The conflict check has two directions and only the stale one was pinned:
    // mutated to always-conflict, every version-carrying save fails and the
    // stale test still passes. This is the half a working client exercises on
    // every rename.
    const db = freshDb()
    const created = db.upsertRegistryEntry({ kind: 'role', name: { en: 'SRE' } })
    if (!created.ok) throw new Error('setup')
    const upd = db.upsertRegistryEntry({
      id: created.entry.id, kind: 'role', name: { en: 'Platform SRE' }, expectedVersion: 1,
    })
    expect(upd.ok).toBe(true)
    if (upd.ok) expect(upd.entry.version).toBe(2)
  })

  it('reports not_found for an update to a missing id', () => {
    const db = freshDb()
    const r = db.upsertRegistryEntry({ id: 'ghost', kind: 'skill', name: { en: 'x' } })
    expect(r).toEqual({ ok: false, reason: 'not_found' })
  })

  it('deletes an entry', () => {
    const db = freshDb()
    const created = db.upsertRegistryEntry({ kind: 'industry', name: { en: 'Finance' } })
    if (!created.ok) throw new Error('setup')
    expect(db.deleteRegistryEntry(created.entry.id)).toBe(true)
    expect(db.getRegistryEntry(created.entry.id)).toBeNull()
    expect(db.deleteRegistryEntry(created.entry.id)).toBe(false)
  })

  it('reuses (does not 500 / duplicate) a create whose (kind, key) already exists', () => {
    const db = freshDb()
    const first = db.upsertRegistryEntry({ kind: 'skill', name: { en: 'React' } })
    if (!first.ok) throw new Error('setup')
    expect(first.created).toBe(true)
    // A second create with a key-equal name (React.js ≡ react) must reuse, not throw.
    const second = db.upsertRegistryEntry({ kind: 'skill', name: { en: 'React.js' } })
    expect(second.ok).toBe(true)
    if (!second.ok) return
    expect(second.created).toBe(false)
    // Same canonical entry
    expect(second.entry.id).toBe(first.entry.id)
    // No duplicate row
    expect(db.listRegistry('skill')).toHaveLength(1)
  })

  it('persists skill extras (classification / category link)', () => {
    const db = freshDb()
    const r = db.upsertRegistryEntry({ kind: 'skill', name: { en: 'Go' }, extra: { classification: 'Technical', category_id: 'cat1' } })
    if (!r.ok) throw new Error('setup')
    expect(db.getRegistryEntry(r.entry.id)?.extra).toEqual({ classification: 'Technical', category_id: 'cat1' })
  })
})

describe('promoteFromResumes()', () => {
  // Minimal resume-data blobs (only the registry arrays matter here).
  // NB: the dedup key is a name's first-locale normalization, so union catches
  // the same SPELLING across resumes ("Finance"/"Finance"), not two different
  // language words for one concept ("Finance"/"Finans") — those normalize to
  // different keys and stay separate, resolved by the registry merge UI (same
  // as per-resume today). resumeB adds a `no` locale to the shared "Finance".
  const resumeA = {
    skills: [{ name: { en: 'React' } }, { name: { en: 'Go' } }],
    roles: [{ name: { en: 'Architect' } }],
    industries: [{ name: { en: 'Finance' } }],
    skill_categories: [{ name: { en: 'Cloud' } }],
  }
  const resumeB = {
    // React.js ≡ React
    skills: [{ name: { en: 'React.js' } }, { name: { en: 'Kafka' } }],
    // Dup of A's
    roles: [{ name: { en: 'Architect' } }],
    // Same key → union adds `no`
    industries: [{ name: { en: 'Finance', no: 'Finans' } }],
    skill_categories: [],
  }

  it('unions registries across resumes by normalized key', () => {
    const db = freshDb()
    const summary = db.promoteFromResumes([resumeA, resumeB])

    // Skills: React(.js) collapses → React, Go, Kafka = 3 canonical.
    expect(db.listRegistry('skill')).toHaveLength(3)
    // One Architect role across both; one Finance industry; one Cloud category.
    expect(db.listRegistry('role')).toHaveLength(1)
    expect(db.listRegistry('industry')).toHaveLength(1)
    expect(db.listRegistry('category')).toHaveLength(1)
    expect(summary.created.skill).toBe(3)
    expect(summary.created.role).toBe(1)
  })

  it('merges localized names rather than duplicating (Finans → Finance/Finans)', () => {
    const db = freshDb()
    db.promoteFromResumes([resumeA, resumeB])
    const finance = db.listRegistry('industry')[0]
    expect(finance.name.en).toBe('Finance')
    expect(finance.name.no).toBe('Finans')
  })

  it('is idempotent — re-running creates nothing new', () => {
    const db = freshDb()
    db.promoteFromResumes([resumeA, resumeB])
    const before = db.listRegistry().length
    const second = db.promoteFromResumes([resumeA, resumeB])
    expect(db.listRegistry().length).toBe(before)
    expect(second.created).toEqual({ skill: 0, role: 0, industry: 0, category: 0 })
    // And nothing is COUNTED as merged either: a union that added no locale is
    // not written, so a nightly promote reports quiet rather than churn.
    expect(second.merged).toEqual({ skill: 0, role: 0, industry: 0, category: 0 })
  })

  it('does not let a BLANK incoming locale overwrite or fill anything', () => {
    // unionNames fills a locale only when the existing slot is empty AND the
    // incoming value has content. A blank fills nothing — and an incoming
    // blank over existing text must never blank it.
    const db = freshDb()
    db.promoteFromResumes([{ skills: [{ name: { en: 'React', no: 'React' } }] }])
    const merged = db.promoteFromResumes([{ skills: [{ name: { en: 'React', no: '  ', da: '' } }] }])
    expect(merged.merged.skill).toBe(0)
    const entry = db.listRegistry('skill')[0]
    expect(entry.name.no).toBe('React')
    expect(entry.name.da).toBeUndefined()
  })

  it('tolerates junk data blobs without throwing', () => {
    const db = freshDb()
    expect(() => db.promoteFromResumes([null, 'nope', 42, {}, { skills: 'not-an-array' }])).not.toThrow()
    expect(db.listRegistry()).toEqual([])
  })
})

describe('mergeRegistry() — desktop cross-machine sync', () => {
  const entry = (id: string, kind: 'skill' | 'role', key: string, name: Record<string, string>, updated_at: string) =>
    ({ id, kind, name, key, extra: {}, version: 1, updated_at } as const)

  it('inserts a new-key entry with the INCOMING id (so synced resume links resolve)', () => {
    const db = freshDb()
    const r = db.mergeRegistry([entry('remote-1', 'skill', 'react', { en: 'React' }, '2026-01-01T00:00:00Z')])
    expect(r).toEqual({ added: 1, updated: 0 })
    expect(db.getRegistryEntry('remote-1')?.name.en).toBe('React')
  })

  it('newest-wins on a key match, KEEPING the existing id', () => {
    const db = freshDb()
    const local = db.upsertRegistryEntry({ kind: 'skill', name: { en: 'React' } })
    if (!local.ok) throw new Error('setup')
    // Incoming has the same key but a different id and a NEWER timestamp.
    const r = db.mergeRegistry([entry('remote-1', 'skill', 'react', { en: 'React.js' }, '2999-01-01T00:00:00Z')])
    expect(r).toEqual({ added: 0, updated: 1 })
    // The existing id is kept; only the name updated.
    expect(db.getRegistryEntry(local.entry.id)?.name.en).toBe('React.js')
    expect(db.getRegistryEntry('remote-1')).toBeNull()
  })

  it('keeps the existing entry on an exact timestamp tie', () => {
    // The same strictly-newer rule the sync folder uses (backupFiles): a tie is
    // not a reason to churn, and `>=` here would rewrite every entry on every
    // sync round in which nothing changed.
    const db = freshDb()
    const local = db.upsertRegistryEntry({ kind: 'skill', name: { en: 'React' } })
    if (!local.ok) throw new Error('setup')
    const at = db.getRegistryEntry(local.entry.id)!.updated_at
    const r = db.mergeRegistry([entry('remote-1', 'skill', 'react', { en: 'React.js' }, at)])
    expect(r).toEqual({ added: 0, updated: 0 })
    expect(db.getRegistryEntry(local.entry.id)?.name.en).toBe('React')
  })

  it('does NOT overwrite a newer local entry with an older incoming one', () => {
    const db = freshDb()
    const local = db.upsertRegistryEntry({ kind: 'skill', name: { en: 'Local wins' } })
    if (!local.ok) throw new Error('setup')
    const r = db.mergeRegistry([entry('remote-1', 'skill', 'local wins', { en: 'LOCAL-WINS' }, '2000-01-01T00:00:00Z')])
    expect(r).toEqual({ added: 0, updated: 0 })
    expect(db.getRegistryEntry(local.entry.id)?.name.en).toBe('Local wins')
  })

  it('never deletes, and skips malformed incoming entries', () => {
    const db = freshDb()
    db.upsertRegistryEntry({ kind: 'role', name: { en: 'SRE' } })
    db.mergeRegistry([{ id: '', kind: 'skill', key: '', name: {}, extra: {}, version: 1, updated_at: '' } as never])
    // Untouched
    expect(db.listRegistry('role')).toHaveLength(1)
  })

  it('skips a colliding-id row (tampered file) instead of aborting the whole merge', () => {
    const db = freshDb()
    const local = db.upsertRegistryEntry({ kind: 'skill', name: { en: 'React' } })
    if (!local.ok) throw new Error('setup')
    // A corrupt file reuses the existing id for a DIFFERENT (kind,key) — the raw
    // INSERT would hit the PRIMARY KEY and throw. It must be skipped, and a valid
    // sibling in the same batch must still merge.
    const r = db.mergeRegistry([
      entry(local.entry.id, 'role', 'architect', { en: 'Architect' }, '2999-01-01T00:00:00Z'),
      entry('remote-good', 'skill', 'go', { en: 'Go' }, '2999-01-01T00:00:00Z'),
    ])
    // Only the valid sibling
    expect(r).toEqual({ added: 1, updated: 0 })
    // Original intact
    expect(db.getRegistryEntry(local.entry.id)?.kind).toBe('skill')
    expect(db.getRegistryEntry('remote-good')?.name.en).toBe('Go')
  })
})

describe('what the key keeps apart', () => {
  it('stores C, C# and C++ as three entries', () => {
    const db = freshDb()
    const made = ['C', 'C#', 'C++'].map((en) => db.upsertRegistryEntry({ kind: 'skill', name: { en } }))
    expect(made.map((r) => r.ok && r.created)).toEqual([true, true, true])
    expect(db.listRegistry('skill').map((e) => e.key).sort()).toEqual(['c', 'c#', 'c++'])
  })

  it('gives a name in another alphabet an entry of its own, for every kind', () => {
    const db = freshDb()
    for (const kind of ['skill', 'role', 'industry', 'category'] as const) {
      const a = db.upsertRegistryEntry({ kind, name: { uk: 'Керування' } })
      const b = db.upsertRegistryEntry({ kind, name: { uk: 'Тестування' } })
      if (!a.ok || !b.ok) throw new Error('setup')
      expect(b.created).toBe(true)
      expect(b.entry.id).not.toBe(a.entry.id)
      expect(db.listRegistry(kind).map((e) => e.key).sort()).toEqual(['керування', 'тестування'])
    }
  })

  it('does not put two names made of digits on one entry', () => {
    const db = freshDb()
    const a = db.upsertRegistryEntry({ kind: 'skill', name: { en: '365' } })
    const b = db.upsertRegistryEntry({ kind: 'skill', name: { en: '2024' } })
    expect(a.ok && b.ok && a.entry.id !== b.entry.id).toBe(true)
  })
})

describe('bringing stored keys up to the current rule', () => {
  interface Stored { id: string; kind: string; name: string; key: string; version: number; updated_at: string }

  /** A database as an earlier version left it: rows written with keys of its choosing. */
  function legacyDb(rows: Array<[id: string, kind: string, name: Record<string, string> | string, key: string]>) {
    const raw = openDatabase(':memory:')
    createRegistryStore(raw)
    const insert = raw.prepare('INSERT INTO registry_entries (id, kind, name, key, extra, version, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    for (const [id, kind, name, key] of rows) {
      insert.run(id, kind, typeof name === 'string' ? name : JSON.stringify(name), key, '{}', 3, '2026-01-01T00:00:00Z')
    }
    const stored = (): Stored[] => raw.prepare('SELECT id, kind, name, key, version, updated_at FROM registry_entries ORDER BY id').all() as Stored[]
    const keys = (): Record<string, string> => Object.fromEntries(stored().map((r) => [r.id, r.key]))
    return { raw, stored, keys, open: () => createRegistryStore(raw) }
  }

  it('re-keys what the old rule merged or could not key, and leaves the rest', () => {
    const db = legacyDb([
      ['a', 'skill', { en: 'C#' }, 'c'],
      ['b', 'role', { no: 'Løsningsarkitekt' }, 'l sningsarkitekt'],
      ['c', 'skill', { uk: 'Керування' }, ''],
      ['d', 'skill', { en: 'React.js' }, 'react'],
      ['e', 'industry', { en: 'Oil & Gas' }, 'oil gas'],
    ])
    db.open()
    expect(db.keys()).toEqual({ a: 'c#', b: 'løsningsarkitekt', c: 'керування', d: 'react', e: 'oil gas' })
  })

  it('changes no version and no timestamp: the key follows from the name', () => {
    const db = legacyDb([['a', 'skill', { en: 'C++' }, 'c']])
    db.open()
    expect(db.stored()).toEqual([
      { id: 'a', kind: 'skill', name: '{"en":"C++"}', key: 'c++', version: 3, updated_at: '2026-01-01T00:00:00Z' },
    ])
  })

  it('frees the old key, so a C published afterwards is its own entry', () => {
    const db = legacyDb([['a', 'skill', { en: 'C#' }, 'c']])
    const store = db.open()
    const c = store.upsertRegistryEntry({ kind: 'skill', name: { en: 'C' } })
    expect(c.ok && c.created).toBe(true)
    expect(store.listRegistry('skill').map((e) => [e.name.en, e.key])).toEqual([['C', 'c'], ['C#', 'c#']])
  })

  it('keeps both of two entries that now share a key: the holder keeps it, the other stands aside', () => {
    const db = legacyDb([
      ['a', 'skill', { en: 'C#' }, 'c'],
      ['b', 'skill', { en: 'C#' }, 'c#'],
    ])
    const store = db.open()
    expect(db.keys()).toEqual({ a: 'dup:a', b: 'c#' })
    expect(store.getRegistryEntry('a')?.name.en).toBe('C#')
    const again = store.upsertRegistryEntry({ kind: 'skill', name: { en: 'c#' } })
    expect(again.ok && again.entry.id).toBe('b')
  })

  it('picks the lowest id when none of them holds the key', () => {
    const db = legacyDb([
      ['m', 'skill', { en: 'Rust' }, 'old-1'],
      ['k', 'skill', { en: 'rust' }, 'old-2'],
      ['z', 'role', { en: 'Rust' }, 'old-3'],
    ])
    db.open()
    expect(db.keys()).toEqual({ k: 'rust', m: 'dup:m', z: 'rust' })
  })

  it('moves two entries onto each other’s old key', () => {
    const db = legacyDb([
      ['a', 'skill', { en: 'Go' }, 'rust'],
      ['b', 'skill', { en: 'Rust' }, 'go'],
    ])
    db.open()
    expect(db.keys()).toEqual({ a: 'go', b: 'rust' })
  })

  it('is settled after one pass', () => {
    const db = legacyDb([
      ['a', 'skill', { en: 'C#' }, 'c'],
      ['b', 'skill', { en: 'C#' }, 'c#'],
      ['c', 'skill', { en: 'C++' }, 'dup:c'],
    ])
    db.open()
    const first = db.stored()
    expect(db.keys()).toEqual({ a: 'dup:a', b: 'c#', c: 'c++' })
    db.open()
    expect(db.stored()).toEqual(first)
  })

  it('gives a spare its key back once the holder is gone', () => {
    const db = legacyDb([
      ['a', 'skill', { en: 'C#' }, 'c'],
      ['b', 'skill', { en: 'C#' }, 'c#'],
    ])
    db.open().deleteRegistryEntry('b')
    db.open()
    expect(db.keys()).toEqual({ a: 'c#' })
  })

  it('steps over a row whose name will not parse', () => {
    const db = legacyDb([
      ['a', 'skill', '{not json', 'c'],
      ['b', 'skill', { en: 'F#' }, 'f'],
    ])
    db.open()
    expect(db.keys()).toEqual({ a: 'c', b: 'f#' })
  })

  it('leaves such a row holding its key: an entry that wants it stands aside, and the app still starts', () => {
    const db = legacyDb([
      ['a', 'skill', '{not json', 'c'],
      ['b', 'skill', { en: 'C' }, 'old'],
      ['c', 'role', { en: 'C' }, 'old'],
    ])
    expect(() => db.open()).not.toThrow()
    expect(db.keys()).toEqual({ a: 'c', b: 'dup:b', c: 'c' })
  })

  it('treats a nameless entry like any other: one holds the empty key', () => {
    const db = legacyDb([
      ['a', 'skill', {}, 'x'],
      ['b', 'skill', { en: ' ' }, 'y'],
    ])
    db.open()
    expect(db.keys()).toEqual({ a: '', b: 'dup:b' })
  })
})

describe('renaming an entry to a name another entry holds', () => {
  it('keeps both, and the renamed one stands aside instead of failing', () => {
    const db = freshDb()
    const go = db.upsertRegistryEntry({ kind: 'skill', name: { en: 'Go' } })
    const rust = db.upsertRegistryEntry({ kind: 'skill', name: { en: 'Rust' } })
    if (!go.ok || !rust.ok) throw new Error('setup')
    const renamed = db.upsertRegistryEntry({ id: rust.entry.id, kind: 'skill', name: { en: 'GO' } })
    expect(renamed.ok && renamed.entry.key).toBe(`dup:${rust.entry.id}`)
    expect(renamed.ok && renamed.entry.name.en).toBe('GO')
    expect(db.getRegistryEntry(go.entry.id)?.key).toBe('go')
    const found = db.upsertRegistryEntry({ kind: 'skill', name: { en: 'go' } })
    expect(found.ok && found.entry.id).toBe(go.entry.id)
  })

  it('takes its own key again when renamed away, and keeps it when the name does not move', () => {
    const db = freshDb()
    const go = db.upsertRegistryEntry({ kind: 'skill', name: { en: 'Go' } })
    const rust = db.upsertRegistryEntry({ kind: 'skill', name: { en: 'Rust' } })
    if (!go.ok || !rust.ok) throw new Error('setup')
    db.upsertRegistryEntry({ id: rust.entry.id, kind: 'skill', name: { en: 'Go' } })
    const back = db.upsertRegistryEntry({ id: rust.entry.id, kind: 'skill', name: { en: 'Rust lang' } })
    expect(back.ok && back.entry.key).toBe('rust lang')
    const same = db.upsertRegistryEntry({ id: go.entry.id, kind: 'skill', name: { en: 'Go', no: 'Go' } })
    expect(same.ok && same.entry.key).toBe('go')
  })

  it('reads the same name in another kind as no clash', () => {
    const db = freshDb()
    db.upsertRegistryEntry({ kind: 'role', name: { en: 'Go' } })
    const rust = db.upsertRegistryEntry({ kind: 'skill', name: { en: 'Rust' } })
    if (!rust.ok) throw new Error('setup')
    const renamed = db.upsertRegistryEntry({ id: rust.entry.id, kind: 'skill', name: { en: 'Go' } })
    expect(renamed.ok && renamed.entry.key).toBe('go')
  })
})

describe('mergeRegistry() reads a file from a computer on an older version', () => {
  const entry = (id: string, kind: string, key: string, name: unknown, updated_at = '2999-01-01T00:00:00Z') =>
    ({ id, kind, name, key, extra: {}, version: 1, updated_at }) as never

  it('matches on the name, so the old key of C# never lands on C', () => {
    const db = freshDb()
    const c = db.upsertRegistryEntry({ kind: 'skill', name: { en: 'C' } })
    const sharp = db.upsertRegistryEntry({ kind: 'skill', name: { en: 'C#' } })
    if (!c.ok || !sharp.ok) throw new Error('setup')
    const r = db.mergeRegistry([entry('remote-1', 'skill', 'c', { en: 'C#', no: 'C#' })])
    expect(r).toEqual({ added: 0, updated: 1 })
    expect(db.getRegistryEntry(c.entry.id)?.name).toEqual({ en: 'C' })
    expect(db.getRegistryEntry(sharp.entry.id)).toMatchObject({ name: { en: 'C#', no: 'C#' }, key: 'c#' })
  })

  it('stores a new entry under the key of its name, whatever key the file gives', () => {
    const db = freshDb()
    const r = db.mergeRegistry([
      entry('r1', 'skill', 'c', { en: 'C++' }),
      entry('r2', 'role', 'l sningsarkitekt', { no: 'Løsningsarkitekt' }),
      entry('r3', 'skill', '', { uk: 'Керування' }),
    ])
    expect(r).toEqual({ added: 3, updated: 0 })
    expect(db.listRegistry().map((e) => [e.id, e.key])).toEqual([['r2', 'løsningsarkitekt'], ['r1', 'c++'], ['r3', 'керування']])
  })

  it('reads a spare from another computer as the name it carries', () => {
    const db = freshDb()
    const local = db.upsertRegistryEntry({ kind: 'skill', name: { en: 'Go' } })
    if (!local.ok) throw new Error('setup')
    const r = db.mergeRegistry([entry('spare-1', 'skill', 'dup:spare-1', { en: 'Go' }, '2000-01-01T00:00:00Z')])
    expect(r).toEqual({ added: 0, updated: 0 })
    expect(db.getRegistryEntry('spare-1')).toBeNull()
  })

  it.each([
    ['no name', undefined], ['a name that is a list', ['C#']], ['a name that is text', 'C#'], ['a blank name', { en: '  ' }],
  ])('skips an entry with %s, and merges the one after it', (_what, name) => {
    const db = freshDb()
    const r = db.mergeRegistry([entry('bad', 'skill', 'c', name), entry('good', 'skill', 'go', { en: 'Go' })])
    expect(r).toEqual({ added: 1, updated: 0 })
    expect(db.getRegistryEntry('bad')).toBeNull()
  })

  it('skips an entry with no kind', () => {
    const db = freshDb()
    expect(db.mergeRegistry([entry('x', '', 'go', { en: 'Go' }), entry('y', 7 as never, 'go', { en: 'Go' })])).toEqual({ added: 0, updated: 0 })
  })
})
