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
import { TOOLS, toolsFor, type ToolContext } from '../../../server/mcp/tools'
import { MAX_OPS_PER_CALL } from '../../../server/mcp/submit'
import { OP_NAMES } from '../../../server/mcp/ops'
import { rev } from '../../../server/mcp/digest'
import { AGENT_SECTIONS, agentFieldsOf } from '../../../server/mcp/fields'
import type { AgentGrant, UserRow, Viewer } from '../../../server/auth/accounts'
import {
  emptyStore, makeProject, makeProjectSkill, makeCourse, makeKQ, makePosition, makeResume, makeRole, makeSkill, makeView, makeWork,
} from '../../fixtures'
import type { ChangesetEntry } from '../../../shared/contracts'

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

  it('gives the order the views stand in, which reordering them needs', () => {
    const data = base()
    data.views = [makeView({ id: 'v2', sort_order: 1 }), makeView({ id: 'v1', sort_order: 0 })]
    expect(outline(data).views_order_rev).toBe(rev(['v1', 'v2']))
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

/** Kari's resume holding `over` on top of an empty store, and its id. */
function stored(over: Rec, primary = 'en'): string {
  const data = { ...(emptyStore() as unknown as Rec), ...over }
  return db.createResume(person(kari), { name: 'Kari CV', data, primary_locale: primary }).id
}
const idsOf = (v: unknown) => (v as Rec[]).map((x) => x.id)

describe('what a client is told about each tool', () => {
  // A client decides from these hints whether to ask the person before a call,
  // and from the schema what the model may send.
  const all = () => toolsFor(agent(kari, { tier: 'apply' }))
  const WRITES = ['apply_changes', 'propose_changes', 'withdraw_changeset']

  it('marks the write tools, and only those, as not read-only', () => {
    expect(all().filter((t) => t.annotations.readOnlyHint !== true).map((t) => t.name).sort()).toEqual(WRITES)
    for (const t of all()) {
      expect(t.annotations, t.name).toMatchObject({ readOnlyHint: !WRITES.includes(t.name), destructiveHint: false, openWorldHint: false })
    }
  })

  it('says a repeated proposal is a second proposal, and a repeated read or withdrawal is not', () => {
    expect(all().filter((t) => t.annotations.idempotentHint !== true).map((t) => t.name).sort()).toEqual(['apply_changes', 'propose_changes'])
  })

  it('names each tool\'s required arguments, describes every one of them, and takes no others', () => {
    const required: Record<string, string[]> = {
      list_resumes: [], describe_ops: [],
      get_outline: ['resume_id'], list_changesets: ['resume_id'],
      get_items: ['resume_id', 'section'], search: ['resume_id', 'query'],
      get_registry: ['resume_id', 'kind'], get_view: ['resume_id', 'view_id'],
      propose_changes: ['resume_id', 'summary', 'ops'], apply_changes: ['resume_id', 'summary', 'ops'],
      withdraw_changeset: ['changeset_id'],
    }
    expect(all().map((t) => t.name).sort()).toEqual(Object.keys(required).sort())
    for (const t of all()) {
      const schema = t.inputSchema as { type: string; properties: Record<string, Rec>; required?: string[]; additionalProperties: boolean }
      expect(schema.type, t.name).toBe('object')
      expect(schema.additionalProperties, t.name).toBe(false)
      expect(schema.required ?? [], t.name).toEqual(required[t.name])
      for (const k of required[t.name]) expect(schema.properties, t.name).toHaveProperty(k)
      for (const [k, p] of Object.entries(schema.properties)) expect(p.type, `${t.name}.${k}`).toEqual(expect.any(String))
    }
  })

  it('says what every tool is and does, and gives each argument a type a client knows', () => {
    const types = ['string', 'integer', 'array', 'object', 'boolean', 'number']
    for (const t of all()) {
      expect(t.title, t.name).toMatch(/\w/)
      expect(t.description, t.name).toMatch(/\w/)
      for (const [k, p] of Object.entries(t.inputSchema.properties as Record<string, Rec>)) expect(types, `${t.name}.${k}`).toContain(p.type)
    }
  })

  it('lets an op carry the arguments the schema does not list', () => {
    // text, fields, value, name and most others are described by describe_ops
    // alone: a client that holds a call to a closed schema would drop them.
    for (const name of ['propose_changes', 'apply_changes']) {
      const { items } = (all().find((t) => t.name === name)!.inputSchema.properties as Record<string, Rec>).ops as { items: Rec }
      expect(items.properties, name).not.toHaveProperty('text')
      expect(items.additionalProperties, name).toBe(true)
      expect((items.properties as Record<string, Rec>).op.type, name).toBe('string')
    }
  })

  it('tells both write tools which ops exist and how many fit in a call', () => {
    for (const name of ['propose_changes', 'apply_changes']) {
      const ops = (all().find((t) => t.name === name)!.inputSchema.properties as Record<string, Rec>).ops
      expect(ops, name).toMatchObject({ type: 'array', minItems: 1, maxItems: MAX_OPS_PER_CALL })
      expect(ops.items, name).toMatchObject({ type: 'object', required: ['op'], properties: { op: { enum: OP_NAMES } } })
    }
  })
})

describe('the arguments a model may choose from', () => {
  const props = (name: string) => toolsFor(agent(kari, { tier: 'apply' })).find((t) => t.name === name)!.inputSchema.properties as Record<string, Rec>
  const list = { type: 'array', items: { type: 'string' } }

  it('offers the sections and kinds that exist, wherever one is asked for', () => {
    const section = { type: 'string', enum: [...AGENT_SECTIONS] }
    expect(props('get_items').section).toEqual(section)
    expect(props('describe_ops').section).toMatchObject(section)
    expect(props('get_registry').kind).toEqual({ type: 'string', enum: ['skill', 'role', 'industry'] })
    expect(props('describe_ops').ops).toMatchObject({ type: 'array', items: { type: 'string', enum: OP_NAMES } })
    const op = ((props('apply_changes').ops.items as Rec).properties) as Record<string, Rec>
    expect(op.section).toEqual(section)
    expect(op.kind).toMatchObject({ type: 'string', enum: ['skill', 'role', 'industry'] })
    expect(op.item_ids).toEqual(list)
    for (const k of ['item_id', 'field', 'locale', 'expect_rev', 'entry_id', 'view_id', 'why']) expect(op[k], k).toMatchObject({ type: 'string' })
    expect(op.index).toEqual({ type: 'integer' })
  })

  it('takes ids, fields and languages as lists of text, and a whole offset', () => {
    for (const k of ['ids', 'fields', 'locales']) expect(props('get_items')[k], k).toMatchObject(list)
    expect(props('get_items').offset).toMatchObject({ type: 'integer', minimum: 0 })
  })
})

describe('get_items — paging and narrowing', () => {
  const projects = (n: number) => Array.from({ length: n }, (_, i) => makeProject({ id: `p${i}` }))

  it('gives 100 items at a time and where the next page starts', () => {
    const id = stored({ projects: projects(105) })
    const page = (offset?: unknown) => run('get_items', agent(kari), { resume_id: id, section: 'projects', offset })
    const first = page()
    expect(first).toMatchObject({ total: 105, next_offset: 100 })
    expect(first.items).toHaveLength(100)
    const middle = page(3)
    expect(idsOf(middle.items)[0]).toBe('p3')
    expect(middle.next_offset).toBe(103)
    const last = page(100)
    expect(idsOf(last.items)).toEqual(['p100', 'p101', 'p102', 'p103', 'p104'])
    expect(last).not.toHaveProperty('next_offset')
  })

  it('promises no next page when the last item is on this one', () => {
    const id = stored({ projects: projects(100) })
    const out = run('get_items', agent(kari), { resume_id: id, section: 'projects' })
    expect(out.items).toHaveLength(100)
    expect(out).not.toHaveProperty('next_offset')
  })

  it.each([[-2], [1.5], ['2'], [null]])('starts at the first item for an offset of %j', (offset) => {
    const id = stored({ projects: projects(4) })
    const out = run('get_items', agent(kari), { resume_id: id, section: 'projects', offset })
    expect(idsOf(out.items)).toEqual(['p0', 'p1', 'p2', 'p3'])
  })

  it('returns only the ids asked for, more than one page of them at once', () => {
    const id = stored({ projects: projects(130) })
    const get = (ids: string[]) => run('get_items', agent(kari), { resume_id: id, section: 'projects', ids })
    expect(get(['p2', 'p0', 'nope'])).toMatchObject({ total: 2, items: [{ id: 'p0' }, { id: 'p2' }] })
    const many = get(projects(120).map((p) => p.id))
    expect(many.items).toHaveLength(120)
    expect(many).not.toHaveProperty('next_offset')
  })

  it('narrows to the languages and fields asked for, never past the resume\'s own languages', () => {
    const id = stored({ projects: projects(1) })
    const fields = (args: Rec) => (run('get_items', agent(kari), { resume_id: id, section: 'projects', ...args }).items as Rec[])[0].fields as Record<string, Rec>
    expect(Object.keys(fields({}).customer)).toEqual(['en', 'no'])
    expect(Object.keys(fields({ locales: ['no', 'de'] }).customer)).toEqual(['no'])
    expect(Object.keys(fields({ fields: ['customer'] }))).toEqual(['customer'])
  })

  it('labels items in the resume\'s primary language and names what a plain field links to', () => {
    const id = stored({
      projects: [makeProject({ id: 'p1', customer: { en: 'The Bank', no: 'Banken' }, work_experience_id: 'w1' })],
      work_experiences: [makeWork({ id: 'w1', employer: { en: 'Employer', no: 'Arbeidsgiver' } })],
    }, 'no')
    const [item] = run('get_items', agent(kari), { resume_id: id, section: 'projects' }).items as Rec[]
    expect(item.label).toBe('Banken')
    expect((item.values as Record<string, Rec>).work_experience_id).toMatchObject({ value: 'w1', name: 'Arbeidsgiver' })
  })

  it('refuses a section that does not exist', () => {
    const id = stored({})
    for (const section of ['views', 'toString', undefined]) {
      expect(() => run('get_items', agent(kari), { resume_id: id, section })).toThrow('unknown section')
    }
  })
})

describe('search', () => {
  it('says where every hit is, across sections and within one', () => {
    const id = stored({
      projects: [makeProject({ id: 'p1', customer: { en: 'Statnett' } }), makeProject({ id: 'p2' }), makeProject({ id: 'p3', description: { en: 'For Statnett' } })],
      courses: [makeCourse({ id: 'c1', name: { en: 'Grid (Statnett)' } })],
    })
    expect(run('search', agent(kari), { resume_id: id, query: '  statnett ' })).toEqual({
      query: 'statnett',
      hits: [
        { section: 'projects', item_id: 'p1', label: 'Statnett', fields: ['customer'] },
        { section: 'projects', item_id: 'p3', label: 'Acme', fields: ['description'] },
        { section: 'courses', item_id: 'c1', label: 'Grid (Statnett)', fields: ['name'] },
      ],
    })
  })

  it('needs two characters besides the spaces', () => {
    const id = stored({ courses: [makeCourse({ id: 'c1', name: { en: 'Go' } })] })
    expect(run('search', agent(kari), { resume_id: id, query: 'go' }).hits).toHaveLength(1)
    for (const query of ['g', ' g ', '', undefined]) {
      expect(() => run('search', agent(kari), { resume_id: id, query })).toThrow('at least 2 characters')
    }
  })

  it('stops a section at 100 hits', () => {
    const id = stored({ projects: Array.from({ length: 103 }, () => makeProject({ customer: { en: 'Statnett' } })) })
    expect(run('search', agent(kari), { resume_id: id, query: 'statnett' }).hits).toHaveLength(100)
  })

  it('stops the whole search at 100 hits, not each section after the first', () => {
    const id = stored({
      projects: Array.from({ length: 100 }, () => makeProject({ customer: { en: 'Statnett' } })),
      courses: [makeCourse({ id: 'c1', name: { en: 'Statnett grid' } }), makeCourse({ id: 'c2', name: { en: 'Statnett ops' } })],
    })
    const hits = run('search', agent(kari), { resume_id: id, query: 'statnett' }).hits as Rec[]
    expect(hits).toHaveLength(100)
    expect(hits.every((h) => h.section === 'projects')).toBe(true)
  })
})

describe('get_registry — who uses an entry', () => {
  const uses = () => stored({
    skills: [makeSkill({ id: 's1', name: { en: 'Go' } }), makeSkill({ id: 's2', name: { en: 'Rust' } })],
    roles: [makeRole({ id: 'r1', name: { en: 'Architect' } })],
    projects: [
      makeProject({ id: 'p1', skills: [makeProjectSkill({ skill_id: 's1' })] }),
      makeProject({ id: 'p2', skills: [makeProjectSkill({ skill_id: 's2' })] }),
    ],
    courses: [makeCourse({ id: 'c1', name: { en: 'Go basics' }, skill_ids: ['s1'] })],
  })

  it('lists, for one entry, the items that use it and no others', () => {
    const out = run('get_registry', agent(kari), { resume_id: uses(), kind: 'skill', entry_id: 's1' })
    expect(out.entries).toEqual([{
      id: 's1', name: { en: 'Go' }, revs: { en: rev('Go') }, uses: 2, used_by: { projects: 1, courses: 1 },
      used_in: [
        { section: 'projects', item_id: 'p1', label: 'Acme' },
        { section: 'courses', item_id: 'c1', label: 'Go basics' },
      ],
    }])
  })

  it('counts an unused entry as 0, and leaves the items out of the whole list', () => {
    const [role] = run('get_registry', agent(kari), { resume_id: uses(), kind: 'role' }).entries as Rec[]
    expect(role).toMatchObject({ id: 'r1', uses: 0, used_by: {} })
    expect(role).not.toHaveProperty('used_in')
  })

  it('reads past an item whose links are missing or damaged', () => {
    const id = stored({
      skills: [makeSkill({ id: 's1' })],
      projects: [
        { ...makeProject({ id: 'p1' }), skills: null },
        { ...makeProject({ id: 'p2' }), skills: [null, makeProjectSkill({ skill_id: 's1' })] },
      ],
      roles: [makeRole({ id: 'r1' })],
      positions: [{ ...makePosition({ id: 'o1' }), role_ids: null }, makePosition({ id: 'o2', role_ids: ['r1'] })],
    })
    const used = (kind: string) => (run('get_registry', agent(kari), { resume_id: id, kind }).entries as Rec[])[0].used_by
    expect(used('skill')).toEqual({ projects: 1 })
    expect(used('role')).toEqual({ positions: 1 })
  })

  it('refuses a kind that is not a registry', () => {
    const id = stored({})
    for (const kind of ['skills', 'toString', undefined]) {
      expect(() => run('get_registry', agent(kari), { resume_id: id, kind })).toThrow('kind must be skill, role or industry')
    }
  })
})

describe('get_view — one view in full', () => {
  const sections = [
    { key: 'projects', detail: 'full' as const, sort_order: 0, style: { starred_only: false }, sort: 'date_desc' },
    { key: 'courses', detail: 'summary' as const, sort_order: 1 },
  ]
  const withView = (over: Rec): string => stored({
    projects: [makeProject({ id: 'p1' })],
    key_qualifications: [makeKQ({ id: 'kq1', tag_line: { en: 'Architect' }, summary_short: { en: '<p>Builds things.</p>' } })],
    views: [makeView({ id: 'v1', name: 'Other' }), { ...makeView({ id: 'v2', name: 'Bid' }), sections, ...over }],
  })
  const read = (id: string, over: Partial<AgentGrant> = {}, view_id = 'v2') => run('get_view', agent(kari, over), { resume_id: id, view_id })

  it('gives the view asked for with the words it prints and only the sections that show something', () => {
    const out = read(withView({}))
    expect(out).toMatchObject({ id: 'v2', name: 'Bid', title: { en: 'Architect' }, introduction: { en: '<p>Builds things.</p>' } })
    expect(out.shown_items).toEqual({
      projects: [{ id: 'p1', label: 'Acme' }],
      key_qualifications: [{ id: 'kq1', label: 'Architect' }],
      resume: [{ id: 'resume-1', label: 'Test Person' }],
    })
  })

  it('gives each section\'s detail, with its styling and sort only where it has them', () => {
    expect(read(withView({})).sections).toEqual([
      { key: 'projects', detail: 'full', section_style: { starred_only: false }, sort: 'date_desc' },
      { key: 'courses', detail: 'summary' },
    ])
  })

  it('names an anonymized project by its alias for a token bound to the view, as for any other', () => {
    // The scoped data was scoped a second time, which lost the alias and
    // labelled the project by its project name.
    const id = stored({
      projects: [makeProject({ id: 'p1', customer: { en: 'Statnett' }, customer_anonymized: { en: 'A grid operator' }, use_anonymized: true })],
      views: [makeView({ id: 'v2', name: 'Bid' })],
    })
    const label = (over: Partial<AgentGrant>) => (read(id, over).shown_items as Record<string, Rec[]>).projects[0].label
    expect(label({ tier: 'read' })).toBe('A grid operator')
    expect(label({ tier: 'read', viewId: 'v2' })).toBe('A grid operator')
  })

  it('reads back the description, the competencies and an arranged item order, which an agent can set', () => {
    const id = stored({
      projects: [makeProject({ id: 'p1' }), makeProject({ id: 'p2' })],
      key_qualifications: [makeKQ({ id: 'kq1', summary: { en: '<p>Long form.</p>' }, competency_ids: ['kc1', 'kc2'] })],
      views: [{ ...makeView({ id: 'v2', name: 'Bid' }), sections: [{ key: 'projects', detail: 'full', sort_order: 0, sort: 'view', order: ['p2', 'p1'] }] }],
    })
    const out = read(id)
    expect(out).toMatchObject({ description: { en: '<p>Long form.</p>' }, competency_ids: ['kc1', 'kc2'] })
    expect(out.sections).toEqual([{ key: 'projects', detail: 'full', sort: 'view', order: ['p2', 'p1'] }])
    // The arrangement is the owner's working setting, like the sort: not for a token bound to the view.
    expect(read(id, { tier: 'read', viewId: 'v2' }).sections).toEqual([{ key: 'projects', detail: 'full' }])
  })

  it('keeps the styling and sort from a token bound to the view', () => {
    expect(read(withView({}), { tier: 'read', viewId: 'v2' }).sections).toEqual([
      { key: 'projects', detail: 'full' }, { key: 'courses', detail: 'summary' },
    ])
  })

  it('reports the view\'s own settings as they are set', () => {
    const footer = { show_page_numbers: true }
    const style = { density: 'compact' }
    const out = read(withView({ force_anonymized: true, starred_only: true, export_locale: 'no', page_limit: 2, style, footer }))
    expect(out).toMatchObject({ force_anonymized: true, starred_only: true, export_locale: 'no', page_limit: 2, style, footer })
  })

  it('reports settings that are not set as off or null', () => {
    const out = read(withView({
      force_anonymized: undefined, starred_only: undefined, export_locale: undefined, page_limit: undefined,
      style: undefined, footer: undefined, purpose: undefined, excluded_item_ids: undefined, sections: undefined,
    }))
    expect(out).toMatchObject({
      force_anonymized: false, starred_only: false, export_locale: null, page_limit: null,
      style: null, footer: null, purpose: '', excluded_item_ids: [], sections: [],
    })
  })

  it('answers "view not found" for a view that does not exist, and for any other view to a token bound to one', () => {
    const id = withView({})
    expect(() => read(id, {}, 'nope')).toThrow('view not found')
    expect(() => read(id, { tier: 'read', viewId: 'v2' }, 'v1')).toThrow('view not found')
  })
})

describe('a token bound to a view that has been deleted', () => {
  it('reads nothing: the resume answers as missing, never whole', () => {
    const id = stored({ projects: [makeProject({ id: 'p1' })], views: [makeView({ id: 'v1' })] })
    const v = agent(kari, { tier: 'read', resumeIds: [id], viewId: 'gone' })
    expect(() => run('get_outline', v, { resume_id: id })).toThrow('resume not found')
    expect(() => run('get_items', v, { resume_id: id, section: 'projects' })).toThrow('resume not found')
  })
})

describe('the trail a token leaves', () => {
  it('records every call under the tool\'s own name with counts, never text', () => {
    // Settings shows this to the person as what the agent has been doing.
    const id = stored({
      projects: [makeProject({ id: 'p1', customer: { en: 'Statnett' } }), makeProject({ id: 'p2' })],
      views: [makeView({ id: 'v1' })],
    })
    const v = agent(kari)
    const calls: Array<[string, Rec, string | null, string | undefined]> = [
      ['list_resumes', {}, null, '1 resumes'],
      ['get_outline', { resume_id: id }, id, ''],
      ['get_items', { resume_id: id, section: 'projects' }, id, 'projects x2'],
      ['search', { resume_id: id, query: 'statnett' }, id, '1 hits'],
      ['get_registry', { resume_id: id, kind: 'skill' }, id, 'skill'],
      ['get_view', { resume_id: id, view_id: 'v1' }, id, ''],
      ['list_changesets', { resume_id: id }, id, ''],
      ['propose_changes', { resume_id: id, summary: 'One more', ops: [{ op: 'add_highlight', item_id: 'p1', text: 'Secret' }] }, id, '0 applied, 1 queued'],
    ]
    for (const [tool, args, resume_id, detail] of calls) {
      const before = db.agents.listAudit(v.grant!.tokenId).length
      const out = run(tool, v, args)
      const trail = db.agents.listAudit(v.grant!.tokenId)
      expect(trail, tool).toHaveLength(before + 1)
      expect(trail.find((e) => e.tool === tool), tool).toMatchObject({ resume_id, outcome: 'ok', detail })
      if (tool !== 'propose_changes') continue
      const { changeset_id } = out.queued as { changeset_id: string }
      run('withdraw_changeset', v, { changeset_id })
      expect(db.agents.listAudit(v.grant!.tokenId).find((e) => e.tool === 'withdraw_changeset')).toMatchObject({ resume_id: id, outcome: 'ok', detail: changeset_id })
    }
    expect(JSON.stringify(db.agents.listAudit(v.grant!.tokenId))).not.toMatch(/Secret|Statnett/i)
  })
})

describe('describe_ops', () => {
  it('names the ops it does not know, and the ones there are', () => {
    expect(() => run('describe_ops', agent(kari), { ops: ['link', 'delete_resume', 'drop'] }))
      .toThrow(`unknown op delete_resume, drop; one of ${OP_NAMES.join(', ')}`)
  })

  it('gives the reference for every op when none is named', () => {
    for (const args of [{}, { ops: [] }, { ops: 'link' }]) {
      const text = String(run('describe_ops', agent(kari), args).reference)
      for (const op of OP_NAMES) expect(text, op).toContain(`\n${op} {`)
    }
  })
})

describe('withdraw_changeset — taking back what nobody has decided', () => {
  const entry = (label: string, state: ChangesetEntry['state']): ChangesetEntry => ({ op: 'add_item', label, why: '', cls: 'add', patches: [], state })
  function changeset(v: Viewer, status: 'pending' | 'applied', entries: ChangesetEntry[]): string {
    const resume_id = stored({})
    return db.agents.createChangeset({ resume_id, token_id: v.grant!.tokenId, token_name: 'Agent', summary: 'Courses', status, entries }).id
  }

  it('closes an undecided changeset as withdrawn, by the agent, and says which', () => {
    const v = agent(kari)
    const id = changeset(v, 'pending', [entry('A', 'pending'), entry('B', 'rejected')])
    expect(run('withdraw_changeset', v, { changeset_id: id })).toEqual({ withdrawn: id })
    const cs = db.agents.getChangeset(id)!
    expect(cs).toMatchObject({ status: 'withdrawn', resolved_by: 'Agent (agent)', resolved_at: expect.any(String), reviewed_at: null })
    expect(cs.entries).toEqual([entry('A', 'rejected'), entry('B', 'rejected')])
  })

  it('keeps an entry the person already accepted on record, and closes the changeset as partly applied', () => {
    const v = agent(kari)
    const id = changeset(v, 'pending', [entry('A', 'applied'), entry('B', 'pending')])
    run('withdraw_changeset', v, { changeset_id: id })
    const cs = db.agents.getChangeset(id)!
    expect(cs).toMatchObject({ status: 'partial', reviewed_at: expect.any(String) })
    expect(cs.entries.map((e) => [e.label, e.state])).toEqual([['A', 'applied'], ['B', 'rejected']])
  })

  it('refuses one that is already closed, and leaves it as it was', () => {
    const v = agent(kari)
    const id = changeset(v, 'applied', [entry('A', 'applied')])
    expect(() => run('withdraw_changeset', v, { changeset_id: id })).toThrow('changeset is applied, not pending')
    expect(db.agents.getChangeset(id)).toMatchObject({ status: 'applied', resolved_at: null })
  })
})
