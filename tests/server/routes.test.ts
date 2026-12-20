import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import request from 'supertest'
import type { Express } from 'express'
import { CURRENT_SHAPE_VERSION } from '../../shared/migrate'

// The default DB singleton reads RESUME_DB_PATH lazily on first use; point it at
// an in-memory database so these tests never touch data/resume.db. auth and
// translate read their env lazily too, so we can toggle them per test.
let app: Express

beforeAll(async () => {
  process.env.RESUME_DB_PATH = ':memory:'
  delete process.env.RESUME_API_TOKEN
  delete process.env.LIBRETRANSLATE_URL
  // This file exercises many deliberate failures (400/404/409/401), which the
  // failure-focused rate limiter would otherwise count. Raise the ceiling so
  // the limiter never trips here — it has its own dedicated test (rateLimit.test.ts).
  process.env.RESUME_RATE_LIMIT_MAX = '1000000'
  const { createApp } = await import('../../server/app')
  app = createApp()
})

afterAll(() => {
  delete process.env.RESUME_DB_PATH
  delete process.env.RESUME_RATE_LIMIT_MAX
})

// Convenience: create a resume and return its id for follow-up tests.
async function createResume(name = 'Test CV', body?: Record<string, unknown>): Promise<string> {
  const res = await request(app).post('/api/resumes').send({ name, ...body })
  expect(res.status).toBe(201)
  return res.body.resume.id as string
}

describe('health (no auth)', () => {
  it('GET /api/health → 200 {ok:true}', async () => {
    const res = await request(app).get('/api/health')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ ok: true })
  })
})

describe('security headers', () => {
  it('sets a Content-Security-Policy that allows the bundle, inline styles and self-hosted fonts', async () => {
    const res = await request(app).get('/api/health')
    const csp = res.headers['content-security-policy']
    expect(csp).toBeDefined()
    expect(csp).toContain("default-src 'self'")
    expect(csp).toContain("script-src 'self'")
    // Inline <style> blocks are the project's styling convention — must be allowed.
    expect(csp).toContain("'unsafe-inline'")
    // Fonts are self-hosted since v0.3.1 — no third-party origins in the policy.
    expect(csp).toContain("font-src 'self'")
    expect(csp).not.toContain('googleapis.com')
    expect(csp).not.toContain('gstatic.com')
    expect(csp).toContain("object-src 'none'")
    // blob: must be permitted for img-src so URL.createObjectURL(file) loads
    // inside the ImageField uploader's hidden <Image> probe (without this the
    // upload aborts with "Could not load the selected image"). Regression for
    // the desktop-build photo/logo upload bug.
    expect(csp).toMatch(/img-src[^;]*\bblob:/)
  })

  it('keeps the existing hardening headers', async () => {
    const res = await request(app).get('/api/health')
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    expect(res.headers['x-frame-options']).toBe('DENY')
    expect(res.headers['referrer-policy']).toBe('no-referrer')
  })
})

describe('resume collection', () => {
  it('GET /api/resumes → 200 with empty list on a fresh DB', async () => {
    const res = await request(app).get('/api/resumes')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ resumes: [] })
  })

  it('POST /api/resumes → 400 when name is missing', async () => {
    const res = await request(app).post('/api/resumes').send({})
    expect(res.status).toBe(400)
  })

  it('POST /api/resumes → 400 when name is blank', async () => {
    const res = await request(app).post('/api/resumes').send({ name: '   ' })
    expect(res.status).toBe(400)
  })

  it('POST /api/resumes → 400 for a non-object body', async () => {
    const res = await request(app)
      .post('/api/resumes')
      .set('Content-Type', 'application/json')
      .send('"hi"')
    expect(res.status).toBe(400)
  })

  it('POST /api/resumes → 201 with metadata; GET reflects it', async () => {
    const create = await request(app).post('/api/resumes').send({
      name: 'Sales CV',
      data: { resume: { full_name: 'Astrid' } },
      primary_locale: 'no',
      secondary_locale: 'en',
    })
    expect(create.status).toBe(201)
    const id = create.body.resume.id as string
    expect(typeof id).toBe('string')
    expect(create.body.resume.name).toBe('Sales CV')
    expect(create.body.resume.primary_locale).toBe('no')

    const list = await request(app).get('/api/resumes')
    expect(list.body.resumes.find((r: { id: string }) => r.id === id)).toBeTruthy()
  })
})

