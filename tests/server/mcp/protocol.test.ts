/**
 * The MCP endpoint on an OPEN instance — the desktop build, where there are no
 * accounts and the agent token has no person behind it. tests/server/mcp.test.ts
 * runs everything against an instance with accounts, so this path (the one most
 * people use) had no test of its own. Here: the desktop token is accepted, and
 * the transport rules — Origin, protocol version, rate limit, JSON-RPC shapes,
 * batches and prompts — each answer for themselves.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import request from 'supertest'
import type { Express } from 'express'
import type { ResumeDb } from '../../../server/persistence/db'
import {
  resetMcpRateLimits, resolveAgentViewer, publicBase, MCP_CALLS_PER_MINUTE, SUPPORTED_PROTOCOL_VERSIONS,
} from '../../../server/mcp/protocol'
import { emptyStore } from '../../fixtures'

let app: Express
let db: ResumeDb

beforeAll(async () => {
  process.env.RESUME_DB_PATH = ':memory:'
  process.env.RESUME_RATE_LIMIT_MAX = '1000000'
  process.env.RESUME_MCP_ENABLED = '1'
  delete process.env.RESUME_API_TOKEN
  const { createApp } = await import('../../../server/app')
  const { getDefaultDb } = await import('../../../server/persistence/db')
  app = createApp()
  db = getDefaultDb()
  db.createResume({ userId: null, role: 'owner', name: null }, { name: 'Mine', data: emptyStore() as never })
})

afterAll(() => {
  for (const k of ['RESUME_DB_PATH', 'RESUME_RATE_LIMIT_MAX', 'RESUME_MCP_ENABLED']) delete process.env[k]
  vi.unstubAllEnvs()
})

beforeEach(() => resetMcpRateLimits())

const desktopToken = () => db.agentTokens.mint({ userId: null, name: 'Desktop agent', tier: 'propose', resumeIds: 'own' }).raw
const post = (token: string | null, body: unknown, headers: Record<string, string> = {}) => {
  const r = request(app).post('/mcp')
  if (token) r.set('Authorization', `Bearer ${token}`)
  for (const [k, v] of Object.entries(headers)) r.set(k, v)
  return r.send(body as object)
}
const rpc = (token: string, method: string, params?: Record<string, unknown>, id: unknown = 1) =>
  post(token, { jsonrpc: '2.0', id, method, ...(params ? { params } : {}) })

describe('who may call', () => {
  it('accepts a desktop (no-person) token on an open instance', async () => {
    const res = await rpc(desktopToken(), 'ping')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ jsonrpc: '2.0', id: 1, result: {} })
  })

  it('resolves the desktop token to the owner, carrying its grant', () => {
    const raw = desktopToken()
    const v = resolveAgentViewer(db, { headers: { authorization: `Bearer ${raw}` } } as never)
    expect(v).toMatchObject({ userId: null, role: 'owner', name: 'Desktop agent', grant: { tier: 'propose', resumeIds: 'own' } })
  })

  it('answers no token, or an unknown one, with 401 and where to find OAuth', async () => {
    for (const res of [await post(null, { jsonrpc: '2.0', id: 1, method: 'ping' }), await rpc('rsa_nope', 'ping')]) {
      expect(res.status).toBe(401)
      expect(res.headers['www-authenticate']).toMatch(/^Bearer resource_metadata=".*\/\.well-known\/oauth-protected-resource"$/)
    }
  })

  it('names the configured public address in that header when there is one', async () => {
    vi.stubEnv('RESUME_APP_BASE_URL', 'https://cv.example.com/')
    const res = await rpc('rsa_nope', 'ping')
    expect(res.headers['www-authenticate']).toBe('Bearer resource_metadata="https://cv.example.com/.well-known/oauth-protected-resource"')
    vi.unstubAllEnvs()
    process.env.RESUME_MCP_ENABLED = '1'
    expect(publicBase({ protocol: 'http', get: () => undefined } as never)).toBe('http://localhost')
  })

  it('is absent while MCP is off', async () => {
    process.env.RESUME_MCP_ENABLED = ''
    expect((await rpc(desktopToken(), 'ping')).status).toBe(404)
    process.env.RESUME_MCP_ENABLED = '1'
  })
})

describe('Origin', () => {
  it('allows no Origin and a same-host one, and refuses another host or a malformed one', async () => {
    const t = desktopToken()
    const ping = { jsonrpc: '2.0', id: 1, method: 'ping' }
    expect((await post(t, ping, { Host: 'cv.local', Origin: 'http://cv.local' })).status).toBe(200)
    expect((await post(t, ping, { Host: 'cv.local', Origin: 'http://cv.local.evil.example' })).status).toBe(403)
    expect((await post(t, ping, { Host: 'cv.local', Origin: 'null' })).status).toBe(403)
    expect((await post(t, ping, { Host: 'cv.local' })).status).toBe(200)
  })
})

describe('MCP-Protocol-Version', () => {
  it('accepts every supported version and refuses any other', async () => {
    const t = desktopToken()
    for (const v of SUPPORTED_PROTOCOL_VERSIONS) {
      expect((await post(t, { jsonrpc: '2.0', id: 1, method: 'ping' }, { 'MCP-Protocol-Version': v })).status).toBe(200)
    }
    const res = await post(t, { jsonrpc: '2.0', id: 1, method: 'ping' }, { 'MCP-Protocol-Version': '2024-01-01' })
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('Unsupported MCP-Protocol-Version: 2024-01-01')
  })

  it('initialize answers the asked version when supported, else the latest', async () => {
    const t = desktopToken()
    expect((await rpc(t, 'initialize', { protocolVersion: '2025-03-26' })).body.result.protocolVersion).toBe('2025-03-26')
    const latest = (await rpc(t, 'initialize', { protocolVersion: '1999-01-01' })).body.result
    expect(latest.protocolVersion).toBe(SUPPORTED_PROTOCOL_VERSIONS[0])
    expect(latest.capabilities).toEqual({ tools: { listChanged: false }, prompts: { listChanged: false } })
    expect((await rpc(t, 'initialize')).body.result.protocolVersion).toBe(SUPPORTED_PROTOCOL_VERSIONS[0])
  })
})

describe('rate limit', () => {
  it('allows exactly the per-minute budget, per token, then says when to retry', async () => {
    const a = desktopToken()
    const b = desktopToken()
    for (let i = 0; i < MCP_CALLS_PER_MINUTE; i++) expect((await rpc(a, 'ping')).status).toBe(200)
    const over = await rpc(a, 'ping')
    expect(over.status).toBe(429)
    expect(over.headers['retry-after']).toBe('60')
    expect((await rpc(b, 'ping')).status).toBe(200)
  })

  it('forgets calls older than a minute', async () => {
    const t = desktopToken()
    const spy = vi.spyOn(Date, 'now')
    spy.mockReturnValue(1_000_000)
    for (let i = 0; i < MCP_CALLS_PER_MINUTE; i++) await rpc(t, 'ping')
    spy.mockReturnValue(1_000_000 + 59_999)
    expect((await rpc(t, 'ping')).status).toBe(429)
    spy.mockReturnValue(1_000_000 + 60_000 + 59_999)
    expect((await rpc(t, 'ping')).status).toBe(200)
    spy.mockRestore()
  })
})

describe('JSON-RPC shapes', () => {
  it('refuses a message that is not an object, with a null id', async () => {
    const t = desktopToken()
    const res = await post(t, [1, null, 'x'])
    expect(res.body).toEqual([1, 2, 3].map(() => ({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } })))
  })

  it('refuses a request without jsonrpc 2.0 or a method, keeping its id; a notification gets nothing', async () => {
    const t = desktopToken()
    expect((await post(t, { id: 7, method: 'ping' })).body).toEqual({ jsonrpc: '2.0', id: 7, error: { code: -32600, message: 'Invalid Request' } })
    expect((await post(t, { jsonrpc: '2.0', id: 8 })).body.error.code).toBe(-32600)
    expect((await post(t, { jsonrpc: '2.0', id: 9, method: 5 })).body.error.code).toBe(-32600)
    expect((await post(t, { jsonrpc: '1.0', method: 'ping' })).status).toBe(202)
  })

  it('batches: 1-20 messages, notifications answered by nothing', async () => {
    const t = desktopToken()
    const ping = (id: number) => ({ jsonrpc: '2.0', id, method: 'ping' })
    expect((await post(t, Array.from({ length: 20 }, (_, i) => ping(i)))).body).toHaveLength(20)
    for (const bad of [[], Array.from({ length: 21 }, (_, i) => ping(i))]) {
      const res = await post(t, bad)
      expect(res.status).toBe(400)
      expect(res.body).toEqual({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid batch' } })
    }
    const notes = await post(t, [{ jsonrpc: '2.0', method: 'notifications/initialized' }, { jsonrpc: '2.0', method: 'notifications/cancelled' }])
    expect(notes.status).toBe(202)
    const mixed = await post(t, [{ jsonrpc: '2.0', method: 'notifications/initialized' }, ping(3)])
    expect(mixed.body).toEqual([{ jsonrpc: '2.0', id: 3, result: {} }])
  })

  it('tools/call: an unknown tool is an invalid-params error; non-object arguments read as none', async () => {
    const t = desktopToken()
    expect((await rpc(t, 'tools/call', { name: 'delete_resume', arguments: {} })).body.error).toEqual({ code: -32602, message: 'Unknown tool: delete_resume' })
    expect((await rpc(t, 'tools/call', { arguments: {} })).body.error).toEqual({ code: -32602, message: 'Unknown tool: ' })
    const listed = (await rpc(t, 'tools/call', { name: 'list_resumes', arguments: ['x'] })).body.result
    expect(listed.isError).toBeFalsy()
    expect((listed.structuredContent.resumes as unknown[]).length).toBe(1)
    // A tool's own refusal comes back as a tool result flagged isError.
    const refused = (await rpc(t, 'tools/call', { name: 'get_items', arguments: { resume_id: 'ghost', section: 'projects' } })).body.result
    expect(refused.isError).toBe(true)
  })
})

describe('prompts', () => {
  it('lists the prompts with their arguments', async () => {
    const prompts = (await rpc(desktopToken(), 'prompts/list')).body.result.prompts as Array<{ name: string; arguments: unknown[] }>
    expect(prompts.map((p) => p.name)).toEqual(expect.arrayContaining(['tailor_for_posting', 'add_project_from_notes', 'translate_missing']))
    expect(prompts.every((p) => Array.isArray(p.arguments) && p.arguments.length > 0)).toBe(true)
  })

  it('builds a prompt from its arguments, and refuses an unknown one', async () => {
    const t = desktopToken()
    const got = (await rpc(t, 'prompts/get', { name: 'translate_missing', arguments: { resume_id: 'r-1', locale: 'no' } })).body.result
    expect(got.messages).toHaveLength(1)
    expect(got.messages[0]).toMatchObject({ role: 'user', content: { type: 'text' } })
    expect(got.messages[0].content.text).toContain('r-1')
    const bare = (await rpc(t, 'prompts/get', { name: 'translate_missing' })).body.result
    expect(bare.messages).toHaveLength(1)
    const unknown = (await rpc(t, 'prompts/get', { name: 'nope' })).body
    expect(unknown.error).toEqual({ code: -32602, message: 'Unknown prompt' })
  })
})
