/**
 * The OAuth side of MCP, rule by rule. `tests/server/mcp.test.ts` walks the
 * happy path end to end; this pins each refusal, because every one of them is
 * a way for an agent to end up holding a grant nobody gave it:
 *
 *  - a redirect URI a browser would execute, or one off loopback over http;
 *  - a code that comes back to an address the client did not register;
 *  - a consent naming a resume the person cannot open;
 *  - a code exchanged by another client, at another address, without the
 *    PKCE verifier, or after the person who consented was disabled.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import request from 'supertest'
import type { Express } from 'express'
import { SESSION_COOKIE } from '../../../server/auth/auth'
import type { ResumeDb } from '../../../server/persistence/db'
import type { AccountsStore, UserRow, Viewer } from '../../../server/auth/accounts'
import { validRedirectUri, redirectMatches, pkceChallenge, SCOPES } from '../../../server/mcp/oauth'
import { emptyStore } from '../../fixtures'

describe('validRedirectUri', () => {
  it.each([
    'https://claude.ai/api/mcp/auth_callback',
    'https://example.com:8443/cb?x=1',
    'http://localhost:7777/callback',
    'http://127.0.0.1:1/cb',
    'http://[::1]:5000/cb',
    'cursor://anysphere.cursor-retrieval/oauth/callback',
    'com.example.app:/oauth2redirect',
    'x-a.b+c://cb',
  ])('accepts %s', (uri) => { expect(validRedirectUri(uri)).toBe(true) })

  it.each([
    ['plain http off loopback', 'http://example.com/cb'],
    ['http to a loopback-looking name', 'http://localhost.example.com/cb'],
    ['http to another 127/8 address', 'http://127.0.0.2/cb'],
    ['a fragment', 'https://example.com/cb#frag'],
    ['javascript:', 'javascript:alert(1)'],
    ['data:', 'data:text/html,hi'],
    ['file:', 'file:///etc/passwd'],
    ['vbscript:', 'vbscript:msgbox'],
    ['about:', 'about:blank'],
    ['blob:', 'blob:https://example.com/uuid'],
    ['ftp:', 'ftp://example.com/x'],
    ['ws:', 'ws://localhost/cb'],
    ['wss:', 'wss://example.com/cb'],
    ['not a URL', 'not a url'],
    ['a relative path', '/callback'],
    ['empty', ''],
    ['a non-string', 42],
    ['null', null],
  ])('refuses %s', (_label, uri) => { expect(validRedirectUri(uri)).toBe(false) })

  it('refuses anything over 2000 characters, and accepts 2000 exactly', () => {
    const base = 'https://example.com/'
    expect(validRedirectUri(base + 'a'.repeat(2000 - base.length))).toBe(true)
    expect(validRedirectUri(base + 'a'.repeat(2001 - base.length))).toBe(false)
  })
})

describe('redirectMatches', () => {
  it('matches a registered address exactly', () => {
    expect(redirectMatches(['https://a.example/cb'], 'https://a.example/cb')).toBe(true)
    expect(redirectMatches(['https://a.example/cb'], 'https://a.example/cb2')).toBe(false)
    expect(redirectMatches(['https://a.example/cb'], 'https://a.example/cb?x=1')).toBe(false)
  })

  it('lets a loopback redirect change port, and nothing else (RFC 8252 §7.3)', () => {
    const reg = ['http://localhost:7777/callback?a=1']
    expect(redirectMatches(reg, 'http://localhost:9999/callback?a=1')).toBe(true)
    expect(redirectMatches(reg, 'http://localhost/callback?a=1')).toBe(true)
    expect(redirectMatches(reg, 'http://localhost:9999/other?a=1')).toBe(false)
    expect(redirectMatches(reg, 'http://localhost:9999/callback?a=2')).toBe(false)
    expect(redirectMatches(reg, 'http://localhost:9999/callback')).toBe(false)
    expect(redirectMatches(reg, 'http://127.0.0.1:9999/callback?a=1')).toBe(false)
    expect(redirectMatches(['http://[::1]:1/cb'], 'http://[::1]:2/cb')).toBe(true)
    expect(redirectMatches(['http://127.0.0.1:1/cb'], 'http://127.0.0.1:2/cb')).toBe(true)
  })

  it('never stretches the port rule to https or to a host off loopback', () => {
    expect(redirectMatches(['https://localhost:1/cb'], 'https://localhost:2/cb')).toBe(false)
    expect(redirectMatches(['http://localhost:1/cb'], 'https://localhost:2/cb')).toBe(false)
    expect(redirectMatches(['https://localhost:1/cb'], 'http://localhost:2/cb')).toBe(false)
    expect(redirectMatches(['http://example.com:1/cb'], 'http://example.com:2/cb')).toBe(false)
  })

  it('finds the matching entry among several, and survives an unparsable one', () => {
    expect(redirectMatches(['not a url', 'https://x.example/', 'http://localhost:1/cb'], 'http://localhost:5/cb')).toBe(true)
    expect(redirectMatches(['not a url'], 'http://localhost:5/cb')).toBe(false)
    expect(redirectMatches(['http://localhost:1/cb'], 'not a url')).toBe(false)
    expect(redirectMatches([], 'http://localhost:5/cb')).toBe(false)
  })
})

describe('pkceChallenge', () => {
  it('is the RFC 7636 Appendix B vector', () => {
    expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
  })
})

// ── Through the app ──────────────────────────────────────────────────────────

let app: Express
let db: ResumeDb
let accounts: AccountsStore
let kari: UserRow
let ola: UserRow
let karis: string
let olasPrivate: string
let olasShared: string

const CSRF = 'test-csrf-value'
const viewerOf = (u: UserRow): Viewer => ({ userId: u.id, role: u.role, name: u.display_name })
const session = (u: UserRow) => `${SESSION_COOKIE}=${accounts.createSession(u.id)}; rs_csrf=${CSRF}`
const VERIFIER = 'v'.repeat(50)
const REDIRECT = 'http://localhost:9999/callback'

beforeAll(async () => {
  process.env.RESUME_DB_PATH = ':memory:'
  process.env.RESUME_RATE_LIMIT_MAX = '1000000'
  process.env.RESUME_MCP_ENABLED = '1'
  // This suite registers a client per case; the per-address registration
  // ceiling has its own suite (oauthRegisterLimit.test.ts).
  process.env.RESUME_OAUTH_REGISTER_RATE_LIMIT_MAX = '1000000'
  delete process.env.RESUME_API_TOKEN
  const { createApp } = await import('../../../server/app')
  const { getDefaultDb } = await import('../../../server/persistence/db')
  app = createApp()
  db = getDefaultDb()
  accounts = db.accounts
  accounts.createUser({ username: 'stine', displayName: 'Stine', pwHash: 'x', role: 'owner' })
  kari = accounts.createUser({ username: 'kari', displayName: 'Kari', pwHash: 'x', role: 'member' })
  ola = accounts.createUser({ username: 'ola', displayName: 'Ola', pwHash: 'x', role: 'member' })
  karis = db.createResume(viewerOf(kari), { name: 'Kari CV', data: emptyStore() as never }).id
  olasPrivate = db.createResume(viewerOf(ola), { name: 'Ola private', data: emptyStore() as never }).id
  olasShared = db.createResume(viewerOf(ola), { name: 'Ola shared', data: emptyStore() as never }).id
  db.setVisibility(viewerOf(ola), olasShared, 'instance')
})

afterAll(() => {
  for (const k of ['RESUME_DB_PATH', 'RESUME_RATE_LIMIT_MAX', 'RESUME_MCP_ENABLED', 'RESUME_OAUTH_REGISTER_RATE_LIMIT_MAX']) delete process.env[k]
})

beforeEach(() => { process.env.RESUME_MCP_ENABLED = '1' })

async function register(uris: string[] = ['http://localhost:7777/callback'], name?: unknown) {
  const res = await request(app).post('/oauth/register').send({ ...(name !== undefined ? { client_name: name } : {}), redirect_uris: uris })
  return res
}

function consent(u: UserRow, body: Record<string, unknown>) {
  return request(app).post('/api/oauth/authorize').set('Cookie', session(u)).set('x-csrf-token', CSRF).send(body)
}

/** A full, approvable consent body for `clientId`, with overrides. */
function decision(clientId: string, over: Record<string, unknown> = {}) {
  return {
    client_id: clientId, redirect_uri: REDIRECT, code_challenge: pkceChallenge(VERIFIER), code_challenge_method: 'S256',
    approve: true, tier: 'read', resume_ids: [karis], ...over,
  }
}