describe('single resume', () => {
  let id: string
  beforeEach(async () => { id = await createResume() })

  it('GET /api/resumes/:id → 404 for an unknown id', async () => {
    const res = await request(app).get('/api/resumes/does-not-exist')
    expect(res.status).toBe(404)
  })

  it('GET /api/resumes/:id → 200 with {data, meta}', async () => {
    const res = await request(app).get(`/api/resumes/${id}`)
    expect(res.status).toBe(200)
    expect(res.body.meta.id).toBe(id)
    expect(res.body.meta.name).toBe('Test CV')
    // A resume created without data reads as an empty document in the current shape.
    expect(res.body.data).toMatchObject({ shape_version: CURRENT_SHAPE_VERSION, projects: [] })
  })

  it('PUT /api/resumes/:id → 400 for a non-object body', async () => {
    const res = await request(app)
      .put(`/api/resumes/${id}`)
      .set('Content-Type', 'application/json')
      .send('42')
    expect(res.status).toBe(400)
  })

  it('PUT /api/resumes/:id → 404 for unknown id', async () => {
    const res = await request(app).put('/api/resumes/bogus').send({ data: {} })
    expect(res.status).toBe(404)
  })

  it('PUT /api/resumes/:id → 200 and round-trips via GET', async () => {
    const payload = { data: { resume: { full_name: 'New' }, projects: [] } }
    const put = await request(app).put(`/api/resumes/${id}`).send(payload)
    expect(put.status).toBe(200)
    expect(put.body.ok).toBe(true)
    expect(put.body.saved_at).toMatch(/^\d{4}-\d{2}-\d{2}T/)

    const get = await request(app).get(`/api/resumes/${id}`)
    expect(get.body.data).toMatchObject(payload.data)
  })

  it('GET and PUT expose the version + ETag', async () => {
    const get1 = await request(app).get(`/api/resumes/${id}`)
    expect(get1.body.meta.version).toBe(1)
    expect(get1.headers['etag']).toBe('"1"')

    const put = await request(app).put(`/api/resumes/${id}`).send({ data: { v: 1 } })
    expect(put.body.version).toBe(2)
    expect(put.headers['etag']).toBe('"2"')
  })

  it('PUT with a matching base_version succeeds; a stale one → 409 with current', async () => {
    // Bring it to version 2.
    await request(app).put(`/api/resumes/${id}`).send({ data: { round: 1 } })
    // A correct base (2) writes and advances to 3.
    const ok = await request(app).put(`/api/resumes/${id}`).send({ data: { round: 2 }, base_version: 2 })
    expect(ok.status).toBe(200)
    expect(ok.body.version).toBe(3)

    // A stale base (2 again) is now refused with the live state for diffing.
    const conflict = await request(app)
      .put(`/api/resumes/${id}`)
      .send({ data: { round: 3 }, base_version: 2 })
    expect(conflict.status).toBe(409)
    expect(conflict.body.current.meta.version).toBe(3)
    expect(conflict.body.current.data).toMatchObject({ round: 2 })

    // The losing write did not land.
    const get = await request(app).get(`/api/resumes/${id}`)
    expect(get.body.data).toMatchObject({ round: 2 })
  })

  it('PUT → 400 for a non-integer / negative base_version', async () => {
    const bad = await request(app).put(`/api/resumes/${id}`).send({ data: {}, base_version: 'x' })
    expect(bad.status).toBe(400)
    const neg = await request(app).put(`/api/resumes/${id}`).send({ data: {}, base_version: -1 })
    expect(neg.status).toBe(400)
  })

  it('PUT /api/resumes/:id → updates locales when supplied alongside data', async () => {
    await request(app).put(`/api/resumes/${id}`).send({
      data: { v: 1 }, primary_locale: 'no', secondary_locale: 'en',
    })
    const get = await request(app).get(`/api/resumes/${id}`)
    expect(get.body.meta.primary_locale).toBe('no')
    expect(get.body.meta.secondary_locale).toBe('en')
  })

  it('PUT /api/resumes/:id → 400 when only one locale field is supplied', async () => {
    const res = await request(app).put(`/api/resumes/${id}`).send({
      data: { v: 1 }, primary_locale: 'no',
    })
    expect(res.status).toBe(400)
  })

  it('PATCH /api/resumes/:id → renames without rewriting data', async () => {
    await request(app).put(`/api/resumes/${id}`).send({ data: { keep: true } })
    const patch = await request(app).patch(`/api/resumes/${id}`).send({ name: 'Renamed' })
    expect(patch.status).toBe(200)
    const get = await request(app).get(`/api/resumes/${id}`)
    expect(get.body.meta.name).toBe('Renamed')
    expect(get.body.data).toMatchObject({ keep: true })
  })

  it('PATCH /api/resumes/:id → 400 for missing/blank name', async () => {
    const r1 = await request(app).patch(`/api/resumes/${id}`).send({})
    expect(r1.status).toBe(400)
    const r2 = await request(app).patch(`/api/resumes/${id}`).send({ name: '  ' })
    expect(r2.status).toBe(400)
  })

  it('PUT /api/resumes/:id/sort → stores one section, returned with the resume, without a version bump', async () => {
    const before = await request(app).get(`/api/resumes/${id}`)
    const put = await request(app).put(`/api/resumes/${id}/sort`).send({ section: 'courses', mode: 'end' })
    expect(put.status).toBe(200)
    expect(put.body.section_sort.modes).toEqual({ courses: 'end' })
    const get = await request(app).get(`/api/resumes/${id}`)
    expect(get.body.section_sort.modes).toEqual({ courses: 'end' })
    expect(get.body.meta.version).toBe(before.body.meta.version)
  })

  it('PUT /api/resumes/:id/sort → 400 for a non-token section or mode, 404 for unknown id', async () => {
    for (const body of [{}, { section: 'courses' }, { section: '__proto__', mode: 'end' }, { section: 'courses', mode: 'End Date' }]) {
      expect((await request(app).put(`/api/resumes/${id}/sort`).send(body)).status).toBe(400)
    }
    expect((await request(app).put('/api/resumes/bogus/sort').send({ section: 'courses', mode: 'end' })).status).toBe(404)
  })

  it('PATCH /api/resumes/:id → 404 for unknown id', async () => {
    const res = await request(app).patch('/api/resumes/bogus').send({ name: 'x' })
    expect(res.status).toBe(404)
  })

  it('DELETE /api/resumes/:id → removes it, subsequent GET is 404', async () => {
    const del = await request(app).delete(`/api/resumes/${id}`)
    expect(del.status).toBe(200)
    const get = await request(app).get(`/api/resumes/${id}`)
    expect(get.status).toBe(404)
  })

  it('DELETE /api/resumes/:id → 404 the second time', async () => {
    await request(app).delete(`/api/resumes/${id}`)
    const res = await request(app).delete(`/api/resumes/${id}`)
    expect(res.status).toBe(404)
  })
})

