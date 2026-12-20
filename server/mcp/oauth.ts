/**
 * OAuth 2.1 for MCP connectors (the MCP authorization spec): discovery,
 * dynamic client registration, the consent decision, and the code exchange.
 *
 * The flow, end to end:
 *
 *  1. `/mcp` answers 401 with `WWW-Authenticate: Bearer resource_metadata=…`.
 *  2. The client reads `/.well-known/oauth-protected-resource`, then
 *     `/.well-known/oauth-authorization-server`, and registers itself at
 *     `/oauth/register` (public client, PKCE only).
 *  3. It opens the person's browser at `/oauth/authorize?…` — an SPA page
 *     (`components/OAuthConsent.tsx`) that requires the ordinary sign-in and
 *     asks the person what to grant: which resumes, which tier (proposals by
 *     default), how long. Nothing is granted without that click.
 *  4. The page POSTs the decision to `/api/oauth/authorize` (session auth +
 *     CSRF, like every other person action) and is sent back to the client's
 *     redirect URI with a single-use code.
 *  5. The client exchanges code + PKCE verifier at `/oauth/token` for an
 *     ordinary AGENT TOKEN — listed, audited and revocable in Settings like a
 *     pasted one.
 *
 * The person decides the grant; the client's requested `scope` only pre-fills
 * the form. A client asking for `apply` gets `propose` unless the person
 * chooses otherwise.
 */

import express, { Router, type Request, type Response, type RequestHandler } from 'express'
import { createHash } from 'node:crypto'
import type { ResumeDb } from '../persistence/db.js'
import { createAuthMiddleware, viewerOf, authMode } from '../auth/auth.js'
import { AGENT_TIERS, DEFAULT_TTL_DAYS, MAX_TTL_DAYS } from '../agents/agentTokens.js'
import type { AgentTier } from '../auth/accounts.js'
import type { CodeGrant } from '../agents/oauthStore.js'
import type { ConsentInfo, ConsentRedirect } from '../../shared/contracts.js'
import { isMcpEnabled, publicBase } from './protocol.js'

type Rec = Record<string, unknown>

export const SCOPES = ['resumes:read', 'resumes:propose', 'resumes:apply'] as const

const BLOCKED_SCHEMES = new Set(['javascript:', 'data:', 'file:', 'vbscript:', 'about:', 'blob:', 'ftp:', 'ws:', 'wss:'])

function isLoopback(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]'
}

/**
 * Acceptable redirect URIs: https anywhere, http only to loopback (RFC 8252
 * native apps), or a private-use scheme (`cursor://…`). Never a scheme a
 * browser executes or reads locally.
 */
export function validRedirectUri(raw: unknown): boolean {
  if (typeof raw !== 'string' || raw.length > 2000) return false
  let u: URL
  try { u = new URL(raw) } catch { return false }
  if (u.hash) return false
  if (BLOCKED_SCHEMES.has(u.protocol)) return false
  if (u.protocol === 'https:') return true
  if (u.protocol === 'http:') return isLoopback(u.hostname === '::1' ? '[::1]' : u.hostname)
  return /^[a-z][a-z0-9+.-]*:$/.test(u.protocol)
}

/** Exact match, except a loopback redirect may use any port (RFC 8252 §7.3). */
export function redirectMatches(registered: readonly string[], given: string): boolean {
  if (registered.includes(given)) return true
  let g: URL
  try { g = new URL(given) } catch { return false }
  if (g.protocol !== 'http:' || !isLoopback(g.hostname === '::1' ? '[::1]' : g.hostname)) return false
  return registered.some((r) => {
    try {
      const u = new URL(r)
      return u.protocol === 'http:' && u.hostname === g.hostname && u.pathname === g.pathname && u.search === g.search
    } catch { return false }
  })
}

export function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier, 'ascii').digest('base64url')
}

function tierFromScope(scope: unknown): AgentTier {
  const parts = typeof scope === 'string' ? scope.split(/\s+/) : []
  if (parts.includes('resumes:read') && !parts.some((p) => p === 'resumes:propose' || p === 'resumes:apply')) return 'read'
  return 'propose'
}

function oauthError(res: Response, status: number, error: string, description?: string): void {
  res.status(status).json({ error, ...(description ? { error_description: description } : {}) })
}

