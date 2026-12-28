/**
 * @vitest-environment jsdom
 *
 * The person's side of external agents: every call's method, URL, body and
 * CSRF echo, and how a failure reaches the caller. A wrong method or a missing
 * CSRF header here is a Settings button that silently does nothing.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { agentApi } from '../../../src/lib/agents/agentApi'
import { UnauthorizedError } from '../../../src/lib/sync/api'

function mockRes(status: number, body?: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: body === undefined ? async () => { throw new SyntaxError('empty') } : async () => body,
  } as unknown as Response
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchMock = vi.fn().mockResolvedValue(mockRes(200, {}))
  vi.stubGlobal('fetch', fetchMock)
  document.cookie = 'rs_csrf=tok%20123; path=/'
})
afterEach(() => {
  vi.unstubAllGlobals()
  document.cookie = 'rs_csrf=; Max-Age=0; path=/'
})

function call(n = 0): { url: string; init: RequestInit; headers: Record<string, string> } {
  const [url, init] = fetchMock.mock.calls[n] as [string, RequestInit]
  return { url, init, headers: init.headers as Record<string, string> }
}

describe('agentApi requests', () => {
  const cases: Array<[string, () => Promise<unknown>, string, string, unknown]> = [
    ['status', () => agentApi.status(), 'GET', '/api/agents/status', undefined],
    ['setEnabled', () => agentApi.setEnabled(true), 'PUT', '/api/settings', { mcp_enabled: true }],
    ['tokens', () => agentApi.tokens(), 'GET', '/api/agents/tokens', undefined],
    ['issue', () => agentApi.issue({ name: 'Laptop', tier: 'propose', resume_ids: 'own', ttl_days: 30 }),
      'POST', '/api/agents/tokens', { name: 'Laptop', tier: 'propose', resume_ids: 'own', ttl_days: 30 }],
    ['revoke', () => agentApi.revoke('a/b'), 'DELETE', '/api/agents/tokens/a%2Fb', undefined],
    ['audit', () => agentApi.audit('a b'), 'GET', '/api/agents/tokens/a%20b/audit', undefined],
    ['resumeState', () => agentApi.resumeState('r/1'), 'GET', '/api/agents/resumes/r%2F1/changesets', undefined],
    ['setResumeAccess', () => agentApi.setResumeAccess('r/1', 'blocked'), 'PUT', '/api/agents/resumes/r%2F1/access', { agents: 'blocked' }],
    ['resolve', () => agentApi.resolve('c/1', { accepted: [0], rejected: [1], stale: [] }),
      'POST', '/api/agents/changesets/c%2F1/resolve', { accepted: [0], rejected: [1], stale: [] }],
    ['review', () => agentApi.review('c/1'), 'POST', '/api/agents/changesets/c%2F1/review', undefined],
    ['review of named entries', () => agentApi.review('c/1', [0, 2]), 'POST', '/api/agents/changesets/c%2F1/review', { entries: [0, 2] }],
    ['revert', () => agentApi.revert('c/1', { reverted: [2] }),
      'POST', '/api/agents/changesets/c%2F1/revert', { reverted: [2] }],
    ['consentInfo', () => agentApi.consentInfo({ client_id: 'c&1', redirect_uri: 'https://x.example/cb', scope: 'resumes:read' }),
      'GET', '/api/oauth/authorize/info?client_id=c%261&redirect_uri=https%3A%2F%2Fx.example%2Fcb&scope=resumes%3Aread', undefined],
    ['consent', () => agentApi.consent({ client_id: 'c', approve: true }), 'POST', '/api/oauth/authorize', { client_id: 'c', approve: true }],
  ]

  for (const [name, run, method, url, body] of cases) {
    it(`${name}: ${method} ${url}`, async () => {
      await run()
      const c = call()
      expect(c.url).toBe(url)
      expect(c.init.method).toBe(method)
      expect(c.init.credentials).toBe('same-origin')
      if (body === undefined) {
        expect(c.init.body).toBeUndefined()
        expect(c.headers['Content-Type']).toBeUndefined()
      } else {
        expect(JSON.parse(String(c.init.body))).toEqual(body)
        expect(c.headers['Content-Type']).toBe('application/json')
      }
      // The double-submit echo goes on every state-changing request, and only
      // those — a GET carries no token to leak into a log or a cache.
      if (method === 'GET') expect(c.headers['x-csrf-token']).toBeUndefined()
      else expect(c.headers['x-csrf-token']).toBe('tok 123')
    })
  }
})

describe('agentApi responses', () => {
  it('unwraps the token and audit lists', async () => {
    fetchMock.mockResolvedValueOnce(mockRes(200, { tokens: [{ id: 't1' }] }))
    await expect(agentApi.tokens()).resolves.toEqual([{ id: 't1' }])
    fetchMock.mockResolvedValueOnce(mockRes(200, { entries: [{ tool: 'get_items' }] }))
    await expect(agentApi.audit('t1')).resolves.toEqual([{ tool: 'get_items' }])
  })

  it('returns the parsed body as is', async () => {
    fetchMock.mockResolvedValueOnce(mockRes(200, { enabled: true, endpoint: '/mcp', can_issue: false }))
    await expect(agentApi.status()).resolves.toEqual({ enabled: true, endpoint: '/mcp', can_issue: false })
  })

  it('an empty success body is null, not an error', async () => {
    fetchMock.mockResolvedValueOnce(mockRes(204))
    await expect(agentApi.revoke('t1')).resolves.toBeNull()
  })

  it('a 401 is the signed-out error the app routes to the sign-in screen', async () => {
    fetchMock.mockResolvedValueOnce(mockRes(401, { error: 'nope' }))
    await expect(agentApi.status()).rejects.toBeInstanceOf(UnauthorizedError)
  })

  it('a failure carries the server message, or the status when there is none', async () => {
    fetchMock.mockResolvedValueOnce(mockRes(409, { error: 'already resolved' }))
    await expect(agentApi.review('c1')).rejects.toThrow(/^already resolved$/)
    fetchMock.mockResolvedValueOnce(mockRes(500))
    await expect(agentApi.review('c1')).rejects.toThrow(/^Request failed \(500\)$/)
    fetchMock.mockResolvedValueOnce(mockRes(403, { error: '' }))
    await expect(agentApi.review('c1')).rejects.toThrow(/^Request failed \(403\)$/)
  })
})

describe('CSRF cookie reading', () => {
  it('sends no header when there is no cookie', async () => {
    document.cookie = 'rs_csrf=; Max-Age=0; path=/'
    await agentApi.review('c1')
    expect(call().headers['x-csrf-token']).toBeUndefined()
  })

  it('finds the cookie among others, and not inside another cookie\'s name', async () => {
    document.cookie = 'rs_csrf=; Max-Age=0; path=/'
    document.cookie = 'xrs_csrf=wrong; path=/'
    document.cookie = 'other=1; path=/'
    await agentApi.review('c1')
    expect(call(0).headers['x-csrf-token']).toBeUndefined()
    document.cookie = 'rs_csrf=right; path=/'
    await agentApi.review('c1')
    expect(call(1).headers['x-csrf-token']).toBe('right')
    document.cookie = 'xrs_csrf=; Max-Age=0; path=/'
    document.cookie = 'other=; Max-Age=0; path=/'
  })

  it('a cookie that does not decode sends no header rather than throwing', async () => {
    document.cookie = 'rs_csrf=%E0%A4%A; path=/'
    await agentApi.review('c1')
    expect(call().headers['x-csrf-token']).toBeUndefined()
  })
})
