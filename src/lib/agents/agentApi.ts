/**
 * The browser's calls to `/api/agents` and `/api/oauth` — the PERSON's side of
 * external agents: issuing tokens, reading the inbox, recording decisions.
 *
 * Kept apart from `api.ts` because nothing else uses these, and they carry no
 * resume data the auto-save path cares about. Same transport rules as there:
 * the session cookie rides along, and every state-changing request echoes the
 * double-submit CSRF token (server/auth/csrf.ts).
 */

import type { Patch } from '../../../shared/agentPatches'
import { UnauthorizedError } from '../sync/api'

export type AgentTier = 'read' | 'propose' | 'apply'

export interface AgentToken {
  id: string
  name: string
  tier: AgentTier
  resume_ids: string[] | 'own'
  view_id: string | null
  locales: string[] | null
  created_at: string
  expires_at: string
  last_used_at: string | null
  revoked_at: string | null
  via_oauth: boolean
  active: boolean
}

export interface AgentStatus {
  enabled: boolean
  endpoint: string
  can_issue: boolean
}

export type EntryState = 'pending' | 'applied' | 'rejected' | 'stale' | 'reverted'
export type ChangesetStatus = 'pending' | 'applied' | 'partial' | 'rejected' | 'reverted' | 'withdrawn'

export interface ChangesetEntry {
  op: string
  label: string
  why: string
  cls: 'add' | 'replace'
  patches: Patch[]
  state: EntryState
}

export interface Changeset {
  id: string
  resume_id: string
  token_id: string
  token_name: string
  summary: string
  status: ChangesetStatus
  entries: ChangesetEntry[]
  created_at: string
  resolved_at: string | null
  resolved_by: string | null
  reviewed_at: string | null
}

export interface AuditEntry {
  at: string
  resume_id: string | null
  tool: string
  outcome: string
  ops: number
  detail: string
}

export interface ResumeAgentState {
  agents: 'allowed' | 'blocked'
  can_write: boolean
  changesets: Changeset[]
}

export interface IssueTokenInput {
  name: string
  tier: AgentTier
  resume_ids: string[] | 'own'
  view_id?: string | null
  ttl_days: number
}

export interface ConsentInfo {
  client_name: string
  redirect_host: string
  suggested_tier: AgentTier
  can_issue: boolean
  resumes: Array<{ id: string; name: string; own: boolean }>
}

function csrfToken(): string {
  if (typeof document === 'undefined') return ''
  const m = /(?:^|;\s*)rs_csrf=([^;]*)/.exec(document.cookie)
  if (!m) return ''
  try { return decodeURIComponent(m[1]) } catch { return '' }
}

async function send<T>(method: string, url: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (method !== 'GET') {
    const t = csrfToken()
    if (t) headers['x-csrf-token'] = t
  }
  const res = await fetch(url, {
    method,
    headers,
    credentials: 'same-origin',
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  if (res.status === 401) throw new UnauthorizedError()
  let json: unknown = null
  try { json = await res.json() } catch { /* empty body */ }
  if (!res.ok) {
    const msg = (json as { error?: string } | null)?.error
    throw new Error(msg || `Request failed (${res.status})`)
  }
  return json as T
}

export const agentApi = {
  status: () => send<AgentStatus>('GET', '/api/agents/status'),
  /** Turn the instance-wide switch on or off (a setting; owner/desktop only). */
  setEnabled: (enabled: boolean) => send<unknown>('PUT', '/api/settings', { mcp_enabled: enabled }),
  tokens: () => send<{ tokens: AgentToken[] }>('GET', '/api/agents/tokens').then((r) => r.tokens),
  issue: (input: IssueTokenInput) =>
    send<{ token: string; info: AgentToken; endpoint: string }>('POST', '/api/agents/tokens', input),
  revoke: (id: string) => send<unknown>('DELETE', `/api/agents/tokens/${encodeURIComponent(id)}`),
  audit: (id: string) =>
    send<{ entries: AuditEntry[] }>('GET', `/api/agents/tokens/${encodeURIComponent(id)}/audit`).then((r) => r.entries),
  resumeState: (resumeId: string) =>
    send<ResumeAgentState>('GET', `/api/agents/resumes/${encodeURIComponent(resumeId)}/changesets`),
  setResumeAccess: (resumeId: string, agents: 'allowed' | 'blocked') =>
    send<unknown>('PUT', `/api/agents/resumes/${encodeURIComponent(resumeId)}/access`, { agents }),
  resolve: (id: string, body: { accepted: number[]; rejected: number[]; stale: number[] }) =>
    send<unknown>('POST', `/api/agents/changesets/${encodeURIComponent(id)}/resolve`, body),
  review: (id: string) => send<unknown>('POST', `/api/agents/changesets/${encodeURIComponent(id)}/review`),
  revert: (id: string, body: { reverted: number[]; stale: number[] }) =>
    send<unknown>('POST', `/api/agents/changesets/${encodeURIComponent(id)}/revert`, body),
  consentInfo: (q: { client_id: string; redirect_uri: string; scope: string }) =>
    send<ConsentInfo>('GET', `/api/oauth/authorize/info?${new URLSearchParams(q).toString()}`),
  consent: (body: Record<string, unknown>) => send<{ redirect: string }>('POST', '/api/oauth/authorize', body),
}
