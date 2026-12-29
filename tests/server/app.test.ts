/**
 * What `createApp` puts around the routers: the headers on every answer, which
 * bodies are parsed before anyone is authenticated, whose budget a request
 * spends, and how a fault leaves the server.
 *
 * The neighbouring suites own the rest of the file: hostGuard, csrfGuard,
 * trustProxy, spaFallback, rateLimit, recoveryRateLimit, resumeSaveLimits,
 * appBoundary and mcp/oauthRegisterLimit.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import express from 'express'
import request from 'supertest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Express } from 'express'
import { createApp } from '../../server/app'
import { SESSION_COOKIE } from '../../server/auth/auth'
import { createResumeDb, type ResumeDb } from '../../server/persistence/db'
import { __resetDiagnosticsForTests, lastProblem } from '../../server/platform/diagnostics'
import { msSinceWriteActivity } from '../../server/update/activity'

const TOKEN = 'service-credential'
let db: ResumeDb
let dataDir: string

beforeEach(() => {
  // Settings are read from the data folder; never the developer's own.
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-app-'))
  vi.stubEnv('RESUME_DATA_DIR', dataDir)
  for (const k of ['RESUME_API_TOKEN', 'RESUME_API_TOKENS', 'RESUME_DESKTOP', 'RESUME_TRUST_PROXY', 'RESUME_CLIENT_DIR', 'RESUME_LOCAL_HOSTNAME']) {
    vi.stubEnv(k, '')
  }
  vi.stubEnv('RESUME_RATE_LIMIT_MAX', '1000000')
  db = createResumeDb(':memory:')
})
afterEach(() => {
  db.close()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  fs.rmSync(dataDir, { recursive: true, force: true })
})

/** An app over this test's database, with extra environment set first. */
function appWith(env: Record<string, string> = {}, over?: () => ResumeDb): Express {
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v)
  return createApp({ db: over ?? (() => db) })
}

describe('headers on every answer', () => {
  it('sends exactly this policy, on a refusal as on a success', async () => {
    const app = appWith({ RESUME_API_TOKEN: TOKEN })
    for (const url of ['/api/health', '/api/resumes']) {
      const { headers } = await request(app).get(url)
      expect(headers['content-security-policy'], url).toBe([
        "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "font-src 'self'",
        "img-src 'self' data: blob:", "connect-src 'self'", "object-src 'none'", "base-uri 'none'",
        "frame-ancestors 'none'", "form-action 'self'",
      ].join('; '))
      expect(headers, url).toMatchObject({
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
        'referrer-policy': 'no-referrer',
        'permissions-policy': 'interest-cohort=()',
      })
      expect(headers['x-powered-by'], url).toBeUndefined()
    }
  })
})

describe('cross-site requests', () => {
  it('every method that can change something is refused, before anything else is asked', async () => {
    const app = appWith({ RESUME_API_TOKEN: TOKEN })
    for (const method of ['post', 'put', 'patch', 'delete'] as const) {
      const res = await request(app)[method]('/api/resumes/x').set('Sec-Fetch-Site', 'cross-site')
        .set('Authorization', `Bearer ${TOKEN}`)
      expect(res.status, method).toBe(403)
      expect(res.body, method).toEqual({ error: 'Cross-site request blocked' })
    }
  })

  it('HEAD and OPTIONS are left alone, as GET is', async () => {
    const app = appWith()
    for (const method of ['head', 'options'] as const) {
      expect((await request(app)[method]('/api/health').set('Sec-Fetch-Site', 'cross-site')).status, method).toBe(200)
    }
  })

  it('the CSRF token is asked of the API only: an agent endpoint reads no session', async () => {
    const app = appWith({ RESUME_MCP_ENABLED: '1' })
    const cookie = `${SESSION_COOKIE}=left-over`
    expect((await request(app).post('/api/resumes').set('Cookie', cookie).send({ name: 'x' })).status).toBe(403)
    const res = await request(app).post('/oauth/token').set('Cookie', cookie).type('form')
      .send({ grant_type: 'authorization_code', code: 'x' })
    expect(res.status).toBe(400)
  })
})

describe('the desktop host guard', () => {
  it('refuses a Host with no name in it when no local name is configured', async () => {
    const res = await request(appWith({ RESUME_DESKTOP: '1' })).get('/api/health').set('Host', ':3001')
    expect(res.status).toBe(403)
  })
})

