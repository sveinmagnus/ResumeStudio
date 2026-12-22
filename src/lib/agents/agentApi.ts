/**
 * The browser's calls to `/api/agents` and `/api/oauth` — the PERSON's side of
 * external agents: issuing tokens, reading the inbox, recording decisions.
 *
 * Kept apart from `api.ts` because nothing else uses these, and they carry no
 * resume data the auto-save path cares about. Same transport rules as there:
 * the session cookie rides along, and every state-changing request echoes the
 * double-submit CSRF token (server/auth/csrf.ts).
 */

import type {
  AgentStatus, AgentTier, AgentToken, AgentTokenList, AuditEntry, AuditList, Changeset, ChangesetEntry,
  ChangesetStatus, ConsentInfo, ConsentRedirect, EntryState, IssuedAgentToken, ResumeAgentState,
} from '../../../shared/contracts'
import { UnauthorizedError } from '../sync/api'

// The response shapes live in shared/contracts.ts; re-exported so callers keep one import path.
export type {
  AgentStatus, AgentTier, AgentToken, AgentTokenList, AuditEntry, AuditList, Changeset, ChangesetEntry,
  ChangesetStatus, ConsentInfo, ConsentRedirect, EntryState, IssuedAgentToken, ResumeAgentState,
}

export interface IssueTokenInput {
  name: string
  tier: AgentTier
  resume_ids: string[] | 'own'
  view_id?: string | null
  ttl_days: number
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
  tokens: () => send<AgentTokenList>('GET', '/api/agents/tokens').then((r) => r.tokens),
  issue: (input: IssueTokenInput) =>
    send<IssuedAgentToken>('POST', '/api/agents/tokens', input),
  revoke: (id: string) => send<unknown>('DELETE', `/api/agents/tokens/${encodeURIComponent(id)}`),
  audit: (id: string) =>
    send<AuditList>('GET', `/api/agents/tokens/${encodeURIComponent(id)}/audit`).then((r) => r.entries),
  resumeState: (resumeId: string) =>
    send<ResumeAgentState>('GET', `/api/agents/resumes/${encodeURIComponent(resumeId)}/changesets`),
  setResumeAccess: (resumeId: string, agents: 'allowed' | 'blocked') =>
    send<unknown>('PUT', `/api/agents/resumes/${encodeURIComponent(resumeId)}/access`, { agents }),
  resolve: (id: string, body: { accepted: number[]; rejected: number[]; stale: number[] }) =>
    send<unknown>('POST', `/api/agents/changesets/${encodeURIComponent(id)}/resolve`, body),
  /** "Looks right": the whole changeset, or only the entries named. */
  review: (id: string, entries?: number[]) =>
    send<unknown>('POST', `/api/agents/changesets/${encodeURIComponent(id)}/review`, entries ? { entries } : undefined),
  revert: (id: string, body: { reverted: number[]; stale: number[] }) =>
    send<unknown>('POST', `/api/agents/changesets/${encodeURIComponent(id)}/revert`, body),
  consentInfo: (q: { client_id: string; redirect_uri: string; scope: string }) =>
    send<ConsentInfo>('GET', `/api/oauth/authorize/info?${new URLSearchParams(q).toString()}`),
  consent: (body: Record<string, unknown>) => send<ConsentRedirect>('POST', '/api/oauth/authorize', body),
}
