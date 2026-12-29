/**
 * When the sync folder is written, and when it is left alone.
 *
 * `backupWatcher.test.ts` and `syncSafety.test.ts` pin what a write pass puts in
 * the folder. This pins the scheduler around it: an idle app touches nothing, a
 * failed or held-back pass is tried again, a shutdown writes whatever the gate
 * thinks, and no failure reaches the editor.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { BackupScheduler, storeSignature } from '../../../server/sync/backupScheduler'
import { buildResumeFile, resumeFileName, scanBackupDir, writeJsonAtomic } from '../../../server/sync/backupFiles'
import { __resetDiagnosticsForTests, diagnosticsReport, lastProblem } from '../../../server/platform/diagnostics'
import { createResumeDb, SYSTEM_VIEWER as V, type ResumeBackupEntry, type ResumeDb } from '../../../server/persistence/db'
import type { RegistryEntry } from '../../../server/persistence/registryDb'

const INTERVAL = 10_000
const FILE = resumeFileName('r1', 'CV')
const entry = (over: Partial<ResumeBackupEntry> = {}): ResumeBackupEntry => ({
  id: 'r1', name: 'CV', primary_locale: 'en', secondary_locale: null,
  saved_at: '2026-01-01T00:00:00.000Z', created_at: '2026-01-01T00:00:00.000Z',
  data: { resume: { full_name: 'Ada' } }, ...over,
})

let base: string
let dir: string
let db: ResumeDb
let logs: string[]
let started: BackupScheduler[]

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-06-01T00:00:00.000Z') })
  __resetDiagnosticsForTests()
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-sched-'))
  dir = path.join(base, 'sync')
  db = createResumeDb(':memory:')
  db.restoreResumes(V, [entry()])
  logs = []
  started = []
})
afterEach(() => {
  for (const s of started) s.stop()
  vi.useRealTimers()
  vi.restoreAllMocks()
  db.close()
  __resetDiagnosticsForTests()
  try { fs.rmSync(base, { recursive: true, force: true }) } catch { /* ignore */ }
})

function make(over: Partial<ConstructorParameters<typeof BackupScheduler>[0]> = {}): BackupScheduler {
  const s = new BackupScheduler({ db, dir, intervalMs: INTERVAL, log: (m) => logs.push(m), ...over })
  started.push(s)
  return s
}
const tick = () => vi.advanceTimersByTime(INTERVAL)
const file = (name = FILE) => path.join(dir, name)
const put = (e: ResumeBackupEntry) => writeJsonAtomic(dir, resumeFileName(e.id, e.name), buildResumeFile(e, []))
const syncOk = () => diagnosticsReport({
  version: '0', build: 'test', update: { state: 'idle', error: null, lastCheckedAt: null }, resumeCount: 1, authMode: 'open',
}).split('\n').find((l) => l.startsWith('sync ok'))

describe('storeSignature', () => {
  const reg = (id: string, updated_at: string) => ({ id, updated_at }) as RegistryEntry
  const tomb = (id: string, deleted_at = '2026-01-01T00:00:00.000Z') => ({ id, deleted_at })

  it('is the same whatever order the rows arrive in', () => {
    const a = storeSignature([entry()], [reg('x', '1'), reg('y', '2')], [tomb('p'), tomb('q')])
    expect(storeSignature([entry()], [reg('y', '2'), reg('x', '1')], [tomb('q'), tomb('p')])).toBe(a)
  })

  it('moves when a registry row or a deletion does, and not for an empty deletion list', () => {
    const sig = storeSignature([entry()], [reg('x', '1')])
    expect(storeSignature([entry()], [reg('x', '1')], [])).toBe(sig)
    const others = [
      storeSignature([entry()], [reg('x', '2')]),
      storeSignature([entry()], [reg('x', '1')], [tomb('p')]),
      storeSignature([entry()], [reg('x', '1')], [tomb('p', '2026-02-02T00:00:00.000Z')]),
    ]
    expect(new Set([sig, ...others]).size).toBe(4)
  })
})

