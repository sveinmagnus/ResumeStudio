import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import request from 'supertest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { Express } from 'express'
import {
  __resetDiagnosticsForTests, diagnosticsReport, lastProblem, logTail, recordProblem, recordSuccess,
  setDiagnosticsLogFile,
} from '../../server/platform/diagnostics'

/**
 * Settings → Version → "Copy diagnostics": the report a person sends with a
 * bug. The desktop has no console, so before this the last sync failure was in
 * a log file nobody knew about, or nowhere.
 */

const input = {
  version: '9.9.9', build: 'v9.9.9',
  update: { state: 'error', error: null, lastCheckedAt: null },
  resumeCount: 3, authMode: 'open',
}

describe('diagnosticsReport', () => {
  let dir = ''
  beforeEach(() => {
    __resetDiagnosticsForTests()
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-diag-'))
  })

  it('carries the version, the counts and the latest failure per area', () => {
    recordProblem('sync', 'first failure')
    recordProblem('sync', 'write to the sync folder failed: EACCES')
    recordSuccess('sync', 'wrote 3 resume file(s)')
    const text = diagnosticsReport(input)
    expect(text).toContain('9.9.9 (v9.9.9)')
    expect(text).toContain('resumes       : 3')
    expect(text).toContain('write to the sync folder failed: EACCES')
    expect(text).not.toContain('first failure')
    expect(text).toContain('wrote 3 resume file(s)')
    expect(lastProblem('update')).toBeNull()
    expect(text).toMatch(/update error\s*: \(none this session\)/)
  })

  it("prefers the update runtime's own error to a recorded one", () => {
    recordProblem('update', 'recorded')
    expect(diagnosticsReport({ ...input, update: { ...input.update, error: 'checksum mismatch' } }))
      .toMatch(/update error\s*: checksum mismatch/)
  })

  it('quotes the end of the log when this build keeps one, and says so when not', () => {
    expect(diagnosticsReport(input)).toContain('--- no log file in this build ---')
    const log = path.join(dir, 'resume-studio.log')
    fs.writeFileSync(log, Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n'))
    setDiagnosticsLogFile(log)
    const tail = logTail(5)
    expect(tail).toEqual(['line 195', 'line 196', 'line 197', 'line 198', 'line 199'])
    expect(diagnosticsReport(input)).toContain('line 199')
  })

  it('reads only the end of a long log, without blank lines or padding', () => {
    const log = path.join(dir, 'resume-studio.log')
    fs.writeFileSync(log, `${'x'.repeat(100)}\n`.repeat(1_000) + 'before last\n\nlast\n')
    setDiagnosticsLogFile(log)
    expect(logTail(2)).toEqual(['before last', 'last'])
  })

  it('names the sync folder, or says there is none', () => {
    vi.stubEnv('RESUME_BACKUP_DIR', '')
    expect(diagnosticsReport(input)).toMatch(/sync folder\s*: \(not configured\)/)
    vi.stubEnv('RESUME_BACKUP_DIR', dir)
    expect(diagnosticsReport(input)).toContain(`sync folder   : ${dir}`)
    vi.unstubAllEnvs()
  })

  it('says the resume count is unknown rather than printing a null', () => {
    expect(diagnosticsReport({ ...input, resumeCount: null })).toMatch(/resumes\s*: \(unknown\)/)
  })

  it('answers no tail, never a throw, for a log that has gone', () => {
    setDiagnosticsLogFile(path.join(dir, 'missing.log'))
    expect(logTail()).toBeNull()
  })
})

describe('GET /api/diagnostics and /api/health', () => {
  let app: Express
  let ownerCookie = ''
  let memberCookie = ''
  let dataDir = ''

  beforeAll(async () => {
    process.env.RESUME_DB_PATH = ':memory:'
    process.env.RESUME_RATE_LIMIT_MAX = '1000000'
    delete process.env.RESUME_API_TOKEN
    delete process.env.RESUME_API_TOKENS
    delete process.env.RESUME_DESKTOP
    dataDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rs-diag-app-')))
    process.env.RESUME_DATA_DIR = dataDir

    const { createApp } = await import('../../server/app')
    const { getDefaultDb } = await import('../../server/persistence/db')
    const { hashPassword } = await import('../../server/auth/passwords')
    app = createApp()
    const accounts = getDefaultDb().accounts
    const hash = await hashPassword('a-long-enough-password')
    const owner = accounts.createUser({ username: 'eier', displayName: 'Eier', pwHash: hash, role: 'owner' })
    const member = accounts.createUser({ username: 'medlem', displayName: 'Medlem', pwHash: hash, role: 'member' })
    ownerCookie = `rs_session=${encodeURIComponent(accounts.createSession(owner.id))}`
    memberCookie = `rs_session=${encodeURIComponent(accounts.createSession(member.id))}`
  }, 40_000)

  afterAll(() => {
    for (const k of ['RESUME_DB_PATH', 'RESUME_RATE_LIMIT_MAX', 'RESUME_DATA_DIR']) delete process.env[k]
    try { fs.rmSync(dataDir, { recursive: true, force: true }) } catch { /* ignore */ }
  })

  it('gives the owner the plain-text report, never cached', async () => {
    recordProblem('sync', 'merge from the sync folder failed: bad file')
    const res = await request(app).get('/api/diagnostics').set('Cookie', ownerCookie)
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toMatch(/^text\/plain/)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.text).toContain('Resume Studio diagnostics')
    expect(res.text).toContain('merge from the sync folder failed: bad file')
    expect(res.text).toContain(':memory:')
  })

  it('reports the real resume count and the update state', async () => {
    const { getDefaultDb, SYSTEM_VIEWER } = await import('../../server/persistence/db')
    const count = getDefaultDb().listResumes(SYSTEM_VIEWER).length
    const res = await request(app).get('/api/diagnostics').set('Cookie', ownerCookie)
    expect(res.text).toMatch(new RegExp(`^resumes\\s*: ${count}$`, 'm'))
    expect(res.text).toMatch(/^update state\s*: idle$/m)
  })

  it('refuses a member — it names folders and quotes the log', async () => {
    expect((await request(app).get('/api/diagnostics').set('Cookie', memberCookie)).status).toBe(403)
  })

  it('refuses an anonymous caller', async () => {
    expect((await request(app).get('/api/diagnostics')).status).toBe(401)
  })

  it('health answers ok while the database does', async () => {
    const res = await request(app).get('/api/health')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ ok: true })
  })
})