describe('snapshot endpoints (scoped per resume)', () => {
  let id: string
  beforeEach(async () => {
    id = await createResume('Snap CV')
    await request(app).put(`/api/resumes/${id}`).send({ data: { v: 1 } })
    // Two saves this close would share one snapshot; keeping the first (as a
    // History restore does) gives the list its two entries.
    await request(app).post(`/api/resumes/${id}/snapshots/keep`)
    await request(app).put(`/api/resumes/${id}`).send({ data: { v: 2 } })
  })

  it('GET /api/resumes/:id/snapshots → 200 with newest-first list', async () => {
    const res = await request(app).get(`/api/resumes/${id}/snapshots`)
    expect(res.status).toBe(200)
    expect(res.body.snapshots).toHaveLength(2)
    expect(res.body.snapshots[0].id).toBeGreaterThan(res.body.snapshots[1].id)
  })

  it('GET /api/resumes/:id/snapshots → 404 when resume unknown', async () => {
    const res = await request(app).get('/api/resumes/bogus/snapshots')
    expect(res.status).toBe(404)
  })

  it('GET /api/resumes/:id/snapshots/:sid → 200 with that snapshot data', async () => {
    const list = await request(app).get(`/api/resumes/${id}/snapshots`)
    const snapId = list.body.snapshots[0].id as number
    const res = await request(app).get(`/api/resumes/${id}/snapshots/${snapId}`)
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ v: 2 })
  })

  it('GET /api/resumes/:id/snapshots/:sid → 400 for non-integer sid', async () => {
    const res = await request(app).get(`/api/resumes/${id}/snapshots/abc`)
    expect(res.status).toBe(400)
  })

  it('GET /api/resumes/:id/snapshots/:sid → 404 for unknown sid', async () => {
    const res = await request(app).get(`/api/resumes/${id}/snapshots/99999`)
    expect(res.status).toBe(404)
  })

  it('snapshots are isolated by resume — A.sid is not visible under B', async () => {
    const other = await createResume('Other CV')
    await request(app).put(`/api/resumes/${other}`).send({ data: { v: 'other' } })

    const aList = await request(app).get(`/api/resumes/${id}/snapshots`)
    const aSid = aList.body.snapshots[0].id as number

    // Looking up A's snapshot under B's id must 404.
    const cross = await request(app).get(`/api/resumes/${other}/snapshots/${aSid}`)
    expect(cross.status).toBe(404)
  })
})

