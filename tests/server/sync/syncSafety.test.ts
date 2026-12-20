/**
 * D7 and D10: the sync folder must never lose work to the machine's own write
 * pass, and an erasure must survive a folder that was unreachable when it
 * happened.
 *
 *  - D7: the write pass rewrites only files whose content timestamp differs,
 *    never overwrites or removes a file holding something newer than the DB or
 *    a file it could not read, and one unreadable file no longer holds back
 *    every other machine's edits.
 *  - D10: deletions are kept in SQLite, so a stale file the folder brings back
 *    is not merged in, and the next write pass publishes the deletion.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { BackupWatcher, pullFromFolder } from '../../../server/sync/backupWatcher'
import { BackupScheduler } from '../../../server/sync/backupScheduler'
import {
  TOMBSTONE_FILENAME, buildResumeFile, resumeFileName, scanBackupDir, writeJsonAtomic, writeResumeFiles,
} from '../../../server/sync/backupFiles'
import { createResumeDb, SYSTEM_VIEWER as V, type ResumeBackupEntry, type ResumeDb } from '../../../server/persistence/db'

const entry = (over: Partial<ResumeBackupEntry> = {}): ResumeBackupEntry => ({
  id: 'r1', name: 'CV', primary_locale: 'en', secondary_locale: null,
  saved_at: '2026-01-01T00:00:00.000Z', created_at: '2026-01-01T00:00:00.000Z',
  data: { resume: { full_name: 'Ada' } }, ...over,
})

const OLD = new Date('2020-01-01T00:00:00Z')
let dir: string
let db: ResumeDb

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-safe-'))
  db = createResumeDb(':memory:')
})
afterEach(() => {
  vi.useRealTimers()
  try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
})

/** Another machine's file, with an old mtime so any rewrite by us is visible. */
function put(e: ResumeBackupEntry, name = resumeFileName(e.id, e.name)): string {
  writeJsonAtomic(dir, name, buildResumeFile(e, []))
  fs.utimesSync(path.join(dir, name), OLD, OLD)
  return name
}
const mtime = (name: string) => fs.statSync(path.join(dir, name)).mtimeMs
const savedAtIn = (name: string) =>
  (JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) as { resume: { saved_at: string } }).resume.saved_at

describe('D7 — the write pass', () => {
  it('leaves a file alone when it already says what the DB says', () => {
    db.restoreResumes(V, [entry()])
    const name = put(entry())
    const result = writeResumeFiles(dir, db.dumpResumes(V), [])
    expect(result).toMatchObject({ written: 0, unchanged: 1, deferred: 0 })
    expect(mtime(name)).toBe(OLD.getTime())
  })

  it('never overwrites a file holding a NEWER copy, and never removes one', () => {
    db.restoreResumes(V, [entry()])
    // Another machine renamed and edited it; the watcher has not merged yet.
    const newer = put(entry({ name: 'Renamed', saved_at: '2026-02-01T00:00:00.000Z' }))
    const result = writeResumeFiles(dir, db.dumpResumes(V), [])
    expect(result).toMatchObject({ written: 0, deferred: 1 })
    expect(fs.existsSync(path.join(dir, newer))).toBe(true)
    expect(savedAtIn(newer)).toBe('2026-02-01T00:00:00.000Z')
    expect(fs.existsSync(path.join(dir, resumeFileName('r1', 'CV')))).toBe(false)
  })

  it('never overwrites a file it could not read', () => {
    db.restoreResumes(V, [entry()])
    const name = resumeFileName('r1', 'CV')
    fs.writeFileSync(path.join(dir, name), '{"half": ')
    expect(writeResumeFiles(dir, db.dumpResumes(V), []).deferred).toBe(1)
    expect(fs.readFileSync(path.join(dir, name), 'utf8')).toBe('{"half": ')
  })

  it('the scheduler keeps retrying a held-back resume until it can write', () => {
    vi.useFakeTimers()
    db.restoreResumes(V, [entry()])
    const name = resumeFileName('r1', 'CV')
    fs.writeFileSync(path.join(dir, name), '{"half": ')
    const s = new BackupScheduler({ db, dir, intervalMs: 1000, log: () => {} })
    s.start()
    expect(fs.readFileSync(path.join(dir, name), 'utf8')).toBe('{"half": ')
    // The sync client finishes the download: it was the same copy after all.
    fs.unlinkSync(path.join(dir, name))
    vi.advanceTimersByTime(1001)
    expect(savedAtIn(name)).toBe('2026-01-01T00:00:00.000Z')
    s.stop()
  })
})

