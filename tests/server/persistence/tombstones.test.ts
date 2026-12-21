/**
 * Deletion tombstones as the database keeps them. They are how a deletion
 * travels to another machine (§14), so what is let in from a sync folder
 * decides whether a resume can be deleted on a machine that never saw the
 * deletion happen: a tombstone from an unreadable, expired or id-less row must
 * never land, a later one must win, and a far-future stamp must not outlive
 * every resume saved after it.
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { createResumeDb, SYSTEM_VIEWER as V } from '../../../server/persistence/db'
import { MAX_FUTURE_SKEW_MS, TOMBSTONE_TTL_MS } from '../../../server/persistence/stamps'
import type { ResumeTombstone } from '../../../server/persistence/db'

afterEach(() => { vi.useRealTimers() })

const iso = (ms: number) => new Date(ms).toISOString()

describe('recording tombstones from outside', () => {
  it('keeps a well-formed one, and skips every row it cannot trust', () => {
    const db = createResumeDb(':memory:')
    const now = Date.now()
    db.recordTombstones([
      { id: 'kept', deleted_at: iso(now - 1000) },
      { id: '', deleted_at: iso(now) },
      { id: 42, deleted_at: iso(now) } as unknown as ResumeTombstone,
      { id: 'no-stamp', deleted_at: '' },
      { id: 'bad-stamp', deleted_at: 'yesterday-ish' },
      { id: 'expired', deleted_at: iso(now - TOMBSTONE_TTL_MS - 60_000) },
    ])
    expect(db.listTombstones()).toEqual([{ id: 'kept', deleted_at: iso(now - 1000) }])
    db.close()
  })

  it('a later deletion wins, an earlier one never rewinds it', () => {
    const db = createResumeDb(':memory:')
    const now = Date.now()
    db.recordTombstones([{ id: 'r', deleted_at: iso(now - 5000) }])
    db.recordTombstones([{ id: 'r', deleted_at: iso(now - 1000) }])
    db.recordTombstones([{ id: 'r', deleted_at: iso(now - 9000) }])
    expect(db.listTombstones()).toEqual([{ id: 'r', deleted_at: iso(now - 1000) }])
    db.close()
  })

  it('pulls a far-future stamp back to the skew allowance', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const now = Date.parse('2026-06-01T00:00:00Z')
    vi.setSystemTime(now)
    const db = createResumeDb(':memory:')
    db.recordTombstones([{ id: 'r', deleted_at: '2099-01-01T00:00:00Z' }])
    expect(db.listTombstones()).toEqual([{ id: 'r', deleted_at: iso(now + MAX_FUTURE_SKEW_MS) }])
    db.close()
  })
})

describe('listing tombstones', () => {
  it('drops the ones a year old as it lists, and keeps the rest in id order', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const start = Date.parse('2026-01-01T00:00:00Z')
    vi.setSystemTime(start)
    const db = createResumeDb(':memory:')
    db.recordTombstones([
      { id: 'b-old', deleted_at: iso(start - 1000) },
      { id: 'a-new', deleted_at: iso(start + 10 * 86_400_000) },
    ])
    vi.setSystemTime(start + TOMBSTONE_TTL_MS)
    expect(db.listTombstones().map((t) => t.id)).toEqual(['a-new'])
    db.close()
  })
})

describe('a deletion here', () => {
  it('leaves a tombstone at the given time, and only when a row went', () => {
    const db = createResumeDb(':memory:')
    const r = db.createResume(V, { name: 'x' })
    const at = iso(Date.now() - 60_000)
    expect(db.deleteResume(V, r.id, { deletedAt: at })).toBe(true)
    expect(db.listTombstones()).toEqual([{ id: r.id, deleted_at: at }])
    expect(db.deleteResume(V, r.id)).toBe(false)
    expect(db.deleteResume(V, 'never-existed')).toBe(false)
    expect(db.listTombstones()).toHaveLength(1)
    db.close()
  })

  it('stamps now when no time is given, or the given one cannot be read', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const now = Date.parse('2026-06-01T12:00:00Z')
    vi.setSystemTime(now)
    const db = createResumeDb(':memory:')
    const a = db.createResume(V, { name: 'a' })
    const b = db.createResume(V, { name: 'b' })
    db.deleteResume(V, a.id)
    db.deleteResume(V, b.id, { deletedAt: 'garbage' })
    expect(db.listTombstones().map((t) => t.deleted_at)).toEqual([iso(now), iso(now)])
    db.close()
  })
})
