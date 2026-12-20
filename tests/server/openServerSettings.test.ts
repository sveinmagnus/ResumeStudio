import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import request from 'supertest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { ResumeDb } from '../../server/persistence/db'

/**
 * A server with no accounts and no token is `open`: every request resolves to
 * the owner, because nobody can be told apart. On the desktop build that is the
 * person at the keyboard on loopback. On a server it was whoever found the
 * address — and settings they wrote persisted in `settings.json` and outlived
 * the owner's bootstrap: point the mail relay and `app_base_url` at your own
 * host before the owner arrives, and receive every reset link afterwards.
 */

/** Every reconfigureBackup the settings router issues, with the database it handed over. */
const scheduler = vi.hoisted(() => ({ calls: [] as { dir: string | null; db: unknown }[] }))
vi.mock('../../server/sync/backupRuntime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../server/sync/backupRuntime')>()
  const reconfigureBackup: typeof actual.reconfigureBackup = (dir, _intervalMs, db) => {
    scheduler.calls.push({ dir, db: db?.() })
  }
  return { ...actual, reconfigureBackup }
})

let dataDir = ''
const settingsFile = () => path.join(dataDir, 'settings.json')

beforeAll(() => {
  process.env.RESUME_DB_PATH = ':memory:'
  process.env.RESUME_RATE_LIMIT_MAX = '1000000'
  delete process.env.RESUME_API_TOKEN
  delete process.env.RESUME_API_TOKENS
  delete process.env.RESUME_REQUIRE_ACCOUNTS
  delete process.env.RESUME_DESKTOP
  dataDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rs-openset-')))
  process.env.RESUME_DATA_DIR = dataDir
})

afterEach(() => {
  scheduler.calls.length = 0
  delete process.env.RESUME_DESKTOP
  delete process.env.RESUME_REQUIRE_ACCOUNTS
  vi.unstubAllEnvs()
})

afterAll(() => {
  for (const k of ['RESUME_DB_PATH', 'RESUME_RATE_LIMIT_MAX', 'RESUME_DATA_DIR', 'SMTP_HOST', 'RESUME_APP_BASE_URL']) {
    delete process.env[k]
  }
  try { fs.rmSync(dataDir, { recursive: true, force: true }) } catch { /* ignore */ }
})

async function freshApp(db?: () => ResumeDb) {
  const { createApp } = await import('../../server/app')
  return createApp(db ? { db } : {})
}

describe('an open server (no accounts, no token, not the desktop build)', () => {
  it('refuses a settings write and writes no settings.json', async () => {
    const app = await freshApp()
    const res = await request(app).put('/api/settings')
      .send({ smtp_host: 'smtp.attacker.example', app_base_url: 'https://attacker.example' })
    expect(res.status).toBe(403)
    expect(res.body.error).toMatch(/owner account/)
    expect(fs.existsSync(settingsFile())).toBe(false)
    expect(scheduler.calls).toEqual([])
  }, 60_000)

  it('tells the client nothing is editable', async () => {
    const app = await freshApp()
    const res = await request(app).get('/api/settings').expect(200)
    expect(res.body.managed).toBe(false)
    expect(res.body.editable_keys).toEqual([])
  }, 60_000)

  it('still lets the desktop build write its whole settings surface, open as it is', async () => {
    process.env.RESUME_DESKTOP = '1'
    const app = await freshApp()
    const res = await request(app).put('/api/settings').send({ translate_provider: 'off' })
    expect(res.status).toBe(200)
    expect(res.body.managed).toBe(true)
  }, 60_000)
})

describe('a production server starts in setup mode', () => {
  it('requires accounts by default when NODE_ENV is production', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    const app = await freshApp()
    expect((await request(app).get('/api/auth/status')).body.mode).toBe('setup')
    expect((await request(app).get('/api/resumes')).status).toBe(401)
    expect((await request(app).put('/api/settings').send({ smtp_host: 'x.example' })).status).toBe(401)
  }, 60_000)

  it('RESUME_REQUIRE_ACCOUNTS=0 is the explicit way back to open', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    process.env.RESUME_REQUIRE_ACCOUNTS = '0'
    const app = await freshApp()
    expect((await request(app).get('/api/auth/status')).body.mode).toBe('open')
  }, 60_000)

  it('never applies to the desktop build, which stays open', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    process.env.RESUME_DESKTOP = '1'
    const app = await freshApp()
    expect((await request(app).get('/api/auth/status')).body.mode).toBe('open')
  }, 60_000)

  it('leaves development open', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    const app = await freshApp()
    expect((await request(app).get('/api/auth/status')).body.mode).toBe('open')
  }, 60_000)
})

describe('the sync scheduler a settings save retargets', () => {
  it('is never started by a hosted owner, who cannot choose the folder anyway', async () => {
    process.env.RESUME_API_TOKEN = 'svc-token'
    try {
      const app = await freshApp()
      const res = await request(app).put('/api/settings')
        .set('Authorization', 'Bearer svc-token').send({ smtp_host: 'smtp.example.no' })
      expect(res.status).toBe(200)
      // The owner can write mail settings, so the response must say so.
      expect(res.body.editable_keys).toContain('smtp_host')
      expect(scheduler.calls).toEqual([])
    } finally {
      delete process.env.RESUME_API_TOKEN
    }
  }, 60_000)

  it('on the desktop, reads from the database the app was built over, not the default', async () => {
    process.env.RESUME_DESKTOP = '1'
    const { createResumeDb } = await import('../../server/persistence/db')
    const mine = createResumeDb(':memory:')
    try {
      const app = await freshApp(() => mine)
      await request(app).put('/api/settings').send({ backup_dir: path.join(dataDir, 'sync') }).expect(200)
      expect(scheduler.calls).toHaveLength(1)
      expect(scheduler.calls[0].db).toBe(mine)
    } finally {
      mine.close()
    }
  }, 60_000)
})
