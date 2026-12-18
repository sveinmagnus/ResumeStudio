/**
 * OAuth 2.1 state for MCP clients that connect by URL: registered clients and
 * short-lived authorization codes. What OAuth ISSUES is an ordinary agent token
 * (`agentTokens.ts`) — the same grant, revocable from the same Settings list —
 * so OAuth is only a way of handing one over without copy-paste.
 *
 * Public clients only (PKCE S256, no client secret): every MCP client is a
 * program on someone's machine or a hosted service acting for a user, and a
 * secret embedded in either is not a secret.
 */

import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { SqliteDatabase } from '../persistence/sqlite.js'

export const CODE_TTL_MS = 10 * 60 * 1000
export const MAX_CLIENTS = 1000
/**
 * How old a client with no token must be before a full table may drop it. A
 * code lives ten minutes, so a client that has not exchanged one within the
 * hour is not coming back — and a flood stops blocking real connections an
 * hour after it ends rather than a day.
 */
export const CLIENT_IDLE_MS = 60 * 60 * 1000

export interface OAuthClient {
  id: string
  name: string
  redirect_uris: string[]
  created_at: string
}

/** What a consent decided, carried by the code to the token exchange. */
export interface CodeGrant {
  userId: string | null
  tier: 'read' | 'propose' | 'apply'
  resumeIds: string[] | 'own'
  locales: string[] | null
  ttlDays: number
  name: string
}

export interface OAuthCode {
  client_id: string
  redirect_uri: string
  code_challenge: string
  grant: CodeGrant
}

export interface OAuthStore {
  registerClient(name: string, redirectUris: string[]): OAuthClient | null
  getClient(id: string): OAuthClient | null
  mintCode(input: OAuthCode): string
  /** Single use: a second redemption of the same code finds nothing. */
  redeemCode(raw: string): OAuthCode | null
}

const hash = (raw: string) => createHash('sha256').update(raw, 'utf8').digest('hex')

export function createOAuthStore(db: SqliteDatabase): OAuthStore {
  db.exec(`
    CREATE TABLE IF NOT EXISTS oauth_clients (
      id            TEXT PRIMARY KEY,
      name          TEXT NOT NULL,
      redirect_uris TEXT NOT NULL,
      created_at    TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS oauth_codes (
      code_hash      TEXT PRIMARY KEY,
      client_id      TEXT NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
      redirect_uri   TEXT NOT NULL,
      code_challenge TEXT NOT NULL,
      grant_json     TEXT NOT NULL,
      expires_at     TEXT NOT NULL,
      used_at        TEXT
    );
  `)
  const stmt = {
    count: db.prepare('SELECT COUNT(*) AS n FROM oauth_clients'),
    insertClient: db.prepare('INSERT INTO oauth_clients (id, name, redirect_uris, created_at) VALUES (?, ?, ?, ?)'),
    getClient: db.prepare('SELECT id, name, redirect_uris, created_at FROM oauth_clients WHERE id = ?'),
    insertCode: db.prepare(`
      INSERT INTO oauth_codes (code_hash, client_id, redirect_uri, code_challenge, grant_json, expires_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `),
    getCode: db.prepare('SELECT client_id, redirect_uri, code_challenge, grant_json, expires_at, used_at FROM oauth_codes WHERE code_hash = ?'),
    useCode: db.prepare('UPDATE oauth_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL'),
    pruneCodes: db.prepare('DELETE FROM oauth_codes WHERE expires_at < ?'),
    // Registration is public (RFC 7591), so a flood must not be able to fill
    // the table for good: a client older than CLIENT_IDLE_MS that never received a
    // token is dropped to make room. One that did is kept — revoking its
    // tokens is the person's call, in Settings.
    pruneClients: db.prepare(`
      DELETE FROM oauth_clients
      WHERE created_at < ?
        AND id NOT IN (SELECT client_id FROM agent_tokens WHERE client_id IS NOT NULL)
    `),
  }

  return {
    registerClient(name, redirectUris) {
      if ((stmt.count.get() as { n: number }).n >= MAX_CLIENTS) {
        stmt.pruneClients.run(new Date(Date.now() - CLIENT_IDLE_MS).toISOString())
      }
      if ((stmt.count.get() as { n: number }).n >= MAX_CLIENTS) return null
      const id = randomUUID()
      const now = new Date().toISOString()
      stmt.insertClient.run(id, name, JSON.stringify(redirectUris), now)
      return { id, name, redirect_uris: redirectUris, created_at: now }
    },

    getClient(id) {
      const r = stmt.getClient.get(id) as { id: string; name: string; redirect_uris: string; created_at: string } | undefined
      if (!r) return null
      let uris: string[] = []
      try { uris = JSON.parse(r.redirect_uris) as string[] } catch { /* none */ }
      return { ...r, redirect_uris: uris }
    },

    mintCode(input) {
      stmt.pruneCodes.run(new Date().toISOString())
      const raw = randomBytes(32).toString('base64url')
      stmt.insertCode.run(
        hash(raw), input.client_id, input.redirect_uri, input.code_challenge,
        JSON.stringify(input.grant), new Date(Date.now() + CODE_TTL_MS).toISOString(),
      )
      return raw
    },

    redeemCode(raw) {
      if (typeof raw !== 'string' || !raw) return null
      const h = hash(raw)
      const r = stmt.getCode.get(h) as {
        client_id: string; redirect_uri: string; code_challenge: string; grant_json: string; expires_at: string; used_at: string | null
      } | undefined
      if (!r || r.used_at || Date.parse(r.expires_at) <= Date.now()) return null
      if (stmt.useCode.run(new Date().toISOString(), h).changes !== 1) return null
      return {
        client_id: r.client_id, redirect_uri: r.redirect_uri, code_challenge: r.code_challenge,
        grant: JSON.parse(r.grant_json) as CodeGrant,
      }
    },
  }
}
