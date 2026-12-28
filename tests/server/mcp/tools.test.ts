/**
 * The MCP tools called directly, without the JSON-RPC layer around them.
 *
 * tests/server/mcp.test.ts drives the tools end to end and pins the tool list;
 * this suite pins what two of them TELL an agent, which decides what the agent
 * does next. `list_resumes` says where it may propose (a wrong "propose" sends
 * it to a resume whose proposals will all be refused), and `get_outline` is
 * where every session starts: the flags on each item, how many text slots are
 * still empty per language, and which languages it may write.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createResumeDb, type ResumeDb } from '../../../server/persistence/db'
import { TOOLS, type ToolContext } from '../../../server/mcp/tools'
import { agentFieldsOf } from '../../../server/mcp/fields'
import type { AgentGrant, UserRow, Viewer } from '../../../server/auth/accounts'
import { emptyStore, makeProject, makeKQ, makeView, makeResume } from '../../fixtures'

type Rec = Record<string, unknown>

let db: ResumeDb
let kari: UserRow
let ola: UserRow

const person = (u: UserRow): Viewer => ({ userId: u.id, role: u.role, name: u.display_name })
function agent(u: UserRow, over: Partial<AgentGrant> = {}): Viewer {
  const tokenId = db.agentTokens.mint({ userId: u.id, name: 'Agent', tier: 'propose', resumeIds: 'own' }).token.id
  return { ...person(u), grant: { tokenId, tokenName: 'Agent', tier: 'propose', resumeIds: 'own', viewId: null, locales: null, ...over } }
}
function run(name: string, viewer: Viewer, args: Rec = {}): Rec {
  const tool = TOOLS.find((t) => t.name === name)!
  const ctx: ToolContext = { db, viewer }
  return tool.run(ctx, args) as Rec
}

beforeEach(() => {
  db = createResumeDb(':memory:')
  kari = db.accounts.createUser({ username: 'kari', displayName: 'Kari', pwHash: 'x', role: 'member' })
  ola = db.accounts.createUser({ username: 'ola', displayName: 'Ola', pwHash: 'x', role: 'member' })
})
afterEach(() => db.close())

describe('list_resumes — where an agent may propose', () => {
  it('says propose on the issuer\'s own resume for a propose or apply token, read otherwise', () => {
    const id = db.createResume(person(kari), { name: 'Kari CV' }).id
    const access = (v: Viewer) => (run('list_resumes', v).resumes as Rec[]).find((r) => r.id === id)?.access
    expect(access(agent(kari))).toBe('propose')
    expect(access(agent(kari, { tier: 'apply' }))).toBe('propose')
    expect(access(agent(kari, { tier: 'read' }))).toBe('read')
  })

  it('says read on a resume the issuer may only read, and for a view-scoped token', () => {
    const shared = db.createResume(person(ola), { name: 'Ola shared' }).id
    db.setVisibility(person(ola), shared, 'instance')
    const rows = run('list_resumes', agent(kari, { resumeIds: [shared] })).resumes as Rec[]
    expect(rows).toEqual([expect.objectContaining({ id: shared, name: 'Ola shared', access: 'read' })])
    const own = db.createResume(person(kari), { name: 'Kari CV' }).id
    const scoped = run('list_resumes', agent(kari, { resumeIds: [own], viewId: 'v1' })).resumes as Rec[]
    expect(scoped.map((r) => r.access)).toEqual(['read'])
  })
})

describe('get_outline — where every agent session starts', () => {
  function outline(data: Rec, over: Partial<AgentGrant> = {}): Rec {
    const id = db.createResume(person(kari), { name: 'Kari CV', data }).id
    return run('get_outline', agent(kari, over), { resume_id: id })
  }
  const base = (): Rec => ({
    ...(emptyStore() as unknown as Rec),
    resume: makeResume({ full_name: 'Kari Nordmann', supported_locales: ['en', 'no'] }),
  })

  it('flags an item starred or disabled only when it is, and lists the rest bare', () => {
    const data = base()
    data.projects = [
      makeProject({ id: 'p1', customer: { en: 'Acme' }, starred: true, disabled: false }),
      makeProject({ id: 'p2', customer: { en: 'Globex' }, starred: false, disabled: true }),
      makeProject({ id: 'p3', customer: { en: 'Initech' } }),
    ]
    const projects = (outline(data).sections as Rec).projects as Rec
    expect(projects.count).toBe(3)
    expect(projects.items).toEqual([
      { id: 'p1', label: expect.any(String), starred: true },
      { id: 'p2', label: expect.any(String), disabled: true },
      { id: 'p3', label: expect.any(String) },
    ])
  })

  it('counts the empty prose slots per language, skipping disabled items', () => {
    const prose = agentFieldsOf('projects').filter((f) => f.prose && !f.list).map((f) => f.key)
    expect(prose.length).toBeGreaterThan(1)
    const filled: Rec = { ...makeProject({ id: 'p1' }) }
    for (const k of prose) filled[k] = { en: 'written', no: '   ' }
    const data = base()
    data.projects = [filled, makeProject({ id: 'p2', disabled: true })]
    expect(outline(data).empty_prose_slots).toEqual({ en: 0, no: prose.length })
  })

  it('offers the grant\'s languages to write, or every language the resume has', () => {
    expect(outline(base()).writable_locales).toEqual(['en', 'no'])
    expect(outline(base(), { locales: ['no'] }).writable_locales).toEqual(['no'])
    expect(outline(base()).locales).toEqual(['en', 'no'])
  })

  it('names the person and lists the profiles and views with safe defaults', () => {
    const data = base()
    data.key_qualifications = [
      makeKQ({ id: 'kq1', tag_line: { en: 'Architect' }, competency_ids: ['c1'] }),
      { ...makeKQ({ id: 'kq2' }), tag_line: 'not a map', competency_ids: 'c2' },
    ]
    data.views = [makeView({ id: 'v1', name: 'Bid', purpose: 'Equinor' }), { ...makeView({ id: 'v2', name: 'Plain' }), purpose: undefined }]
    const out = outline(data)
    expect(out.person).toBe('Kari Nordmann')
    expect(out.profiles).toEqual([
      { id: 'kq1', tag_line: { en: 'Architect' }, competency_ids: ['c1'] },
      { id: 'kq2', tag_line: {}, competency_ids: [] },
    ])
    expect((out.views as Rec[]).map((v) => [v.id, v.purpose])).toEqual([['v1', 'Equinor'], ['v2', '']])
    expect((out.views as Rec[]).every((v) => typeof v.rev === 'string')).toBe(true)
  })

  it('lists at most 300 items per section, but counts them all', () => {
    const data = base()
    data.projects = Array.from({ length: 302 }, (_, i) => makeProject({ id: `p${i}` }))
    const projects = (outline(data).sections as Rec).projects as Rec
    expect(projects.count).toBe(302)
    expect((projects.items as Rec[]).length).toBe(300)
  })

  it('answers "resume not found" for a resume outside the grant', () => {
    const olas = db.createResume(person(ola), { name: 'Ola CV' }).id
    expect(() => run('get_outline', agent(kari), { resume_id: olas })).toThrow('resume not found')
    expect(() => run('get_outline', agent(kari), {})).toThrow('resume not found')
  })

  it('records the read in the token\'s audit trail', () => {
    const id = db.createResume(person(kari), { name: 'Kari CV', data: base() }).id
    const v = agent(kari)
    run('get_outline', v, { resume_id: id })
    expect(db.agents.listAudit(v.grant!.tokenId)).toMatchObject([{ tool: 'get_outline', resume_id: id, outcome: 'ok' }])
  })
})

describe('a view-scoped token — the owner\'s working notes stay with the owner', () => {
  // A token bound to one view is what gets handed to somebody else's agent
  // (a recruiter's, a client's). The view's purpose is a note to self and its
  // exclusions say what was left out for this audience: neither is part of
  // what the view shows.
  const store = () => {
    const data = emptyStore()
    data.resume = makeResume({ full_name: 'Kari Nordmann' })
    data.projects = [makeProject({ id: 'p1' }), makeProject({ id: 'p2' })]
    data.views = [makeView({ id: 'v1', name: 'Bid', purpose: 'Play down the migration', excluded_item_ids: ['p2'] })]
    return data as unknown as Rec
  }

  it('get_view gives a whole-resume token the note and the exclusions', () => {
    const id = db.createResume(person(kari), { name: 'Kari CV', data: store() }).id
    const out = run('get_view', agent(kari, { tier: 'read' }), { resume_id: id, view_id: 'v1' })
    expect(out).toMatchObject({ id: 'v1', name: 'Bid', purpose: 'Play down the migration', excluded_item_ids: ['p2'] })
    expect(out).toHaveProperty('style')
  })

  it('get_view gives a view-scoped token neither, nor the settings', () => {
    const id = db.createResume(person(kari), { name: 'Kari CV', data: store() }).id
    const out = run('get_view', agent(kari, { tier: 'read', resumeIds: [id], viewId: 'v1' }), { resume_id: id, view_id: 'v1' })
    expect(out).toMatchObject({ id: 'v1', name: 'Bid' })
    for (const k of ['purpose', 'excluded_item_ids', 'style', 'header', 'footer']) expect(out, k).not.toHaveProperty(k)
    expect(JSON.stringify(out)).not.toContain('Play down')
    expect((out.shown_items as { projects: Rec[] }).projects.map((p) => p.id)).toEqual(['p1'])
  })

  it('get_outline names the view to a view-scoped token without its note', () => {
    const id = db.createResume(person(kari), { name: 'Kari CV', data: store() }).id
    const out = run('get_outline', agent(kari, { tier: 'read', resumeIds: [id], viewId: 'v1' }), { resume_id: id })
    expect(out.views).toEqual([{ id: 'v1', name: 'Bid', rev: expect.any(String) }])
    expect(JSON.stringify(out)).not.toContain('Play down')
  })
})

describe('list_changesets — what became of an agent\'s proposals', () => {
  it('summarises each one, with whether a person has reviewed it', () => {
    const id = db.createResume(person(kari), { name: 'Kari CV' }).id
    const v = agent(kari)
    db.agents.createChangeset({
      resume_id: id, token_id: v.grant!.tokenId, token_name: 'Agent', summary: 'Two courses', status: 'applied',
      entries: [{ op: 'add_item', label: 'Add course', why: '', cls: 'add', patches: [], state: 'applied' }],
    })
    const [cs] = run('list_changesets', v, { resume_id: id }).changesets as Rec[]
    expect(cs).toMatchObject({ summary: 'Two courses', status: 'applied', reviewed: false, ops: [{ label: 'Add course', class: 'add', state: 'applied' }] })
    db.agents.updateChangeset(String(cs.id), { reviewed_at: new Date().toISOString() })
    expect((run('list_changesets', v, { resume_id: id }).changesets as Rec[])[0].reviewed).toBe(true)
  })
})