describe('how much body is read, and for whom', () => {
  const body = (bytes: number) => ({ name: 'x', data: { filler: 'x'.repeat(bytes) } })

  it('a stranger\'s resume is turned away unparsed; other bodies are parsed first', async () => {
    // Malformed, so a parser that ran would have answered 400.
    const app = appWith({ RESUME_API_TOKEN: TOKEN })
    const send = (method: 'post' | 'put', url: string) =>
      request(app)[method](url).set('Content-Type', 'application/json').send('{"half":')
    expect((await send('post', '/api/resumes')).status).toBe(401)
    expect((await send('put', '/api/resumes/x')).status).toBe(401)
    expect((await send('post', '/api/registry')).status).toBe(400)
  })

  it('a large new resume is accepted once the caller is known', async () => {
    const app = appWith({ RESUME_API_TOKEN: TOKEN })
    const res = await request(app).post('/api/resumes').set('Authorization', `Bearer ${TOKEN}`).send(body(3_000_000))
    expect(res.status).toBe(201)
  })

  it('anything else is read up to 2 MB, before authentication', async () => {
    const app = appWith({ RESUME_API_TOKEN: TOKEN })
    expect((await request(app).post('/api/registry').send(body(1_900_000))).status).toBe(401)
    const over = await request(app).post('/api/registry').send(body(2_200_000))
    expect(over.status).toBe(413)
    expect(over.body).toEqual({ error: 'Request too large' })
  })
})

describe('an exhausted budget', () => {
  const POST = (url: string) => (app: Express) => request(app).post(url).send({})
  const cases: { name: string; env: string; call: (app: Express) => request.Test; error: string }[] = [
    { name: 'the API', env: 'RESUME_RATE_LIMIT_MAX', call: POST('/api/auth/login'), error: 'Too many requests' },
    { name: 'translation', env: 'RESUME_TRANSLATE_RATE_LIMIT_MAX', call: POST('/api/translate'), error: 'Too many translation requests' },
    { name: 'recovery', env: 'RESUME_RECOVERY_RATE_LIMIT_MAX', call: POST('/api/users/forgot'), error: 'Too many attempts. Try again later.' },
    { name: 'invitations', env: 'RESUME_RECOVERY_RATE_LIMIT_MAX', call: POST('/api/users/accept'), error: 'Too many attempts. Try again later.' },
    { name: 'agent registration', env: 'RESUME_OAUTH_REGISTER_RATE_LIMIT_MAX', call: POST('/oauth/register'), error: 'temporarily_unavailable' },
  ]

  it.each(cases)('$name: says so, with the limit and when to come back', async ({ env, call, error }) => {
    const app = appWith({ RESUME_API_TOKEN: TOKEN, RESUME_MCP_ENABLED: '1', [env]: '2' })
    for (let i = 0; i < 2; i++) expect((await call(app)).status).not.toBe(429)
    const res = await call(app)
    expect(res.status).toBe(429)
    expect(res.body.error).toBe(error)
    expect(res.headers['ratelimit-limit']).toBe('2')
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0)
    expect(res.headers['x-ratelimit-limit']).toBeUndefined()
  })

  it('every route that mails or spends a recovery credential draws on one budget', async () => {
    const app = appWith({ RESUME_RECOVERY_RATE_LIMIT_MAX: '3' })
    for (const url of ['/api/users/reset', '/api/users/recover', '/api/users/me/verify-email']) {
      expect((await request(app).post(url).send({})).status, url).not.toBe(429)
    }
    expect((await request(app).post('/api/users/forgot').send({ login: 'x' })).status).toBe(429)
  })

  it('the settings probes that call a paid provider draw on the translation budget', async () => {
    // Refused at the credential, so nothing here reaches a provider.
    const app = appWith({ RESUME_API_TOKEN: TOKEN, RESUME_TRANSLATE_RATE_LIMIT_MAX: '3' })
    for (const url of ['/api/settings/llm/test', '/api/settings/llm/models', '/api/settings/translate/test']) {
      expect((await request(app).post(url).send({})).status, url).toBe(401)
    }
    expect((await request(app).post('/api/translate').send({})).status).toBe(429)
    expect((await request(app).get('/api/settings')).status).toBe(401)
  })
})

