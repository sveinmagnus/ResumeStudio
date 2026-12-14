/**
 * RESUME_REQUIRE_ACCOUNTS=1 — the web-host build's default — and the
 * operator-declared bootstrap code (RESUME_BOOTSTRAP_CODE).
 *
 * The state it closes: a fresh instance with no accounts and no token used to
 * be `open`, i.e. fully readable and writable by anyone, until somebody created
 * the first account. On a public web host that window is exactly when the URL
 * is new and unwatched.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import type { Express } from 'express'

let app: Express
const DECLARED = 'kq7rm-2xv9p-wd4hc-8nf3t-y6jbe'

beforeAll(async () => {
  process.env.RESUME_DB_PATH = ':memory:'
  delete process.env.RESUME_API_TOKEN
  delete process.env.RESUME_API_TOKENS
  process.env.RESUME_RATE_LIMIT_MAX = '1000000'
  process.env.RESUME_REQUIRE_ACCOUNTS = '1'
  process.env.RESUME_BOOTSTRAP_CODE = DECLARED

  const { createApp } = await import('../../server/app')
  const { issueBootstrapCode } = await import('../../server/auth/bootstrap')
  app = createApp()
  issueBootstrapCode()
})

afterAll(() => {
  for (const k of ['RESUME_DB_PATH', 'RESUME_RATE_LIMIT_MAX', 'RESUME_REQUIRE_ACCOUNTS', 'RESUME_BOOTSTRAP_CODE']) {
    delete process.env[k]
  }
})

describe('an instance that requires accounts, before its owner exists', () => {
  it('reports setup mode and offers the bootstrap form', async () => {
    const res = await request(app).get('/api/auth/status')
    expect(res.body).toMatchObject({ mode: 'setup', auth_required: true, bootstrap_available: true })
  })

  it('answers 401 to the API instead of serving it to anyone', async () => {
    expect((await request(app).get('/api/resumes')).status).toBe(401)
    expect((await request(app).post('/api/resumes').send({})).status).toBe(401)
  })

  it('still answers the health check', async () => {
    expect((await request(app).get('/api/health')).status).toBe(200)
  })

  it('refuses a wrong code', async () => {
    const res = await request(app).post('/api/auth/bootstrap').send({
      code: 'AAAAA-BBBBB-CCCCC-DDDDD', username: 'owner', password: 'a-long-enough-password',
    })
    expect(res.status).toBe(401)
  })

  it('creates the owner with the declared code, however it is typed, and then lets them in', async () => {
    const res = await request(app).post('/api/auth/bootstrap').send({
      code: DECLARED.replace(/-/g, ' ').toLowerCase(),
      username: 'owner',
      password: 'a-long-enough-password',
    })
    expect(res.status).toBe(200)
    const cookies = res.headers['set-cookie'] as unknown as string[]
    const session = cookies.find((c) => c.startsWith('rs_session='))?.split(';')[0]
    expect(session).toBeTruthy()
    expect((await request(app).get('/api/resumes').set('Cookie', session as string)).status).toBe(200)
    expect((await request(app).get('/api/auth/status')).body.mode).toBe('accounts')
  })

  it('cannot be used again once the owner exists', async () => {
    const res = await request(app).post('/api/auth/bootstrap').send({
      code: DECLARED, username: 'second', password: 'a-long-enough-password',
    })
    expect(res.status).toBe(404)
  })
})
