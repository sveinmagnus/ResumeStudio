/**
 * The `/mcp` endpoint: MCP over Streamable HTTP, stateless, JSON responses.
 *
 * Hand-rolled rather than built on the MCP SDK for the reason this server has
 * no helmet and a hand-rolled SMTP client: a stateless JSON-RPC endpoint with
 * five methods is about a hundred lines, and the SDK would bring an HTTP
 * framework, a JWT library and a JSON-schema validator into a desktop bundle
 * that has none of them. Every input is validated by the op layer anyway.
 *
 * WHAT MAKES A REQUEST AN AGENT:
 *
 *  - The feature is OFF unless the instance turned it on (`RESUME_MCP_ENABLED`,
 *    Settings → AI agents). Off answers 404, as if there were no endpoint.
 *  - ONLY a Bearer AGENT token authenticates (`rsa_…`). A session cookie is
 *    ignored entirely — a browser carries it on every request, so honouring it
 *    would let any page drive this endpoint as the signed-in person — and the
 *    `RESUME_API_TOKEN` service credential is not an agent token, so it fails
 *    to resolve.
 *  - A token with no issuing user (minted on the desktop build) is honoured
 *    only while the instance has no accounts: once accounts exist it would be
 *    owner-strength with nobody behind it.
 *  - The issuing account must still exist and be enabled; the grant then
 *    NARROWS what that person may do (`access.ts`).
 *  - A browser `Origin` that is not this server is refused (the MCP spec's
 *    DNS-rebinding rule); non-browser clients send none.
 */

import { Router, type Request, type Response } from 'express'
import type { Viewer } from '../auth/accounts.js'
import type { ResumeDb } from '../persistence/db.js'
import { authMode, presentedToken } from '../auth/auth.js'
import { grantOf } from '../agents/agentTokens.js'
import { APP_VERSION } from '../version.js'
import { toolsFor, ToolError } from './tools.js'
import { PROMPTS, SERVER_INSTRUCTIONS } from './prompts.js'

type Rec = Record<string, unknown>

export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'] as const
const LATEST = SUPPORTED_PROTOCOL_VERSIONS[0]

/** Calls per token per minute. Successful calls count — a runaway loop succeeds. */
export const MCP_CALLS_PER_MINUTE = 120

export function isMcpEnabled(): boolean {
  const v = process.env.RESUME_MCP_ENABLED?.trim().toLowerCase()
  return v === '1' || v === 'true'
}

/** The public base this server is reached at, for OAuth discovery links. */
export function publicBase(req: Request): string {
  const configured = process.env.RESUME_APP_BASE_URL?.trim().replace(/\/+$/, '')
  if (configured) return configured
  return `${req.protocol}://${req.get('host') ?? 'localhost'}`
}

/** Resolve the agent behind a request, or null. */
export function resolveAgentViewer(db: ResumeDb, req: Request): Viewer | null {
  const raw = presentedToken(req)
  if (!raw) return null
  const token = db.agentTokens.resolve(raw)
  if (!token) return null
  if (token.user_id === null) {
    if (authMode() !== 'open') return null
    return { userId: null, role: 'owner', name: token.name, grant: grantOf(token) }
  }
  const user = db.accounts.getUser(token.user_id)
  if (!user || user.disabled_at) return null
  return { userId: user.id, role: user.role, name: user.display_name, grant: grantOf(token) }
}

function originAllowed(req: Request): boolean {
  const origin = req.headers.origin
  if (!origin) return true
  try {
    return new URL(origin).host === req.headers.host
  } catch {
    return false
  }
}

const windows = new Map<string, number[]>()

function rateLimited(tokenId: string): boolean {
  const now = Date.now()
  const recent = (windows.get(tokenId) ?? []).filter((t) => now - t < 60_000)
  recent.push(now)
  windows.set(tokenId, recent)
  return recent.length > MCP_CALLS_PER_MINUTE
}

/** Test hook: forget the per-token call windows. */
export function resetMcpRateLimits(): void {
  windows.clear()
}

interface RpcError { code: number; message: string; data?: unknown }

function rpcResult(id: unknown, result: unknown): Rec {
  return { jsonrpc: '2.0', id, result }
}

function rpcError(id: unknown, error: RpcError): Rec {
  return { jsonrpc: '2.0', id: id ?? null, error }
}

function toolResult(payload: unknown, isError = false): Rec {
  const text = JSON.stringify(payload, null, 1)
  return {
    content: [{ type: 'text', text }],
    ...(isError ? { isError: true } : { structuredContent: payload }),
  }
}

