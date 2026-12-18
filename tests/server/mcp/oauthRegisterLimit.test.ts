/**
 * Public client registration succeeds, so the failure-counting API limiter
 * never brakes it. Its own ceiling — successes included, per address — keeps a
 * flood from filling the client table and refusing every real connection.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import type { Express } from 'express'

let app: Express

beforeAll(async () => {
  process.env.RESUME_DB_PATH = ':memory:'
  process.env.RESUME_MCP_ENABLED = '1'
  process.env.RESUME_OAUTH_REGISTER_RATE_LIMIT_MAX = '3'
  delete process.env.RESUME_API_TOKEN
  const { createApp } = await import('../../../server/app')
  app = createApp()
})

afterAll(() => {
  for (const k of ['RESUME_DB_PATH', 'RESUME_MCP_ENABLED', 'RESUME_OAUTH_REGISTER_RATE_LIMIT_MAX']) delete process.env[k]
})

describe('/oauth/register ceiling', () => {
  it('counts successful registrations and refuses past the ceiling, OAuth-shaped', async () => {
    const register = () => request(app).post('/oauth/register').send({ redirect_uris: ['https://ok.example/cb'] })
    for (let i = 0; i < 3; i++) expect((await register()).status).toBe(201)
    const over = await register()
    expect(over.status).toBe(429)
    expect(over.body.error).toBe('temporarily_unavailable')
    // Only registration is held back: discovery and the token endpoint answer as before.
    expect((await request(app).get('/.well-known/oauth-authorization-server')).status).toBe(200)
    expect((await request(app).post('/oauth/token').type('form').send({ grant_type: 'authorization_code', code: 'x' })).status).toBe(400)
  })
})