describe('translate endpoints (no backend configured)', () => {
  it('GET /api/translate/status → {configured:false}', async () => {
    const res = await request(app).get('/api/translate/status')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ configured: false })
  })

  it('POST /api/translate → 400 when fields are missing', async () => {
    const res = await request(app).post('/api/translate').send({ text: 'hi' })
    expect(res.status).toBe(400)
  })

  it('POST /api/translate → 400 when source equals target', async () => {
    const res = await request(app).post('/api/translate').send({ text: 'hi', source: 'en', target: 'en' })
    expect(res.status).toBe(400)
  })

  it('POST /api/translate → 413 when text exceeds the cap', async () => {
    const res = await request(app)
      .post('/api/translate')
      .send({ text: 'a'.repeat(5001), source: 'en', target: 'no' })
    expect(res.status).toBe(413)
  })

  it('POST /api/translate → 503 for a valid request when no backend is set', async () => {
    const res = await request(app).post('/api/translate').send({ text: 'hi', source: 'en', target: 'no' })
    expect(res.status).toBe(503)
  })
})

describe('auth gating (token configured)', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('rejects an unauthenticated resume read with 401', async () => {
    vi.stubEnv('RESUME_API_TOKEN', 'topsecret')
    const res = await request(app).get('/api/resumes')
    expect(res.status).toBe(401)
    expect(res.body).toEqual({ error: 'Unauthorized' })
  })

  it('accepts the correct bearer token', async () => {
    vi.stubEnv('RESUME_API_TOKEN', 'topsecret')
    const res = await request(app).get('/api/resumes').set('Authorization', 'Bearer topsecret')
    expect(res.status).toBe(200)
  })

  it('still serves the health check without a token', async () => {
    vi.stubEnv('RESUME_API_TOKEN', 'topsecret')
    const res = await request(app).get('/api/health')
    expect(res.status).toBe(200)
  })

  it('gates the translate status endpoint too', async () => {
    vi.stubEnv('RESUME_API_TOKEN', 'topsecret')
    const res = await request(app).get('/api/translate/status')
    expect(res.status).toBe(401)
  })
})

