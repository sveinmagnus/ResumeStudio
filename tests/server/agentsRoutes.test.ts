/**
 * The person's side of external agents (/api/agents), route by route.
 *
 * mcp.test.ts drives these routes only as far as the agent flow needs them.
 * This suite pins what decides who may do what here: who may issue, list,
 * revoke and audit a token; which resume a token may name; and which changeset
 * decisions a person may record, in which state, with which indexes. A wrong
 * answer in any of them lets one person decide on another's resume, or records
 * an inbox state the browser never produced.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import request from 'supertest'
import type { Express } from 'express'
import { SESSION_COOKIE } from '../../server/auth/auth'
import { createApp } from '../../server/app'
import { createResumeDb, type ResumeDb } from '../../server/persistence/db'
import type { AccountsStore, UserRow, Viewer } from '../../server/auth/accounts'
import type { ChangesetEntry, ChangesetStatus, EntryState } from '../../shared/contracts'
import { emptyStore, makeView } from '../fixtures'

let app: Express
let db: ResumeDb
let accounts: AccountsStore
let owner: UserRow
let kari: UserRow
let ola: UserRow

const CSRF = 'test-csrf-value'
const viewerOf = (u: UserRow): Viewer => ({ userId: u.id, role: u.role, name: u.display_name })
const cookie = (u: UserRow) => `${SESSION_COOKIE}=${accounts.createSession(u.id)}; rs_csrf=${CSRF}`

const get = (u: UserRow, url: string) => request(app).get(url).set('Cookie', cookie(u))
const post = (u: UserRow, url: string, body: object = {}) =>
  request(app).post(url).set('Cookie', cookie(u)).set('x-csrf-token', CSRF).send(body)
const put = (u: UserRow, url: string, body: object = {}) =>
  request(app).put(url).set('Cookie', cookie(u)).set('x-csrf-token', CSRF).send(body)
const del = (u: UserRow, url: string) =>
  request(app).delete(url).set('Cookie', cookie(u)).set('x-csrf-token', CSRF)

let karis: string
let olas: string
let olasShared: string

function entry(state: EntryState = 'pending'): ChangesetEntry {
  return { op: 'add_item', label: 'Add a course', why: '', cls: 'add', patches: [], state }
}

function changeset(resumeId: string, states: EntryState[], status: ChangesetStatus = 'pending'): string {
  const tokenId = db.agentTokens.mint({ userId: kari.id, name: 'Agent', tier: 'propose', resumeIds: 'own' }).token.id
  return db.agents.createChangeset({
    resume_id: resumeId, token_id: tokenId, token_name: 'Agent', summary: 's', status,
    entries: states.map(entry),
  }).id
}

// Imported statically and given its own database: the app reads env at call
// time, and a dynamic import inside beforeAll put the whole server's module
// load under the 10 s hook timeout, which a loaded machine exceeds.
beforeAll(() => {
  process.env.RESUME_RATE_LIMIT_MAX = '1000000'
  process.env.RESUME_MCP_ENABLED = '1'
  delete process.env.RESUME_API_TOKEN
  db = createResumeDb(':memory:')
  app = createApp({ db: () => db })
  accounts = db.accounts
})

// Fresh people per test: tokens cannot be deleted, only revoked, so a token
// list shared across tests would carry every earlier test's tokens.
let run = 0

afterAll(() => {
  db.close()
  for (const k of ['RESUME_RATE_LIMIT_MAX', 'RESUME_MCP_ENABLED']) delete process.env[k]
})

beforeEach(() => {
  process.env.RESUME_MCP_ENABLED = '1'
  run++
  owner = accounts.createUser({ username: `stine${run}`, displayName: 'Stine', pwHash: 'x', role: 'owner' })
  kari = accounts.createUser({ username: `kari${run}`, displayName: 'Kari', pwHash: 'x', role: 'member' })
  ola = accounts.createUser({ username: `ola${run}`, displayName: 'Ola', pwHash: 'x', role: 'member' })
  const root: Viewer = { userId: null, role: 'owner', name: null }
  for (const m of db.listResumes(root)) db.deleteResume(root, m.id)
  const data = { ...(emptyStore() as unknown as Record<string, unknown>), views: [makeView({ id: 'v1' })] }
  karis = db.createResume(viewerOf(kari), { name: 'Kari CV', data }).id
  olas = db.createResume(viewerOf(ola), { name: 'Ola CV', data }).id
  olasShared = db.createResume(viewerOf(ola), { name: 'Ola shared', data }).id
  db.setVisibility(viewerOf(ola), olasShared, 'instance')
})

describe('GET /api/agents/status', () => {
  it('says whether MCP is on, where it answers, and that a person may issue', async () => {
    const res = await get(kari, '/api/agents/status').set('Host', 'cv.example.test')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ enabled: true, endpoint: 'http://cv.example.test/mcp', can_issue: true })
  })

  it('reports MCP off', async () => {
    process.env.RESUME_MCP_ENABLED = ''
    expect((await get(kari, '/api/agents/status')).body.enabled).toBe(false)
  })

  it('is behind the session: no cookie, no answer', async () => {
    expect((await request(app).get('/api/agents/status')).status).toBe(401)
  })
})

describe('POST /api/agents/tokens', () => {
  const issue = (body: object, u: UserRow = kari) => post(u, '/api/agents/tokens', body)

  it('is refused while MCP is off', async () => {
    process.env.RESUME_MCP_ENABLED = ''
    const res = await issue({ name: 'Laptop' })
    expect(res.status).toBe(409)
    expect(db.agentTokens.list(kari.id)).toEqual([])
  })

  it('issues a propose-tier token on every own resume by default, and shows the raw value once', async () => {
    const res = await issue({ name: '  Claude \n on   my laptop ' }).set('Host', 'cv.example.test')
    expect(res.status).toBe(201)
    expect(res.body.token).toMatch(/\S{20,}/)
    expect(res.body.endpoint).toBe('http://cv.example.test/mcp')
    expect(res.body.info).toMatchObject({
      name: 'Claude on my laptop', tier: 'propose', resume_ids: 'own', view_id: null, locales: null,
      revoked_at: null, via_oauth: false, active: true,
    })
    const days = (Date.parse(res.body.info.expires_at) - Date.now()) / 86_400_000
    expect(days).toBeGreaterThan(29.9)
    expect(days).toBeLessThan(30.1)
    expect(JSON.stringify((await get(kari, '/api/agents/tokens')).body)).not.toContain(res.body.token)
  })

  it.each([
    [{}, 'no name'],
    [{ name: '   ' }, 'a blank name'],
    [{ name: 42 }, 'a name that is not text'],
    [{ name: 'x'.repeat(81) }, 'a name over 80 characters'],
  ])('refuses %j (%s)', async (...[body]) => {
    expect((await issue(body)).status).toBe(400)
  })

  it('takes a name of exactly 80 characters', async () => {
    expect((await issue({ name: 'x'.repeat(80) })).status).toBe(201)
  })

  it('takes each tier by name and refuses any other', async () => {
    for (const tier of ['read', 'propose', 'apply']) {
      const res = await issue({ name: 'T', tier })
      expect(res.status).toBe(201)
      expect(res.body.info.tier).toBe(tier)
    }
    expect((await issue({ name: 'T', tier: 'owner' })).status).toBe(400)
  })

  it('takes a list of resumes the issuer can see, once each', async () => {
    const res = await issue({ name: 'T', resume_ids: [karis, karis, olasShared] })
    expect(res.status).toBe(201)
    expect(res.body.info.resume_ids).toEqual([karis, olasShared])
  })

  it('never names a resume the issuer could not open', async () => {
    const res = await issue({ name: 'T', resume_ids: [karis, olas] })
    expect(res.status).toBe(400)
    expect(res.body.error).toContain(olas)
    expect(db.agentTokens.list(kari.id)).toEqual([])
  })

  it.each([
    [[], 'an empty list'],
    [[1], 'a list of numbers'],
    ['all', 'a word other than own'],
  ])('refuses resume_ids %j (%s)', async (...[resume_ids]) => {
    expect((await issue({ name: 'T', resume_ids })).status).toBe(400)
  })

  it('refuses a list of more than 200 resumes, and takes 200', async () => {
    expect((await issue({ name: 'T', resume_ids: Array(201).fill(karis) })).status).toBe(400)
    expect((await issue({ name: 'T', resume_ids: Array(200).fill(karis) })).status).toBe(201)
  })

  it('scopes a token to one view of one resume', async () => {
    const res = await issue({ name: 'T', resume_ids: [karis], view_id: 'v1' })
    expect(res.status).toBe(201)
    expect(res.body.info.view_id).toBe('v1')
  })

  it.each([
    [{ view_id: 'v1' }, 'every own resume'],
    [{ view_id: 'v1', resume_ids: ['KARIS', 'SHARED'] }, 'two resumes'],
    [{ view_id: 7, resume_ids: ['KARIS'] }, 'a view id that is not text'],
    [{ view_id: 'nope', resume_ids: ['KARIS'] }, 'a view the resume does not have'],
  ])('refuses a view scope over %j (%s)', async (...[body]) => {
    // The ids exist only once beforeEach has run, so the rows name them.
    const resolved = JSON.parse(JSON.stringify(body).replace('KARIS', karis).replace('SHARED', olasShared)) as object
    expect((await issue({ name: 'T', ...resolved })).status).toBe(400)
  })

  it('treats a null view as no view', async () => {
    const res = await issue({ name: 'T', view_id: null })
    expect(res.status).toBe(201)
    expect(res.body.info.view_id).toBeNull()
  })

  it('takes language codes once each, and an empty list as every language', async () => {
    expect((await issue({ name: 'T', locales: ['en', 'no', 'en'] })).body.info.locales).toEqual(['en', 'no'])
    expect((await issue({ name: 'T', locales: [] })).body.info.locales).toBeNull()
    expect((await issue({ name: 'T', locales: ['fil'] })).status).toBe(201)
  })

  it.each([[['EN']], [['e']], [['english']], [[3]], [['en-GB']]])('refuses locales %j', async (locales) => {
    expect((await issue({ name: 'T', locales })).status).toBe(400)
  })

  it('takes a lifetime of 1 to 365 whole days', async () => {
    const one = await issue({ name: 'T', ttl_days: 1 })
    expect(one.status).toBe(201)
    expect((Date.parse(one.body.info.expires_at) - Date.now()) / 86_400_000).toBeLessThan(1.01)
    expect((await issue({ name: 'T', ttl_days: 365 })).status).toBe(201)
    for (const ttl_days of [0, 366, 1.5, -3]) expect((await issue({ name: 'T', ttl_days })).status).toBe(400)
  })
})

describe('GET /api/agents/tokens and DELETE /api/agents/tokens/:id', () => {
  const mint = (u: UserRow) => db.agentTokens.mint({ userId: u.id, name: u.display_name ?? '', tier: 'propose', resumeIds: 'own' }).token.id

  it('lists only the caller\'s own tokens, an owner\'s included', async () => {
    mint(kari)
    mint(ola)
    const asKari = (await get(kari, '/api/agents/tokens')).body.tokens as Array<{ name: string }>
    expect(asKari.map((t) => t.name)).toEqual(['Kari'])
    expect((await get(owner, '/api/agents/tokens')).body.tokens).toEqual([])
  })

  it('revokes your own token, which then shows as inactive', async () => {
    const id = mint(kari)
    const res = await del(kari, `/api/agents/tokens/${id}`)
    expect(res.body).toEqual({ revoked: id })
    const [t] = (await get(kari, '/api/agents/tokens')).body.tokens as Array<{ active: boolean; revoked_at: string | null }>
    expect(t.active).toBe(false)
    expect(t.revoked_at).not.toBeNull()
  })

  it('answers 404 for another member\'s token, and leaves it working', async () => {
    const id = mint(ola)
    expect((await del(kari, `/api/agents/tokens/${id}`)).status).toBe(404)
    expect(db.agentTokens.get(id)?.revoked_at).toBeNull()
  })

  it('lets an instance owner revoke anyone\'s token', async () => {
    const id = mint(kari)
    expect((await del(owner, `/api/agents/tokens/${id}`)).status).toBe(200)
    expect(db.agentTokens.get(id)?.revoked_at).not.toBeNull()
  })

  it('answers 404 for a token that does not exist', async () => {
    expect((await del(kari, '/api/agents/tokens/nope')).status).toBe(404)
  })
})

describe('GET /api/agents/tokens/:id/audit', () => {
  it('shows a token\'s own record to the person who issued it, newest first', async () => {
    const id = db.agentTokens.mint({ userId: kari.id, name: 'T', tier: 'propose', resumeIds: 'own' }).token.id
    db.agents.audit({ token_id: id, resume_id: karis, tool: 'get_outline', outcome: 'ok', ops: 0, detail: '' })
    const res = await get(kari, `/api/agents/tokens/${id}/audit`)
    expect(res.status).toBe(200)
    expect(res.body.entries).toMatchObject([{ token_id: id, tool: 'get_outline', outcome: 'ok' }])
  })

  it('is the issuer\'s alone: another member and the instance owner get 404', async () => {
    const id = db.agentTokens.mint({ userId: kari.id, name: 'T', tier: 'propose', resumeIds: 'own' }).token.id
    expect((await get(ola, `/api/agents/tokens/${id}/audit`)).status).toBe(404)
    expect((await get(owner, `/api/agents/tokens/${id}/audit`)).status).toBe(404)
    expect((await get(kari, '/api/agents/tokens/nope/audit')).status).toBe(404)
  })
})

describe('GET /api/agents/resumes/:id/changesets', () => {
  it('gives the inbox, the agent setting and whether the caller may decide', async () => {
    const cs = changeset(karis, ['pending'])
    const res = await get(kari, `/api/agents/resumes/${karis}/changesets`)
    expect(res.status).toBe(200)
    expect(res.body.agents).toBe('allowed')
    expect(res.body.can_write).toBe(true)
    expect(res.body.changesets.map((c: { id: string }) => c.id)).toEqual([cs])
  })

  it('shows a shared resume read-only, and a private one as missing', async () => {
    const shared = await get(kari, `/api/agents/resumes/${olasShared}/changesets`)
    expect(shared.status).toBe(200)
    expect(shared.body.can_write).toBe(false)
    expect((await get(kari, `/api/agents/resumes/${olas}/changesets`)).status).toBe(404)
  })
})

describe('PUT /api/agents/resumes/:id/access', () => {
  it('turns agents off and on for a resume of yours', async () => {
    expect((await put(kari, `/api/agents/resumes/${karis}/access`, { agents: 'blocked' })).body).toEqual({ agents: 'blocked' })
    expect((await get(kari, `/api/agents/resumes/${karis}/changesets`)).body.agents).toBe('blocked')
    expect((await put(kari, `/api/agents/resumes/${karis}/access`, { agents: 'allowed' })).body).toEqual({ agents: 'allowed' })
  })

  it('refuses any other value', async () => {
    expect((await put(kari, `/api/agents/resumes/${karis}/access`, { agents: 'maybe' })).status).toBe(400)
    expect((await put(kari, `/api/agents/resumes/${karis}/access`, {})).status).toBe(400)
  })

  it('answers 404 on a resume that is not yours, shared or not', async () => {
    expect((await put(kari, `/api/agents/resumes/${olasShared}/access`, { agents: 'blocked' })).status).toBe(404)
    expect((await put(kari, `/api/agents/resumes/${olas}/access`, { agents: 'blocked' })).status).toBe(404)
  })
})

describe('POST /api/agents/changesets/:id/resolve', () => {
  const resolve = (id: string, body: object, u: UserRow = kari) => post(u, `/api/agents/changesets/${id}/resolve`, body)
  const stored = (id: string) => db.agents.getChangeset(id)!

  it('closes a changeset as applied when every entry is accepted, and marks it reviewed', async () => {
    const id = changeset(karis, ['pending', 'pending'])
    const res = await resolve(id, { accepted: [0, 1] })
    expect(res.body).toEqual({ ok: true, status: 'applied' })
    const cs = stored(id)
    expect(cs.entries.map((e) => e.state)).toEqual(['applied', 'applied'])
    expect(cs.resolved_by).toBe('Kari')
    expect(cs.resolved_at).not.toBeNull()
    expect(cs.reviewed_at).toBe(cs.resolved_at)
  })

  it('closes it as rejected when nothing is accepted, stale entries included', async () => {
    const id = changeset(karis, ['pending', 'pending'])
    expect((await resolve(id, { rejected: [0], stale: [1] })).body.status).toBe('rejected')
    expect(stored(id).entries.map((e) => e.state)).toEqual(['rejected', 'stale'])
  })

  it('closes it as partial when some are accepted and some not', async () => {
    const id = changeset(karis, ['pending', 'pending', 'pending'])
    expect((await resolve(id, { accepted: [2], rejected: [0], stale: [1] })).body.status).toBe('partial')
  })

  it('keeps it pending while any entry is undecided, without closing it', async () => {
    const id = changeset(karis, ['pending', 'pending'])
    expect((await resolve(id, { accepted: [1] })).body).toEqual({ ok: true, status: 'pending' })
    const cs = stored(id)
    expect(cs.status).toBe('pending')
    expect(cs.entries.map((e) => e.state)).toEqual(['pending', 'applied'])
    expect(cs.resolved_at).toBeNull()
    expect((await resolve(id, { rejected: [0] })).body.status).toBe('partial')
  })

  it('refuses to decide an entry twice', async () => {
    const id = changeset(karis, ['pending', 'pending'])
    await resolve(id, { accepted: [0] })
    expect((await resolve(id, { rejected: [0] })).status).toBe(409)
    expect(stored(id).entries[0].state).toBe('applied')
  })

  it('refuses one entry named under two decisions', async () => {
    const id = changeset(karis, ['pending', 'pending'])
    expect((await resolve(id, { accepted: [0], rejected: [0, 1] })).status).toBe(400)
    expect((await resolve(id, { accepted: [1, 1] })).status).toBe(400)
    expect(stored(id).entries.map((e) => e.state)).toEqual(['pending', 'pending'])
  })

  it.each([
    [{ accepted: [2] }, 'past the end'],
    [{ rejected: [-1] }, 'negative'],
    [{ stale: [0.5] }, 'not a whole number'],
    [{ accepted: '0' }, 'not a list'],
  ])('refuses indexes %j (%s)', async (...[body]) => {
    const id = changeset(karis, ['pending', 'pending'])
    expect((await resolve(id, body)).status).toBe(400)
  })

  it('refuses a changeset that is no longer pending', async () => {
    const id = changeset(karis, ['applied'], 'applied')
    expect((await resolve(id, { accepted: [0] })).status).toBe(409)
  })

  it('answers 404 to a reader of a shared resume, to a stranger, and for an unknown id', async () => {
    const shared = changeset(olasShared, ['pending'])
    const priv = changeset(olas, ['pending'])
    expect((await resolve(shared, { accepted: [0] })).status).toBe(404)
    expect((await resolve(priv, { accepted: [0] })).status).toBe(404)
    expect((await resolve('nope', { accepted: [0] })).status).toBe(404)
    expect(stored(shared).status).toBe('pending')
  })

  it('lets the resume\'s owner decide', async () => {
    const id = changeset(olas, ['pending'])
    expect((await resolve(id, { accepted: [0] }, ola)).body.status).toBe('applied')
  })
})

describe('POST /api/agents/changesets/:id/review', () => {
  it('marks an applied or partial changeset as looked at', async () => {
    for (const status of ['applied', 'partial'] as const) {
      const id = changeset(karis, ['applied'], status)
      expect((await post(kari, `/api/agents/changesets/${id}/review`)).body).toEqual({ ok: true })
      expect(db.agents.getChangeset(id)!.reviewed_at).not.toBeNull()
    }
  })

  it('marks single entries, and the changeset once none is left unchecked', async () => {
    const id = changeset(karis, ['applied', 'applied'], 'applied')
    const review = (entries: unknown) => post(kari, `/api/agents/changesets/${id}/review`, { entries })
    await review([1])
    expect(db.agents.getChangeset(id)!.reviewed_at).toBeNull()
    expect(db.agents.getChangeset(id)!.entries.map((e) => !!e.reviewed)).toEqual([false, true])
    expect((await review([5])).status).toBe(400)
    expect((await review('all')).status).toBe(400)
    await review([0])
    expect(db.agents.getChangeset(id)!.reviewed_at).not.toBeNull()
  })

  it('refuses one that applied nothing, and answers 404 to a stranger', async () => {
    const pending = changeset(karis, ['pending'])
    expect((await post(kari, `/api/agents/changesets/${pending}/review`)).status).toBe(409)
    const theirs = changeset(olas, ['applied'], 'applied')
    expect((await post(kari, `/api/agents/changesets/${theirs}/review`)).status).toBe(404)
    expect(db.agents.getChangeset(theirs)!.reviewed_at).toBeNull()
  })
})

describe('POST /api/agents/changesets/:id/revert', () => {
  const revert = (id: string, body: object) => post(kari, `/api/agents/changesets/${id}/revert`, body)

  it('reverts the named applied entries; the changeset stays applied while any remain', async () => {
    const id = changeset(karis, ['applied', 'applied'], 'applied')
    expect((await revert(id, { reverted: [0] })).body).toEqual({ ok: true })
    const cs = db.agents.getChangeset(id)!
    expect(cs.entries.map((e) => e.state)).toEqual(['reverted', 'applied'])
    expect(cs.status).toBe('applied')
    expect(cs.resolved_by).toBe('Kari')
    // Nobody has looked at the one that stays, so it keeps its warning.
    expect(cs.reviewed_at).toBeNull()
  })

  it('keeps what a whole revert had to leave alone flagged, whatever the browser says about it', async () => {
    // Skipped is not read: the edit that made it unrevertable may be the
    // agent's own, and then the addition would sit in the resume unflagged.
    const id = changeset(karis, ['applied', 'applied'], 'applied')
    await revert(id, { reverted: [0], stale: [1] })
    const cs = db.agents.getChangeset(id)!
    expect(cs.entries.map((e) => e.state)).toEqual(['reverted', 'applied'])
    expect(cs.entries[1].reviewed).toBeUndefined()
    expect(cs.reviewed_at).toBeNull()
    expect(cs.status).toBe('applied')
    await post(kari, `/api/agents/changesets/${id}/review`, { entries: [1] })
    expect(db.agents.getChangeset(id)!.reviewed_at).not.toBeNull()
  })

  it('closes it as reverted once nothing applied is left', async () => {
    const id = changeset(karis, ['applied', 'rejected'], 'partial')
    await revert(id, { reverted: [0, 1] })
    const cs = db.agents.getChangeset(id)!
    expect(cs.status).toBe('reverted')
    expect(cs.entries.map((e) => e.state)).toEqual(['reverted', 'rejected'])
  })

  it('refuses bad indexes and a changeset that applied nothing', async () => {
    const id = changeset(karis, ['applied'], 'applied')
    expect((await revert(id, { reverted: [1] })).status).toBe(400)
    const pending = changeset(karis, ['pending'])
    expect((await revert(pending, { reverted: [0] })).status).toBe(409)
    expect((await revert('nope', { reverted: [0] })).status).toBe(404)
  })
})

describe('/api/agents — what each refusal says', () => {
  const issue = (body: object) => post(kari, '/api/agents/tokens', body)

  it('explains each bad token request in words a person can act on', async () => {
    expect((await issue({ name: '' })).body.error).toMatch(/Give the token a name/)
    expect((await issue({ name: 'T', tier: 'owner' })).body.error).toBe('tier must be read, propose or apply')
    expect((await issue({ name: 'T', resume_ids: 'all' })).body.error).toBe('resume_ids must be "own" or a list of resume ids')
    expect((await issue({ name: 'T', resume_ids: [karis, 7] })).body.error).toBe('resume_ids must be "own" or a list of resume ids')
    expect((await issue({ name: 'T', view_id: 'v1' })).body.error).toBe('A view-scoped token names exactly one resume and one of its views.')
    expect((await issue({ name: 'T', resume_ids: [karis], view_id: 7 })).body.error).toBe('A view-scoped token names exactly one resume and one of its views.')
    expect((await issue({ name: 'T', resume_ids: [karis], view_id: 'nope' })).body.error).toBe('Unknown view')
    expect((await issue({ name: 'T', locales: ['EN'] })).body.error).toBe('locales must be language codes')
    expect((await issue({ name: 'T', ttl_days: 0 })).body.error).toBe('ttl_days must be 1-365')
    process.env.RESUME_MCP_ENABLED = ''
    expect((await issue({ name: 'T' })).body.error).toBe('Turn on external agents (MCP) in Settings first.')
  })

  it('says what is wrong with a decision', async () => {
    const id = changeset(karis, ['pending', 'pending'])
    expect((await post(kari, `/api/agents/changesets/${id}/resolve`, { accepted: [9] })).body.error).toBe('Invalid entry indexes')
    expect((await post(kari, `/api/agents/changesets/${id}/resolve`, { accepted: [0], stale: [0] })).body.error).toBe('An entry is named more than once')
    await post(kari, `/api/agents/changesets/${id}/resolve`, { accepted: [0] })
    expect((await post(kari, `/api/agents/changesets/${id}/resolve`, { rejected: [0] })).body.error).toBe('An entry named here was already decided')
    const done = changeset(karis, ['rejected'], 'rejected')
    expect((await post(kari, `/api/agents/changesets/${done}/resolve`, { accepted: [] })).body.error).toBe('Changeset is rejected')
    expect((await post(kari, `/api/agents/changesets/${done}/review`)).body.error).toBe('Changeset is rejected')
    expect((await post(kari, `/api/agents/changesets/${done}/revert`, { reverted: [] })).body.error).toBe('Changeset is rejected')
    expect((await post(kari, '/api/agents/changesets/nope/review')).body.error).toBe('Not found')
    expect((await put(kari, `/api/agents/resumes/${karis}/access`, { agents: 'x' })).body.error).toBe('agents must be allowed or blocked')
  })

  it('a resolve on a closed changeset is refused even with nothing named', async () => {
    const done = changeset(karis, ['applied'], 'applied')
    expect((await post(kari, `/api/agents/changesets/${done}/resolve`, {})).status).toBe(409)
  })

  it('shows a token past its expiry as inactive', async () => {
    const res = await post(kari, '/api/agents/tokens', { name: 'Short', ttl_days: 1 })
    expect(res.body.info.active).toBe(true)
    const later = Date.now() + 2 * 86_400_000
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later)
    try {
      expect(((await get(kari, '/api/agents/tokens')).body.tokens as Array<{ active: boolean }>)[0].active).toBe(false)
    } finally {
      clock.mockRestore()
    }
  })
})

describe('a caller with no person behind it', () => {
  // The service credential may use the API, but a token it issued would have no one to answer for it.
  it('the instance\'s own API token can neither issue, list nor revoke agent tokens', async () => {
    vi.stubEnv('RESUME_API_TOKEN', 'service-secret-123')
    try {
      const as = (r: request.Test) => r.set('Authorization', 'Bearer service-secret-123')
      const id = db.agentTokens.mint({ userId: kari.id, name: 'T', tier: 'propose', resumeIds: 'own' }).token.id
      expect((await as(request(app).get('/api/agents/status'))).body.can_issue).toBe(false)
      expect((await as(request(app).get('/api/agents/tokens'))).body).toEqual({ tokens: [] })
      const issued = await as(request(app).post('/api/agents/tokens')).send({ name: 'T' })
      expect(issued.status).toBe(403)
      expect(issued.body.error).toBe('Agent tokens are issued by a signed-in person.')
      expect((await as(request(app).delete(`/api/agents/tokens/${id}`))).status).toBe(404)
      expect(db.agentTokens.get(id)?.revoked_at).toBeNull()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('the desktop user, on an install with no accounts, may issue and sees what they issued', async () => {
    const own = createResumeDb(':memory:')
    try {
      const desktop = createApp({ db: () => own })
      expect((await request(desktop).get('/api/agents/status')).body.can_issue).toBe(true)
      expect((await request(desktop).post('/api/agents/tokens').send({ name: 'Laptop' })).status).toBe(201)
      const tokens = (await request(desktop).get('/api/agents/tokens')).body.tokens as Array<{ name: string }>
      expect(tokens.map((t) => t.name)).toEqual(['Laptop'])
    } finally {
      own.close()
    }
  })
})

describe('token requests and listings, the remaining cases', () => {
  const issue = (body: object) => post(kari, '/api/agents/tokens', { name: 'T', ...body })

  it('takes "own" by name', async () => {
    expect((await issue({ resume_ids: 'own' })).body.info.resume_ids).toBe('own')
  })

  // Built inside the test: an it.each row is evaluated before any resume exists.
  it('refuses a view scope over two resumes the issuer can open', async () => {
    const res = await issue({ resume_ids: [karis, olasShared], view_id: 'v1' })
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('A view-scoped token names exactly one resume and one of its views.')
    expect(db.agentTokens.list(kari.id)).toEqual([])
  })

  it('finds the named view among several', async () => {
    const data = { ...(emptyStore() as unknown as Record<string, unknown>), views: [makeView({ id: 'v1' }), makeView({ id: 'v2' })] }
    const id = db.createResume(viewerOf(kari), { name: 'Two views', data }).id
    expect((await issue({ resume_ids: [id], view_id: 'v2' })).body.info.view_id).toBe('v2')
  })

  it('refuses a language that is a list, though it reads as a code', async () => {
    expect((await issue({ locales: [['en']] })).status).toBe(400)
  })

  it('marks a token handed over by OAuth, and shows one as inactive from the moment it expires', async () => {
    const { token } = db.agentTokens.mint({ userId: kari.id, name: 'Connector', tier: 'propose', resumeIds: 'own', clientId: 'client-1' })
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(token.expires_at))
    try {
      expect((await get(kari, '/api/agents/tokens')).body.tokens).toMatchObject([{ via_oauth: true, active: false }])
    } finally {
      clock.mockRestore()
    }
  })
})

describe('decisions, the remaining cases', () => {
  const act = (id: string, what: string, body: object = {}) => post(kari, `/api/agents/changesets/${id}/${what}`, body)
  const states = (id: string) => db.agents.getChangeset(id)!.entries.map((e) => e.state)

  it('refuses a list with one bad index among good ones, whichever decision it is for', async () => {
    const pending = changeset(karis, ['pending', 'pending'])
    expect((await act(pending, 'resolve', { accepted: [0, 9] })).status).toBe(400)
    expect(states(pending)).toEqual(['pending', 'pending'])
    const applied = changeset(karis, ['applied', 'applied'], 'applied')
    for (const res of [await act(applied, 'revert', { reverted: [0, 9] }), await act(applied, 'review', { entries: [0, 9] })]) {
      expect(res.status).toBe(400)
      expect(res.body.error).toBe('Invalid entry indexes')
    }
    expect(states(applied)).toEqual(['applied', 'applied'])
  })

  it('refuses a decision that names a decided entry next to an open one, and records neither', async () => {
    const id = changeset(karis, ['applied', 'pending', 'pending'])
    expect((await act(id, 'resolve', { rejected: [0, 1] })).status).toBe(409)
    expect(states(id)).toEqual(['applied', 'pending', 'pending'])
  })

  it('"looks right" on a whole changeset marks only what was applied', async () => {
    const id = changeset(karis, ['applied', 'rejected'], 'partial')
    await act(id, 'review')
    expect(db.agents.getChangeset(id)!.entries.map((e) => !!e.reviewed)).toEqual([true, false])
  })

  it('lists up to 200 changesets of a resume', async () => {
    const tokenId = db.agentTokens.mint({ userId: kari.id, name: 'Agent', tier: 'propose', resumeIds: 'own' }).token.id
    for (let i = 0; i < 201; i++) {
      db.agents.createChangeset({ resume_id: karis, token_id: tokenId, token_name: 'Agent', summary: 's', status: 'pending', entries: [] })
    }
    expect((await get(kari, `/api/agents/resumes/${karis}/changesets`)).body.changesets).toHaveLength(200)
  })

  it('says "Not found" for whatever the caller cannot reach, the inbox shows that text', async () => {
    const answers = [
      await del(kari, '/api/agents/tokens/nope'),
      await get(kari, '/api/agents/tokens/nope/audit'),
      await get(kari, `/api/agents/resumes/${olas}/changesets`),
      await put(kari, `/api/agents/resumes/${olas}/access`, { agents: 'blocked' }),
      await act('nope', 'resolve'),
      await act('nope', 'revert'),
    ]
    for (const res of answers) expect([res.status, res.body]).toEqual([404, { error: 'Not found' }])
  })
})
