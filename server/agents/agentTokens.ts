/**
 * Agent tokens — the credential an external AI presents on `/mcp`.
 *
 * Distinct from every other credential here, on purpose:
 *
 *  - not a SESSION: a session cookie rides along with every browser request,
 *    so a page could drive the endpoint with the user's ambient login;
 *  - not `RESUME_API_TOKEN`: that is "everything, but nobody", the opposite of
 *    what an agent should be.
 *
 * A token is issued BY a person (or the desktop user), carries a narrowed
 * grant (which resumes, which tier, optionally one view and some locales),
 * expires, and is revocable. It is stored as a SHA-256 of the raw value like a
 * session id, so a database leak yields nothing usable. A password change or
 * disabling the account revokes every token that person issued
 * (`accounts.ts`), for the same reason it ends their sessions.
 *
 * A token with no `user_id` was minted on an install with no accounts (the
 * desktop build). It is honoured ONLY while the instance stays in open mode —
 * the moment accounts exist it would be an owner-strength credential with no
 * person behind it, so it stops resolving (`server/mcp/auth.ts`).
 */

import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { SqliteDatabase } from '../persistence/sqlite.js'
import type { AgentGrant, AgentTier } from '../auth/accounts.js'

/** Created from `accounts.ts` so a password change can revoke tokens in the same transaction. */
export const AGENT_TOKENS_DDL = `
  CREATE TABLE IF NOT EXISTS agent_tokens (
    id           TEXT PRIMARY KEY,
    token_hash   TEXT NOT NULL UNIQUE,
    user_id      TEXT REFERENCES users(id) ON DELETE CASCADE,
    name         TEXT NOT NULL,
    tier         TEXT NOT NULL,
    resume_ids   TEXT NOT NULL,
    view_id      TEXT,
    locales      TEXT,
    client_id    TEXT,
    created_at   TEXT NOT NULL,
    expires_at   TEXT NOT NULL,
    last_used_at TEXT,
    revoked_at   TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_agent_tokens_user ON agent_tokens(user_id);
`

export const AGENT_TIERS: readonly AgentTier[] = ['read', 'propose', 'apply']
/** Prefix makes a leaked token recognisable to secret scanners and to people. */
export const AGENT_TOKEN_PREFIX = 'rsa_'
export const DEFAULT_TTL_DAYS = 30
export const MAX_TTL_DAYS = 365
const TOUCH_AFTER_MS = 60 * 1000

export interface AgentTokenRow {
  id: string
  user_id: string | null
  name: string
  tier: AgentTier
  resume_ids: string[] | 'own'
  view_id: string | null
  locales: string[] | null
  client_id: string | null
  created_at: string
  expires_at: string
  last_used_at: string | null
  revoked_at: string | null
}

export interface MintInput {
  userId: string | null
  name: string
  tier: AgentTier
  resumeIds: string[] | 'own'
  viewId?: string | null
  locales?: string[] | null
  ttlDays?: number
  clientId?: string | null
}

export interface AgentTokenStore {
  mint(input: MintInput): { raw: string; token: AgentTokenRow }
  /** The live token behind a raw value, or null (unknown, revoked or expired). */
  resolve(raw: string): AgentTokenRow | null
  get(id: string): AgentTokenRow | null
  /** Tokens issued by `userId` (null = the desktop user's), newest first. */
  list(userId: string | null): AgentTokenRow[]
  revoke(id: string): boolean
  revokeForUser(userId: string): number
}

function hashOf(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex')
}

interface Raw {
  id: string; user_id: string | null; name: string; tier: string; resume_ids: string
  view_id: string | null; locales: string | null; client_id: string | null
  created_at: string; expires_at: string; last_used_at: string | null; revoked_at: string | null
}

