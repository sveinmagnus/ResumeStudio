/**
 * The PERSON's side of external agents (mounted at /api/agents, behind the
 * ordinary session auth): issue and revoke agent tokens, read the inbox of
 * changesets, and record what the person decided.
 *
 * Applying an accepted proposal, or reverting an applied one, happens in the
 * BROWSER (`shared/agentPatches.ts` through `replaceData`), so it lands as
 * one undo step and saves through the normal path with its conflict handling.
 * These routes only record the outcome. That is safe to take from the client
 * because the client here is the person themselves, authenticated, acting on a
 * resume they may write — the same trust every save already carries.
 *
 * Nothing here is reachable with an agent token: `/mcp` is the only place one
 * authenticates, and the session middleware never produces a grant.
 */

import { Router, type Request, type Response } from 'express'
import { viewerOf, authMode } from '../auth/auth.js'
import { type ResumeDb } from '../persistence/db.js'
import { canWrite } from '../auth/access.js'
import { AGENT_TIERS, DEFAULT_TTL_DAYS, MAX_TTL_DAYS, type AgentTokenRow } from '../agents/agentTokens.js'
import type { AgentTier, Viewer } from '../auth/accounts.js'
import type { Changeset, EntryState } from '../agents/agentStore.js'
import { isMcpEnabled, publicBase } from '../mcp/protocol.js'
import { bodyOf } from '../http/body.js'
import type {
  AgentStatus, AgentToken, AgentTokenList, AuditList, IssuedAgentToken, ResumeAgentState,
} from '../../shared/contracts.js'