async function codeFor(u: UserRow, clientId: string, over: Record<string, unknown> = {}): Promise<string> {
  const res = await consent(u, decision(clientId, over))
  expect(res.status).toBe(200)
  const code = new URL(res.body.redirect as string).searchParams.get('code')
  expect(code).toBeTruthy()
  return code!
}

function exchange(body: Record<string, unknown>) {
  return request(app).post('/oauth/token').type('form').send({ grant_type: 'authorization_code', ...body })
}

describe('when MCP is off', () => {
  it('every OAuth address answers as if it did not exist', async () => {
    const reg = await register()
    process.env.RESUME_MCP_ENABLED = ''
    for (const res of [
      await request(app).get('/.well-known/oauth-protected-resource'),
      await request(app).get('/.well-known/oauth-protected-resource/mcp'),
      await request(app).get('/.well-known/oauth-authorization-server'),
      await register(),
      await exchange({ code: 'x', client_id: reg.body.client_id, redirect_uri: REDIRECT, code_verifier: VERIFIER }),
    ]) {
      expect(res.status).toBe(404)
      expect(res.body).toEqual({ error: 'Not found' })
    }
  })

  it('tells a signed-in person why the consent page cannot proceed', async () => {
    const reg = await register()
    process.env.RESUME_MCP_ENABLED = ''
    const info = await request(app).get('/api/oauth/authorize/info').query({ client_id: reg.body.client_id, redirect_uri: REDIRECT }).set('Cookie', session(kari))
    const post = await consent(kari, decision(reg.body.client_id as string))
    for (const res of [info, post]) {
      expect(res.status).toBe(404)
      expect(res.body.error).toMatch(/AI agents are turned off here/)
    }
  })
})

