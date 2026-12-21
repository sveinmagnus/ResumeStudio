/**
 * What `createApp` itself answers, ahead of and behind every router: the JSON
 * error handler (never an HTML page, never the underlying message — it could
 * carry a path), the health check that must fail when the database has gone,
 * and the write-activity mark an automatic update waits on.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import request from 'supertest'
import { createApp } from '../../server/app'
import { createResumeDb, type ResumeDb } from '../../server/persistence/db'
import { msSinceWriteActivity } from '../../server/update/activity'

let db: ResumeDb
let broken: Set<string>

/** The real database, except that the named members throw a fault carrying a path. */
function faulty(): ResumeDb {
  return new Proxy(db, {
    get(target, key, receiver) {
      if (typeof key === 'string' && broken.has(key)) {
        throw new Error('SQLITE_BUSY: C:\\secret\\resumes.sqlite is locked')
      }
      return Reflect.get(target, key, receiver) as unknown
    },
  })
}

beforeAll(() => {
  vi.stubEnv('RESUME_API_TOKEN', '')
  db = createResumeDb(':memory:')
  broken = new Set()
})
afterAll(() => {
  db.close()
  vi.unstubAllEnvs()
})

describe('the API error handler', () => {
  it('a malformed body is a JSON 400 that does not echo the parser', async () => {
    const app = createApp({ db: () => db })
    for (const url of ['/api/resumes', '/api/registry']) {
      const res = await request(app).post(url).set('Content-Type', 'application/json').send('{"name":')
      expect(res.status).toBe(400)
      expect(res.type).toBe('application/json')
      expect(res.body).toEqual({ error: 'Invalid request' })
    }
  })

  it('a server fault is a JSON 500 that names nothing, and is logged', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const app = createApp({ db: faulty })
    broken.add('listResumes')
    try {
      const res = await request(app).get('/api/resumes')
      expect(res.status).toBe(500)
      expect(res.body).toEqual({ error: 'Internal server error' })
      expect(res.text).not.toContain('secret')
      expect(log).toHaveBeenCalled()
    } finally {
      broken.clear()
      log.mockRestore()
    }
  })

  it('a client fault is not logged as a server error', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      await request(createApp({ db: () => db })).post('/api/registry').set('Content-Type', 'application/json').send('{').expect(400)
      expect(log).not.toHaveBeenCalled()
    } finally {
      log.mockRestore()
    }
  })
})

describe('the health check', () => {
  it('is up when the database answers, and 503 when it does not', async () => {
    const app = createApp({ db: faulty })
    expect((await request(app).get('/api/health')).body).toEqual({ ok: true })
    broken.add('accounts')
    try {
      const res = await request(app).get('/api/health')
      expect(res.status).toBe(503)
      expect(res.body).toEqual({ ok: false, error: 'Database unavailable' })
    } finally {
      broken.clear()
    }
  })
})

describe('write activity', () => {
  it('a read leaves the instance quiet; a write marks it busy', async () => {
    const app = createApp({ db: () => db })
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(Date.now() + 3_600_000)
      await request(app).get('/api/resumes').expect(200)
      await request(app).head('/api/resumes')
      expect(msSinceWriteActivity()).toBeGreaterThanOrEqual(3_600_000)
      await request(app).post('/api/resumes').send({ name: 'x' }).expect(201)
      expect(msSinceWriteActivity()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})