export function createAgentsRouter(getDb: () => ResumeDb): Router {
  const router = Router()

  type Rec = Record<string, unknown>

  /**
   * Who may hold agent tokens. A real person, or the desktop user on an install
   * with no accounts. A service credential (`RESUME_API_TOKEN`) is nobody, and a
   * token it issued would be a credential with no one to answer for it.
   */
  function issuer(res: Response): Viewer | null {
    const v = viewerOf(res)
    if (v.grant) return null
    if (v.userId === null && authMode(getDb().accounts) !== 'open') return null
    return v
  }

  function tokenView(t: AgentTokenRow): AgentToken {
    return {
      id: t.id, name: t.name, tier: t.tier, resume_ids: t.resume_ids, view_id: t.view_id,
      locales: t.locales, created_at: t.created_at, expires_at: t.expires_at,
      last_used_at: t.last_used_at, revoked_at: t.revoked_at, via_oauth: t.client_id !== null,
      active: !t.revoked_at && Date.parse(t.expires_at) > Date.now(),
    }
  }

  function ownsToken(v: Viewer, t: AgentTokenRow): boolean {
    return t.user_id === v.userId
  }

  /** GET /api/agents/status — is MCP on, and where is it. */
  router.get('/status', (req: Request, res: Response): void => {
    res.json({
      enabled: isMcpEnabled(),
      endpoint: `${publicBase(req)}/mcp`,
      can_issue: issuer(res) !== null,
    } satisfies AgentStatus)
  })

  /** GET /api/agents/tokens — the caller's own agent tokens. */
  router.get('/tokens', (_req: Request, res: Response): void => {
    const v = issuer(res)
    if (!v) { res.json({ tokens: [] } satisfies AgentTokenList); return }
    res.json({ tokens: getDb().agentTokens.list(v.userId).map(tokenView) } satisfies AgentTokenList)
  })

  /**
   * POST /api/agents/tokens — issue one. The raw value is returned ONCE.
   * Body: { name, tier, resume_ids: 'own' | string[], view_id?, locales?, ttl_days? }
   */
  router.post('/tokens', (req: Request, res: Response): void => {
    const v = issuer(res)
    if (!v) { res.status(403).json({ error: 'Agent tokens are issued by a signed-in person.' }); return }
    if (!isMcpEnabled()) { res.status(409).json({ error: 'Turn on external agents (MCP) in Settings first.' }); return }
    const body = bodyOf(req)
    const db = getDb()

    const name = typeof body.name === 'string' ? body.name.replace(/\s+/g, ' ').trim() : ''
    if (!name || name.length > 80) { res.status(400).json({ error: 'Give the token a name (1-80 characters), e.g. "Claude Code on my laptop".' }); return }

    // Proposals are the default: a token that writes directly is an explicit choice.
    const tier = (body.tier ?? 'propose') as AgentTier
    if (!AGENT_TIERS.includes(tier)) { res.status(400).json({ error: 'tier must be read, propose or apply' }); return }

    let resumeIds: string[] | 'own'
    if (body.resume_ids === 'own' || body.resume_ids === undefined) {
      resumeIds = 'own'
    } else if (Array.isArray(body.resume_ids) && body.resume_ids.length && body.resume_ids.length <= 200
      && body.resume_ids.every((x) => typeof x === 'string')) {
      resumeIds = [...new Set(body.resume_ids as string[])]
      // Every listed resume must be one this person can see now — a token can
      // never name a resume its issuer could not open.
      for (const id of resumeIds) {
        if (!db.getResume(v, id)) { res.status(400).json({ error: `Unknown resume ${id}` }); return }
      }
    } else {
      res.status(400).json({ error: 'resume_ids must be "own" or a list of resume ids' }); return
    }

    let viewId: string | null = null
    if (body.view_id !== undefined && body.view_id !== null) {
      if (typeof body.view_id !== 'string' || resumeIds === 'own' || resumeIds.length !== 1) {
        res.status(400).json({ error: 'A view-scoped token names exactly one resume and one of its views.' }); return
      }
      const full = db.getResume(v, resumeIds[0])
      const views = Array.isArray(full?.data.views) ? (full.data.views as Rec[]) : []
      if (!views.some((x) => x && x.id === body.view_id)) { res.status(400).json({ error: 'Unknown view' }); return }
      viewId = body.view_id
    }

    let locales: string[] | null = null
    if (Array.isArray(body.locales)) {
      if (!body.locales.every((l) => typeof l === 'string' && /^[a-z]{2,3}$/.test(l))) {
        res.status(400).json({ error: 'locales must be language codes' }); return
      }
      locales = body.locales.length ? [...new Set(body.locales as string[])] : null
    }

    const ttl = typeof body.ttl_days === 'number' ? body.ttl_days : DEFAULT_TTL_DAYS
    if (!Number.isInteger(ttl) || ttl < 1 || ttl > MAX_TTL_DAYS) {
      res.status(400).json({ error: `ttl_days must be 1-${MAX_TTL_DAYS}` }); return
    }

    const { raw, token } = db.agentTokens.mint({
      userId: v.userId, name, tier, resumeIds, viewId, locales, ttlDays: ttl,
    })
    res.status(201).json({ token: raw, info: tokenView(token), endpoint: `${publicBase(req)}/mcp` } satisfies IssuedAgentToken)
  })

  /** DELETE /api/agents/tokens/:id — revoke. Your own, or any as an instance owner. */
  router.delete('/tokens/:id', (req: Request<{ id: string }>, res: Response): void => {
    const v = issuer(res)
    const db = getDb()
    const t = db.agentTokens.get(req.params.id)
    if (!v || !t || !(ownsToken(v, t) || (v.role === 'owner' && v.userId !== null))) {
      res.status(404).json({ error: 'Not found' }); return
    }
    db.agentTokens.revoke(t.id)
    res.json({ revoked: t.id })
  })

  /** GET /api/agents/tokens/:id/audit — what a token of yours did. */
  router.get('/tokens/:id/audit', (req: Request<{ id: string }>, res: Response): void => {
    const v = issuer(res)
    const db = getDb()
    const t = db.agentTokens.get(req.params.id)
    if (!v || !t || !ownsToken(v, t)) { res.status(404).json({ error: 'Not found' }); return }
    res.json({ entries: db.agents.listAudit(t.id, 200) } satisfies AuditList)
  })

  /** The changeset, if the caller may act on its resume (`write` for decisions). */
  function changesetFor(res: Response, id: string, need: 'read' | 'write'): Changeset | null {
    const v = viewerOf(res)
    const db = getDb()
    const cs = db.agents.getChangeset(id)
    if (!cs) return null
    const full = db.getResume(v, cs.resume_id)
    if (!full) return null
    if (need === 'write' && !canWrite(v, { ...full.meta, id: full.meta.id })) return null
    return cs
  }

  function indexList(v: unknown, max: number): number[] | null {
    if (v === undefined) return []
    if (!Array.isArray(v) || v.some((x) => !Number.isInteger(x) || (x as number) < 0 || (x as number) >= max)) return null
    return v as number[]
  }

  /** Whether an applied addition is still waiting for a person to look at it. */
  function anyUnchecked(entries: readonly { state: EntryState; reviewed?: boolean }[]): boolean {
    return entries.some((e) => e.state === 'applied' && !e.reviewed)
  }

  /** GET /api/agents/resumes/:id/changesets — the inbox and the applied history for one resume. */
  router.get('/resumes/:id/changesets', (req: Request<{ id: string }>, res: Response): void => {
    const v = viewerOf(res)
    const db = getDb()
    const full = db.getResume(v, req.params.id)
    if (!full) { res.status(404).json({ error: 'Not found' }); return }
    res.json({
      agents: full.meta.agents,
      can_write: canWrite(v, { ...full.meta, id: full.meta.id }),
      changesets: db.agents.listChangesets(full.meta.id, { limit: 200 }),
    } satisfies ResumeAgentState)
  })

  /** PUT /api/agents/resumes/:id/access — allow or refuse agents on this resume. */
  router.put('/resumes/:id/access', (req: Request<{ id: string }>, res: Response): void => {
    const value = bodyOf(req).agents
    if (value !== 'allowed' && value !== 'blocked') { res.status(400).json({ error: 'agents must be allowed or blocked' }); return }
    if (!getDb().setAgentAccess(viewerOf(res), req.params.id, value)) { res.status(404).json({ error: 'Not found' }); return }
    res.json({ agents: value })
  })

  /**
   * POST /api/agents/changesets/:id/resolve — record the person's decisions on a
   * pending changeset, after the browser applied the accepted entries.
   * Body: { accepted: number[], rejected: number[], stale: number[] }
   *
   * Decisions may be PARTIAL: the inbox groups changes by the item they touch,
   * so accepting one item decides only that item's entries of a changeset that
   * also touched others. Entries not named stay pending, and so does the
   * changeset until every entry is decided. Only a pending entry can be decided.
   */
  router.post('/changesets/:id/resolve', (req: Request<{ id: string }>, res: Response): void => {
    const cs = changesetFor(res, req.params.id, 'write')
    if (!cs) { res.status(404).json({ error: 'Not found' }); return }
    if (cs.status !== 'pending') { res.status(409).json({ error: `Changeset is ${cs.status}` }); return }
    const body = bodyOf(req)
    const accepted = indexList(body.accepted, cs.entries.length)
    const rejected = indexList(body.rejected, cs.entries.length)
    const stale = indexList(body.stale, cs.entries.length)
    if (!accepted || !rejected || !stale) { res.status(400).json({ error: 'Invalid entry indexes' }); return }
    const named = [...accepted, ...rejected, ...stale]
    // One entry, one decision: with an index under both `accepted` and
    // `rejected` the stored state would be whichever list happened to be
    // written last, not anything the person chose.
    if (new Set(named).size !== named.length) { res.status(400).json({ error: 'An entry is named more than once' }); return }
    if (named.some((i) => cs.entries[i].state !== 'pending')) {
      res.status(409).json({ error: 'An entry named here was already decided' })
      return
    }
    const state = new Map<number, EntryState>()
    for (const i of rejected) state.set(i, 'rejected')
    for (const i of stale) state.set(i, 'stale')
    for (const i of accepted) state.set(i, 'applied')
    const entries = cs.entries.map((e, i) => ({ ...e, state: state.get(i) ?? e.state }))
    const now = new Date().toISOString()
    if (entries.some((e) => e.state === 'pending')) {
      getDb().agents.updateChangeset(cs.id, { entries })
      res.json({ ok: true, status: 'pending' })
      return
    }
    const nApplied = entries.filter((e) => e.state === 'applied').length
    const status = nApplied === 0 ? 'rejected' : nApplied === entries.length ? 'applied' : 'partial'
    getDb().agents.updateChangeset(cs.id, {
      entries,
      status,
      resolved_at: now,
      resolved_by: viewerOf(res).name ?? 'you',
      // The person read every accepted entry; nothing here is unreviewed.
      reviewed_at: now,
    })
    res.json({ ok: true, status })
  })

  /**
   * POST /api/agents/changesets/:id/review — "looks right" on an applied changeset.
   * Body: { entries?: number[] } names single entries; without it, all of them.
   * The changeset counts as reviewed once no applied entry is left unchecked.
   */
  router.post('/changesets/:id/review', (req: Request<{ id: string }>, res: Response): void => {
    const cs = changesetFor(res, req.params.id, 'write')
    if (!cs) { res.status(404).json({ error: 'Not found' }); return }
    if (cs.status !== 'applied' && cs.status !== 'partial') { res.status(409).json({ error: `Changeset is ${cs.status}` }); return }
    const named = bodyOf(req).entries
    const only = indexList(named, cs.entries.length)
    if (!only) { res.status(400).json({ error: 'Invalid entry indexes' }); return }
    const set = named === undefined ? null : new Set(only)
    const entries = cs.entries.map((e, i) => (e.state === 'applied' && (!set || set.has(i)) ? { ...e, reviewed: true } : e))
    getDb().agents.updateChangeset(cs.id, { entries, ...(anyUnchecked(entries) ? {} : { reviewed_at: new Date().toISOString() }) })
    res.json({ ok: true })
  })

  /**
   * POST /api/agents/changesets/:id/revert — record a revert the browser performed.
   * Body: { reverted: number[], stale: number[] } — stale = edited since, left
   * alone and counted as checked. Entries named in neither stay unreviewed.
   */
  router.post('/changesets/:id/revert', (req: Request<{ id: string }>, res: Response): void => {
    const cs = changesetFor(res, req.params.id, 'write')
    if (!cs) { res.status(404).json({ error: 'Not found' }); return }
    if (cs.status !== 'applied' && cs.status !== 'partial') { res.status(409).json({ error: `Changeset is ${cs.status}` }); return }
    const body = bodyOf(req)
    const reverted = indexList(body.reverted, cs.entries.length)
    const stale = indexList(body.stale, cs.entries.length)
    if (!reverted || !stale) { res.status(400).json({ error: 'Invalid entry indexes' }); return }
    const entries = cs.entries.map((e, i) => {
      if (e.state !== 'applied') return e
      if (reverted.includes(i)) return { ...e, state: 'reverted' as const }
      return stale.includes(i) ? { ...e, reviewed: true } : e
    })
    const now = new Date().toISOString()
    getDb().agents.updateChangeset(cs.id, {
      entries,
      status: entries.some((e) => e.state === 'applied') ? cs.status : 'reverted',
      ...(anyUnchecked(entries) ? {} : { reviewed_at: now }),
      resolved_by: viewerOf(res).name ?? 'you',
      resolved_at: now,
    })
    res.json({ ok: true })
  })

  return router
}
