import { describe, it, expect } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { DatabaseSync } from 'node:sqlite'
import { createResumeDb, SYSTEM_VIEWER as V, type ResumeBackupEntry } from '../../../server/persistence/db'
import { clampInboundStamp, nextSavedAt, MAX_FUTURE_SKEW_MS, TOMBSTONE_TTL_MS } from '../../../server/persistence/stamps'
import { reconcileSources, parseTombstones, RESUME_FILE_SCHEMA } from '../../../server/sync/backupFiles'

const ID = '11111111-1111-4111-8111-111111111111'
const HOUR = 60 * 60 * 1000

const entry = (over: Partial<ResumeBackupEntry> = {}): ResumeBackupEntry => ({
  id: ID, name: 'CV', primary_locale: 'en', secondary_locale: null,
  saved_at: '2026-01-01T00:00:00.000Z', created_at: '2026-01-01T00:00:00.000Z',
  data: { marker: 'incoming' }, ...over,
})

describe('nextSavedAt', () => {
  it('is now when the previous stamp is in the past', () => {
    const now = Date.parse('2026-06-01T12:00:00.000Z')
    expect(nextSavedAt('2026-06-01T11:00:00.000Z', now)).toBe('2026-06-01T12:00:00.000Z')
  })

  it('never lands at or before a previous stamp from a clock that ran fast', () => {
    const now = Date.parse('2026-06-01T12:00:00.000Z')
    expect(nextSavedAt('2026-06-01T12:10:00.000Z', now)).toBe('2026-06-01T12:10:00.001Z')
    expect(nextSavedAt('2026-06-01T12:00:00.000Z', now)).toBe('2026-06-01T12:00:00.001Z')
  })

  it('ignores a previous stamp that is not a date', () => {
    expect(nextSavedAt('yesterday-ish', 0)).toBe(new Date(0).toISOString())
    expect(nextSavedAt(null, 0)).toBe(new Date(0).toISOString())
  })
})

describe('clampInboundStamp', () => {
  const now = Date.parse('2026-06-01T12:00:00.000Z')
  it('re-serialises to the one canonical form', () => {
    expect(clampInboundStamp('2026-06-01T10:00:00Z', now)).toBe('2026-06-01T10:00:00.000Z')
  })
  it('takes a stamp within the skew allowance as written', () => {
    expect(clampInboundStamp('2026-06-01T12:10:00.000Z', now)).toBe('2026-06-01T12:10:00.000Z')
  })
  it('clamps an absurd future stamp to the allowance', () => {
    expect(MAX_FUTURE_SKEW_MS).toBe(HOUR)
    expect(clampInboundStamp('2027-01-01T00:00:00.000Z', now)).toBe('2026-06-01T13:00:00.000Z')
  })
  it('rejects what is not a date', () => {
    for (const v of ['', 'soon', 42, null, undefined, {}]) expect(clampInboundStamp(v, now)).toBeNull()
  })
})

describe('TOMBSTONE_TTL_MS', () => {
  it('remembers a deletion for a year, so a machine offline that long does not bring the resume back', () => {
    expect(TOMBSTONE_TTL_MS).toBe(365 * 24 * HOUR)
  })
})

describe('saveResume stamps monotonically', () => {
  it('a save over a row stamped by a fast clock still outranks that row', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-stamp-'))
    const file = path.join(dir, 'resume.db')
    const db = createResumeDb(file)
    db.restoreResumes(V, [entry()])
    // Beyond even the skew allowance: a row stored before inbound stamps were clamped.
    const future = new Date(Date.now() + 10 * HOUR).toISOString()
    const raw = new DatabaseSync(file)
    raw.prepare('UPDATE resumes SET saved_at = ? WHERE id = ?').run(future, ID)
    raw.close()

    const before = db.getResume(V, ID)!
    expect(before.meta.saved_at).toBe(future)
    const res = db.saveResume(V, ID, { marker: 'local' }, undefined, before.meta.version)
    expect(res.status).toBe('saved')
    if (res.status !== 'saved') return
    expect(Date.parse(res.saved_at)).toBe(Date.parse(future) + 1)
    db.close()
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* Windows holds the handle */ }
  })
})

describe('restoreResumes normalises inbound stamps', () => {
  it('an edit here over a copy from a faster clock outranks that copy', () => {
    // The review's case: the other machine runs ten minutes ahead.
    const db = createResumeDb(':memory:')
    const ahead = new Date(Date.now() + 10 * 60 * 1000).toISOString()
    db.restoreResumes(V, [entry({ saved_at: ahead })])
    const stored = db.getResume(V, ID)!
    expect(stored.meta.saved_at).toBe(ahead)

    const saved = db.saveResume(V, ID, { marker: 'local' }, undefined, stored.meta.version)
    expect(saved.status === 'saved' && saved.saved_at > ahead).toBe(true)
    // The copy the edit was derived from no longer wins when it comes round again.
    const again = db.restoreResumes(V, [entry({ saved_at: ahead })])
    expect(again.updated).toBe(0)
    expect(db.getResume(V, ID)!.data).toMatchObject({ marker: 'local' })
  })

  it('clamps an absurd future stamp so it cannot outrank honest edits for years', () => {
    const db = createResumeDb(':memory:')
    db.restoreResumes(V, [entry({ saved_at: '2999-01-01T00:00:00.000Z' })])
    const stored = Date.parse(db.getResume(V, ID)!.meta.saved_at)
    expect(stored).toBeLessThanOrEqual(Date.now() + MAX_FUTURE_SKEW_MS)
  })

  it('skips an entry whose stamp is not a date', () => {
    const db = createResumeDb(':memory:')
    const summary = db.restoreResumes(V, [entry({ saved_at: 'not a date' })])
    expect(summary).toMatchObject({ inserted: 0, skipped: 1 })
    expect(db.getResume(V, ID)).toBeNull()
  })

  it('compares as instants, not strings', () => {
    const db = createResumeDb(':memory:')
    db.restoreResumes(V, [entry({ saved_at: '2026-01-01T10:00:00.500Z', data: { marker: 'a' } })])
    // Lexically '…10:00:00Z' > '…10:00:00.500Z', but it is the OLDER instant.
    const summary = db.restoreResumes(V, [entry({ saved_at: '2026-01-01T10:00:00Z', data: { marker: 'b' } })])
    expect(summary.updated).toBe(0)
    expect(db.getResume(V, ID)!.data).toMatchObject({ marker: 'a' })
  })
})

describe('sync-folder parsing normalises stamps', () => {
  const file = (saved_at: string, marker: string) => ({
    name: `${marker}.json`,
    json: { $schema: RESUME_FILE_SCHEMA, format_version: 1, resume: entry({ saved_at, data: { marker } }), registry: [] },
  })

  it('picks the newer instant across spellings and drops an undated copy', () => {
    const out = reconcileSources([
      file('2026-01-01T10:00:00.500Z', 'newer'),
      file('2026-01-01T10:00:00Z', 'older'),
      file('garbage', 'undated'),
    ])
    expect(out.resumes).toHaveLength(1)
    expect(out.resumes[0].data).toEqual({ marker: 'newer' })
  })

  it('clamps a future tombstone and drops an undated one', () => {
    const now = Date.parse('2026-06-01T12:00:00.000Z')
    expect(parseTombstones([
      { id: 'a', deleted_at: '2030-01-01T00:00:00Z' },
      { id: 'b', deleted_at: 'whenever' },
    ], now)).toEqual([{ id: 'a', deleted_at: '2026-06-01T13:00:00.000Z' }])
  })
})