describe('whose address a budget belongs to', () => {
  const fail = (app: Express, from: string) => request(app).get('/api/resumes').set('X-Forwarded-For', from)

  it('behind a trusted proxy, one client\'s failures leave another\'s alone', async () => {
    const app = appWith({ RESUME_API_TOKEN: TOKEN, RESUME_TRUST_PROXY: '1', RESUME_RATE_LIMIT_MAX: '2' })
    for (const expected of [401, 401, 429]) expect((await fail(app, '203.0.113.7')).status).toBe(expected)
    expect((await fail(app, '198.51.100.9')).status).toBe(401)
  })

  it('without one, a made-up forwarding header buys no fresh budget', async () => {
    // express-rate-limit warns that the header arrived with no proxy trusted.
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const app = appWith({ RESUME_API_TOKEN: TOKEN, RESUME_RATE_LIMIT_MAX: '2' })
    for (const [i, expected] of [401, 401, 429].entries()) {
      expect((await fail(app, `203.0.113.${i}`)).status).toBe(expected)
    }
  })

  it('reads only a whole number as a hop count; an address stays an address', () => {
    expect(appWith({ RESUME_TRUST_PROXY: '10' }).get('trust proxy')).toBe(10)
    for (const address of ['10.0.0.1', '::1']) {
      expect(appWith({ RESUME_TRUST_PROXY: address }).get('trust proxy')).toBe(address)
    }
  })
})

describe('every API area', () => {
  const AREAS = ['/api/resumes', '/api/registry', '/api/translate/status', '/api/llm/status', '/api/backup/status', '/api/settings', '/api/update/status', '/api/diagnostics', '/api/agents/tokens']

  it.each(AREAS)('%s asks for a credential, and answers one', async (url) => {
    const app = appWith({ RESUME_API_TOKEN: TOKEN })
    const refused = await request(app).get(url)
    expect(refused.status).toBe(401)
    expect(refused.body).toEqual({ error: 'Unauthorized' })
    const answered = await request(app).get(url).set('Authorization', `Bearer ${TOKEN}`)
    expect(answered.status).toBe(200)
  })
})

describe('write activity', () => {
  it('only a resume write holds an automatic update back', async () => {
    const app = appWith()
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(Date.now() + 3_600_000)
      await request(app).post('/api/registry').send({ kind: 'skill', name: { en: 'Rust' } }).expect(201)
      expect(msSinceWriteActivity()).toBeGreaterThanOrEqual(3_600_000)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('a fault inside a route', () => {
  /** The app, over a database whose list throws `thrown`. */
  const failing = (thrown: unknown) => appWith({}, () => new Proxy(db, {
    get(target, key, receiver) {
      if (key === 'listResumes') return () => { throw thrown }
      return Reflect.get(target, key, receiver) as unknown
    },
  }))

  beforeEach(() => {
    __resetDiagnosticsForTests()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => { __resetDiagnosticsForTests() })

  it.each([
    ['status', { status: 409 }, 409],
    ['statusCode', { statusCode: 409 }, 409],
    ['a status that is not a number', { status: '409' }, 500],
  ])('honours the status an error carries: %s', async (_name, carried, expected) => {
    const res = await request(failing(Object.assign(new Error('secret path'), carried))).get('/api/resumes')
    expect(res.status).toBe(expected)
    expect(res.body).toEqual({ error: expected === 409 ? 'Invalid request' : 'Internal server error' })
  })

  it('the agent endpoints answer in JSON too, never a page with a stack trace', async () => {
    const app = appWith({ RESUME_MCP_ENABLED: '1' })
    for (const url of ['/mcp', '/oauth/register', '/oauth/token']) {
      const res = await request(app).post(url).set('Content-Type', 'application/json').send('{"half":')
      expect(res.status, url).toBe(400)
      expect(res.body, url).toEqual({ error: 'Invalid request' })
      expect(res.text, url).not.toContain('node_modules')
    }
  })

  it('keeps the reason for Copy diagnostics, whatever was thrown', async () => {
    await request(failing(new Error('disk I/O error'))).get('/api/resumes').expect(500)
    expect(lastProblem('server')?.message).toBe('disk I/O error')
    await request(failing('just text')).get('/api/resumes').expect(500)
    expect(lastProblem('server')?.message).toBe('just text')
  })
})

describe('where the client is served from', () => {
  const served = (env: Record<string, string>) => {
    const spy = vi.spyOn(express, 'static')
    appWith(env)
    return spy.mock.calls.map(([dir]) => path.resolve(String(dir)))
  }

  it('is dist/ beside the server in production, with nothing configured', () => {
    expect(served({ NODE_ENV: 'production' })).toEqual([path.resolve('dist')])
  })

  it('is the configured folder when there is one, production or not', () => {
    expect(served({ RESUME_CLIENT_DIR: dataDir })).toEqual([path.resolve(dataDir)])
    vi.restoreAllMocks()
    expect(served({ NODE_ENV: 'production', RESUME_CLIENT_DIR: dataDir })).toEqual([path.resolve(dataDir)])
  })

  it('is nowhere in development, where Vite serves it', () => {
    expect(served({ NODE_ENV: 'development' })).toEqual([])
  })
})