describe('discovery', () => {
  it('describes the resource and the server exactly', async () => {
    const get = (url: string) => request(app).get(url).set('Host', 'cv.example.test')
    const prm = await get('/.well-known/oauth-protected-resource')
    const base = (prm.body.resource as string).replace(/\/mcp$/, '')
    expect(base).toMatch(/^https?:\/\/cv\.example\.test$/)
    expect(prm.body).toEqual({
      resource: `${base}/mcp`, authorization_servers: [base], bearer_methods_supported: ['header'],
      scopes_supported: [...SCOPES], resource_name: 'Resume Studio',
    })
    expect((await get('/.well-known/oauth-protected-resource/mcp')).body).toEqual(prm.body)
    const asm = await get('/.well-known/oauth-authorization-server')
    expect(asm.body).toEqual({
      issuer: base,
      authorization_endpoint: `${base}/oauth/authorize`,
      token_endpoint: `${base}/oauth/token`,
      registration_endpoint: `${base}/oauth/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: [...SCOPES],
    })
  })
})

describe('/oauth/register', () => {
  it('answers a public-client registration', async () => {
    const before = Math.floor(Date.now() / 1000)
    const res = await register(['https://a.example/cb', 'http://localhost:1/cb'], '  My \n  Client ')
    expect(res.status).toBe(201)
    expect(res.body).toEqual({
      client_id: expect.any(String), client_name: 'My Client', redirect_uris: ['https://a.example/cb', 'http://localhost:1/cb'],
      token_endpoint_auth_method: 'none', grant_types: ['authorization_code'], response_types: ['code'],
      client_id_issued_at: expect.any(Number),
    })
    // Seconds, per RFC 7591 — not milliseconds.
    expect(res.body.client_id_issued_at).toBeGreaterThanOrEqual(before)
    expect(res.body.client_id_issued_at).toBeLessThanOrEqual(Math.floor(Date.now() / 1000))
  })

  it('names a client that gives no usable name, and caps a long one', async () => {
    expect((await register(undefined)).body.client_name).toBe('MCP client')
    expect((await register(undefined, '   ')).body.client_name).toBe('MCP client')
    expect((await register(undefined, 42)).body.client_name).toBe('MCP client')
    expect((await register(undefined, 'n'.repeat(200))).body.client_name).toBe('n'.repeat(80))
  })

  it.each([
    ['no list', undefined],
    ['an empty list', []],
    ['a string instead of a list', 'https://a.example/cb'],
    ['eleven entries', Array.from({ length: 11 }, (_, i) => `https://a.example/${i}`)],
    ['one bad entry among good ones', ['https://a.example/cb', 'javascript:alert(1)']],
  ])('refuses %s', async (_label, uris) => {
    const res = await request(app).post('/oauth/register').send(uris === undefined ? {} : { redirect_uris: uris })
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('invalid_redirect_uri')
  })

  it('accepts ten entries', async () => {
    const res = await register(Array.from({ length: 10 }, (_, i) => `https://a.example/${i}`))
    expect(res.status).toBe(201)
  })
})

describe('/api/oauth/authorize/info', () => {
  it('says who is asking, where the code goes, and which resumes the person may grant', async () => {
    const reg = await register(['https://claude.ai/api/mcp/auth_callback'], 'Claude')
    const res = await request(app).get('/api/oauth/authorize/info')
      .query({ client_id: reg.body.client_id, redirect_uri: 'https://claude.ai/api/mcp/auth_callback' }).set('Cookie', session(kari))
    expect(res.status).toBe(200)
    expect(res.body.client_name).toBe('Claude')
    expect(res.body.redirect_host).toBe('claude.ai')
    expect(res.body.can_issue).toBe(true)
    const resumes = res.body.resumes as Array<{ id: string; own: boolean }>
    expect(resumes.find((r) => r.id === karis)?.own).toBe(true)
    // A resume shared with the whole instance is visible but not hers.
    expect(resumes.find((r) => r.id === olasShared)?.own).toBe(false)
    expect(resumes.some((r) => r.id === olasPrivate)).toBe(false)
  })

  it.each([
    [undefined, 'propose'],
    ['', 'propose'],
    ['resumes:read', 'read'],
    ['openid  resumes:read', 'read'],
    ['resumes:read resumes:propose', 'propose'],
    ['resumes:read resumes:apply', 'propose'],
    ['resumes:apply', 'propose'],
    ['resumes:readonly', 'propose'],
  ])('scope %j suggests %s', async (scope, tier) => {
    const reg = await register()
    const res = await request(app).get('/api/oauth/authorize/info')
      .query({ client_id: reg.body.client_id, redirect_uri: REDIRECT, ...(scope !== undefined ? { scope } : {}) }).set('Cookie', session(kari))
    expect(res.body.suggested_tier).toBe(tier)
  })

  it('refuses an unknown client and an unregistered redirect', async () => {
    const reg = await register()
    for (const query of [
      { client_id: 'nope', redirect_uri: REDIRECT },
      { client_id: reg.body.client_id, redirect_uri: 'https://evil.example/cb' },
      { client_id: reg.body.client_id },
    ]) {
      const res = await request(app).get('/api/oauth/authorize/info').query(query).set('Cookie', session(kari))
      expect(res.status).toBe(400)
    }
  })

  it('needs a signed-in person', async () => {
    const reg = await register()
    const res = await request(app).get('/api/oauth/authorize/info').query({ client_id: reg.body.client_id, redirect_uri: REDIRECT })
    expect(res.status).toBe(401)
  })
})

describe('/api/oauth/authorize', () => {
  it('refuses an unknown client or an unregistered redirect without redirecting anywhere', async () => {
    const reg = await register()
    for (const over of [{ client_id: 'nope' }, { redirect_uri: 'https://evil.example/cb' }]) {
      const res = await consent(kari, decision(reg.body.client_id as string, over))
      expect(res.status).toBe(400)
      expect(res.body.redirect).toBeUndefined()
    }
  })

  it('echoes state only when the client sent one, capped at 500 characters', async () => {
    const reg = await register()
    const none = await consent(kari, decision(reg.body.client_id as string))
    expect(new URL(none.body.redirect as string).searchParams.has('state')).toBe(false)
    const long = await consent(kari, decision(reg.body.client_id as string, { state: 's'.repeat(600) }))
    expect(new URL(long.body.redirect as string).searchParams.get('state')).toBe('s'.repeat(500))
    const odd = await consent(kari, decision(reg.body.client_id as string, { state: 7 }))
    expect(new URL(odd.body.redirect as string).searchParams.has('state')).toBe(false)
  })

  it('anything but an explicit approve:true is a denial', async () => {
    const reg = await register()
    for (const approve of [false, 'true', 1, undefined]) {
      const res = await consent(kari, decision(reg.body.client_id as string, { approve }))
      const back = new URL(res.body.redirect as string)
      expect(back.searchParams.get('error')).toBe('access_denied')
      expect(back.searchParams.has('code')).toBe(false)
    }
  })

  it.each([
    ['no method', { code_challenge_method: undefined }],
    ['the plain method', { code_challenge_method: 'plain' }],
    ['no challenge', { code_challenge: undefined }],
    ['a non-string challenge', { code_challenge: 123 }],
    ['a 42-character challenge', { code_challenge: 'a'.repeat(42) }],
    ['a 129-character challenge', { code_challenge: 'a'.repeat(129) }],
    ['a challenge with padding', { code_challenge: `${'a'.repeat(43)}=` }],
    ['a challenge with a prefix', { code_challenge: `!${'a'.repeat(43)}` }],
  ])('sends the client back with invalid_request for %s', async (_label, over) => {
    const reg = await register()
    const res = await consent(kari, decision(reg.body.client_id as string, over))
    const back = new URL(res.body.redirect as string)
    expect(back.searchParams.get('error')).toBe('invalid_request')
    expect(back.searchParams.get('error_description')).toBe('PKCE S256 is required')
    expect(back.searchParams.has('code')).toBe(false)
  })

  it('accepts challenges of 43 and 128 characters', async () => {
    const reg = await register()
    for (const n of [43, 128]) {
      expect(await codeFor(kari, reg.body.client_id as string, { code_challenge: 'a'.repeat(n) })).toMatch(/^[\w-]+$/)
    }
  })

  it('refuses a tier that does not exist, and defaults a missing one to propose', async () => {
    const reg = await register()
    const res = await consent(kari, decision(reg.body.client_id as string, { tier: 'owner' }))
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('Invalid tier')
    const code = await codeFor(kari, reg.body.client_id as string, { tier: undefined })
    const tok = await exchange({ code, client_id: reg.body.client_id, redirect_uri: REDIRECT, code_verifier: VERIFIER })
    expect(tok.body.scope).toBe('resumes:propose')
  })

  it.each([
    ['an empty list', () => []],
    ['a resume she cannot open', () => [karis, olasPrivate]],
    ['a resume that does not exist', () => ['ghost']],
    ['a non-string id', () => [karis, 5]],
  ])('refuses a grant naming %s', async (_label, ids) => {
    const reg = await register()
    const res = await consent(kari, decision(reg.body.client_id as string, { resume_ids: ids() }))
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('Choose resumes you can open')
  })

  it('grants what the person chose: deduplicated resumes, clamped lifetime, valid locales only', async () => {
    const reg = await register()
    const cid = reg.body.client_id as string
    const tokenFor = async (over: Record<string, unknown>) => {
      const code = await codeFor(kari, cid, over)
      const tok = await exchange({ code, client_id: cid, redirect_uri: REDIRECT, code_verifier: VERIFIER })
      expect(tok.status).toBe(200)
      return { body: tok.body as Record<string, unknown>, row: db.agentTokens.resolve(tok.body.access_token as string)! }
    }
    const a = await tokenFor({ resume_ids: [karis, olasShared, karis], ttl_days: 9999, locales: ['en', 'no'] })
    expect(a.row.resume_ids).toEqual([karis, olasShared])
    expect(a.row.locales).toEqual(['en', 'no'])
    expect(a.row.name).toBe('MCP client')
    expect(a.row.client_id).toBe(cid)
    expect(Date.parse(a.row.expires_at) - Date.parse(a.row.created_at)).toBe(365 * 86_400_000)
    const b = await tokenFor({ resume_ids: undefined, ttl_days: 0, locales: ['en', 'EN'] })
    expect(b.row.resume_ids).toBe('own')
    expect(b.row.locales).toBeNull()
    expect(Date.parse(b.row.expires_at) - Date.parse(b.row.created_at)).toBe(86_400_000)
    const c = await tokenFor({ ttl_days: 2.5, locales: [] })
    expect(Date.parse(c.row.expires_at) - Date.parse(c.row.created_at)).toBe(30 * 86_400_000)
    expect(c.row.locales).toBeNull()
    // A code is the whole value: 'english' contains 'ish', '1en' ends in 'en'.
    expect((await tokenFor({ locales: ['en', 'english'] })).row.locales).toBeNull()
    expect((await tokenFor({ locales: ['1en'] })).row.locales).toBeNull()
    expect(c.body.expires_in).toBeGreaterThan(30 * 86_400 - 60)
    expect(c.body.expires_in).toBeLessThanOrEqual(30 * 86_400)
  })
})

describe('/oauth/token', () => {
  it('answers a valid exchange with an uncacheable bearer token', async () => {
    const reg = await register()
    const code = await codeFor(kari, reg.body.client_id as string)
    const tok = await exchange({ code, client_id: reg.body.client_id, redirect_uri: REDIRECT, code_verifier: VERIFIER })
    expect(tok.status).toBe(200)
    expect(tok.headers['cache-control']).toBe('no-store')
    expect(tok.body).toEqual({ access_token: expect.stringMatching(/^rsa_/), token_type: 'Bearer', expires_in: expect.any(Number), scope: 'resumes:read' })
  })

  it('takes JSON as well as a form', async () => {
    const reg = await register()
    const code = await codeFor(kari, reg.body.client_id as string)
    const tok = await request(app).post('/oauth/token')
      .send({ grant_type: 'authorization_code', code, client_id: reg.body.client_id, redirect_uri: REDIRECT, code_verifier: VERIFIER })
    expect(tok.status).toBe(200)
  })

  it.each([
    ['another grant type', { grant_type: 'refresh_token' }, 'unsupported_grant_type'],
    ['no code', { code: '' }, 'invalid_grant'],
    ['another client', { client_id: 'someone-else' }, 'invalid_grant'],
    ['another redirect', { redirect_uri: 'http://localhost:9999/other' }, 'invalid_grant'],
    ['no verifier', { code_verifier: undefined }, 'invalid_grant'],
    ['a short verifier', { code_verifier: 'v'.repeat(42) }, 'invalid_grant'],
    ['a verifier with a character outside the set', { code_verifier: `${'v'.repeat(49)}!` }, 'invalid_grant'],
    ['the wrong verifier', { code_verifier: 'w'.repeat(50) }, 'invalid_grant'],
  ])('refuses %s, and the code is spent', async (_label, over, error) => {
    const reg = await register()
    const cid = reg.body.client_id as string
    const code = await codeFor(kari, cid)
    const good = { code, client_id: cid, redirect_uri: REDIRECT, code_verifier: VERIFIER }
    const bad = { ...good, ...over } as Record<string, unknown>
    for (const k of Object.keys(bad)) if (bad[k] === undefined) delete bad[k]
    const res = await request(app).post('/oauth/token').type('form').send({ grant_type: 'authorization_code', ...bad })
    expect(res.status).toBe(400)
    expect(res.body.error).toBe(error)
    if (error === 'invalid_grant' && !('code' in over)) {
      expect((await exchange(good)).status).toBe(400)
    }
  })

  it('refuses the exchange when the person was disabled after consenting', async () => {
    const tmp = accounts.createUser({ username: `gone${Date.now()}`, displayName: 'Gone', pwHash: 'x', role: 'member' })
    const own = db.createResume(viewerOf(tmp), { name: 'x', data: emptyStore() as never }).id
    const reg = await register()
    const code = await codeFor(tmp, reg.body.client_id as string, { resume_ids: [own] })
    accounts.setDisabled(tmp.id, true)
    const res = await exchange({ code, client_id: reg.body.client_id, redirect_uri: REDIRECT, code_verifier: VERIFIER })
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('invalid_grant')
  })

  it('a verifier of exactly 43 and of 128 characters works', async () => {
    const reg = await register()
    for (const verifier of ['a'.repeat(43), `${'A1._~-'.repeat(21)}ab`]) {
      expect(verifier.length === 43 || verifier.length === 128).toBe(true)
      const code = await codeFor(kari, reg.body.client_id as string, { code_challenge: pkceChallenge(verifier) })
      expect((await exchange({ code, client_id: reg.body.client_id, redirect_uri: REDIRECT, code_verifier: verifier })).status).toBe(200)
    }
  })
})
