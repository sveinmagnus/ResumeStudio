/**
 * Snapshot retention (D6): History used to be "the last 50 saves", and with
 * auto-save after every pause that was about ten minutes of typing — gone
 * exactly when a sync or merge had just gone wrong. Saves now coalesce per
 * author per window, and states something replaced wholesale are kept under a
 * cap of their own.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  createResumeDb, MAX_REPLACED_SNAPSHOTS, MAX_SNAPSHOTS, SNAPSHOT_COALESCE_MS, SYSTEM_VIEWER as V,
  type ResumeBackupEntry,
} from '../../../server/persistence/db'

const MIN = 60 * 1000
const T0 = new Date('2026-03-01T09:00:00.000Z')

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: T0 }) })
afterEach(() => { vi.useRealTimers() })
const later = (ms: number) => vi.setSystemTime(Date.now() + ms)

function setup() {
  const db = createResumeDb(':memory:')
  const { id } = db.createResume(V, { name: 'CV' })
  const data = (n: number) => ({ n })
  const snapshotData = () => db.listSnapshots(V, id).map((s) => db.getSnapshot(V, id, s.id))
  return { db, id, data, snapshotData }
}

describe('coalescing', () => {
  it('folds an author\'s saves within the window into one snapshot holding the latest', () => {
    const { db, id, data, snapshotData } = setup()
    for (let i = 1; i <= 12; i++) {
      db.saveResume(V, id, data(i), undefined, undefined, 'kari')
      later(30 * 1000)
    }
    expect(snapshotData()).toEqual([data(12)])
  })

  it('opens a new snapshot once the window since its FIRST save has passed', () => {
    const { db, id, data, snapshotData } = setup()
    // Steady typing every minute for 25 minutes: the window never goes idle,
    // yet History still gets a restore point per window.
    for (let i = 0; i <= 25; i++) {
      db.saveResume(V, id, data(i))
      later(MIN)
    }
    expect(SNAPSHOT_COALESCE_MS).toBe(10 * MIN)
    expect(snapshotData()).toEqual([data(25), data(20), data(10)])
  })

  it('keeps different authors and agent saves apart', () => {
    const { db, id, data } = setup()
    db.saveResume(V, id, data(1), undefined, undefined, 'kari')
    db.saveResume(V, id, data(2), undefined, undefined, 'ola')
    db.saveResume(V, id, data(3), undefined, undefined, 'ola', { source: 'agent' })
    expect(db.listSnapshots(V, id).map((s) => [s.saved_by, s.source])).toEqual([
      ['ola', 'agent'], ['ola', 'human'], ['kari', 'human'],
    ])
  })

  it(`a day of editing fits in History (the old cap held ~${MAX_SNAPSHOTS} saves)`, () => {
    const { db, id, data } = setup()
    // Eight hours of a save every 20 seconds: 1,440 saves.
    for (let i = 0; i < 8 * 60 * 3; i++) {
      db.saveResume(V, id, data(i))
      later(20 * 1000)
    }
    const snaps = db.listSnapshots(V, id)
    expect(snaps.length).toBeLessThanOrEqual(MAX_SNAPSHOTS)
    // The oldest restore point still reaches back to the first window.
    expect(Date.parse(snaps[snaps.length - 1].saved_at) - T0.getTime()).toBeLessThanOrEqual(SNAPSHOT_COALESCE_MS)
  })
})

describe('states that something replaced are kept', () => {
  it('a conflict keeps the other writer\'s state; what resolves it starts a new snapshot', () => {
    const { db, id, data } = setup()
    db.saveResume(V, id, data(1))
    const theirs = db.saveResume(V, id, data(2))
    expect(theirs.status).toBe('saved')
    // A stale tab hits 409, then "keep mine" force-writes over it.
    expect(db.saveResume(V, id, data(99), undefined, 1).status).toBe('conflict')
    db.saveResume(V, id, data(3))
    const snaps = db.listSnapshots(V, id)
    expect(snaps.map((s) => db.getSnapshot(V, id, s.id))).toEqual([data(3), data(2)])
    expect(snaps[1].kept).toBe(true)
    expect('kept' in snaps[0]).toBe(false)
  })

  it('a sync merge keeps the state it replaces and seals the one it brings', () => {
    const { db, id, data, snapshotData } = setup()
    db.saveResume(V, id, data(1))
    later(MIN)
    const incoming: ResumeBackupEntry = {
      id, name: 'CV', primary_locale: 'en', secondary_locale: null,
      saved_at: new Date().toISOString(), created_at: T0.toISOString(), data: data(50),
    }
    later(MIN)
    expect(db.restoreResumes(V, [incoming]).updated).toBe(1)
    // The next local edit, within the window, must not overwrite the merged state.
    later(MIN)
    db.saveResume(V, id, data(51))
    expect(snapshotData()).toEqual([data(51), data(50), data(1)])
    expect(db.listSnapshots(V, id)[2].kept).toBe(true)
  })

  it('keepCurrentState (History restore) keeps the state about to be replaced', () => {
    const { db, id, data, snapshotData } = setup()
    db.saveResume(V, id, data(1))
    expect(db.keepCurrentState(V, id)).toBe(true)
    db.saveResume(V, id, data(0))
    expect(snapshotData()).toEqual([data(0), data(1)])
    expect(db.keepCurrentState(V, 'no-such-id')).toBe(false)
  })

  it('ordinary edits never evict a kept state; kept states have their own cap', () => {
    const { db, id, data } = setup()
    db.saveResume(V, id, data(-1))
    db.keepCurrentState(V, id)
    for (let i = 0; i < MAX_SNAPSHOTS + 5; i++) {
      later(SNAPSHOT_COALESCE_MS + 1000)
      db.saveResume(V, id, data(i))
    }
    const snaps = db.listSnapshots(V, id)
    expect(snaps.filter((s) => !s.kept)).toHaveLength(MAX_SNAPSHOTS)
    expect(snaps.filter((s) => s.kept).map((s) => db.getSnapshot(V, id, s.id))).toEqual([data(-1)])

    for (let i = 0; i < MAX_REPLACED_SNAPSHOTS + 3; i++) {
      later(MIN)
      db.saveResume(V, id, data(1000 + i))
      db.keepCurrentState(V, id)
    }
    expect(db.listSnapshots(V, id).filter((s) => s.kept)).toHaveLength(MAX_REPLACED_SNAPSHOTS)
  })
})
