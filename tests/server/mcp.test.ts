/**
 * External agents over MCP, end to end through `createApp()` + supertest.
 *
 * What this suite is for, in order of how bad the failure would be:
 *
 *  1. An agent never reaches a resume its grant (or its issuer) does not cover,
 *     and such a resume answers exactly as a nonexistent one.
 *  2. An agent can only ADD on its own; anything that replaces or removes a
 *     person's text waits in the inbox, whatever tool it was sent through.
 *  3. Nothing an agent sends overwrites text it did not read (compare-and-swap).
 *  4. The endpoint authenticates agent tokens and nothing else.
 *  5. Agent saves never push a person's own snapshots out of History.
 */

import { OP_NAMES } from '../../server/mcp/ops'
import { MAX_DESCRIPTION, OP_DOCS } from '../../server/mcp/opDocs'
import { SERVER_INSTRUCTIONS } from '../../server/mcp/prompts'
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import request from 'supertest'
import type { Express } from 'express'
import { SESSION_COOKIE } from '../../server/auth/auth'
import { SNAPSHOT_COALESCE_MS, type ResumeDb } from '../../server/persistence/db'
import type { AccountsStore, UserRow, Viewer } from '../../server/auth/accounts'
import { emptyStore, makeProject, makeView, makeKQ, makeKeyCompetency } from '../fixtures'
import { pkceChallenge } from '../../server/mcp/oauth'
import { resetMcpRateLimits } from '../../server/mcp/protocol'

let app: Express
let db: ResumeDb
let accounts: AccountsStore
let owner: UserRow
let kari: UserRow
let ola: UserRow

const TEST_CSRF = 'test-csrf-value'
const viewerOf = (u: UserRow): Viewer => ({ userId: u.id, role: u.role, name: u.display_name })
const session = (u: UserRow) => `${SESSION_COOKIE}=${accounts.createSession(u.id)}; rs_csrf=${TEST_CSRF}`

type Rec = Record<string, unknown>

function resumeData(over: Rec = {}): Rec {
  const s = emptyStore() as unknown as Rec
  return {
    ...s,
    projects: [
      makeProject({ id: 'p1', customer: { en: 'Acme', no: 'Acme' }, long_description: { en: '<p>Built the platform.</p>' } }),
      makeProject({ id: 'p2', customer: { en: 'Globex' }, customer_anonymized: { en: 'A bank' }, use_anonymized: true, long_description: {} }),
      makeProject({ id: 'p3', customer: { en: 'Hidden Co' }, internal_notes: 'secret note' }),
    ],
    key_qualifications: [makeKQ({ id: 'kq1', competency_ids: ['kc1'] })],
    key_competencies: [makeKeyCompetency({ id: 'kc1' }), makeKeyCompetency({ id: 'kc2' })],
    views: [makeView({
      id: 'v1', name: 'Consulting',
      sections: [{ key: 'projects', detail: 'full', sort_order: 0 }, { key: 'key_competencies', detail: 'full', sort_order: 1 }],
      excluded_item_ids: ['p3'],
      force_anonymized: false,
    })],
    ...over,
  }
}

async function rpc(token: string | null, method: string, params?: Rec) {
  const r = request(app).post('/mcp')
  if (token) r.set('Authorization', `Bearer ${token}`)
  return r.send({ jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) })
}

/** Call a tool; returns [ok, payload]. */
async function call(token: string, name: string, args: Rec = {}): Promise<[boolean, Rec]> {
  const res = await rpc(token, 'tools/call', { name, arguments: args })
  expect(res.status).toBe(200)
  const result = res.body.result as Rec
  if (result.isError) return [false, JSON.parse((result.content as Array<{ text: string }>)[0].text) as Rec]
  return [true, result.structuredContent as Rec]
}

function mint(user: UserRow | null, opts: Partial<Parameters<ResumeDb['agentTokens']['mint']>[0]> = {}): string {
  return db.agentTokens.mint({ userId: user?.id ?? null, name: 'Test agent', tier: 'propose', resumeIds: 'own', ...opts }).raw
}

let karis: string
let karisOther: string
let olas: string
let olasShared: string

beforeAll(async () => {
  process.env.RESUME_DB_PATH = ':memory:'
  process.env.RESUME_RATE_LIMIT_MAX = '1000000'
  process.env.RESUME_MCP_ENABLED = '1'
  delete process.env.RESUME_API_TOKEN
  const { createApp } = await import('../../server/app')
  const { getDefaultDb } = await import('../../server/persistence/db')
  app = createApp()
  db = getDefaultDb()
  accounts = db.accounts
  owner = accounts.createUser({ username: 'stine', displayName: 'Stine', pwHash: 'x', role: 'owner' })
  kari = accounts.createUser({ username: 'kari', displayName: 'Kari', pwHash: 'x', role: 'member' })
  ola = accounts.createUser({ username: 'ola', displayName: 'Ola', pwHash: 'x', role: 'member' })
})

afterAll(() => {
  for (const k of ['RESUME_DB_PATH', 'RESUME_RATE_LIMIT_MAX', 'RESUME_MCP_ENABLED']) delete process.env[k]
})

beforeEach(() => {
  process.env.RESUME_MCP_ENABLED = '1'
  resetMcpRateLimits()
  for (const m of db.listResumes({ userId: null, role: 'owner', name: null })) db.deleteResume({ userId: null, role: 'owner', name: null }, m.id)
  karis = db.createResume(viewerOf(kari), { name: 'Kari CV', data: resumeData() }).id
  karisOther = db.createResume(viewerOf(kari), { name: 'Kari old CV', data: resumeData() }).id
  olas = db.createResume(viewerOf(ola), { name: 'Ola CV', data: resumeData() }).id
  olasShared = db.createResume(viewerOf(ola), { name: 'Ola shared', data: resumeData() }).id
  db.setVisibility(viewerOf(ola), olasShared, 'instance')
})

