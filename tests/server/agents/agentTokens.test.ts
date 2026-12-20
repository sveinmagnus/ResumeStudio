/**
 * Agent tokens and the changeset/audit store, against a real in-memory DB.
 */

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { createResumeDb, type ResumeDb } from '../../../server/persistence/db'
import { grantOf, AGENT_TOKEN_PREFIX, createAgentTokenStore } from '../../../server/agents/agentTokens'
import { openDatabase } from '../../../server/persistence/sqlite'
import { MAX_CLIENTS, createOAuthStore } from '../../../server/agents/oauthStore'

let db: ResumeDb

beforeEach(() => { db = createResumeDb(':memory:') })
afterEach(() => { vi.useRealTimers() })

describe('agent tokens', () => {
  it('stores only a hash, and resolves the raw value back to its grant', () => {
    const u = db.accounts.createUser({ username: 'kari', displayName: 'Kari', pwHash: 'x', role: 'member' })
    const { raw, token } = db.agentTokens.mint({ userId: u.id, name: 'Laptop', tier: 'apply', resumeIds: ['r1'], locales: ['no'] })
    expect(raw.startsWith(AGENT_TOKEN_PREFIX)).toBe(true)
    const resolved = db.agentTokens.resolve(raw)!
    expect(grantOf(resolved)).toEqual({ tokenId: token.id, tokenName: 'Laptop', tier: 'apply', resumeIds: ['r1'], viewId: null, locales: ['no'] })
    expect(db.agentTokens.resolve(raw.slice(0, -1) + (raw.endsWith('A') ? 'B' : 'A'))).toBeNull()
    expect(db.agentTokens.resolve('not-a-token')).toBeNull()
    expect(JSON.stringify(db.agentTokens.list(u.id))).not.toContain(raw)
  })

  it('expires, and clamps the lifetime to 1-365 days', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const { raw, token } = db.agentTokens.mint({ userId: null, name: 'x', tier: 'read', resumeIds: 'own', ttlDays: 9999 })
    expect(Date.parse(token.expires_at) - Date.parse(token.created_at)).toBe(365 * 86_400_000)
    vi.setSystemTime(new Date('2027-01-02T00:00:00Z'))
    expect(db.agentTokens.resolve(raw)).toBeNull()
  })

  it('revokes one, or every token a person issued', () => {
    const a = db.accounts.createUser({ username: 'aaa', displayName: 'A', pwHash: 'x', role: 'member' })
    const t1 = db.agentTokens.mint({ userId: a.id, name: '1', tier: 'read', resumeIds: 'own' })
    const t2 = db.agentTokens.mint({ userId: a.id, name: '2', tier: 'read', resumeIds: 'own' })
    expect(db.agentTokens.revoke(t1.token.id)).toBe(true)
    expect(db.agentTokens.revoke(t1.token.id)).toBe(false)
    expect(db.agentTokens.resolve(t1.raw)).toBeNull()
    expect(db.agentTokens.resolve(t2.raw)).not.toBeNull()
    expect(db.agentTokens.revokeForUser(a.id)).toBe(1)
    expect(db.agentTokens.resolve(t2.raw)).toBeNull()
  })

  it('an unrecognised stored tier reads as read-only — fail closed', () => {
    const raw = openDatabase(':memory:')
    raw.exec('CREATE TABLE users (id TEXT PRIMARY KEY)')
    const store = createAgentTokenStore(raw)
    const { raw: token, token: row } = store.mint({ userId: null, name: 'x', tier: 'apply', resumeIds: 'own' })
    raw.prepare('UPDATE agent_tokens SET tier = ? WHERE id = ?').run('superuser', row.id)
    expect(store.resolve(token)!.tier).toBe('read')
    raw.prepare('UPDATE agent_tokens SET resume_ids = ? WHERE id = ?').run('{not json', row.id)
    expect(store.resolve(token)!.resume_ids).toEqual([])
  })

  it('an "own" token and an unscoped-locale token read back as minted', () => {
    // 'own' is stored bare, not as JSON: stringified it would come back as
    // '"own"', which parses to a string rather than a list and narrows to [] —
    // a token for "my resumes" that then sees none of them.
    const { raw } = db.agentTokens.mint({ userId: null, name: 'x', tier: 'read', resumeIds: 'own' })
    const t = db.agentTokens.resolve(raw)!
    expect(t.resume_ids).toBe('own')
    // No locale scope is null (every supported locale), never [] (none).
    expect(t.locales).toBeNull()
    expect(db.agentTokens.get(t.id)!.locales).toBeNull()
  })

  it('drops non-string entries from stored id and locale lists', () => {
    const raw = openDatabase(':memory:')
    raw.exec('CREATE TABLE users (id TEXT PRIMARY KEY)')
    const store = createAgentTokenStore(raw)
    const { raw: token, token: row } = store.mint({ userId: null, name: 'x', tier: 'read', resumeIds: ['r1'], locales: ['no'] })
    raw.prepare('UPDATE agent_tokens SET resume_ids = ?, locales = ? WHERE id = ?').run('["r1", 7, null]', '["no", {"x": 1}]', row.id)
    const t = store.resolve(token)!
    expect(t.resume_ids).toEqual(['r1'])
    expect(t.locales).toEqual(['no'])
    raw.prepare('UPDATE agent_tokens SET locales = ? WHERE id = ?').run('{not json', row.id)
    // Unreadable is the narrowest scope — no locale — never "all of them".
    expect(store.resolve(token)!.locales).toEqual([])
    raw.prepare('UPDATE agent_tokens SET locales = ? WHERE id = ?').run('"no"', row.id)
    expect(store.resolve(token)!.locales).toEqual([])
  })

  it('is dead at the exact moment it expires', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const { raw, token } = db.agentTokens.mint({ userId: null, name: 'x', tier: 'read', resumeIds: 'own', ttlDays: 1 })
    vi.setSystemTime(Date.parse(token.expires_at) - 1)
    expect(db.agentTokens.resolve(raw)).not.toBeNull()
    vi.setSystemTime(Date.parse(token.expires_at))
    expect(db.agentTokens.resolve(raw)).toBeNull()
  })

  it('records use, but writes last_used_at at most once a minute', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const { raw, token } = db.agentTokens.mint({ userId: null, name: 'x', tier: 'read', resumeIds: 'own' })
    expect(token.last_used_at).toBeNull()
    expect(db.agentTokens.resolve(raw)!.last_used_at).toBe('2026-01-01T00:00:00.000Z')
    expect(db.agentTokens.get(token.id)!.last_used_at).toBe('2026-01-01T00:00:00.000Z')
    // Within the minute: every MCP call resolves the token, and a write per
    // call would turn reads into writes.
    vi.setSystemTime(new Date('2026-01-01T00:01:00Z'))
    expect(db.agentTokens.resolve(raw)!.last_used_at).toBe('2026-01-01T00:00:00.000Z')
    expect(db.agentTokens.get(token.id)!.last_used_at).toBe('2026-01-01T00:00:00.000Z')
    vi.setSystemTime(new Date('2026-01-01T00:01:00.001Z'))
    expect(db.agentTokens.resolve(raw)!.last_used_at).toBe('2026-01-01T00:01:00.001Z')
    expect(db.agentTokens.get(token.id)!.last_used_at).toBe('2026-01-01T00:01:00.001Z')
  })

  it('get answers null for an unknown id', () => {
    expect(db.agentTokens.get('nope')).toBeNull()
  })

  it('deleting the person deletes their tokens (cascade)', () => {
    const u = db.accounts.createUser({ username: 'gone', displayName: 'G', pwHash: 'x', role: 'member' })
    const { raw } = db.agentTokens.mint({ userId: u.id, name: 'x', tier: 'read', resumeIds: 'own' })
    db.accounts.setDisabled(u.id, true)
    expect(db.agentTokens.resolve(raw)).toBeNull()
  })
})