describe('storage readout', () => {
  it('GET /api/resumes/storage → 200 with db size and per-resume weights', async () => {
    const photo = `data:image/jpeg;base64,${'A'.repeat(500)}`
    const id = await createResume('Weighty CV', { data: { resume: { profile_photo: photo } } })
    const res = await request(app).get('/api/resumes/storage')
    expect(res.status).toBe(200)
    expect(res.body.db_bytes).toBeGreaterThan(0)
    const stat = res.body.resumes.find((r: { id: string }) => r.id === id)
    expect(stat).toBeDefined()
    expect(stat.bytes).toBeGreaterThan(0)
    expect(stat.image_bytes).toBe(photo.length)
  })

  it('is not shadowed by the /:id route (storage is not treated as an id)', async () => {
    // A 404 here would mean Express matched 'storage' as a resume id.
    const res = await request(app).get('/api/resumes/storage')
    expect(res.status).toBe(200)
    expect(res.body).toHaveProperty('resumes')
  })
})

describe('saved_by attribution over the API (named tokens)', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('a PUT with a named token stamps saved_by; list + load return it', async () => {
    const id = await createResume('Team CV')
    vi.stubEnv('RESUME_API_TOKENS', 'kari:tok-kari')
    const put = await request(app)
      .put(`/api/resumes/${id}`)
      .set('Authorization', 'Bearer tok-kari')
      .send({ data: { v: 1 } })
    expect(put.status).toBe(200)

    const list = await request(app).get('/api/resumes').set('Authorization', 'Bearer tok-kari')
    const row = list.body.resumes.find((r: { id: string }) => r.id === id)
    expect(row.saved_by).toBe('kari')

    const snaps = await request(app)
      .get(`/api/resumes/${id}/snapshots`)
      .set('Authorization', 'Bearer tok-kari')
    expect(snaps.body.snapshots[0].saved_by).toBe('kari')
  })

  it('a PUT without auth configured stays anonymous', async () => {
    const id = await createResume('Solo CV')
    const put = await request(app).put(`/api/resumes/${id}`).send({ data: { v: 1 } })
    expect(put.status).toBe(200)
    const list = await request(app).get('/api/resumes')
    const row = list.body.resumes.find((r: { id: string }) => r.id === id)
    expect(row.saved_by).toBeNull()
  })
})

describe('the document structure check at the write boundary', () => {
  it('PUT refuses a document the editor could not load, naming the issues, and stores nothing', async () => {
    const id = await createResume('Shape check')
    const res = await request(app).put(`/api/resumes/${id}`).send({ data: { projects: {}, courses: [null] } })
    expect(res.status).toBe(422)
    expect(res.body.issues).toEqual(['projects must be an array', 'courses[0] must be an object'])
    const get = await request(app).get(`/api/resumes/${id}`)
    expect(get.body.meta.version).toBe(1)
  })

  it('POST refuses malformed initial data, and an array where a document belongs', async () => {
    const bad = await request(app).post('/api/resumes').send({ name: 'Bad', data: { views: 'all' } })
    expect(bad.status).toBe(422)
    const arr = await request(app).put('/api/resumes/whatever').send({ data: [] })
    expect([404, 422]).toContain(arr.status)
  })
})

describe('POST /api/resumes/:id/snapshots/keep', () => {
  it('keeps the current state for a writer, and answers an unknown id like any other', async () => {
    const id = await createResume('Keep me')
    await request(app).put(`/api/resumes/${id}`).send({ data: { round: 1 } })
    expect((await request(app).post(`/api/resumes/${id}/snapshots/keep`)).status).toBe(200)
    const list = await request(app).get(`/api/resumes/${id}/snapshots`)
    expect(list.body.snapshots[0].kept).toBe(true)
    expect((await request(app).post('/api/resumes/00000000-0000-4000-8000-000000000000/snapshots/keep')).status).toBe(404)
  })
})