describe('the write gate', () => {
  it('leaves the folder alone while nothing here changes', () => {
    make().start()
    expect(fs.existsSync(file())).toBe(true)
    // Any later pass would put the file back.
    fs.unlinkSync(file())
    tick()
    tick()
    expect(fs.existsSync(file())).toBe(false)
  })

  it('publishes a deletion, which changes no resume that is left', () => {
    db.restoreResumes(V, [entry({ id: 'r2', name: 'Kept' })])
    make().start()
    // Known only through a tombstone: the folder was unreachable at delete time.
    db.recordTombstones([{ id: 'elsewhere', deleted_at: '2026-05-01T00:00:00.000Z' }])
    tick()
    expect(scanBackupDir(dir).tombstones.map((t) => t.id)).toEqual(['elsewhere'])
  })

  it('says nothing when the folder already holds everything', () => {
    make().start()
    expect(logs).toHaveLength(1)
    // The next launch, over the folder the last one left.
    make().start()
    expect(logs).toHaveLength(1)
  })

  it('reports how much it wrote, and only what happened', () => {
    make().start()
    expect(logs[0]).toContain('wrote 1 resume file(s)')
    expect(logs[0]).toContain(dir)
    expect(logs[0]).not.toMatch(/removed|held back/)
    expect(logs[0].endsWith(dir)).toBe(true)
    expect(syncOk()).toContain('wrote 1 resume file(s)')
  })

  it('reports a pass that only removed a file left under an old name', () => {
    make().start()
    put(entry({ name: 'Old name' }))
    make().start()
    expect(fs.existsSync(file(resumeFileName('r1', 'Old name')))).toBe(false)
    expect(logs[1]).toContain('removed 1 superseded file(s)')
    expect(logs[1]).not.toContain('held back')
  })

  it('reports a resume held back for a newer copy, and tries again on every tick', () => {
    put(entry({ saved_at: '2026-03-01T00:00:00.000Z' }))
    make().start()
    expect(logs[0]).toContain('1 held back')
    expect(logs[0]).not.toContain('removed')
    tick()
    expect(logs).toHaveLength(2)
    expect(scanBackupDir(dir).resumes[0].saved_at).toBe('2026-03-01T00:00:00.000Z')
  })

  it('still publishes edits after a sort chosen over one from a faster clock', () => {
    // The choice was stamped before the folder's, so the pass read the folder as
    // newer and held back every later edit of that resume.
    const ahead = entry({ section_sort: { modes: { courses: 'end' }, at: '2026-06-01T00:05:00.000Z' } })
    put(ahead)
    db.restoreResumes(V, [ahead])
    make().start()
    db.setSectionSort(V, 'r1', 'courses', 'alpha')
    db.saveResume(V, 'r1', { resume: { full_name: 'Ada Lovelace' } })
    tick()
    const [published] = scanBackupDir(dir).resumes
    expect(published.data).toEqual({ resume: { full_name: 'Ada Lovelace' } })
    expect(published.section_sort?.modes).toEqual({ courses: 'alpha' })
  })
})

describe('a folder that cannot be written', () => {
  // A file where the folder should be: every pass fails until it goes away.
  const block = () => fs.writeFileSync(dir, 'in the way')

  it('is reported, never thrown, and retried until it works', () => {
    block()
    expect(() => make().start()).not.toThrow()
    expect(logs[0]).toContain('write failed')
    expect(lastProblem('sync')?.message).toContain('write to the sync folder failed: ')
    fs.unlinkSync(dir)
    tick()
    expect(fs.existsSync(file())).toBe(true)
  })

  it('does not stop a shutdown', () => {
    block()
    expect(() => make().flush()).not.toThrow()
    expect(logs[0]).toContain('final flush failed')
    expect(lastProblem('sync')?.message).toContain('final write to the sync folder failed: ')
  })
})

describe('flush', () => {
  it('writes even when nothing changed since the last pass', () => {
    const s = make()
    s.start()
    fs.unlinkSync(file())
    s.flush()
    expect(fs.existsSync(file())).toBe(true)
    expect(logs[1]).toContain('1 resume file(s)')
    expect(logs[1]).toContain(dir)
  })

  it('never writes over a newer copy, not even on the way out', () => {
    put(entry({ saved_at: '2026-03-01T00:00:00.000Z' }))
    make().flush()
    expect(scanBackupDir(dir).resumes[0].saved_at).toBe('2026-03-01T00:00:00.000Z')
  })
})

describe('starting and stopping', () => {
  it('starting twice keeps one timer, and stop() ends it', () => {
    const s = make()
    s.start()
    s.start()
    expect(vi.getTimerCount()).toBe(1)
    s.stop()
    expect(vi.getTimerCount()).toBe(0)
    expect(() => s.stop()).not.toThrow()
  })

  it('writes nothing after stop(), and publishes what it missed when started again', () => {
    const s = make()
    s.start()
    s.stop()
    db.restoreResumes(V, [entry({ id: 'r2', name: 'Later' })])
    tick()
    expect(fs.existsSync(file(resumeFileName('r2', 'Later')))).toBe(false)
    s.start()
    expect(fs.existsSync(file(resumeFileName('r2', 'Later')))).toBe(true)
  })

  it('runs every minute and logs to the console unless told otherwise', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    make({ intervalMs: undefined, log: undefined }).start()
    expect(log).toHaveBeenCalledTimes(1)
    db.restoreResumes(V, [entry({ id: 'r2', name: 'Later' })])
    vi.advanceTimersByTime(59_999)
    expect(log).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(log).toHaveBeenCalledTimes(2)
    expect(String(log.mock.calls[1][0])).toContain('wrote 1 resume file(s)')
  })
})
