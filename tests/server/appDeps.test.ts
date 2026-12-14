import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import { createApp } from '../../server/app'
import { createResumeDb, getDefaultDb, closeDefaultDb, SYSTEM_VIEWER, type ResumeDb } from '../../server/persistence/db'

/**
 * `createApp({ db })` serves from the database it is given, and nothing in a
 * router reaches past it to the process-wide default — which is what let the
 * routers stop being bound to a module singleton.
 */
let mine: ResumeDb

beforeAll(() => {
  process.env.RESUME_DB_PATH = ':memory:'
  delete process.env.RESUME_API_TOKEN
  mine = createResumeDb(':memory:')
  mine.createResume(SYSTEM_VIEWER, { name: 'Only in the injected database' })
  getDefaultDb().createResume(SYSTEM_VIEWER, { name: 'Only in the default database' })
})

afterAll(() => {
  mine.close()
  closeDefaultDb()
  delete process.env.RESUME_DB_PATH
})

describe('createApp({ db })', () => {
  it('lists, reads and writes through the injected database only', async () => {
    const app = createApp({ db: () => mine })
    const list = await request(app).get('/api/resumes').expect(200)
    expect(list.body.resumes.map((r: { name: string }) => r.name)).toEqual(['Only in the injected database'])

    await request(app).post('/api/resumes').send({ name: 'Created over HTTP' }).expect(201)
    expect(mine.listResumes(SYSTEM_VIEWER).map((r) => r.name)).toContain('Created over HTTP')
    expect(getDefaultDb().listResumes(SYSTEM_VIEWER).map((r) => r.name)).not.toContain('Created over HTTP')
  })

  it('falls back to the default database when none is given', async () => {
    const list = await request(createApp()).get('/api/resumes').expect(200)
    expect(list.body.resumes.map((r: { name: string }) => r.name)).toEqual(['Only in the default database'])
  })
})
