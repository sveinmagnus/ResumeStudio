/**
 * Who may drive updates on a server with accounts. Installing, the automatic
 * choice and going back restart (or rewrite) the whole instance, so they are
 * the OWNER's; a member may read the status, which is why its text never
 * carries a server path (CLAUDE.md §14).
 *
 * Negative-controlled: every refusal is paired with the owner succeeding on
 * the same route, so a test that passes because the route is broken for
 * everyone cannot hide here.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import request from 'supertest'
import type { Express } from 'express'
import { SESSION_COOKIE } from '../../server/auth/auth'
import type { AccountsStore } from '../../server/auth/accounts'
import {
  initUpdateRuntime, runCheck, __resetUpdateRuntimeForTests,
} from '../../server/update/runtime'

let app: Express
let accounts: AccountsStore
let asOwner: string
let asMember: string

const TEST_CSRF = 'test-csrf-value'
const session = (userId: string) => `${SESSION_COOKIE}=${accounts.createSession(userId)}; rs_csrf=${TEST_CSRF}`

beforeAll(async () => {
  process.env.RESUME_DB_PATH = ':memory:'
  delete process.env.RESUME_API_TOKEN
  process.env.RESUME_RATE_LIMIT_MAX = '1000000'
  const { createApp } = await import('../../server/app')
  const { getDefaultDb } = await import('../../server/persistence/db')
  app = createApp()
  accounts = getDefaultDb().accounts
  const owner = accounts.createUser({ username: 'stine', displayName: 'Stine', pwHash: 'x', role: 'owner' })
  const member = accounts.createUser({ username: 'kari', displayName: 'Kari', pwHash: 'x', role: 'member' })
  asOwner = session(owner.id)
  asMember = session(member.id)
})

afterAll(() => {
  for (const k of ['RESUME_DB_PATH', 'RESUME_RATE_LIMIT_MAX']) delete process.env[k]
  __resetUpdateRuntimeForTests()
  vi.unstubAllGlobals()
})

let auto = false
const install = vi.fn(() => Promise.resolve())
const rollback = vi.fn()

beforeEach(async () => {
  __resetUpdateRuntimeForTests()
  auto = false
  install.mockClear()
  rollback.mockClear()
  initUpdateRuntime({
    appVersion: '1.3.0', log: () => {},
    installer: {
      assetName: 'resume-studio-webhost.zip',
      install,
      autoInstall: { get: () => auto, set: (on) => { auto = on } },
      rollback: { version: () => '1.2.15', run: rollback },
    },
  })
  const url = 'https://github.com/sveinmagnus/resumestudio/releases/download/v1.4.0/resume-studio-webhost.zip'
  vi.stubGlobal('fetch', (async () => new Response(JSON.stringify({
    tag_name: 'v1.4.0',
    assets: [
      { name: 'resume-studio-webhost.zip', browser_download_url: url },
      { name: 'resume-studio-webhost.zip.sha256', browser_download_url: `${url}.sha256` },
      { name: 'resume-studio-webhost.zip.sha256.sig', browser_download_url: `${url}.sha256.sig` },
    ],
  }), { status: 200 })) as unknown as typeof fetch)
  await runCheck()
})

const post = (path: string, cookie: string) =>
  request(app).post(path).set('Cookie', cookie).set('x-csrf-token', TEST_CSRF)
const put = (path: string, cookie: string, body: unknown) =>
  request(app).put(path).set('Cookie', cookie).set('x-csrf-token', TEST_CSRF).send(body as object)

describe('/api/update on a server with accounts', () => {
  it('lets a member read the status, and nothing more', async () => {
    const res = await request(app).get('/api/update/status').set('Cookie', asMember)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ supported: true, updateAvailable: true })
  })

  it('refuses a member the check, and lets the owner', async () => {
    expect((await post('/api/update/check', asMember)).status).toBe(403)
    expect((await post('/api/update/check', asOwner)).status).toBe(200)
  })

  it('refuses a member the install, and lets the owner', async () => {
    expect((await post('/api/update/install', asMember)).status).toBe(403)
    expect(install).not.toHaveBeenCalled()
    expect((await post('/api/update/install', asOwner)).status).toBe(202)
    await vi.waitFor(() => expect(install).toHaveBeenCalledOnce())
  })

  it('refuses a member the automatic-install choice, and lets the owner', async () => {
    expect((await put('/api/update/auto', asMember, { enabled: true })).status).toBe(403)
    expect(auto).toBe(false)
    expect((await put('/api/update/auto', asOwner, { enabled: true })).status).toBe(200)
    expect(auto).toBe(true)
  })

  it('refuses a member going back, and lets the owner', async () => {
    expect((await post('/api/update/rollback', asMember)).status).toBe(403)
    expect(rollback).not.toHaveBeenCalled()
    expect((await post('/api/update/rollback', asOwner)).status).toBe(202)
    expect(rollback).toHaveBeenCalledOnce()
  })

  it('refuses a member the read-only release check too', async () => {
    expect((await post('/api/update/check-only', asMember)).status).toBe(403)
    expect((await post('/api/update/check-only', asOwner)).status).toBe(200)
  })
})