describe('D7 — the watcher', () => {
  it('merges the files that read even while another will not', () => {
    vi.useFakeTimers()
    const w = new BackupWatcher({ db, dir, intervalMs: 1000, log: () => {} })
    w.start()
    put(entry({ id: 'r2', name: 'Other' }))
    fs.writeFileSync(path.join(dir, 'broken__r3.json'), '{')
    vi.advanceTimersByTime(1001)
    expect(db.getResume(V, 'r2')).not.toBeNull()
    w.stop()
  })

  it('erases nothing while a file will not read (it may be the revival)', () => {
    db.restoreResumes(V, [entry()])
    const scan = scanBackupDir(dir)
    scan.tombstones.push({ id: 'r1', deleted_at: '2026-06-01T00:00:00.000Z' })
    scan.unreadable.push('cv__r1.json')
    expect(pullFromFolder(db, scan).deleted).toBe(0)
    expect(db.getResume(V, 'r1')).not.toBeNull()
  })
})

describe('D10 — deletions are kept in the DB', () => {
  it('a delete records a tombstone (id and time only)', () => {
    db.restoreResumes(V, [entry()])
    expect(db.deleteResume(V, 'r1')).toBe(true)
    const [t] = db.listTombstones()
    expect(Object.keys(t).sort()).toEqual(['deleted_at', 'id'])
    expect(t.id).toBe('r1')
  })

  it('a folder that was offline at delete time cannot bring the resume back', () => {
    db.restoreResumes(V, [entry()])
    // Deleted while the folder was unreachable: no tombstone reached it.
    db.deleteResume(V, 'r1')
    // The folder returns, still holding the old file.
    const stale = put(entry())
    expect(pullFromFolder(db, scanBackupDir(dir)).inserted).toBe(0)
    expect(db.getResume(V, 'r1')).toBeNull()

    // The next write pass publishes the deletion and removes the stale file.
    const result = writeResumeFiles(dir, db.dumpResumes(V), [], db.listTombstones())
    expect(result.removed).toContain(stale)
    expect(scanBackupDir(dir).tombstones.map((t) => t.id)).toEqual(['r1'])
  })

  it('a copy saved AFTER the deletion is a revival and comes back', () => {
    db.restoreResumes(V, [entry()])
    db.deleteResume(V, 'r1', { deletedAt: '2026-01-02T00:00:00.000Z' })
    put(entry({ saved_at: '2026-01-03T00:00:00.000Z' }))
    expect(pullFromFolder(db, scanBackupDir(dir)).inserted).toBe(1)
    expect(db.listTombstones()).toEqual([])
  })

  it('a manual import is a decision to have the resume, tombstone or not', () => {
    db.restoreResumes(V, [entry()])
    db.deleteResume(V, 'r1')
    expect(db.restoreResumes(V, [entry()]).inserted).toBe(1)
  })

  it('a deletion learned from the folder is remembered when its file goes', () => {
    writeJsonAtomic(dir, TOMBSTONE_FILENAME, {
      $schema: 'resumestudio-tombstones/v1', format_version: 1, tombstones: [{ id: 'r9', deleted_at: '2026-03-01T00:00:00.000Z' }],
    })
    pullFromFolder(db, scanBackupDir(dir))
    fs.unlinkSync(path.join(dir, TOMBSTONE_FILENAME))
    put(entry({ id: 'r9', name: 'Gone', saved_at: '2026-02-01T00:00:00.000Z' }))
    expect(pullFromFolder(db, scanBackupDir(dir)).inserted).toBe(0)
  })
})