describe('changesets and audit', () => {
  const V = { userId: null, role: 'owner' as const, name: null }

  it("records the value an agent left its item at, and a later call's record wins", () => {
    const r = db.createResume(V, { name: 'x', data: {} })
    db.agents.createChangeset({
      resume_id: r.id, token_id: 't', token_name: 'T', summary: 'add', status: 'applied',
      entries: [{ op: 'add_item', label: 'l', why: '', cls: 'add', state: 'applied', patches: [{ kind: 'insert_item', section: 'courses', item: { id: 'c1', name: { en: 'A' } } }] }],
      agent_values: { c1: { id: 'c1', name: { en: 'A' } } },
    })
    db.agents.createChangeset({
      resume_id: r.id, token_id: 't', token_name: 'T', summary: 'fix', status: 'applied',
      entries: [{ op: 'set_text', label: 'l', why: '', cls: 'add', state: 'applied', patches: [{ kind: 'set_text', section: 'courses', itemId: 'c1', field: 'name', locale: 'en', before: 'A', after: 'B' }] }],
      agent_values: { c1: { id: 'c1', name: { en: 'B' } } },
    })
    // An edit to an item the token did NOT create never makes it the token's.
    db.agents.createChangeset({
      resume_id: r.id, token_id: 't', token_name: 'T', summary: 'other', status: 'applied',
      entries: [{ op: 'set_text', label: 'l', why: '', cls: 'add', state: 'applied', patches: [{ kind: 'set_text', section: 'courses', itemId: 'c2', field: 'name', locale: 'en', before: '', after: 'X' }] }],
      agent_values: { c2: { id: 'c2', name: { en: 'X' } } },
    })
    expect(db.agents.ownUnreviewedIds(r.id, 't')).toEqual(new Map([['c1', { id: 'c1', name: { en: 'B' } }]]))
    db.deleteResume(V, r.id)
  })

  it('round-trips a changeset, tracks unreviewed additions, and cascades with the resume', () => {
    const r = db.createResume(V, { name: 'x', data: {} })
    const cs = db.agents.createChangeset({
      resume_id: r.id, token_id: 't', token_name: 'T', summary: 's', status: 'applied',
      entries: [{ op: 'add_item', label: 'l', why: '', cls: 'add', state: 'applied', patches: [{ kind: 'insert_item', section: 'courses', item: { id: 'c9' } }] }],
    })
    expect(db.agents.ownUnreviewedIds(r.id, 't')).toEqual(new Map([['c9', { id: 'c9' }]]))
    expect(db.agents.ownUnreviewedIds(r.id, 'other')).toEqual(new Map())
    db.agents.updateChangeset(cs.id, { reviewed_at: new Date().toISOString() })
    expect(db.agents.ownUnreviewedIds(r.id, 't')).toEqual(new Map())
    db.deleteResume(V, r.id)
    expect(db.agents.getChangeset(cs.id)).toBeNull()
  })

  it('counts pending per token and ops in a window', () => {
    const r = db.createResume(V, { name: 'x', data: {} })
    for (let i = 0; i < 3; i++) {
      db.agents.createChangeset({ resume_id: r.id, token_id: 't', token_name: 'T', summary: 's', status: 'pending', entries: [] })
    }
    expect(db.agents.countPending('t')).toBe(3)
    db.agents.audit({ token_id: 't', resume_id: r.id, tool: 'propose_changes', outcome: 'ok', ops: 7, detail: '' })
    db.agents.audit({ token_id: 't', resume_id: r.id, tool: 'get_items', outcome: 'ok', ops: 0, detail: 'x'.repeat(1000) })
    expect(db.agents.opsSince('t', 60_000)).toBe(7)
    const log = db.agents.listAudit('t')
    expect(log).toHaveLength(2)
    expect(log[0].detail.length).toBeLessThanOrEqual(300)
  })

  it('updateChangeset ignores columns it does not own', () => {
    const r = db.createResume(V, { name: 'x', data: {} })
    const cs = db.agents.createChangeset({ resume_id: r.id, token_id: 't', token_name: 'T', summary: 's', status: 'pending', entries: [] })
    db.agents.updateChangeset(cs.id, { status: 'rejected', ...({ token_id: 'hijack', resume_id: 'other' } as object) })
    const after = db.agents.getChangeset(cs.id)!
    expect(after.status).toBe('rejected')
    expect(after.token_id).toBe('t')
    expect(after.resume_id).toBe(r.id)
  })
})