export function createOAuthRouter(getDb: () => ResumeDb, limiter: RequestHandler): Router {
  const router = Router()
  const authMiddleware = createAuthMiddleware(() => getDb().accounts)
  const off = (res: Response): boolean => {
    if (isMcpEnabled()) return false
    res.status(404).json({ error: 'Not found' })
    return true
  }
  // The consent page is a signed-in person looking at their own app: tell them
  // why, rather than the bare 404 an anonymous client gets.
  const offForPerson = (res: Response): boolean => {
    if (isMcpEnabled()) return false
    res.status(404).json({ error: 'AI agents are turned off here. Turn them on in Settings → AI agents, then connect again from your AI tool.' })
    return true
  }

  const protectedResource = (req: Request, res: Response): void => {
    if (off(res)) return
    const base = publicBase(req)
    res.json({
      resource: `${base}/mcp`,
      authorization_servers: [base],
      bearer_methods_supported: ['header'],
      scopes_supported: SCOPES,
      resource_name: 'Resume Studio',
    })
  }
  router.get('/.well-known/oauth-protected-resource', limiter, protectedResource)
  router.get('/.well-known/oauth-protected-resource/mcp', limiter, protectedResource)

  router.get('/.well-known/oauth-authorization-server', limiter, (req: Request, res: Response): void => {
    if (off(res)) return
    const base = publicBase(req)
    res.json({
      issuer: base,
      authorization_endpoint: `${base}/oauth/authorize`,
      token_endpoint: `${base}/oauth/token`,
      registration_endpoint: `${base}/oauth/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: SCOPES,
    })
  })

  /** RFC 7591 dynamic registration — public clients only. */
  router.post('/oauth/register', limiter, (req: Request, res: Response): void => {
    if (off(res)) return
    const body = (req.body ?? {}) as Rec
    const uris = body.redirect_uris
    if (!Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every(validRedirectUri)) {
      oauthError(res, 400, 'invalid_redirect_uri', 'redirect_uris must be https, loopback http, or a private-use scheme')
      return
    }
    const name = typeof body.client_name === 'string' && body.client_name.trim()
      ? body.client_name.replace(/\s+/g, ' ').trim().slice(0, 80)
      : 'MCP client'
    const client = getDb().oauth.registerClient(name, uris as string[])
    if (!client) { oauthError(res, 503, 'temporarily_unavailable', 'too many registered clients'); return }
    res.status(201).json({
      client_id: client.id,
      client_name: client.name,
      redirect_uris: client.redirect_uris,
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code'],
      response_types: ['code'],
      client_id_issued_at: Math.floor(Date.parse(client.created_at) / 1000),
    })
  })

  /** The consent page's lookup: who is asking, and is the redirect theirs. */
  router.get('/api/oauth/authorize/info', limiter, authMiddleware, (req: Request, res: Response): void => {
    if (offForPerson(res)) return
    const client = getDb().oauth.getClient(String(req.query.client_id ?? ''))
    const redirect = String(req.query.redirect_uri ?? '')
    if (!client || !redirectMatches(client.redirect_uris, redirect)) {
      res.status(400).json({ error: 'Unknown client or redirect address. Start the connection again from your AI tool.' })
      return
    }
    const v = viewerOf(res)
    res.json({
      client_name: client.name,
      redirect_host: (() => { try { return new URL(redirect).host || redirect } catch { return redirect } })(),
      suggested_tier: tierFromScope(req.query.scope),
      can_issue: !(v.userId === null && authMode(getDb().accounts) !== 'open'),
      resumes: getDb().listResumes(v).map((m) => ({ id: m.id, name: m.name, own: v.userId === null || m.owner_id === v.userId })),
    } satisfies ConsentInfo)
  })

  /**
   * The person's decision. Body: { client_id, redirect_uri, code_challenge,
   * code_challenge_method, state, approve, tier, resume_ids, locales?, ttl_days? }.
   * Answers { redirect } — the address to send the browser to.
   */
  router.post('/api/oauth/authorize', limiter, authMiddleware, (req: Request, res: Response): void => {
    if (offForPerson(res)) return
    const db = getDb()
    const v = viewerOf(res)
    const b = (req.body ?? {}) as Rec
    const client = db.oauth.getClient(String(b.client_id ?? ''))
    const redirect = String(b.redirect_uri ?? '')
    if (!client || !redirectMatches(client.redirect_uris, redirect)) { res.status(400).json({ error: 'Unknown client or redirect address' }); return }
    const state = typeof b.state === 'string' ? b.state.slice(0, 500) : ''
    const back = (params: Record<string, string>): void => {
      const u = new URL(redirect)
      for (const [k, val] of Object.entries(params)) u.searchParams.set(k, val)
      if (state) u.searchParams.set('state', state)
      res.json({ redirect: u.toString() } satisfies ConsentRedirect)
    }
    if (b.approve !== true) { back({ error: 'access_denied' }); return }
    if (v.userId === null && authMode(getDb().accounts) !== 'open') { res.status(403).json({ error: 'Sign in as a person to connect an agent.' }); return }
    if (b.code_challenge_method !== 'S256' || typeof b.code_challenge !== 'string' || !/^[A-Za-z0-9_-]{43,128}$/.test(b.code_challenge)) {
      back({ error: 'invalid_request', error_description: 'PKCE S256 is required' })
      return
    }
    const tier = (b.tier ?? 'propose') as AgentTier
    if (!AGENT_TIERS.includes(tier)) { res.status(400).json({ error: 'Invalid tier' }); return }
    let resumeIds: string[] | 'own' = 'own'
    if (Array.isArray(b.resume_ids)) {
      if (!b.resume_ids.length || !b.resume_ids.every((x) => typeof x === 'string' && db.getResume(v, x))) {
        res.status(400).json({ error: 'Choose resumes you can open' }); return
      }
      resumeIds = [...new Set(b.resume_ids as string[])]
    }
    const ttl = typeof b.ttl_days === 'number' && Number.isInteger(b.ttl_days) ? Math.min(Math.max(b.ttl_days, 1), MAX_TTL_DAYS) : DEFAULT_TTL_DAYS
    const locales = Array.isArray(b.locales) && b.locales.length && b.locales.every((l) => typeof l === 'string' && /^[a-z]{2,3}$/.test(l))
      ? (b.locales as string[]) : null
    const grant: CodeGrant = { userId: v.userId, tier, resumeIds, locales, ttlDays: ttl, name: client.name }
    const code = db.oauth.mintCode({ client_id: client.id, redirect_uri: redirect, code_challenge: b.code_challenge, grant })
    back({ code })
  })

  /** Code + PKCE verifier → agent token. Form-encoded per the spec; JSON accepted too. */
  router.post('/oauth/token', limiter, express.urlencoded({ extended: false, limit: '16kb' }), (req: Request, res: Response): void => {
    if (off(res)) return
    const b = (req.body ?? {}) as Rec
    if (b.grant_type !== 'authorization_code') { oauthError(res, 400, 'unsupported_grant_type'); return }
    const db = getDb()
    const code = db.oauth.redeemCode(String(b.code ?? ''))
    if (!code) { oauthError(res, 400, 'invalid_grant', 'code is invalid, expired or already used'); return }
    if (code.client_id !== b.client_id || code.redirect_uri !== b.redirect_uri) { oauthError(res, 400, 'invalid_grant'); return }
    const verifier = typeof b.code_verifier === 'string' ? b.code_verifier : ''
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || pkceChallenge(verifier) !== code.code_challenge) {
      oauthError(res, 400, 'invalid_grant', 'PKCE verification failed')
      return
    }
    // The person may have been disabled between consent and exchange.
    if (code.grant.userId !== null) {
      const user = db.accounts.getUser(code.grant.userId)
      if (!user || user.disabled_at) { oauthError(res, 400, 'invalid_grant'); return }
    } else if (authMode(getDb().accounts) !== 'open') {
      oauthError(res, 400, 'invalid_grant'); return
    }
    const { raw, token } = db.agentTokens.mint({
      userId: code.grant.userId, name: code.grant.name, tier: code.grant.tier,
      resumeIds: code.grant.resumeIds, locales: code.grant.locales, ttlDays: code.grant.ttlDays,
      clientId: code.client_id,
    })
    res.setHeader('Cache-Control', 'no-store')
    res.json({
      access_token: raw,
      token_type: 'Bearer',
      expires_in: Math.max(0, Math.floor((Date.parse(token.expires_at) - Date.now()) / 1000)),
      scope: `resumes:${token.tier}`,
    })
  })

  return router
}
