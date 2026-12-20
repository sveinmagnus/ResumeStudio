/**
 * The resume routes' two wire contracts this file pins:
 *
 * - D9: a resume body may be as large as the shared limit — above the editor's
 *   own "risk" warning — while every other route keeps the small pre-auth limit,
 *   and an oversized save is refused with a 413 that says what is wrong.
 * - D13: an open editor polls ONE resume's version, scoped like every other
 *   single-row read.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import type { Express } from 'express'
import { RESUME_BODY_LIMIT_BYTES } from '../../shared/payloadLimits'
import { RISK_RESUME_BYTES } from '../../src/lib/sync/storage'

let app: Express

beforeAll(async () => {
  process.env.RESUME_DB_PATH = ':memory:'
  delete process.env.RESUME_API_TOKEN
  process.env.RESUME_RATE_LIMIT_MAX = '1000000'
  const { createApp } = await import('../../server/app')
  app = createApp()
})

afterAll(() => {
  delete process.env.RESUME_DB_PATH
  delete process.env.RESUME_RATE_LIMIT_MAX
})

async function createResume(): Promise<string> {
  const res = await request(app).post('/api/resumes').send({ name: 'Limits' })
  expect(res.status).toBe(201)
  return res.body.resume.id as string
}

/** A document whose JSON body is about `bytes` long — an inline image, as in life. */
const docOfSize = (bytes: number) => ({ data: { resume: { photo: 'x'.repeat(bytes) } } })

describe('resume body limit', () => {
  it('sits above the editor’s offline-risk warning, so a CV the UI calls heavy still saves', () => {
    expect(RESUME_BODY_LIMIT_BYTES).toBeGreaterThan(RISK_RESUME_BYTES * 2)
  })

  it('saves a 3 MB resume (refused at the old 2 MB limit)', async () => {
    const id = await createResume()
    const res = await request(app).put(`/api/resumes/${id}`).send(docOfSize(3_000_000))
    expect(res.status).toBe(200)
    expect(res.body.version).toBe(2)
  })

  it('refuses a body over the limit with a 413 that names the size problem', async () => {
    const id = await createResume()
    const res = await request(app).put(`/api/resumes/${id}`).send(docOfSize(RESUME_BODY_LIMIT_BYTES + 1000))
    expect(res.status).toBe(413)
    expect(res.body.error).toMatch(/too large to save/i)
    expect(res.body.error).toContain('10 MB')
  })

  it('keeps the small limit on routes that do not carry a resume', async () => {
    const res = await request(app).post('/api/translate').send({ text: 'x'.repeat(3_000_000), source: 'en', target: 'no' })
    expect(res.status).toBe(413)
    expect(res.body.error).toBe('Request too large')
  })
})

describe('GET /api/resumes/:id/version', () => {
  it('answers the current version and nothing else', async () => {
    const id = await createResume()
    let res = await request(app).get(`/api/resumes/${id}/version`)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ version: 1 })

    await request(app).put(`/api/resumes/${id}`).send({ data: { resume: {} }, base_version: 1 })
    res = await request(app).get(`/api/resumes/${id}/version`)
    expect(res.body).toEqual({ version: 2 })
    expect(res.headers['cache-control']).toBe('no-store')
  })

  it('answers 404 for an unknown id', async () => {
    const res = await request(app).get('/api/resumes/no-such-id/version')
    expect(res.status).toBe(404)
  })
})