describe('OAuth client registration', () => {
  it('a registration flood cannot fill the table for good; a client holding a token survives the prune', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const kept = db.oauth.registerClient('Real', ['https://ok.example/cb'])!
    db.agentTokens.mint({ userId: null, name: 'x', tier: 'read', resumeIds: 'own', clientId: kept.id })
    for (let i = 1; i < MAX_CLIENTS; i++) db.oauth.registerClient(`spam${i}`, ['https://spam.example/cb'])
    expect(db.oauth.registerClient('late', ['https://late.example/cb'])).toBeNull()
    vi.setSystemTime(new Date('2026-01-03T00:00:00Z'))
    expect(db.oauth.registerClient('late', ['https://late.example/cb'])).not.toBeNull()
    expect(db.oauth.getClient(kept.id)).not.toBeNull()
  })

  it('a code is single use and expires', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const c = db.oauth.registerClient('C', ['https://ok.example/cb'])!
    const grant = { userId: null, tier: 'read' as const, resumeIds: 'own' as const, locales: null, ttlDays: 30, name: 'C' }
    const code = db.oauth.mintCode({ client_id: c.id, redirect_uri: 'https://ok.example/cb', code_challenge: 'x', grant })
    expect(db.oauth.redeemCode(code)).not.toBeNull()
    expect(db.oauth.redeemCode(code)).toBeNull()
    const late = db.oauth.mintCode({ client_id: c.id, redirect_uri: 'https://ok.example/cb', code_challenge: 'x', grant })
    vi.setSystemTime(new Date('2026-01-01T00:11:00Z'))
    expect(db.oauth.redeemCode(late)).toBeNull()
  })

  it('a code lives ten minutes, to the millisecond', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const c = db.oauth.registerClient('C', ['https://ok.example/cb'])!
    const grant = { userId: null, tier: 'read' as const, resumeIds: 'own' as const, locales: null, ttlDays: 30, name: 'C' }
    const mint = () => db.oauth.mintCode({ client_id: c.id, redirect_uri: 'https://ok.example/cb', code_challenge: 'x', grant })
    const inTime = mint()
    const atExpiry = mint()
    vi.setSystemTime(new Date('2026-01-01T00:09:59.999Z'))
    expect(db.oauth.redeemCode(inTime)).toEqual({ client_id: c.id, redirect_uri: 'https://ok.example/cb', code_challenge: 'x', grant })
    vi.setSystemTime(new Date('2026-01-01T00:10:00Z'))
    expect(db.oauth.redeemCode(atExpiry)).toBeNull()
  })

  it('refuses an unknown, empty or non-string code without throwing', () => {
    expect(db.oauth.redeemCode('no-such-code')).toBeNull()
    expect(db.oauth.redeemCode('')).toBeNull()
    expect(db.oauth.redeemCode(undefined as unknown as string)).toBeNull()
    expect(db.oauth.redeemCode(42 as unknown as string)).toBeNull()
  })

  it('reads a client back with its redirect list, and null for an unknown id', () => {
    const c = db.oauth.registerClient('C', ['https://a.example/cb', 'http://localhost:7777/cb'])!
    expect(db.oauth.getClient(c.id)).toEqual({
      id: c.id, name: 'C', redirect_uris: ['https://a.example/cb', 'http://localhost:7777/cb'], created_at: c.created_at,
    })
    expect(db.oauth.getClient('nope')).toBeNull()
  })

  it('a stored redirect list that does not parse allows no redirect at all', () => {
    const raw = openDatabase(':memory:')
    raw.exec('CREATE TABLE users (id TEXT PRIMARY KEY)')
    createAgentTokenStore(raw)
    const store = createOAuthStore(raw)
    const c = store.registerClient('C', ['https://ok.example/cb'])!
    raw.prepare('UPDATE oauth_clients SET redirect_uris = ? WHERE id = ?').run('{broken', c.id)
    expect(store.getClient(c.id)!.redirect_uris).toEqual([])
  })

  it('a full table frees idle clients an hour after a flood, not a day', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    for (let i = 0; i < MAX_CLIENTS; i++) db.oauth.registerClient(`spam${i}`, ['https://spam.example/cb'])
    vi.setSystemTime(new Date('2026-01-01T00:59:59Z'))
    expect(db.oauth.registerClient('real', ['https://ok.example/cb'])).toBeNull()
    vi.setSystemTime(new Date('2026-01-01T01:00:01Z'))
    expect(db.oauth.registerClient('real', ['https://ok.example/cb'])).not.toBeNull()
  })

  it('below the cap, registering never prunes an idle older client', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const idle = db.oauth.registerClient('Idle', ['https://ok.example/cb'])!
    vi.setSystemTime(new Date('2026-01-05T00:00:00Z'))
    expect(db.oauth.registerClient('New', ['https://ok.example/cb'])).not.toBeNull()
    expect(db.oauth.getClient(idle.id)).not.toBeNull()
  })
})