function parseIds(v: string): string[] | 'own' {
  if (v === 'own') return 'own'
  try {
    const a = JSON.parse(v) as unknown
    return Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function rowOf(r: Raw): AgentTokenRow {
  let locales: string[] | null = null
  if (r.locales) {
    try {
      const a = JSON.parse(r.locales) as unknown
      locales = Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string') : []
    } catch {
      locales = []
    }
  }
  return {
    id: r.id,
    user_id: r.user_id,
    name: r.name,
    // Anything unrecognised reads as the narrowest tier — fail closed.
    tier: (AGENT_TIERS as readonly string[]).includes(r.tier) ? (r.tier as AgentTier) : 'read',
    resume_ids: parseIds(r.resume_ids),
    view_id: r.view_id,
    locales,
    client_id: r.client_id,
    created_at: r.created_at,
    expires_at: r.expires_at,
    last_used_at: r.last_used_at,
    revoked_at: r.revoked_at,
  }
}

/** The grant a token confers. */
export function grantOf(t: AgentTokenRow): AgentGrant {
  return {
    tokenId: t.id,
    tokenName: t.name,
    tier: t.tier,
    resumeIds: t.resume_ids,
    viewId: t.view_id,
    locales: t.locales,
  }
}

export function createAgentTokenStore(db: SqliteDatabase): AgentTokenStore {
  db.exec(AGENT_TOKENS_DDL)
  const COLS = 'id, user_id, name, tier, resume_ids, view_id, locales, client_id, created_at, expires_at, last_used_at, revoked_at'
  const stmt = {
    insert: db.prepare(`
      INSERT INTO agent_tokens (id, token_hash, user_id, name, tier, resume_ids, view_id, locales, client_id, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    byHash: db.prepare(`SELECT ${COLS} FROM agent_tokens WHERE token_hash = ?`),
    byId: db.prepare(`SELECT ${COLS} FROM agent_tokens WHERE id = ?`),
    listUser: db.prepare(`SELECT ${COLS} FROM agent_tokens WHERE user_id = ? ORDER BY created_at DESC`),
    listLocal: db.prepare(`SELECT ${COLS} FROM agent_tokens WHERE user_id IS NULL ORDER BY created_at DESC`),
    touch: db.prepare('UPDATE agent_tokens SET last_used_at = ? WHERE id = ?'),
    revoke: db.prepare('UPDATE agent_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL'),
    revokeUser: db.prepare('UPDATE agent_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL'),
  }

  return {
    mint(input: MintInput) {
      const raw = AGENT_TOKEN_PREFIX + randomBytes(32).toString('base64url')
      const id = randomUUID()
      const days = Math.min(Math.max(Math.floor(input.ttlDays ?? DEFAULT_TTL_DAYS), 1), MAX_TTL_DAYS)
      const now = new Date()
      const expires = new Date(now.getTime() + days * 24 * 60 * 60 * 1000)
      stmt.insert.run(
        id, hashOf(raw), input.userId, input.name, input.tier,
        input.resumeIds === 'own' ? 'own' : JSON.stringify(input.resumeIds),
        input.viewId ?? null,
        input.locales ? JSON.stringify(input.locales) : null,
        input.clientId ?? null,
        now.toISOString(), expires.toISOString(),
      )
      return { raw, token: rowOf(stmt.byId.get(id) as unknown as Raw) }
    },

    resolve(raw: string) {
      if (typeof raw !== 'string' || !raw.startsWith(AGENT_TOKEN_PREFIX)) return null
      const r = stmt.byHash.get(hashOf(raw)) as unknown as Raw | undefined
      if (!r) return null
      if (r.revoked_at) return null
      if (Date.parse(r.expires_at) <= Date.now()) return null
      if (!r.last_used_at || Date.now() - Date.parse(r.last_used_at) > TOUCH_AFTER_MS) {
        const at = new Date().toISOString()
        stmt.touch.run(at, r.id)
        r.last_used_at = at
      }
      return rowOf(r)
    },

    get(id: string) {
      const r = stmt.byId.get(id) as unknown as Raw | undefined
      return r ? rowOf(r) : null
    },

    list(userId: string | null) {
      const rows = (userId === null ? stmt.listLocal.all() : stmt.listUser.all(userId)) as unknown as Raw[]
      return rows.map(rowOf)
    },

    revoke: (id: string) => stmt.revoke.run(new Date().toISOString(), id).changes > 0,
    revokeForUser: (userId: string) => stmt.revokeUser.run(new Date().toISOString(), userId).changes,
  }
}