describe('the endpoint', () => {
  it('is absent (404) while MCP is turned off', async () => {
    process.env.RESUME_MCP_ENABLED = ''
    const res = await rpc(mint(kari), 'initialize')
    expect(res.status).toBe(404)
  })

  it('answers 401 with OAuth discovery when no token is presented', async () => {
    const res = await rpc(null, 'initialize')
    expect(res.status).toBe(401)
    expect(res.headers['www-authenticate']).toMatch(/resource_metadata=".*\/\.well-known\/oauth-protected-resource"/)
  })

  it('never accepts a session cookie — a browser carries one on every request', async () => {
    const res = await request(app).post('/mcp').set('Cookie', session(kari)).send({ jsonrpc: '2.0', id: 1, method: 'initialize' })
    expect(res.status).toBe(401)
  })

  it('does not accept the RESUME_API_TOKEN service credential', async () => {
    process.env.RESUME_API_TOKEN = 'service-secret-123'
    try {
      expect((await rpc('service-secret-123', 'initialize')).status).toBe(401)
    } finally {
      delete process.env.RESUME_API_TOKEN
    }
  })

  it('refuses a revoked or expired token', async () => {
    const { raw, token } = db.agentTokens.mint({ userId: kari.id, name: 'x', tier: 'read', resumeIds: 'own' })
    expect((await rpc(raw, 'ping')).status).toBe(200)
    db.agentTokens.revoke(token.id)
    expect((await rpc(raw, 'ping')).status).toBe(401)
  })

  it('a password change and disabling the account revoke the person\'s tokens', async () => {
    const t1 = mint(kari)
    accounts.setPassword(kari.id, 'y')
    expect((await rpc(t1, 'ping')).status).toBe(401)
    const t2 = mint(ola)
    accounts.setDisabled(ola.id, true)
    expect((await rpc(t2, 'ping')).status).toBe(401)
    accounts.setDisabled(ola.id, false)
  })

  it('refuses a desktop (no-user) token once the instance has accounts', async () => {
    expect((await rpc(mint(null), 'ping')).status).toBe(401)
  })

  it('refuses a cross-site browser Origin', async () => {
    const res = await request(app).post('/mcp').set('Authorization', `Bearer ${mint(kari)}`).set('Origin', 'https://evil.example')
      .send({ jsonrpc: '2.0', id: 1, method: 'ping' })
    expect(res.status).toBe(403)
  })

  it('speaks JSON-RPC: initialize, notifications, unknown methods, batches', async () => {
    const t = mint(kari)
    const init = await rpc(t, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } })
    expect(init.body.result.protocolVersion).toBe('2025-06-18')
    expect(init.body.result.serverInfo.name).toBe('resume-studio')
    expect(init.body.result.instructions).toMatch(/only the person may REPLACE/)
    const note = await request(app).post('/mcp').set('Authorization', `Bearer ${t}`).send({ jsonrpc: '2.0', method: 'notifications/initialized' })
    expect(note.status).toBe(202)
    const unknown = await rpc(t, 'resources/list')
    expect(unknown.body.error.code).toBe(-32601)
    const batch = await request(app).post('/mcp').set('Authorization', `Bearer ${t}`)
      .send([{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', id: 2, method: 'ping' }])
    expect(batch.body).toHaveLength(2)
    expect((await request(app).get('/mcp').set('Authorization', `Bearer ${t}`)).status).toBe(405)
  })

  it('rate-limits a runaway client even when every call succeeds', async () => {
    const t = mint(kari)
    let last = 200
    for (let i = 0; i < 125; i++) last = (await rpc(t, 'ping')).status
    expect(last).toBe(429)
  })
})

describe('the tool list', () => {
  const names = async (t: string) => ((await rpc(t, 'tools/list')).body.result.tools as Array<{ name: string }>).map((x) => x.name).sort()

  it('is exactly this — no delete, ownership, visibility, settings or restore tool exists', async () => {
    expect(await names(mint(kari, { tier: 'apply' }))).toEqual([
      'apply_changes', 'describe_ops', 'get_items', 'get_outline', 'get_registry', 'get_view', 'list_changesets',
      'list_resumes', 'propose_changes', 'search', 'withdraw_changeset',
    ])
  })

  it('keeps every description short enough for a client that cuts them, with every op named', async () => {
    // Claude Code passes on 2048 characters of a tool description and drops the
    // rest silently: an op past that point does not exist for the agent.
    const list = await rpc(mint(kari, { tier: 'apply' }), 'tools/list')
    const tools = list.body.result.tools as Array<{ name: string; description: string }>
    for (const t of tools) expect(t.description.length, t.name).toBeLessThanOrEqual(MAX_DESCRIPTION)
    for (const name of ['propose_changes', 'apply_changes']) {
      const text = tools.find((t) => t.name === name)!.description
      for (const op of OP_NAMES) expect(text, `${name} names ${op}`).toContain(`- ${op} {`)
    }
    expect(SERVER_INSTRUCTIONS.length).toBeLessThanOrEqual(MAX_DESCRIPTION)
    expect(Object.keys(OP_DOCS).sort()).toEqual([...OP_NAMES].sort())
  })

  it('describes the ops asked for, and refuses one that does not exist', async () => {
    const t = mint(kari)
    const [ok, r] = await call(t, 'describe_ops', { ops: ['unlink'] })
    expect(ok).toBe(true)
    expect(r.reference).toContain('unlink {')
    expect(r.reference).not.toContain('merge_registry_entries {')
    const [, one] = await call(t, 'describe_ops', { ops: ['set_field'], section: 'positions' })
    expect(one.reference).toContain('  positions: ')
    expect(one.reference).not.toContain('  projects: ')
    expect((await call(t, 'describe_ops', { ops: ['toString'] }))[0]).toBe(false)
  })

  it('shows no write tools to a read token, and no apply tool to a propose token', async () => {
    expect(await names(mint(kari, { tier: 'read' }))).toEqual(['get_items', 'get_outline', 'get_registry', 'get_view', 'list_resumes', 'search'])
    expect(await names(mint(kari))).not.toContain('apply_changes')
  })

  it('rejects calling a tool the tier does not list', async () => {
    const res = await rpc(mint(kari, { tier: 'read' }), 'tools/call', { name: 'propose_changes', arguments: {} })
    expect(res.body.error.code).toBe(-32602)
  })
})

describe('scoping', () => {
  it("a member's 'own' token sees only that member's resumes", async () => {
    const [, r] = await call(mint(kari), 'list_resumes')
    expect((r.resumes as Rec[]).map((x) => x.id).sort()).toEqual([karis, karisOther].sort())
  })

  it('an explicit list narrows further', async () => {
    const [, r] = await call(mint(kari, { resumeIds: [karis] }), 'list_resumes')
    expect((r.resumes as Rec[]).map((x) => x.id)).toEqual([karis])
    const [ok, err] = await call(mint(kari, { resumeIds: [karis] }), 'get_outline', { resume_id: karisOther })
    expect(ok).toBe(false)
    expect(err.error).toBe('resume not found')
  })

  it("an owner's token reaches a colleague's CV only when listed", async () => {
    const [, own] = await call(mint(owner), 'list_resumes')
    expect(own.resumes).toEqual([])
    const [, listed] = await call(mint(owner, { resumeIds: [olas] }), 'list_resumes')
    expect((listed.resumes as Rec[]).map((x) => x.id)).toEqual([olas])
  })

  it("a member listing a colleague's SHARED resume may read but not propose", async () => {
    const t = mint(kari, { resumeIds: [olasShared] })
    const [okRead] = await call(t, 'get_outline', { resume_id: olasShared })
    expect(okRead).toBe(true)
    const [okWrite, err] = await call(t, 'propose_changes', {
      resume_id: olasShared, summary: 'test batch', ops: [{ op: 'add_highlight', item_id: 'p1', text: 'hi' }],
    })
    expect(okWrite).toBe(false)
    expect(err.error).toBe('resume not found')
  })

  it("a member's token cannot reach a colleague's private resume even if listed", async () => {
    const t = mint(kari, { resumeIds: [olas] })
    const [ok, err] = await call(t, 'get_outline', { resume_id: olas })
    expect(ok).toBe(false)
    expect(err.error).toBe('resume not found')
  })

  it('a resume whose owner refused agents is invisible, and answers like a missing one', async () => {
    db.setAgentAccess(viewerOf(kari), karis, 'blocked')
    const t = mint(kari)
    const [, list] = await call(t, 'list_resumes')
    expect((list.resumes as Rec[]).map((x) => x.id)).toEqual([karisOther])
    const [ok, err] = await call(t, 'get_items', { resume_id: karis, section: 'projects' })
    expect(ok).toBe(false)
    expect(err.error).toBe('resume not found')
  })

  it('an agent cannot change the per-resume opt-out', () => {
    const agent: Viewer = { ...viewerOf(kari), grant: { tokenId: 't', tokenName: 't', tier: 'apply', resumeIds: 'own', viewId: null, locales: null } }
    expect(db.setAgentAccess(agent, karis, 'blocked')).toBe(false)
    expect(db.setVisibility(agent, karis, 'instance')).toBe(false)
  })
})

describe('reading', () => {
  it('returns raw locale slots with no fallback, plain text, and revs', async () => {
    const [, r] = await call(mint(kari), 'get_items', { resume_id: karis, section: 'projects', ids: ['p1'] })
    const p1 = (r.items as Rec[])[0]
    const long = (p1.fields as Rec).long_description as Record<string, { text: string; rev: string }>
    expect(long.en.text).toBe('Built the platform.')
    expect(long.no.text).toBe('')
    expect(long.en.rev).toMatch(/^[0-9a-f]{12}$/)
  })

  it('a view-scoped token sees only what the view exports, anonymized, without notes', async () => {
    const t = mint(kari, { resumeIds: [karis], viewId: 'v1', tier: 'read' })
    const [, r] = await call(t, 'get_items', { resume_id: karis, section: 'projects' })
    const items = r.items as Rec[]
    expect(items.map((i) => i.id)).toEqual(['p1', 'p2'])
    const p2 = items.find((i) => i.id === 'p2')!
    expect(((p2.fields as Rec).customer as Record<string, { text: string }>).en.text).toBe('A bank')
    const [, s] = await call(t, 'search', { resume_id: karis, query: 'Globex' })
    expect(s.hits).toEqual([])
    const [, comps] = await call(t, 'get_items', { resume_id: karis, section: 'key_competencies' })
    expect((comps.items as Rec[]).map((i) => i.id)).toEqual(['kc1'])
    expect(JSON.stringify(r)).not.toContain('secret note')
  })

  it('audits reads (ids and counts, never CV text)', async () => {
    const { raw, token } = db.agentTokens.mint({ userId: kari.id, name: 'a', tier: 'read', resumeIds: 'own' })
    await call(raw, 'search', { resume_id: karis, query: 'Acme' })
    const log = db.agents.listAudit(token.id)
    expect(log[0].tool).toBe('search')
    expect(JSON.stringify(log)).not.toContain('Acme')
  })
})

function project(id: string, rid = karis): Rec {
  const full = db.getResume({ userId: null, role: 'owner', name: null }, rid)!
  return (full.data.projects as Rec[]).find((p) => p.id === id)!
}

async function revOf(t: string, id: string, field: string, locale: string): Promise<string> {
  const [, r] = await call(t, 'get_items', { resume_id: karis, section: 'projects', ids: [id] })
  return (((r.items as Rec[])[0].fields as Rec)[field] as Record<string, { rev: string }>)[locale].rev
}

describe('proposing', () => {
  it('queues everything and changes nothing in the resume', async () => {
    const t = mint(kari)
    const before = db.getResume(viewerOf(kari), karis)!.meta.version
    const [ok, r] = await call(t, 'propose_changes', {
      resume_id: karis, summary: 'Fill Norwegian',
      ops: [{ op: 'set_text', section: 'projects', item_id: 'p1', field: 'long_description', locale: 'no', text: 'Bygde plattformen.' }],
    })
    expect(ok).toBe(true)
    expect(r.queued).toBeTruthy()
    expect(r.applied).toBeUndefined()
    expect(db.getResume(viewerOf(kari), karis)!.meta.version).toBe(before)
    const list = db.agents.listChangesets(karis)
    expect(list[0].status).toBe('pending')
    expect(list[0].entries[0].patches[0]).toMatchObject({ kind: 'set_text', before: '', after: '<p>Bygde plattformen.</p>' })
  })

  it('refuses to replace text without the rev it read, and with a stale one', async () => {
    const t = mint(kari)
    const op = { op: 'set_text', section: 'projects', item_id: 'p1', field: 'long_description', locale: 'en', text: 'New' }
    const [ok1, e1] = await call(t, 'propose_changes', { resume_id: karis, summary: 'rewrite', ops: [op] })
    expect(ok1).toBe(false)
    expect(JSON.stringify(e1)).toMatch(/expect_rev/)
    const [ok2, e2] = await call(t, 'propose_changes', { resume_id: karis, summary: 'rewrite', ops: [{ ...op, expect_rev: 'abcdefabcdef' }] })
    expect(ok2).toBe(false)
    expect(JSON.stringify(e2)).toMatch(/stale/)
    const rev = await revOf(t, 'p1', 'long_description', 'en')
    const [ok3] = await call(t, 'propose_changes', { resume_id: karis, summary: 'rewrite', ops: [{ ...op, expect_rev: rev }] })
    expect(ok3).toBe(true)
  })

  it('escapes markup: agent text is never stored as HTML', async () => {
    const t = mint(kari, { tier: 'apply' })
    await call(t, 'apply_changes', {
      resume_id: karis, summary: 'test batch',
      ops: [{ op: 'set_text', section: 'projects', item_id: 'p2', field: 'long_description', locale: 'en', text: '<script>alert(1)</script> & <b>bold</b>' }],
    })
    expect((project('p2').long_description as Rec).en).toBe('<p>&lt;script&gt;alert(1)&lt;/script&gt; &amp; &lt;b&gt;bold&lt;/b&gt;</p>')
  })

  it('rejects the whole call when any op is invalid, listing every problem', async () => {
    const [ok, r] = await call(mint(kari), 'propose_changes', {
      resume_id: karis, summary: 'mixed',
      ops: [
        { op: 'add_highlight', item_id: 'p1', text: 'Good' },
        { op: 'set_text', section: 'projects', item_id: 'p1', field: 'nope', locale: 'en', text: 'x' },
        { op: 'set_text', section: 'projects', item_id: 'p1', field: 'long_description', locale: 'de', text: 'x' },
        { op: 'drop_table' },
      ],
    })
    expect(ok).toBe(false)
    expect((r.op_errors as Rec[]).map((e) => e.index)).toEqual([1, 2, 3])
    expect(db.agents.listChangesets(karis)).toHaveLength(0)
  })

  it('remove_item needs a reason and is only ever a proposal', async () => {
    const t = mint(kari, { tier: 'apply' })
    const [okNoWhy] = await call(t, 'apply_changes', { resume_id: karis, summary: 'test batch', ops: [{ op: 'remove_item', section: 'projects', item_id: 'p1' }] })
    expect(okNoWhy).toBe(false)
    const [ok, r] = await call(t, 'apply_changes', {
      resume_id: karis, summary: 'cleanup', ops: [{ op: 'remove_item', section: 'projects', item_id: 'p1', why: 'Duplicate of another project' }],
    })
    expect(ok).toBe(true)
    expect(r.applied).toBeUndefined()
    expect(r.queued).toBeTruthy()
    expect(project('p1')).toBeTruthy()
  })

  it('registry removals and merges are only ever proposals', async () => {
    const t = mint(kari, { tier: 'apply' })
    const [linked] = await call(t, 'apply_changes', {
      resume_id: karis, summary: 'skills', ops: [
        { op: 'link', item_id: 'p1', kind: 'skill', name: 'JS' },
        { op: 'link', item_id: 'p2', kind: 'skill', name: 'JavaScript' },
      ],
    })
    expect(linked).toBe(true)
    const [, reg] = await call(t, 'get_registry', { resume_id: karis, kind: 'skill' })
    const idOf = (n: string) => String((reg.entries as Rec[]).find((e) => (e.name as Rec).en === n)!.id)
    const [ok, r] = await call(t, 'apply_changes', {
      resume_id: karis, summary: 'tidy', ops: [
        { op: 'merge_registry_entries', kind: 'skill', from_id: idOf('JS'), into_id: idOf('JavaScript'), why: 'Same skill, two spellings' },
        { op: 'remove_registry_entry', kind: 'skill', entry_id: idOf('JavaScript'), why: 'Not something to list at all' },
      ],
    })
    expect(ok).toBe(true)
    expect(r.applied).toBeUndefined()
    expect(r.queued).toBeTruthy()
    const [, after] = await call(t, 'get_registry', { resume_id: karis, kind: 'skill' })
    expect((after.entries as Rec[])).toHaveLength(2)
    expect(((project('p1').skills as Rec[])[0]).skill_id).toBe(idOf('JS'))
  })

  it('a role added to a position by name lands like one on a project, and the registry counts every use', async () => {
    const t = mint(kari, { tier: 'apply' })
    const [ok, r] = await call(t, 'apply_changes', {
      resume_id: karis, summary: 'roles', ops: [
        { op: 'add_item', section: 'positions', fields: { name: 'Board member', roles: ['Chair'] } },
        { op: 'link', item_id: 'p1', kind: 'role', name: 'Chair' },
      ],
    })
    expect(ok).toBe(true)
    expect(r.queued).toBeUndefined()
    const [, reg] = await call(t, 'get_registry', { resume_id: karis, kind: 'role' })
    const chair = (reg.entries as Rec[]).find((e) => (e.name as Rec).en === 'Chair')!
    expect(chair).toMatchObject({ uses: 2, used_by: { projects: 1, positions: 1 } })
    expect((chair.revs as Rec).en).toBeTruthy()
    const [, one] = await call(t, 'get_registry', { resume_id: karis, kind: 'role', entry_id: chair.id })
    expect(one.entries as Rec[]).toHaveLength(1)
    const usedIn = (one.entries as Rec[])[0].used_in as Rec[]
    expect(usedIn.map((u) => u.section).sort()).toEqual(['positions', 'projects'])
    expect(usedIn.find((u) => u.section === 'projects')!.item_id).toBe('p1')
    expect((await call(t, 'get_registry', { resume_id: karis, kind: 'role', entry_id: 'nope' }))[0]).toBe(false)
    const [named, n] = await call(t, 'apply_changes', {
      resume_id: karis, summary: 'translate', ops: [{ op: 'set_registry_name', kind: 'role', entry_id: chair.id, locale: 'no', name: 'Styreleder' }],
    })
    expect(named).toBe(true)
    expect(n.applied).toBeTruthy()
  })

  it('refuses identity rewrites outright from an apply token — they queue', async () => {
    const t = mint(kari, { tier: 'apply' })
    const rev = await revOf(t, 'p1', 'customer', 'en')
    const [, r] = await call(t, 'apply_changes', {
      resume_id: karis, summary: 'test batch', ops: [{ op: 'set_text', section: 'projects', item_id: 'p1', field: 'customer', locale: 'en', text: 'Evil Corp', expect_rev: rev }],
    })
    expect(r.queued).toBeTruthy()
    expect((project('p1').customer as Rec).en).toBe('Acme')
  })

  it('withdraw works only on your own pending changeset', async () => {
    const t = mint(kari)
    const [, r] = await call(t, 'propose_changes', { resume_id: karis, summary: 'test batch', ops: [{ op: 'add_highlight', item_id: 'p1', text: 'A' }] })
    const id = (r.queued as Rec).changeset_id as string
    const [okOther] = await call(mint(kari), 'withdraw_changeset', { changeset_id: id })
    expect(okOther).toBe(false)
    const [okMine] = await call(t, 'withdraw_changeset', { changeset_id: id })
    expect(okMine).toBe(true)
    expect(db.agents.getChangeset(id)!.status).toBe('withdrawn')
  })

  it('stops accepting proposals while 50 wait for review', async () => {
    const t = mint(kari)
    for (let i = 0; i < 50; i++) {
      const [ok] = await call(t, 'propose_changes', { resume_id: karis, summary: `batch ${i}`, ops: [{ op: 'add_highlight', item_id: 'p1', text: `h${i}` }] })
      expect(ok).toBe(true)
    }
    const [ok, err] = await call(t, 'propose_changes', { resume_id: karis, summary: 'one more', ops: [{ op: 'add_highlight', item_id: 'p1', text: 'z' }] })
    expect(ok).toBe(false)
    expect(err.error).toMatch(/review the inbox/)
  })

  it('a view-scoped token cannot write at all', async () => {
    const t = mint(kari, { resumeIds: [karis], viewId: 'v1', tier: 'apply' })
    const res = await rpc(t, 'tools/call', { name: 'apply_changes', arguments: {} })
    expect(res.body.error.code).toBe(-32602)
  })

  it('a locale grant limits which language columns an agent may fill', async () => {
    const [ok, r] = await call(mint(kari, { locales: ['no'] }), 'propose_changes', {
      resume_id: karis, summary: 'test batch', ops: [{ op: 'add_highlight', item_id: 'p1', text: { en: 'English' } }],
    })
    expect(ok).toBe(false)
    expect(JSON.stringify(r)).toMatch(/not writable/)
  })
})

describe('applying (apply tier)', () => {
  it('applies additions, queues replacements, and says which', async () => {
    const t = mint(kari, { tier: 'apply' })
    const rev = await revOf(t, 'p1', 'long_description', 'en')
    const [ok, r] = await call(t, 'apply_changes', {
      resume_id: karis, summary: 'mixed',
      ops: [
        { op: 'set_text', section: 'projects', item_id: 'p1', field: 'long_description', locale: 'no', text: 'Bygde plattformen.' },
        { op: 'set_text', section: 'projects', item_id: 'p1', field: 'long_description', locale: 'en', text: 'Rewritten', expect_rev: rev },
        { op: 'add_item', section: 'projects', fields: { customer: 'Initech', description: 'Migration', start: '2025-02', skills: ['Kubernetes', 'kubernetes'], roles: ['Architect'] } },
      ],
    })
    expect(ok).toBe(true)
    expect((r.applied as Rec).ops).toHaveLength(2)
    expect((r.queued as Rec).ops).toHaveLength(1)
    const data = db.getResume(viewerOf(kari), karis)!.data
    const p1 = (data.projects as Rec[]).find((p) => p.id === 'p1')!
    expect((p1.long_description as Rec).no).toBe('<p>Bygde plattformen.</p>')
    expect((p1.long_description as Rec).en).toBe('<p>Built the platform.</p>')
    const added = (data.projects as Rec[]).find((p) => (p.customer as Rec).en === 'Initech')!
    expect(added.start).toEqual({ year: 2025, month: 2 })
    expect((added.skills as Rec[])).toHaveLength(1)
    expect((data.skills as Rec[]).map((s) => (s.name as Rec).en)).toEqual(['Kubernetes'])
    expect((data.roles as Rec[]).map((s) => (s.name as Rec).en)).toEqual(['Architect'])
  })

  it('later ops see earlier ones, and editing its own unreviewed addition stays an addition', async () => {
    const t = mint(kari, { tier: 'apply' })
    const [, r1] = await call(t, 'apply_changes', {
      resume_id: karis, summary: 'add',
      ops: [{ op: 'add_item', section: 'courses', fields: { name: 'Rust basics', start: '2024' } }],
    })
    expect((r1.applied as Rec).ops).toHaveLength(1)
    const course = (db.getResume(viewerOf(kari), karis)!.data.courses as Rec[])[0]
    const [, items] = await call(t, 'get_items', { resume_id: karis, section: 'courses' })
    const rev = (((items.items as Rec[])[0].fields as Rec).name as Record<string, { rev: string }>).en.rev
    const [, r2] = await call(t, 'apply_changes', {
      resume_id: karis, summary: 'fix name',
      ops: [{ op: 'set_text', section: 'courses', item_id: course.id, field: 'name', locale: 'en', text: 'Rust fundamentals', expect_rev: rev }],
    })
    expect((r2.applied as Rec).ops).toHaveLength(1)
  })

  it('an addition a person marked as reviewed is theirs again: the agent\'s next rewrite of it waits', async () => {
    const t = mint(kari, { tier: 'apply' })
    await call(t, 'apply_changes', {
      resume_id: karis, summary: 'add two',
      ops: [
        { op: 'add_item', section: 'courses', fields: { name: 'Go basics', start: '2024' } },
        { op: 'add_item', section: 'courses', fields: { name: 'Rust basics', start: '2024' } },
      ],
    })
    const cs = db.agents.listChangesets(karis)[0]
    const reviewedAt = cs.entries.findIndex((e) => e.label.includes('Go basics'))
    const res = await request(app).post(`/api/agents/changesets/${cs.id}/review`)
      .set('Cookie', session(kari)).set('x-csrf-token', TEST_CSRF).send({ entries: [reviewedAt] })
    expect(res.status).toBe(200)

    const [, items] = await call(t, 'get_items', { resume_id: karis, section: 'courses' })
    const rewrite = (name: string) => {
      const it = (items.items as Rec[]).find((x) => String((((x.fields as Rec).name as Rec).en as Rec).text ?? '').startsWith(name))
        ?? (items.items as Rec[]).find((x) => JSON.stringify(x).includes(name))!
      const rev = ((it.fields as Rec).name as Record<string, { rev: string }>).en.rev
      return { op: 'set_text', section: 'courses', item_id: it.id, field: 'name', locale: 'en', text: `${name} (2nd ed.)`, expect_rev: rev }
    }
    // The one nobody looked at is still the agent's own, and lands.
    const [, mine] = await call(t, 'apply_changes', { resume_id: karis, summary: 'own', ops: [rewrite('Rust basics')] })
    expect((mine.applied as Rec).ops).toHaveLength(1)
    expect(mine.queued).toBeUndefined()
    // The reviewed one is the person's text now: a rewrite is a replacement and waits.
    const [, theirs] = await call(t, 'apply_changes', { resume_id: karis, summary: 'theirs', ops: [rewrite('Go basics')] })
    expect(theirs.applied).toBeUndefined()
    expect((theirs.queued as Rec).ops).toHaveLength(1)
    const names = (db.getResume(viewerOf(kari), karis)!.data.courses as Rec[]).map((c) => (c.name as Rec).en)
    expect(names).toContain('Go basics')
    expect(names).toContain('Rust basics (2nd ed.)')
  })

  it('an apply token\'s view removal, view restyle, reorder and new language all wait for a person', async () => {
    const t = mint(kari, { tier: 'apply' })
    const [, v] = await call(t, 'get_view', { resume_id: karis, view_id: 'v1' })
    const [, outline] = await call(t, 'get_outline', { resume_id: karis })
    const ops = [
      { op: 'set_view_style', view_id: 'v1', expect_rev: v.rev, style: { density: 'compact' } },
      { op: 'reorder', section: 'projects', item_ids: ['p2', 'p1'], expect_rev: ((outline.sections as Rec).projects as Rec).order_rev },
      { op: 'add_language', locale: 'de' },
      { op: 'remove_view', view_id: 'v1', expect_rev: v.rev, why: 'No longer used' },
    ]
    const before = JSON.stringify(db.getResume(viewerOf(kari), karis)!.data)
    for (const op of ops) {
      const [ok, r] = await call(t, 'apply_changes', { resume_id: karis, summary: String(op.op), ops: [op] })
      expect(ok, `${op.op}: ${JSON.stringify(r)}`).toBe(true)
      expect(r.applied, op.op).toBeUndefined()
      expect((r.queued as Rec).ops, op.op).toHaveLength(1)
    }
    expect(JSON.stringify(db.getResume(viewerOf(kari), karis)!.data)).toBe(before)
  })

  it("a person's hand edit to its addition ends the claim: the agent's next rewrite waits for review", async () => {
    const t = mint(kari, { tier: 'apply' })
    await call(t, 'apply_changes', {
      resume_id: karis, summary: 'add',
      ops: [{ op: 'add_item', section: 'courses', fields: { name: 'Go basics', start: '2024' } }],
    })
    const nameRev = async (id: string) => {
      const [, items] = await call(t, 'get_items', { resume_id: karis, section: 'courses' })
      const it = (items.items as Rec[]).find((x) => x.id === id)!
      return ((it.fields as Rec).name as Record<string, { rev: string }>).en.rev
    }
    const find = () => (db.getResume(viewerOf(kari), karis)!.data.courses as Rec[]).find((c) => String((c.name as Rec).en).startsWith('Go'))!
    const id = String(find().id)

    // Its own second edit lands (the record moves forward with it)...
    const [, r1] = await call(t, 'apply_changes', {
      resume_id: karis, summary: 'fix',
      ops: [{ op: 'set_text', section: 'courses', item_id: id, field: 'name', locale: 'en', text: 'Go essentials', expect_rev: await nameRev(id) }],
    })
    expect((r1.applied as Rec).ops).toHaveLength(1)

    // ...then the person corrects it by hand, without pressing review.
    const full = db.getResume(viewerOf(kari), karis)!
    const courses = (full.data.courses as Rec[]).map((c) => (String(c.id) === id ? { ...c, name: { en: 'Go for engineers' } } : c))
    expect(db.saveResume(viewerOf(kari), karis, { ...full.data, courses }, undefined, full.meta.version).status).toBe('saved')

    const [, r2] = await call(t, 'apply_changes', {
      resume_id: karis, summary: 'again',
      ops: [{ op: 'set_text', section: 'courses', item_id: id, field: 'name', locale: 'en', text: 'Go, revisited', expect_rev: await nameRev(id) }],
    })
    expect(r2.applied).toBeUndefined()
    expect((r2.queued as Rec).ops).toHaveLength(1)
    expect((find().name as Rec).en).toBe('Go for engineers')
  })

  it('refuses a duplicate item', async () => {
    const [ok, r] = await call(mint(kari, { tier: 'apply' }), 'apply_changes', {
      resume_id: karis, summary: 'dup', ops: [{ op: 'add_item', section: 'projects', fields: { customer: 'acme', start: '2022-01' } }],
    })
    expect(ok).toBe(false)
    expect(JSON.stringify(r)).toMatch(/duplicate/)
  })

  it('creates a view that copies look from the base and selects only the given items', async () => {
    const [ok] = await call(mint(kari, { tier: 'apply' }), 'apply_changes', {
      resume_id: karis, summary: 'tailor',
      ops: [{ op: 'create_view', name: 'Bank posting', sections: [{ key: 'projects', detail: 'full' }], include_item_ids: ['p1'], introduction: 'Platform engineer.' }],
    })
    expect(ok).toBe(true)
    const views = db.getResume(viewerOf(kari), karis)!.data.views as Rec[]
    const v = views.find((x) => x.name === 'Bank posting')!
    expect(v.excluded_item_ids).toEqual(expect.arrayContaining(['p2', 'p3']))
    expect(v.excluded_item_ids).not.toContain('p1')
    expect(v.style).toEqual(views[0].style)
    expect((v.sections as Rec[]).find((s) => s.key === 'educations')!.detail).toBe('off')
  })

  it('saves as the agent, under its own snapshot cap that never evicts a person\'s', async () => {
    const person = viewerOf(kari)
    const t = mint(kari, { tier: 'apply' })
    // Saves within one window share a snapshot, so each save here steps the
    // clock past it: this is about the caps, not about coalescing.
    let now = Date.now()
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
    const later = () => { now += SNAPSHOT_COALESCE_MS + 1000 }
    try {
      for (let i = 0; i < 50; i++) {
        db.saveResume(person, karis, resumeData({ marker: i }))
        later()
      }
      for (let i = 0; i < 25; i++) {
        const [ok] = await call(t, 'apply_changes', { resume_id: karis, summary: `batch ${i}`, ops: [{ op: 'add_highlight', item_id: 'p1', text: `Highlight ${i}` }] })
        expect(ok).toBe(true)
        later()
      }
    } finally {
      clock.mockRestore()
    }
    const snaps = db.listSnapshots(person, karis)
    expect(snaps.filter((s) => s.source === 'human')).toHaveLength(50)
    expect(snaps.filter((s) => s.source === 'agent')).toHaveLength(20)
    expect(db.getResume(person, karis)!.meta.saved_by).toBe('Test agent (agent)')
  })
})

describe('the person\'s side (/api/agents)', () => {
  it('issues a token only while MCP is on, defaults to proposals, and lists it', async () => {
    const cookie = session(kari)
    process.env.RESUME_MCP_ENABLED = ''
    const off = await request(app).post('/api/agents/tokens').set('Cookie', cookie).set('x-csrf-token', TEST_CSRF).send({ name: 'Laptop' })
    expect(off.status).toBe(409)
    process.env.RESUME_MCP_ENABLED = '1'
    const res = await request(app).post('/api/agents/tokens').set('Cookie', cookie).set('x-csrf-token', TEST_CSRF).send({ name: 'Laptop' })
    expect(res.status).toBe(201)
    expect(res.body.token).toMatch(/^rsa_/)
    expect(res.body.info.tier).toBe('propose')
    const list = await request(app).get('/api/agents/tokens').set('Cookie', cookie)
    expect(list.body.tokens.map((t: Rec) => t.name)).toContain('Laptop')
    expect(JSON.stringify(list.body)).not.toContain(res.body.token)
  })

  it('will not name a resume the issuer cannot open', async () => {
    const res = await request(app).post('/api/agents/tokens').set('Cookie', session(kari)).set('x-csrf-token', TEST_CSRF)
      .send({ name: 'x', resume_ids: [olas] })
    expect(res.status).toBe(400)
  })

  it('records an inbox decision only from someone who may write the resume', async () => {
    const [, r] = await call(mint(kari), 'propose_changes', { resume_id: karis, summary: 'test batch', ops: [{ op: 'add_highlight', item_id: 'p1', text: 'A' }] })
    const id = (r.queued as Rec).changeset_id as string
    const asOla = await request(app).post(`/api/agents/changesets/${id}/resolve`).set('Cookie', session(ola)).set('x-csrf-token', TEST_CSRF).send({ accepted: [0] })
    expect(asOla.status).toBe(404)
    const asKari = await request(app).post(`/api/agents/changesets/${id}/resolve`).set('Cookie', session(kari)).set('x-csrf-token', TEST_CSRF).send({ accepted: [0] })
    expect(asKari.status).toBe(200)
    expect(db.agents.getChangeset(id)!.status).toBe('applied')
    const [, mine] = await call(mint(kari), 'list_changesets', { resume_id: karis })
    expect(mine.changesets).toEqual([])
  })

  it('lets the owner of a resume refuse agents', async () => {
    const res = await request(app).put(`/api/agents/resumes/${karis}/access`).set('Cookie', session(kari)).set('x-csrf-token', TEST_CSRF).send({ agents: 'blocked' })
    expect(res.status).toBe(200)
    const notOwner = await request(app).put(`/api/agents/resumes/${olasShared}/access`).set('Cookie', session(kari)).set('x-csrf-token', TEST_CSRF).send({ agents: 'blocked' })
    expect(notOwner.status).toBe(404)
  })
})

describe('OAuth 2.1 for connectors', () => {
  it('discovers, registers, asks the person, and exchanges a PKCE code for an agent token', async () => {
    const prm = await request(app).get('/.well-known/oauth-protected-resource')
    expect(prm.body.resource).toMatch(/\/mcp$/)
    const asm = await request(app).get('/.well-known/oauth-authorization-server')
    expect(asm.body.code_challenge_methods_supported).toEqual(['S256'])

    const reg = await request(app).post('/oauth/register').send({ client_name: 'Claude', redirect_uris: ['http://localhost:7777/callback'] })
    expect(reg.status).toBe(201)
    const clientId = reg.body.client_id as string
    const bad = await request(app).post('/oauth/register').send({ redirect_uris: ['javascript:alert(1)'] })
    expect(bad.status).toBe(400)

    const verifier = 'v'.repeat(50)
    const redirect = 'http://localhost:9999/callback'
    const cookie = session(kari)
    const info = await request(app).get('/api/oauth/authorize/info').query({ client_id: clientId, redirect_uri: redirect, scope: 'resumes:apply' }).set('Cookie', cookie)
    expect(info.body.client_name).toBe('Claude')
    expect(info.body.suggested_tier).toBe('propose')

    const decide = await request(app).post('/api/oauth/authorize').set('Cookie', cookie).set('x-csrf-token', TEST_CSRF).send({
      client_id: clientId, redirect_uri: redirect, code_challenge: pkceChallenge(verifier), code_challenge_method: 'S256',
      state: 'st8', approve: true, tier: 'read', resume_ids: [karis],
    })
    const back = new URL(decide.body.redirect as string)
    expect(back.searchParams.get('state')).toBe('st8')
    const code = back.searchParams.get('code')!

    const wrong = await request(app).post('/oauth/token').type('form').send({ grant_type: 'authorization_code', code, redirect_uri: redirect, client_id: clientId, code_verifier: 'w'.repeat(50) })
    expect(wrong.status).toBe(400)
    // A failed exchange spends the code: PKCE failure is not a free retry.
    const again = await request(app).post('/oauth/token').type('form').send({ grant_type: 'authorization_code', code, redirect_uri: redirect, client_id: clientId, code_verifier: verifier })
    expect(again.status).toBe(400)

    const decide2 = await request(app).post('/api/oauth/authorize').set('Cookie', cookie).set('x-csrf-token', TEST_CSRF).send({
      client_id: clientId, redirect_uri: redirect, code_challenge: pkceChallenge(verifier), code_challenge_method: 'S256',
      approve: true, tier: 'read', resume_ids: [karis],
    })
    const code2 = new URL(decide2.body.redirect as string).searchParams.get('code')!
    const tok = await request(app).post('/oauth/token').type('form').send({ grant_type: 'authorization_code', code: code2, redirect_uri: redirect, client_id: clientId, code_verifier: verifier })
    expect(tok.status).toBe(200)
    expect(tok.body.token_type).toBe('Bearer')
    const [, list] = await call(tok.body.access_token as string, 'list_resumes')
    expect((list.resumes as Rec[]).map((x) => x.id)).toEqual([karis])
  })

  it('a denial goes back as access_denied', async () => {
    const reg = await request(app).post('/oauth/register').send({ redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] })
    const res = await request(app).post('/api/oauth/authorize').set('Cookie', session(kari)).set('x-csrf-token', TEST_CSRF).send({
      client_id: reg.body.client_id, redirect_uri: 'https://claude.ai/api/mcp/auth_callback', approve: false, state: 's',
    })
    expect(new URL(res.body.redirect as string).searchParams.get('error')).toBe('access_denied')
  })

  it('refuses a redirect the client did not register', async () => {
    const reg = await request(app).post('/oauth/register').send({ redirect_uris: ['https://good.example/cb'] })
    const res = await request(app).get('/api/oauth/authorize/info').query({ client_id: reg.body.client_id, redirect_uri: 'https://evil.example/cb' }).set('Cookie', session(kari))
    expect(res.status).toBe(400)
  })
})