function handle(db: ResumeDb, viewer: Viewer, msg: unknown): Rec | null {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
    return rpcError(null, { code: -32600, message: 'Invalid Request' })
  }
  const m = msg as Rec
  const isNotification = !('id' in m)
  const method = typeof m.method === 'string' ? m.method : ''
  const params = (m.params && typeof m.params === 'object' && !Array.isArray(m.params)) ? (m.params as Rec) : {}
  if (m.jsonrpc !== '2.0' || !method) {
    return isNotification ? null : rpcError(m.id, { code: -32600, message: 'Invalid Request' })
  }
  if (isNotification) return null

  switch (method) {
    case 'initialize': {
      const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : ''
      const version = (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(asked) ? asked : LATEST
      return rpcResult(m.id, {
        protocolVersion: version,
        capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } },
        serverInfo: { name: 'resume-studio', title: 'Resume Studio', version: APP_VERSION },
        instructions: SERVER_INSTRUCTIONS,
      })
    }
    case 'ping':
      return rpcResult(m.id, {})
    case 'tools/list':
      return rpcResult(m.id, {
        tools: toolsFor(viewer).map((t) => ({
          name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations,
        })),
      })
    case 'tools/call': {
      const name = typeof params.name === 'string' ? params.name : ''
      const tool = toolsFor(viewer).find((t) => t.name === name)
      if (!tool) return rpcError(m.id, { code: -32602, message: `Unknown tool: ${name}` })
      const args = (params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments))
        ? (params.arguments as Rec) : {}
      try {
        return rpcResult(m.id, toolResult(tool.run({ db, viewer }, args)))
      } catch (err) {
        if (err instanceof ToolError) {
          let payload: unknown = { error: err.message }
          try { payload = JSON.parse(err.message) as unknown } catch { /* plain message */ }
          return rpcResult(m.id, toolResult(payload, true))
        }
        console.error('[mcp] tool failed:', err)
        return rpcResult(m.id, toolResult({ error: 'internal error' }, true))
      }
    }
    case 'prompts/list':
      return rpcResult(m.id, {
        prompts: PROMPTS.map((p) => ({ name: p.name, title: p.title, description: p.description, arguments: p.arguments })),
      })
    case 'prompts/get': {
      const p = PROMPTS.find((x) => x.name === params.name)
      if (!p) return rpcError(m.id, { code: -32602, message: 'Unknown prompt' })
      const args = (params.arguments && typeof params.arguments === 'object') ? (params.arguments as Rec) : {}
      return rpcResult(m.id, {
        description: p.description,
        messages: [{ role: 'user', content: { type: 'text', text: p.build(args) } }],
      })
    }
    default:
      return rpcError(m.id, { code: -32601, message: `Method not found: ${method}` })
  }
}

export function createMcpRouter(getDb: () => ResumeDb): Router {
  const router = Router()

  router.all('/', (req: Request, res: Response): void => {
    if (!isMcpEnabled()) {
      res.status(404).json({ error: 'Not found' })
      return
    }
    if (!originAllowed(req)) {
      res.status(403).json({ error: 'Origin not allowed' })
      return
    }
    if (req.method !== 'POST') {
      // Stateless server: no SSE stream to open, no session to delete.
      res.setHeader('Allow', 'POST')
      res.status(405).json({ error: 'Method not allowed' })
      return
    }
    const db = getDb()
    const viewer = resolveAgentViewer(db, req)
    if (!viewer?.grant) {
      res.setHeader('WWW-Authenticate', `Bearer resource_metadata="${publicBase(req)}/.well-known/oauth-protected-resource"`)
      res.status(401).json({ error: 'Unauthorized' })
      return
    }
    const pv = req.headers['mcp-protocol-version']
    if (typeof pv === 'string' && !(SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(pv)) {
      res.status(400).json({ error: `Unsupported MCP-Protocol-Version: ${pv}` })
      return
    }
    if (rateLimited(viewer.grant.tokenId)) {
      res.setHeader('Retry-After', '60')
      res.status(429).json({ error: 'Too many requests' })
      return
    }

    const body: unknown = req.body
    if (Array.isArray(body)) {
      if (!body.length || body.length > 20) {
        res.status(400).json(rpcError(null, { code: -32600, message: 'Invalid batch' }))
        return
      }
      const out = body.map((msg) => handle(db, viewer, msg)).filter((r): r is Rec => r !== null)
      if (!out.length) { res.status(202).end(); return }
      res.json(out)
      return
    }
    const out = handle(db, viewer, body)
    if (!out) { res.status(202).end(); return }
    res.json(out)
  })

  return router
}
