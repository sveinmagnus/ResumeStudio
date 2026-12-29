/**
 * The op resolver, branch by branch: what a call may name, what it stores, and
 * which class it gets where that is easy to get wrong.
 *
 * The op layer has suites by subject beside it (tests/server/mcpOps,
 * mcpViewOps, mcpRegistryLinks, mcpEveryField, mcpPlainFields). This one holds
 * the refusals, limits and damaged-data cases underneath them: an op that is
 * let through wrongly is either applied unseen or put in front of a person as
 * something it is not.
 */
import { describe, it, expect } from 'vitest'
import { OP_NAMES, orderRev, resolveOp, VIEW_SECTION_KEYS, type OpContext, type ResolvedOp } from '../../../server/mcp/ops'
import { rev } from '../../../server/mcp/digest'
import { applyEntries } from '../../../shared/agentPatches'
import {
  emptyStore, makeCourse, makeCoverLetter, makeIndustry, makeKeyCompetency, makeKQ, makePosition, makeProject, makeProjectIndustry,
  makeProjectRole, makeProjectSkill, makeReference, makeResume, makeRole, makeSkill, makeSkillCategory, makeView, makeWork,
} from '../../fixtures'

type Rec = Record<string, unknown>

const WHY = 'No longer relevant here'
const UUID = '5e1d2c3b-aaaa-4bbb-8ccc-0123456789ab'
const VIEW_SECTIONS = [
  { key: 'key_qualifications', detail: 'full', sort_order: 0 },
  { key: 'projects', detail: 'full', sort_order: 1, sort: 'alpha', style: { density: 'compact' } },
  { key: 'courses', detail: 'off', sort_order: 2 },
]

function ctx(over: Rec = {}): OpContext {
  const data: Rec = {
    ...emptyStore(),
    resume: makeResume({ id: 'me', supported_locales: ['en', 'no'] }),
    skills: [makeSkill({ id: 's-go', name: { en: 'Go' } }), makeSkill({ id: 's-k8s', name: { en: 'Kubernetes' } })],
    roles: [makeRole({ id: 'r-arch', name: { en: 'Architect' } }), makeRole({ id: 'r-dev', name: { en: 'Developer' } })],
    industries: [makeIndustry({ id: 'i-bank', name: { en: 'Banking' } })],
    skill_categories: [makeSkillCategory({ id: 'cat1', name: { en: 'Cloud' } }), makeSkillCategory({ id: 'cat2', name: { en: 'Data' } })],
    projects: [
      makeProject({ id: 'p1', customer: { en: 'Acme' }, sort_order: 0, highlights: [{ en: 'One' }, { en: 'Two' }], skills: [makeProjectSkill({ id: 'l1', skill_id: 's-go', name: { en: 'Go' } })] }),
      makeProject({ id: 'p2', customer: { en: 'Globex' }, sort_order: 1 }),
    ],
    work_experiences: [makeWork({ id: 'w1', employer: { en: 'Initech' }, role_ids: ['r-arch', 'r-dev'] })],
    positions: [makePosition({ id: 'pos1', name: { en: 'Chair' }, role_ids: [] })],
    courses: [makeCourse({ id: 'c1', name: { en: 'Scrum' }, sort_order: 0 })],
    key_competencies: [makeKeyCompetency({ id: 'kc1' }), makeKeyCompetency({ id: 'kc2' })],
    key_qualifications: [
      makeKQ({ id: 'k1', tag_line: { en: 'Architect' }, competency_ids: ['kc1', 'kc2'] }),
      makeKQ({ id: 'k2', competency_ids: ['kc2'] }), makeKQ({ id: 'k3', competency_ids: [] }),
    ],
    views: [makeView({ id: 'v1', name: 'Board', sort_order: 0, sections: VIEW_SECTIONS } as never), makeView({ id: 'v2', name: 'Sales', sort_order: 1 })],
    ...over,
  }
  return { data, locales: ['en', 'no'], primary: 'en', writableLocales: null, ownUnreviewed: new Map() }
}

function ok(c: OpContext, op: Rec): ResolvedOp {
  const r = resolveOp(c, op)
  if (!r.ok) throw new Error(r.error)
  return r.resolved
}
function err(c: OpContext, op: Rec): string {
  const r = resolveOp(c, op)
  if (r.ok) throw new Error(`expected an error, got ${JSON.stringify(r.resolved)}`)
  return r.error
}
const find = (data: Rec, section: string, id: string) => (data[section] as Rec[]).find((x) => x.id === id)!
/** The resume with the op accepted. */
function accepted(c: OpContext, op: Rec): Rec {
  const out = applyEntries(c.data, [ok(c, op).patches])
  expect(out.stale).toEqual([])
  return out.data
}
const inserted = (r: ResolvedOp, section: string) => r.patches.flatMap((p) => (p.kind === 'insert_item' && p.section === section ? [p.item] : []))
const own = (c: OpContext, section: string, id: string): OpContext => ({ ...c, ownUnreviewed: new Map([[id, find(c.data, section, id)]]) })

describe('naming an item', () => {
  it('never falls back to an item that has no id, or one no patch could name', () => {
    const c = ctx({ courses: [{ ...makeCourse(), id: undefined }, { ...makeCourse(), id: '' }, { ...makeCourse(), id: 5 }] })
    for (const item_id of [undefined, '', null, 5]) {
      expect(err(c, { op: 'remove_item', section: 'courses', item_id, why: WHY }), String(item_id)).toMatch(/no courses item with id/)
    }
  })
})

describe('localized text in an op', () => {
  it('puts a list of bullets or paragraphs in the primary language, like a plain string', () => {
    const item = (long_description: unknown) => inserted(ok(ctx(), { op: 'add_item', section: 'projects', fields: { customer: 'X', long_description } }), 'projects')[0].long_description
    expect(item({ bullets: ['a', 'b'] })).toEqual({ en: '<ul><li>a</li><li>b</li></ul>' })
    expect(item({ paragraphs: ['a', 'b'] })).toEqual({ en: '<p>a</p><p>b</p>' })
    expect(item({ no: { bullets: ['a'] } })).toEqual({ no: '<ul><li>a</li></ul>' })
  })

  it('refuses text that is not text, and names the language it refuses', () => {
    for (const text of [42, {}, null, []]) expect(err(ctx(), { op: 'add_highlight', item_id: 'p1', text })).toMatch(/expected text or \{locale: text\}/)
    expect(err(ctx(), { op: 'add_highlight', item_id: 'p1', text: { no: 5 } })).toMatch(/^highlights\.no: /)
    expect(err(ctx(), { op: 'add_item', section: 'projects', fields: { customer: 'X', long_description: 7 } })).toMatch(/^long_description: /)
  })

  it('names the field when a highlight does not fit it', () => {
    expect(err(ctx(), { op: 'set_text', section: 'projects', item_id: 'p1', field: 'highlights', locale: 'en', index: 0, text: 'a\nb', expect_rev: rev('One') })).toMatch(/^highlights is a single line/)
    for (const entry of [5, 'a\nb']) {
      expect(err(ctx(), { op: 'add_item', section: 'projects', fields: { customer: 'X', highlights: [entry] } })).toMatch(/^highlights(:|\.en:) .*(expected text|highlights is a single line)/)
    }
  })

  it('names the fields a section has when it is asked for another', () => {
    const message = err(ctx(), { op: 'set_text', section: 'courses', item_id: 'c1', field: 'title', locale: 'en', text: 'X' })
    expect(message).toMatch(/fields: name, program, description, short_description$/)
  })

  it('adds the first highlight of a project that has no list', () => {
    const c = ctx()
    delete find(c.data, 'projects', 'p1').highlights
    expect(find(accepted(c, { op: 'add_highlight', item_id: 'p1', text: 'First' }), 'projects', 'p1').highlights).toEqual([{ en: 'First' }])
  })
})

describe('one highlight, by its number', () => {
  const set = { op: 'set_text', section: 'projects', item_id: 'p1', field: 'highlights', locale: 'en', text: 'New' }

  it('rewrites the entry named, first or last, and says which to the person', () => {
    for (const [index, before] of [[0, 'One'], [1, 'Two']] as const) {
      const c = ctx()
      const op = { ...set, index, expect_rev: rev(before) }
      expect(ok(c, op).label).toBe(`Rewrite Highlights (en, #${index + 1}) — Acme`)
      const list = find(accepted(c, op), 'projects', 'p1').highlights as Rec[]
      expect(list.map((h) => h.en)).toEqual(index === 0 ? ['New', 'Two'] : ['One', 'New'])
    }
  })

  it('refuses a number outside the list, or one that is not a whole number', () => {
    for (const index of [-1, 2]) expect(err(ctx(), { ...set, index })).toMatch(/out of range \(0-1\)/)
    for (const index of [0.5, '0', null]) expect(err(ctx(), { ...set, index })).toMatch(/give "index"/)
    const c = ctx()
    const remove = { op: 'remove_highlight', item_id: 'p1', expect_rev: rev(find(c.data, 'projects', 'p1').highlights), why: WHY }
    for (const index of [-1, 2, 0.5, '0', undefined]) expect(err(c, { ...remove, index })).toBe('index must be 0-1')
    expect(ok(c, { ...remove, index: 1 }).label).toMatch(/^Remove highlight #2 — /)
  })

  it('refuses to change or remove an entry of a list that is not there', () => {
    const c = ctx()
    delete find(c.data, 'projects', 'p1').highlights
    expect(err(c, { ...set, index: 0 })).toBe('highlights has no entries yet')
    // get_items gives the rev of an empty list for a project that stores none.
    expect(err(c, { op: 'remove_highlight', item_id: 'p1', index: 0, expect_rev: rev([]), why: WHY })).toBe('this project has no highlights')
  })

  it('fills an entry that holds nothing readable, as an addition', () => {
    const c = ctx()
    find(c.data, 'projects', 'p1').highlights = [null, { en: 'Two' }]
    expect(ok(c, { ...set, index: 0 })).toMatchObject({ cls: 'add', patches: [{ before: '', after: 'New' }] })
    expect(find(accepted(c, { ...set, index: 0 }), 'projects', 'p1').highlights).toEqual([{ en: 'New' }, { en: 'Two' }])
  })

  it('names no number for a field that is not a list', () => {
    const r = ok(ctx(), { ...set, field: 'long_description', locale: 'no' })
    expect(r.label).toBe('Fill Description (no) — Acme')
    expect(r.patches[0]).not.toHaveProperty('index')
  })

  it('reorders only what was read, and only into another order', () => {
    const c = ctx()
    const op = { op: 'reorder_highlights', item_id: 'p1', order: [1, 0] }
    expect(err(c, op)).toMatch(/needs expect_rev/)
    expect(err(c, { ...op, expect_rev: rev([]) })).toMatch(/^stale/)
    const read = rev(find(c.data, 'projects', 'p1').highlights)
    expect(err(c, { ...op, order: [0, 1], expect_rev: read })).toBe('that is already the order')
    for (const order of [[0], [0, 2], undefined]) expect(err(c, { ...op, order, expect_rev: read })).toMatch(/every index 0-1 once/)
    expect(err(c, { ...op, item_id: 'ghost', expect_rev: read })).toMatch(/no project with id/)
    find(c.data, 'projects', 'p2').highlights = [{ en: 'A' }, { en: 'B' }, { en: 'C' }]
    // The first entry staying where it is does not make it the same order.
    const partly = { ...op, item_id: 'p2', order: [0, 2, 1], expect_rev: rev(find(c.data, 'projects', 'p2').highlights) }
    expect(find(accepted(c, partly), 'projects', 'p2').highlights).toEqual([{ en: 'A' }, { en: 'C' }, { en: 'B' }])
    // Its own unreviewed project it may rearrange; a person's waits.
    expect(ok(c, { ...op, expect_rev: read }).cls).toBe('replace')
    expect(ok(own(c, 'projects', 'p1'), { ...op, expect_rev: read }).cls).toBe('add')
  })
})

describe('the name a skill, role or industry is found by', () => {
  it('ignores case and spacing on both sides', () => {
    const c = ctx({ skills: [makeSkill({ id: 's-ml', name: { en: ' Machine   Learning ' } })] })
    const r = ok(c, { op: 'link', item_id: 'p2', kind: 'skill', name: ' machine \n learning ' })
    expect(r.patches[0]).toMatchObject({ kind: 'add_link', link: { skill_id: 's-ml' } })
    expect(r.label).toBe('Link skill "machine learning" — Globex')
    expect(ok(ctx(), { op: 'link', section: 'positions', item_id: 'pos1', kind: 'role', name: '  Board \n  member ' }).label).toBe('Link role "Board member" — Chair')
  })

  it('keeps apart two names that differ by a space', () => {
    const c = ctx({ roles: [makeRole({ id: 'r-fe', name: { en: 'Front end' } })] })
    expect(inserted(ok(c, { op: 'link', section: 'positions', item_id: 'pos1', kind: 'role', name: 'Frontend' }), 'roles')).toMatchObject([{ name: { en: 'Frontend' } }])
    expect(ok(c, { op: 'link', section: 'positions', item_id: 'pos1', kind: 'role', name: 'front  END' }).patches).toHaveLength(1)
  })

  it('stores a new name with single spaces, as it is read back', () => {
    expect(inserted(ok(ctx(), { op: 'link', section: 'positions', item_id: 'pos1', kind: 'role', name: ' Board \n   member ' }), 'roles')[0].name).toEqual({ en: 'Board member' })
    expect(ok(ctx(), { op: 'set_registry_name', kind: 'role', entry_id: 'r-dev', locale: 'no', name: 'Senior \n  utvikler' }).patches[0]).toMatchObject({ after: 'Senior utvikler' })
  })

  it('reads past entries whose name is missing or not text', () => {
    const c = ctx()
    ;(c.data.roles as Rec[]).unshift({ id: 'r-x', name: null }, { id: 'r-y', name: { en: 7 } })
    expect(ok(c, { op: 'link', section: 'positions', item_id: 'pos1', kind: 'role', name: 'Developer' }).patches[0]).toMatchObject({ after: ['r-dev'] })
  })

  it('creates each kind in its own shape, at the end of its registry', () => {
    const add = (kind: string, name: string) => ok(ctx(), { op: 'link', item_id: 'p2', kind, name }).patches[0] as unknown as { registry: { entry: Rec } }
    const id = expect.any(String) as string
    expect(add('industry', 'Energy').registry.entry).toEqual({ id, name: { en: 'Energy' }, sort_order: 1, disabled: false })
    expect(add('role', 'Tester').registry.entry).toMatchObject({ name: { en: 'Tester' }, sort_order: 2, starred: false, years_of_experience: 0 })
    // A new item goes to the top of its list; an entry that came along with a job must not.
    for (const op of [
      { op: 'link', section: 'positions', item_id: 'pos1', kind: 'role', name: 'Tester' },
      { op: 'add_item', section: 'work_experiences', fields: { employer: 'Umbrella', roles: ['Tester'] } },
    ]) {
      const roles = accepted(ctx(), op).roles as Rec[]
      expect(roles.map((r) => [(r.name as Rec).en, r.sort_order]).at(-1), op.op).toEqual(['Tester', 2])
    }
  })

  it('links to a project that stores no list yet, one at a time or as a whole', () => {
    const c = ctx()
    delete find(c.data, 'projects', 'p2').skills
    for (const op of [
      { op: 'link', item_id: 'p2', kind: 'skill', name: 'Go' },
      { op: 'set_field', section: 'projects', item_id: 'p2', field: 'skills', value: ['Go'] },
    ]) expect((find(accepted(c, op), 'projects', 'p2').skills as Rec[]).map((l) => l.skill_id), op.op).toEqual(['s-go'])
  })

  it('takes an id for the name, creating nothing', () => {
    const [patch] = ok(ctx(), { op: 'link', item_id: 'p2', kind: 'skill', name: 's-k8s' }).patches
    expect(patch).toMatchObject({ kind: 'add_link', link: { skill_id: 's-k8s', name: { en: 'Kubernetes' } } })
    expect(patch).not.toHaveProperty('registry')
  })

  it('shows the person the name, not the id the agent sent', () => {
    expect(ok(ctx(), { op: 'link', item_id: 'p2', kind: 'skill', name: ' s-k8s ' }).label).toBe('Link skill "Kubernetes" — Globex')
    expect(ok(ctx(), { op: 'link', section: 'positions', item_id: 'pos1', kind: 'role', name: 'r-dev' }).label).toBe('Link role "Developer" — Chair')
  })

  it('refuses an id nothing has, but not a name that merely contains one', () => {
    for (const name of [UUID, UUID.toUpperCase()]) expect(err(ctx(), { op: 'link', item_id: 'p2', kind: 'skill', name })).toMatch(/no skill with id/)
    for (const name of [`Tool ${UUID}`, `${UUID} tool`]) {
      expect(ok(ctx(), { op: 'link', item_id: 'p2', kind: 'skill', name }).patches[0]).toMatchObject({ registry: { entry: { name: { en: name } } } })
    }
  })

  it('takes a name of 120 characters and no more, in every op that names one', () => {
    const long = 'x'.repeat(120)
    const naming = (name: string) => [
      { op: 'link', item_id: 'p2', kind: 'skill', name },
      { op: 'link', section: 'positions', item_id: 'pos1', kind: 'role', name },
      { op: 'set_registry_name', kind: 'role', entry_id: 'r-dev', locale: 'no', name },
      { op: 'create_view', name },
    ]
    for (const op of naming(long)) expect(resolveOp(ctx(), op).ok, op.op).toBe(true)
    for (const op of naming(`${long}x`)) expect(err(ctx(), op), op.op).toMatch(/name must be 1-120 characters/)
    expect(err(ctx(), { op: 'set_registry_name', kind: 'role', entry_id: 'r-dev', locale: 'no', name: '  ' })).toMatch(/1-120/)
  })

  it('builds the link each kind stores', () => {
    const link = (kind: string, name: string) => (ok(ctx(), { op: 'link', item_id: 'p2', kind, name }).patches[0] as unknown as { link: Rec }).link
    const id = expect.any(String) as string
    expect(link('skill', 'Go')).toEqual({ id, skill_id: 's-go', name: { en: 'Go' }, sort_order: 0 })
    expect(link('role', 'Architect')).toEqual({ id, role_id: 'r-arch', name: { en: 'Architect' }, sort_order: 0, disabled: false })
    expect(link('industry', 'Banking')).toEqual({ id, industry_id: 'i-bank', name: { en: 'Banking' }, sort_order: 0 })
  })
})

describe('what a person reads as a registry entry\'s name', () => {
  it('is the primary language wherever it stands, then any language that has one', () => {
    const label = (name: unknown) => {
      const c = ctx()
      find(c.data, 'roles', 'r-arch').name = name
      return ok(c, { op: 'unlink', section: 'work_experiences', item_id: 'w1', kind: 'role', entry_id: 'r-arch', why: WHY }).label
    }
    expect(label({ no: 'Arkitekt', en: '  Architect ' })).toBe('Unlink role "Architect" — Initech')
    expect(label({ en: '  ', no: ' Arkitekt ' })).toBe('Unlink role "Arkitekt" — Initech')
    expect(label({ en: 7, no: 'Arkitekt' })).toBe('Unlink role "Arkitekt" — Initech')
    expect(label(null)).toBe('Unlink role "r-arch" — Initech')
  })
})

describe('a list of roles or skills set whole', () => {
  const roles = (value: unknown, expect_rev = rev(['r-arch', 'r-dev'])) => ({ op: 'set_field', section: 'work_experiences', item_id: 'w1', field: 'role_ids', value, expect_rev })

  it('takes names, ids and objects carrying either, each entry once', () => {
    const c = ctx()
    const r = ok(c, roles(['developer', 'r-dev', { id: 'r-arch', name: 'ignored' }, { name: 'Scrum Master' }, 'scrum master']))
    const [created, ...more] = inserted(r, 'roles')
    expect(more).toEqual([])
    expect(created).toMatchObject({ name: { en: 'Scrum Master' } })
    expect(find(accepted(c, roles(['developer', 'r-arch'])), 'work_experiences', 'w1').role_ids).toEqual(['r-dev', 'r-arch'])
    expect(r.patches[0]).toMatchObject({ kind: 'set_value', after: ['r-dev', 'r-arch', created.id] })
    // The new entry joins the end of the registry, not the top as a new item would.
    expect(r.patches[1]).toMatchObject({ kind: 'insert_item', section: 'roles', keepOrder: true })
  })

  it('clears with null, and creates no entry when it only names known ones', () => {
    const r = ok(ctx(), roles(null))
    expect(r.patches).toEqual([{ kind: 'set_value', section: 'work_experiences', itemId: 'w1', field: 'role_ids', before: ['r-arch', 'r-dev'], after: [] }])
    expect(r.label).toMatch(/^Remove from Roles/)
    expect(ok(ctx(), roles(['Developer'])).patches).toHaveLength(1)
  })

  it('says "add to" for the first role of a job that stores no list', () => {
    const c = ctx()
    delete find(c.data, 'work_experiences', 'w1').role_ids
    expect(ok(c, { op: 'set_field', section: 'work_experiences', item_id: 'w1', field: 'role_ids', value: ['Developer'] }).label).toBe('Add to Roles — Initech')
  })

  it('works for skills on a course as for roles on a job', () => {
    const c = ctx()
    expect(find(accepted(c, { op: 'set_field', section: 'courses', item_id: 'c1', field: 'skill_ids', value: ['kubernetes'] }), 'courses', 'c1').skill_ids).toEqual(['s-k8s'])
  })

  it('refuses what is not a list, an unusable name, and more than 200', () => {
    for (const value of ['Developer', { name: 'Developer' }, 5]) expect(err(ctx(), roles(value))).toBe('role_ids: a list (max 200) of roles names or ids')
    expect(err(ctx(), roles(['Developer', '']))).toBe('role_ids: role name must be 1-120 characters')
    const many = Array.from({ length: 201 }, (_, i) => `Role ${i}`)
    expect(err(ctx(), roles(many))).toMatch(/max 200/)
    expect(ok(ctx(), roles(many.slice(1))).cls).toBe('replace')
    const project = { op: 'set_field', section: 'projects', item_id: 'p2', field: 'skills' }
    expect(err(ctx(), { ...project, value: 'Go' })).toBe('skills: a list (max 200) of skills names or ids')
    expect(err(ctx(), { ...project, value: [''] })).toBe('skills: skill name must be 1-120 characters')
  })
})

describe('a project\'s links set whole', () => {
  const p1 = (c: OpContext) => find(c.data, 'projects', 'p1')
  const set = (c: OpContext, field: string, value: unknown) => ({ op: 'set_field', section: 'projects', item_id: 'p1', field, value, expect_rev: rev(p1(c)[field] ?? null) })

  it('keeps a link that is there, numbers the list, and creates one entry per new name', () => {
    const c = ctx()
    const op = set(c, 'skills', ['Rust', 'go', 'RUST', { id: 's-k8s', disabled: true }])
    const [rust, ...more] = inserted(ok(c, op), 'skills')
    expect(more).toEqual([])
    const id = expect.any(String) as string
    expect(p1({ ...c, data: accepted(c, op) }).skills).toEqual([
      { id, skill_id: expect.any(String), name: { en: 'Rust' }, sort_order: 0 },
      { ...(p1(c).skills as Rec[])[0], sort_order: 1 },
      // Only a role can be hidden on a project.
      { id, skill_id: 's-k8s', name: { en: 'Kubernetes' }, sort_order: 2 },
    ])
    expect(rust.name).toEqual({ en: 'Rust' })
    expect(ok(c, op).patches[1]).toMatchObject({ keepOrder: true })
  })

  it('stores a role shown unless it says otherwise, and refuses anything but true or false', () => {
    const c = ctx()
    const out = p1({ ...c, data: accepted(c, set(c, 'roles', ['Architect', { name: 'Developer', disabled: true }])) }).roles as Rec[]
    expect(out.map((r) => [r.role_id, r.disabled])).toEqual([['r-arch', false], ['r-dev', true]])
    expect(err(c, set(c, 'roles', [{ name: 'Architect', disabled: 'yes' }]))).toBe('roles: disabled must be true or false')
    p1(c).industries = [makeProjectIndustry({ id: 'li', industry_id: 'i-bank', name: { en: 'Banking' } })]
    expect(p1({ ...c, data: accepted(c, set(c, 'industries', ['Energy', 'Banking'])) }).industries).toEqual([
      { id: expect.any(String), industry_id: expect.any(String), name: { en: 'Energy' }, sort_order: 0 },
      { ...(p1(c).industries as Rec[])[0], sort_order: 1 },
    ])
  })

  it('reads past damaged links, and proposes nothing for the same list with other numbers', () => {
    const c = ctx()
    const link = (p1(c).skills as Rec[])[0]
    p1(c).skills = [null, 'x', { ...link, sort_order: 7 }]
    expect(err(c, set(c, 'skills', ['Go']))).toBe('the value is unchanged')
    // Hiding a role is a change although the list names the same roles.
    p1(c).roles = [makeProjectRole({ id: 'lr', role_id: 'r-dev', name: { en: 'Developer' } })]
    expect(err(c, set(c, 'roles', ['Developer']))).toBe('the value is unchanged')
    expect(ok(c, set(c, 'roles', [{ name: 'Developer', disabled: true }])).label).toMatch(/^Reorder Roles/)
    // A link stored without the flag is a shown one.
    delete (p1(c).roles as Rec[])[0].disabled
    expect(err(c, set(c, 'roles', [{ name: 'Developer', disabled: false }]))).toBe('the value is unchanged')
    expect((p1({ ...c, data: accepted(c, set(c, 'roles', [{ name: 'Developer', disabled: true }])) }).roles as Rec[])[0].disabled).toBe(true)
  })

  it('says what the list gains or loses', () => {
    const c = ctx()
    expect(ok(c, set(c, 'skills', ['Go', 'Kubernetes'])).label).toMatch(/^Add to Skills — Acme/)
    expect(ok(c, set(c, 'skills', [])).label).toMatch(/^Remove from Skills/)
    expect(ok(c, set(c, 'skills', ['Kubernetes'])).label).toMatch(/^Change Skills/)
    p1(c).roles = ['r-arch', 'r-dev'].map((role_id) => makeProjectRole({ role_id }))
    expect(ok(c, set(c, 'roles', ['r-dev'])).label).toMatch(/^Remove from Roles/)
    expect(ok(c, set(c, 'industries', ['Banking'])).label).toMatch(/^Add to Industries/)
  })
})

describe('add_item', () => {
  const add = (section: string, fields: Rec) => ({ op: 'add_item', section, fields })

  it('takes a role list by name, inserting the job before the role it creates', () => {
    const r = ok(ctx(), add('work_experiences', { employer: 'Umbrella', role_ids: ['architect', 'Owner'] }))
    expect(r.patches.map((p) => (p.kind === 'insert_item' ? p.section : p.kind))).toEqual(['work_experiences', 'roles'])
    expect(inserted(r, 'work_experiences')[0].role_ids).toEqual(['r-arch', inserted(r, 'roles')[0].id])
    expect(err(ctx(), add('work_experiences', { employer: 'Umbrella', role_ids: [''] }))).toMatch(/role_ids: role name must be/)
    // `roles` adds to what `role_ids` set, each once.
    for (const roles of [['Developer', 'Architect'], ['Architect']]) {
      expect(inserted(ok(ctx(), add('work_experiences', { employer: 'Umbrella', role_ids: ['r-dev'], roles })), 'work_experiences')[0].role_ids).toEqual(['r-dev', 'r-arch'])
    }
  })

  it('checks a competency bundle by id, which has no names to go by', () => {
    expect(inserted(ok(ctx(), add('key_qualifications', { tag_line: 'CTO', competency_ids: ['kc2'] })), 'key_qualifications')[0].competency_ids).toEqual(['kc2'])
    expect(err(ctx(), add('key_qualifications', { tag_line: 'CTO', competency_ids: ['Leadership'] }))).toMatch(/not an existing key_competencies id/)
  })

  it('takes 40 link names and 30 highlights, and refuses an unusable name', () => {
    const names = (n: number) => Array.from({ length: n }, (_, i) => `N${i}`)
    expect(ok(ctx(), add('projects', { customer: 'X', skills: names(40), highlights: names(30) })).patches).toHaveLength(41)
    expect(err(ctx(), add('projects', { customer: 'X', roles: ['Lead', ' '] }))).toBe('role name must be 1-120 characters')
    expect(err(ctx(), add('courses', { name: 'X', skills: [5] }))).toBe('skill name must be 1-120 characters')
  })

  it('names the fields a section takes when it refuses one', () => {
    const message = err(ctx(), add('courses', { name: 'X', salary: 1 }))
    for (const k of ['name', 'description', 'start', 'end', 'category', 'skill_ids', 'skills']) expect(message).toMatch(new RegExp(`[ ,]${k}(,|$)`))
    expect(message).not.toContain('roles')
  })

  it('knows a duplicate by any one of its languages, past items with no name', () => {
    const c = ctx({ courses: [{ id: 'bare', name: null }, { ...makeCourse({ id: 'c1' }), name: { en: 'Scrum', no: 'Smidig', de: 5 } }] })
    expect(err(c, add('courses', { name: { en: 'Agile', no: 'smidig' } }))).toMatch(/duplicate of existing item c1/)
    expect(ok(c, add('courses', { name: { en: 'Agile', no: 'Kanban' } })).cls).toBe('add')
  })

  it('compares the identity a section has: a certificate by its issue date, an award by its own', () => {
    const c = ctx()
    c.data.certifications = applyEntries(c.data, [ok(c, add('certifications', { name: 'CKA', issued: '2024' })).patches]).data.certifications
    expect(err(c, add('certifications', { name: 'CKA', issued: '2024' }))).toMatch(/duplicate/)
    expect(ok(c, add('certifications', { name: 'CKA', issued: '2027' })).cls).toBe('add')
  })

  it('lets two references or two letters share a name', () => {
    const c = ctx({ references: [makeReference({ id: 'ref', name: 'Ola', relationship: { en: 'Manager' } })], cover_letters: [makeCoverLetter({ id: 'cl', name: 'A', company: { en: 'Statnett' } })] })
    expect(ok(c, add('references', { name: 'Ola', relationship: 'Manager' })).cls).toBe('add')
    expect(ok(c, add('cover_letters', { name: 'B', company: 'Statnett' })).cls).toBe('add')
  })
})

describe('unlink', () => {
  it('takes the one role off and leaves the item\'s others', () => {
    const c = ctx()
    const op = { op: 'unlink', section: 'work_experiences', item_id: 'w1', kind: 'role', entry_id: 'r-arch', why: WHY }
    expect(find(accepted(c, op), 'work_experiences', 'w1').role_ids).toEqual(['r-dev'])
  })

  it('takes a reason of ten characters, no fewer', () => {
    const op = { op: 'unlink', item_id: 'p1', kind: 'skill', name: 'Go' }
    expect(ok(ctx(), { ...op, why: '1234567890' }).cls).toBe('replace')
    expect(err(ctx(), { ...op, why: '123456789' })).toMatch(/10\+ characters/)
  })

  it('finds the link past damaged ones, and says so when there is none', () => {
    const c = ctx()
    const p = find(c.data, 'projects', 'p1')
    const link = (p.skills as Rec[])[0]
    p.skills = [null, makeProjectSkill({ id: 'other', skill_id: 's-k8s' }), link]
    expect(ok(c, { op: 'unlink', item_id: 'p1', kind: 'skill', entry_id: 's-go', why: WHY }).patches[0]).toMatchObject({ kind: 'remove_link', link: { id: 'l1' } })
    p.skills = undefined
    expect(err(c, { op: 'unlink', item_id: 'p1', kind: 'skill', entry_id: 's-go', why: WHY })).toBe('the project has no skill "Go"')
    delete find(c.data, 'positions', 'pos1').role_ids
    expect(err(c, { op: 'unlink', section: 'positions', item_id: 'pos1', kind: 'role', entry_id: 'r-dev', why: WHY })).toBe('the item has no role "Developer"')
  })
})

describe('a name another entry has', () => {
  it('is refused through set_text too, pointing at the merge where there is one', () => {
    const rename = (section: string, item_id: string, before: string, text: string) => ({ op: 'set_text', section, item_id, field: 'name', locale: 'en', text, expect_rev: rev(before) })
    expect(err(ctx(), rename('roles', 'r-dev', 'Developer', 'ARCHITECT'))).toMatch(/already called that \(r-arch\).*merge_registry_entries/)
    expect(err(ctx(), rename('skill_categories', 'cat1', 'Cloud', 'data'))).toBe('another skill category is already called that (cat2)')
  })

  it('is not the entry\'s own, so its spelling can be corrected, nor another section\'s', () => {
    expect(ok(ctx(), { op: 'set_registry_name', kind: 'role', entry_id: 'r-arch', locale: 'en', name: ' ARCHITECT  ', expect_rev: rev('Architect') }).patches[0]).toMatchObject({ after: 'ARCHITECT' })
    expect(ok(ctx(), { op: 'set_text', section: 'courses', item_id: 'c1', field: 'name', locale: 'no', text: 'Architect' }).cls).toBe('replace')
    const c = ctx({ courses: [makeCourse({ id: 'c1', name: { en: 'Scrum' } }), makeCourse({ id: 'c2', name: { en: 'Kanban' } })] })
    expect(ok(c, { op: 'set_text', section: 'courses', item_id: 'c1', field: 'name', locale: 'no', text: 'Kanban' }).cls).toBe('replace')
  })

  it('looks past entries without a usable name', () => {
    const c = ctx()
    ;(c.data.roles as Rec[]).unshift({ id: 'r-x', name: null }, { id: 'r-y', name: { en: 7 } })
    expect(ok(c, { op: 'set_registry_name', kind: 'role', entry_id: 'r-dev', locale: 'no', name: 'Utvikler' }).cls).toBe('add')
  })

  it('needs a registry entry to name', () => {
    for (const entry_id of ['ghost', undefined]) {
      expect(err(ctx(), { op: 'set_registry_name', kind: 'role', entry_id, locale: 'no', name: 'X' })).toMatch(/no role with id/)
    }
    expect(err(ctx(), { op: 'set_registry_name', kind: 'tag', entry_id: 'r-dev', locale: 'no', name: 'X' })).toMatch(/kind must be/)
  })
})

describe('remove_item takes along what names the item', () => {
  it('drops a competency from every profile that bundles it, and touches no other', () => {
    const c = ctx()
    const op = { op: 'remove_item', section: 'key_competencies', item_id: 'kc2', why: WHY }
    const data = accepted(c, op)
    expect((data.key_qualifications as Rec[]).map((k) => k.competency_ids)).toEqual([['kc1'], [], []])
    expect(ok(c, op).patches.map((p) => ('itemId' in p ? p.itemId : ''))).toEqual(['kc2', 'k1', 'k2'])
  })

  it('drops every link to a skill, role or industry removed as an item', () => {
    // Left behind, a link prints with nothing in the registry to edit.
    const c = ctx()
    const p1 = find(c.data, 'projects', 'p1')
    p1.roles = [makeProjectRole({ role_id: 'r-arch' })]
    p1.industries = [makeProjectIndustry({ industry_id: 'i-bank' })]
    for (const [section, item_id] of [['skills', 's-go'], ['roles', 'r-arch'], ['industries', 'i-bank']]) {
      const op = { op: 'remove_item', section, item_id, why: WHY }
      expect(ok(c, op).cls, section).toBe('replace')
      expect(JSON.stringify(accepted(c, op)), section).not.toContain(`"${item_id}"`)
    }
  })

  it('unfiles only the skills of a removed category', () => {
    const c = ctx({ skills: [makeSkill({ id: 'a', category_id: 'cat1' }), makeSkill({ id: 'b', category_id: 'cat2' })] })
    const data = accepted(c, { op: 'remove_item', section: 'skill_categories', item_id: 'cat1', why: WHY })
    expect((data.skills as Rec[]).map((s) => s.category_id)).toEqual([null, 'cat2'])
  })

  it('removes a project on its own, whatever else carries its id', () => {
    const r = ok(ctx({ skills: [makeSkill({ id: 'a', category_id: 'p1' })] }), { op: 'remove_item', section: 'projects', item_id: 'p1', why: WHY })
    expect(r.patches.map((p) => p.kind)).toEqual(['remove_item'])
  })
})

describe('reorder', () => {
  const three = () => ctx({ courses: ['a', 'b', 'c'].map((id, i) => makeCourse({ id, name: { en: id.toUpperCase() }, sort_order: [5, undefined, 5][i] as number })) })

  it('reads the order as the editor shows it: by place, then as listed', () => {
    const c = three()
    // b has no place, so it reads as first; a and c share one.
    expect(orderRev(c.data, 'courses')).toBe(rev(['b', 'a', 'c']))
    const data = accepted(c, { op: 'reorder', section: 'courses', item_ids: ['c', 'b'], expect_rev: rev(['b', 'a', 'c']) })
    expect(orderRev(data, 'courses')).toBe(rev(['c', 'a', 'b']))
  })

  it('names what it moved: views by their name, items by their label', () => {
    const c = ctx()
    expect(ok(c, { op: 'reorder', section: 'views', item_ids: ['v2', 'v1'], expect_rev: orderRev(c.data, 'views') }).label).toBe('Reorder views — Sales, Board')
    expect(ok(c, { op: 'reorder', section: 'projects', item_ids: ['p2', 'p1'], expect_rev: orderRev(c.data, 'projects') }).label).toBe('Reorder projects — Globex, Acme')
  })

  it('reads an order where only some items have a place, and none where no item does', () => {
    const c = ctx({ courses: [{ id: 'a', name: {} }, { id: 'b', name: {}, sort_order: -1 }] })
    expect(orderRev(c.data, 'courses')).toBe(rev(['b', 'a']))
    expect(ok(c, { op: 'reorder', section: 'courses', item_ids: ['a', 'b'], expect_rev: rev(['b', 'a']) }).cls).toBe('replace')
    expect(orderRev(ctx().data, 'skills')).toBeNull()
    expect(err(ctx(), { op: 'reorder', section: 'skills', item_ids: ['s-go', 's-k8s'] })).toBe('skills has no order of its own')
  })

  it('refuses fewer than two ids, an id twice, and ids that are not there, naming three', () => {
    const c = ctx()
    const op = { op: 'reorder', section: 'projects', expect_rev: orderRev(c.data, 'projects') }
    for (const item_ids of [undefined, 'p1', [], ['p1']]) expect(err(c, { ...op, item_ids })).toMatch(/at least two ids/)
    expect(err(c, { ...op, item_ids: ['p1', 'p1'] })).toMatch(/lists an item twice/)
    expect(err(c, { ...op, item_ids: ['p1', 'x1', 'x2', 'x3', 'x4'] })).toBe('no projects item with id "x1", "x2", "x3"')
  })
})

describe('which items a view shows', () => {
  const excluded = (c: OpContext, op: Rec) => find(accepted(c, op), 'views', 'v1').excluded_item_ids
  const update = (c: OpContext, over: Rec) => ({ op: 'update_view', view_id: 'v1', expect_rev: rev(find(c.data, 'views', 'v1')), ...over })

  it('choosing items never drops the profile the view presents', () => {
    const c = ctx()
    expect(excluded(c, update(c, { include_item_ids: ['p1'] }))).toEqual(['p2'])
  })

  it('brings back an item it left out before, and leaves the sections it does not show alone', () => {
    const c = ctx()
    find(c.data, 'views', 'v1').excluded_item_ids = ['p1', 'c1']
    expect(excluded(c, update(c, { include_item_ids: ['p1'] }))).toEqual(['c1', 'p2'])
    expect(excluded(c, update(c, { include_item_ids: [] }))).toEqual(['p1', 'c1', 'p2'])
  })

  it('switching profile brings the chosen one back', () => {
    const c = ctx()
    find(c.data, 'views', 'v1').excluded_item_ids = ['k2', 'k3']
    expect(excluded(c, update(c, { profile_id: 'k2' }))).toEqual(['k3', 'k1'])
  })

  it('a new view chooses among the sections it takes from its base', () => {
    const c = ctx()
    const view = (op: Rec) => (ok(c, { op: 'create_view', name: 'New', ...op }).patches[0] as unknown as { view: Rec }).view
    expect(view({ include_item_ids: ['p1'] }).excluded_item_ids).toEqual(['p2'])
    expect(err(c, { op: 'create_view', name: 'New', include_item_ids: ['c1'] })).toMatch(/not in the view's sections: c1/)
    const first = ctx({ views: [] })
    const [patch] = ok(first, { op: 'create_view', name: 'First', include_item_ids: ['p1'] }).patches as unknown as Array<{ view: Rec }>
    expect(patch.view.excluded_item_ids).toEqual(expect.arrayContaining(['p2', 'c1', 'w1', 'pos1']))
    expect(patch.view.excluded_item_ids).not.toEqual(expect.arrayContaining(['p1']))
    expect(patch.view.excluded_item_ids).not.toEqual(expect.arrayContaining(['k1']))
  })

  it('names at most five of the items it does not know', () => {
    const c = ctx()
    expect(err(c, update(c, { include_item_ids: ['1', '2', '3', '4', '5', '6'] }))).toMatch(/: 1, 2, 3, 4, 5$/)
  })
})

describe('the view settings an op may carry', () => {
  const update = (c: OpContext, over: Rec) => ({ op: 'update_view', view_id: 'v1', expect_rev: rev(find(c.data, 'views', 'v1')), ...over })
  const view = (c: OpContext, over: Rec) => find(accepted(c, update(c, over)), 'views', 'v1')

  it('anonymization is true or false, and the language one the resume has or null', () => {
    const c = ctx()
    for (const force_anonymized of ['no', 0, null]) expect(err(c, update(c, { force_anonymized }))).toBe('force_anonymized must be true or false')
    expect(view(c, { export_locale: 'no' }).export_locale).toBe('no')
    for (const export_locale of ['de', '', 5]) expect(err(c, update(c, { export_locale }))).toBe('export_locale must be one of en, no or null')
    find(c.data, 'views', 'v1').export_locale = 'no'
    expect(view(c, { export_locale: null }).export_locale).toBeNull()
  })

  it('lists every section once: the ones asked for first, the rest off', () => {
    const c = ctx()
    const list = view(c, { sections: ['courses', { key: 'projects', detail: 'summary' }, 'courses'] }).sections as Rec[]
    expect(list.slice(0, 2).map((s) => [s.key, s.detail])).toEqual([['courses', 'full'], ['projects', 'summary']])
    expect(list.map((s) => s.key).sort()).toEqual([...VIEW_SECTION_KEYS].sort())
    expect(new Set(list.slice(2).map((s) => s.detail))).toEqual(new Set(['off']))
  })

  it('changes nothing it was not asked to, on a view that stores no exclusions', () => {
    const c = ctx()
    delete find(c.data, 'views', 'v1').excluded_item_ids
    expect(ok(c, update(c, { name: 'Panel' }))).toMatchObject({ label: 'Change view "Board" (name)', patches: [{ after: { name: 'Panel' } }] })
  })

  it('words a title against the profile the view presents, after the op\'s own choice of one', () => {
    // Written against another profile, the title would never print.
    const c = ctx()
    const source = (over: Rec) => (view(c, { title: 'Chair', ...over }).profile as Rec).source_id
    expect(source({})).toBe('k1')
    expect(source({ profile_id: 'k2' })).toBe('k2')
    find(c.data, 'views', 'v1').excluded_item_ids = ['k1', 'k2']
    expect(source({})).toBe('k3')
  })

  it('gives a new view its own title from the start, and no note to self', () => {
    const made = (over: Rec) => (ok(ctx(), { op: 'create_view', name: 'New', ...over }).patches[0] as unknown as { view: Rec }).view
    expect(made({ title: 'Chair' })).toMatchObject({ purpose: '', profile: { source_id: 'k1', tag_line: { en: 'Chair' }, base: { tag_line: { en: 'Architect' } } } })
    // It has no parts of its own yet to give up.
    expect(made({ follow_profile: ['title'] })).not.toHaveProperty('profile')
  })

  it('a damaged section list costs the view nothing but the damage', () => {
    const c = ctx()
    find(c.data, 'views', 'v1').sections = [null, 'x', ...VIEW_SECTIONS]
    expect((view(c, { sections: ['projects'] }).sections as Rec[])[0]).toEqual({ ...VIEW_SECTIONS[1], sort_order: 0 })
  })

  it('keeps the styling of a section it switches off, for when it is back on', () => {
    const c = ctx()
    expect((view(c, { sections: ['courses'] }).sections as Rec[]).find((s) => s.key === 'projects')).toMatchObject({ detail: 'off', sort: 'alpha', style: { density: 'compact' } })
  })

  it('takes a profile part back from the profile, keeping the parts it was not asked about', () => {
    const c = ctx()
    const v = find(c.data, 'views', 'v1')
    v.profile = { source_id: 'k1', copied_at: 'x', base: { tag_line: { en: 'Architect' }, summary: { en: '' } }, tag_line: { en: 'Chair' }, summary: { en: '<p>Own</p>' } }
    const profile = view(c, { follow_profile: ['title'] }).profile as Rec
    expect(profile).toMatchObject({ source_id: 'k1', summary: { en: '<p>Own</p>' }, base: { summary: { en: '' } } })
    expect(profile).not.toHaveProperty('tag_line')
    expect(profile.base).not.toHaveProperty('tag_line')
    expect(v.profile).toHaveProperty('tag_line')
    expect(view(c, { follow_profile: ['title', 'description'] }).profile).toBeNull()
    v.profile = { source_id: 'k1', copied_at: 'x', base: {}, tag_line: {}, summary: {}, summary_short: {}, competency_ids: [] }
    for (const [part, key] of [['title', 'tag_line'], ['introduction', 'summary_short'], ['description', 'summary'], ['competency_ids', 'competency_ids']]) {
      const left = Object.keys(view(c, { follow_profile: [part] }).profile as Rec)
      expect(['tag_line', 'summary', 'summary_short', 'competency_ids'].filter((k) => !left.includes(k)), part).toEqual([key])
    }
  })

  it('refuses to follow a part that does not exist, and changes nothing on a view with no parts of its own', () => {
    const c = ctx()
    for (const follow_profile of [[], 'title', ['title', 'name'], ['toString'], [5]]) expect(err(c, update(c, { follow_profile }))).toMatch(/^follow_profile must list parts/)
    expect(err(c, update(c, { follow_profile: ['title'] }))).toBe('no view changes')
  })

  it('takes its own competencies by id, and an empty list for none', () => {
    const c = ctx()
    expect((view(c, { competency_ids: ['kc2'] }).profile as Rec).competency_ids).toEqual(['kc2'])
    expect((view(c, { competency_ids: null }).profile as Rec).competency_ids).toEqual([])
    expect(err(c, update(c, { competency_ids: ['ghost'] }))).toMatch(/^competency_ids: .*not an existing key_competencies id/)
    expect(err(c, update(c, { title: 5 }))).toMatch(/^title: /)
  })

  it('refuses a view whose title still sits where an older version kept it', () => {
    const c = ctx()
    find(c.data, 'views', 'v1').header = { title_override: { en: 'Chair' } }
    expect(err(c, update(c, { name: 'X' }))).toMatch(/older version of the app/)
    expect(err(c, { op: 'remove_view', view_id: 'v1', why: WHY })).toMatch(/older version of the app/)
  })

  it('puts a new view above the ones there, whatever places they hold', () => {
    const top = (sort_orders: unknown[]) => {
      const c = ctx({ views: sort_orders.map((sort_order, i) => ({ ...makeView({ id: `v${i}` }), sort_order })) })
      return (ok(c, { op: 'create_view', name: 'New' }).patches[0] as unknown as { view: Rec }).view.sort_order
    }
    expect(top([3, 4])).toBe(-1)
    expect(top([-2, undefined, 'x'])).toBe(-3)
  })
})

describe('set_view_style', () => {
  const style = (c: OpContext, over: Rec) => ({ op: 'set_view_style', view_id: 'v1', expect_rev: rev(find(c.data, 'views', 'v1')), ...over })
  const section = (c: OpContext, key: string, over: Rec) => (find(accepted(c, style(c, { section: key, ...over })), 'views', 'v1').sections as Rec[]).find((s) => s.key === key)!

  it('a contact detail or picture waits for a person whatever else is changed with it', () => {
    // On the agent's own view everything else applies at once, so one ordinary
    // setting beside it must not carry a new address through.
    const c = ctx()
    const mine = own(c, 'views', 'v1')
    for (const override of [{ email_override: 'a@example.com' }, { phone_override: '+47 1' }, { photo_override: 'data:image/png;base64,AAAA' }, { logo_override: 'data:image/png;base64,AAAA' }]) {
      expect(ok(mine, style(c, { header: { photo_shape: 'circle', ...override } })).cls, Object.keys(override)[0]).toBe('replace')
      expect(ok(mine, style(c, { header: { ...override, fields: [{ key: 'phone', show: false }] } })).cls, Object.keys(override)[0]).toBe('replace')
    }
    expect(ok(mine, style(c, { header: { photo_shape: 'circle' } })).cls).toBe('add')
    expect(ok(c, style(c, { header: { photo_shape: 'circle' } })).cls).toBe('replace')
  })

  it('keeps every header setting it was not asked to change', () => {
    const c = ctx()
    const header = { email_override: 'me@example.com', photo_shape: 'square', separator: ' | ', fields: [{ key: 'phone', show: true, label: {}, same_line: false, sort_order: 0 }] }
    find(c.data, 'views', 'v1').header = header
    const after = (over: Rec) => find(accepted(c, style(c, { header: over })), 'views', 'v1').header as Rec
    expect(after({ photo_shape: 'circle' })).toEqual({ ...header, photo_shape: 'circle' })
    expect(after({ fields: [{ key: 'phone', show: false }] })).toEqual({ ...header, fields: [{ ...header.fields[0], show: false }] })
  })

  it('needs the view as it was read', () => {
    const c = ctx()
    expect(err(c, { ...style(c, { style: { tabulate: true } }), expect_rev: undefined })).toMatch(/needs expect_rev/)
    expect(err(c, { ...style(c, { style: { tabulate: true } }), expect_rev: 'old' })).toMatch(/^stale/)
  })

  it('passes on what is wrong with any part of it', () => {
    const c = ctx()
    expect(err(c, style(c, { style: { shadow: true } }))).toMatch(/^style has no setting/)
    expect(err(c, style(c, { section: 'projects', section_style: { shadow: true } }))).toMatch(/^section_style has no setting/)
    expect(err(c, style(c, { section: 'projects', section_style: { heading_text: 5 } }))).toMatch(/^section_style\.heading_text: /)
    for (const header of ['none', null, []]) expect(err(c, style(c, { header }))).toBe('header must be an object')
    expect(err(c, style(c, { header: {} }))).toMatch(/^header: an object with any of/)
    expect(err(c, style(c, { header: { photo_shape: 'star' } }))).toMatch(/^header\.photo_shape/)
    expect(err(c, style(c, { header: { fields: [] } }))).toMatch(/^header\.fields/)
    expect(err(c, style(c, { header: { photo_shape: 'star', fields: [{ key: 'phone' }] } }))).toMatch(/^header\.photo_shape/)
    expect(err(c, style(c, { footer: { separator: 'wavy' } }))).toMatch(/^footer\.separator/)
    expect(err(c, style(c, { section: 'settings', sort: 'alpha' }))).toMatch(/unknown view section "settings"/)
  })

  it('needs to know which section a sort, an order or a section style is for', () => {
    const c = ctx()
    for (const over of [{ sort: 'alpha' }, { item_order: ['p1'] }, { section_style: { density: 'compact' } }]) {
      expect(err(c, style(c, { style: { tabulate: true }, ...over }))).toMatch(/need "section"/)
    }
  })

  it('sorts a section, and null or custom puts it back to the resume\'s own order', () => {
    for (const sort of ['alpha', 'alpha_desc', 'start', 'start_asc', 'end', 'end_asc', 'date', 'date_asc']) {
      expect(section(ctx({ views: [makeView({ id: 'v1' })] }), 'courses', { sort }).sort).toBe(sort)
    }
    for (const sort of [null, 'custom']) expect(section(ctx(), 'projects', { sort })).not.toHaveProperty('sort')
    for (const sort of ['view', 'random', 5, '']) {
      const c = ctx()
      expect(err(c, style(c, { section: 'projects', sort }))).toMatch(/^sort must be one of custom, alpha/)
    }
  })

  it('arranges items by hand, the unlisted ones after, in the section it is asked to and no other', () => {
    const c = ctx()
    expect(section(c, 'projects', { item_order: ['p2', 'p2'] })).toMatchObject({ sort: 'view', order: ['p2', 'p1'] })
    expect(section(c, 'promoted_projects', { item_order: ['p2'] })).toMatchObject({ order: ['p2', 'p1'] })
    const after = find(accepted(c, style(c, { section: 'projects', item_order: ['p2'] })), 'views', 'v1').sections as Rec[]
    expect(after.filter((s) => s.key !== 'projects')).toEqual([VIEW_SECTIONS[0], VIEW_SECTIONS[2]])
  })

  it('refuses an order it cannot keep', () => {
    const c = ctx()
    for (const key of ['key_qualifications', 'key_competencies', 'skill_matrix']) {
      expect(err(c, style(c, { section: key, item_order: ['k1'] }))).toBe(`${key} has no item order of its own in a view`)
    }
    expect(err(c, style(c, { section: 'projects', sort: 'alpha', item_order: ['p1'] }))).toBe('send sort or item_order, not both')
    for (const item_order of [[], 'p1', null]) expect(err(c, style(c, { section: 'projects', item_order }))).toBe('item_order must list ids of projects items')
    expect(err(c, style(c, { section: 'projects', item_order: ['p1', '1', '2', '3', '4', '5', '6'] }))).toMatch(/not found: 1, 2, 3, 4, 5$/)
  })

  it('drops a section\'s style with its last setting, and reads past damaged sections', () => {
    const c = ctx()
    expect(section(c, 'projects', { section_style: { density: null } })).toEqual({ key: 'projects', detail: 'full', sort_order: 1, sort: 'alpha' })
    find(c.data, 'views', 'v1').sections = [null, 'x', VIEW_SECTIONS[1]]
    expect(section(c, 'projects', { sort: 'start' }).sort).toBe('start')
    find(c.data, 'views', 'v1').sections = 'damaged'
    expect(section(c, 'projects', { sort: 'start' })).toMatchObject({ detail: 'full', sort: 'start', sort_order: 0 })
  })
})

describe('set_field', () => {
  it('says what is missing, before looking for the item', () => {
    expect(err(ctx(), { op: 'set_field', section: 'settings', item_id: 'x', field: 'name', value: 1 })).toMatch(/unknown section "settings"/)
    expect(err(ctx(), { op: 'set_field', section: 'projects', item_id: 'p1', field: 'team_size' })).toMatch(/needs "value"/)
    expect(err(ctx(), { op: 'set_field', section: 'projects', item_id: 'ghost', field: 'team_size', value: 4 })).toMatch(/no projects item with id "ghost"/)
  })

  it('points at the op a text or a date goes through instead', () => {
    const wrong = (section: string, item_id: string, field: string) => err(ctx(), { op: 'set_field', section, item_id, field, value: 1 })
    expect(wrong('courses', 'c1', 'name')).toMatch(/use set_text$/)
    expect(wrong('courses', 'c1', 'start')).toMatch(/use set_dates$/)
    expect(wrong('courses', 'c1', 'salary')).toMatch(/fields: category, skill_ids, disabled$/)
    expect(wrong('skill_categories', 'cat1', 'salary')).toMatch(/fields: \(none\)$/)
  })

  it('dates a consent only when it is confirmed, and only on a reference', () => {
    const c = ctx({ references: [{ ...makeReference({ id: 'ref' }), consent_status: null, consent_confirmed_at: '2020-01-01' }] })
    const consent = (value: string) => ok(c, { op: 'set_field', section: 'references', item_id: 'ref', field: 'consent_status', value }).patches
    expect(consent('asked')).toHaveLength(1)
    expect(consent('confirmed')[1]).toMatchObject({ field: 'consent_confirmed_at', before: '2020-01-01', after: expect.any(String) })
    expect(ok(c, { op: 'set_field', section: 'references', item_id: 'ref', field: 'company', value: 'confirmed', expect_rev: rev(find(c.data, 'references', 'ref').company ?? null) }).patches).toHaveLength(1)
  })
})

describe('add_language', () => {
  it('needs a header to write to', () => {
    expect(err(ctx({ resume: null }), { op: 'add_language', locale: 'de' })).toBe('this resume has no header')
  })

  it('keeps the primary language of a resume that stores no list', () => {
    const c = { ...ctx({ resume: { ...makeResume({ id: 'me' }), supported_locales: undefined } }), locales: ['en'] }
    expect((accepted(c, { op: 'add_language', locale: 'de' }).resume as Rec).supported_locales).toEqual(['en', 'de'])
    expect(err(c, { op: 'add_language', locale: 'en' })).toBe('the resume already has en')
  })

  it('reads the languages from the resume as it stands, dropping what is not a code', () => {
    // The call's own list is fixed when it starts; an earlier op may have added one.
    const c = { ...ctx({ resume: { ...makeResume({ id: 'me' }), supported_locales: ['en', 5, null, 'de'] } }), locales: ['en'] }
    expect((accepted(c, { op: 'add_language', locale: 'fr' }).resume as Rec).supported_locales).toEqual(['en', 'de', 'fr'])
    expect(err(c, { op: 'add_language', locale: 'de' })).toBe('the resume already has de')
  })
})

describe('a star and a date', () => {
  it('land on the item once accepted', () => {
    const c = ctx()
    expect(find(accepted(c, { op: 'set_starred', section: 'projects', item_id: 'p1', starred: true }), 'projects', 'p1').starred).toBe(true)
    const p1 = find(c.data, 'projects', 'p1')
    const dates = { op: 'set_dates', section: 'projects', item_id: 'p1', dates: { start: '2019-03', end: null } }
    p1.end = { year: 2020, month: 1 }
    expect(find(accepted(c, dates), 'projects', 'p1')).toMatchObject({ start: { year: 2019, month: 3 }, end: null })
  })

  it('and a removed highlight, apply at once only on the agent\'s own unreviewed item', () => {
    const c = ctx()
    for (const op of [
      { op: 'set_starred', section: 'projects', item_id: 'p1', starred: true },
      { op: 'set_dates', section: 'projects', item_id: 'p1', dates: { start: '2019' } },
      { op: 'remove_highlight', item_id: 'p1', index: 0, expect_rev: rev(find(c.data, 'projects', 'p1').highlights), why: WHY },
    ]) {
      expect(ok(c, op).cls, op.op).toBe('replace')
      expect(ok(own(c, 'projects', 'p1'), op).cls, op.op).toBe('add')
      // A person has touched it since: theirs again.
      const edited = { ...own(c, 'projects', 'p1'), ownUnreviewed: new Map([['p1', { ...find(c.data, 'projects', 'p1'), team_size: 99 }]]) }
      expect(ok(edited, op).cls, op.op).toBe('replace')
    }
  })
})

describe('what the inbox is given for every op', () => {
  // The label is the heading a person decides under, and the op's name is what
  // the inbox and the record of the changeset go by.
  const c = ctx({ work_experiences: [makeWork({ id: 'w1', employer: { en: 'Initech' }, sort_order: 0 }), makeWork({ id: 'w2', employer: { en: 'Hooli' }, sort_order: 1 })] })
  const view = { view_id: 'v1', expect_rev: rev(find(c.data, 'views', 'v1')) }
  const highlights = { item_id: 'p1', expect_rev: rev(find(c.data, 'projects', 'p1').highlights) }
  const CASES: Array<[string, Rec, string]> = [
    ['set_text', { section: 'projects', item_id: 'p1', field: 'long_description', locale: 'no', text: 'Ny' }, 'Fill Description (no) — Acme'],
    ['set_field', { section: 'projects', item_id: 'p1', field: 'team_size', value: 4 }, 'Set Team size — Acme'],
    ['add_highlight', { item_id: 'p1', text: 'Three' }, 'Add highlight — Acme'],
    ['remove_highlight', { ...highlights, index: 0 }, 'Remove highlight #1 — Acme'],
    ['reorder_highlights', { ...highlights, order: [1, 0] }, 'Reorder highlights — Acme'],
    ['add_item', { section: 'work_experiences', fields: { employer: 'Umbrella' } }, 'Add work experiences: Umbrella'],
    ['link', { item_id: 'p2', kind: 'skill', name: 'Go' }, 'Link skill "Go" — Globex'],
    ['link', { section: 'positions', item_id: 'pos1', kind: 'role', name: 'Developer' }, 'Link role "Developer" — Chair'],
    ['unlink', { item_id: 'p1', kind: 'skill', name: 'Go' }, 'Unlink skill "Go" — Acme'],
    ['set_registry_name', { kind: 'role', entry_id: 'r-dev', locale: 'no', name: 'Utvikler' }, 'Name role (no) — Developer'],
    ['set_registry_name', { kind: 'role', entry_id: 'r-dev', locale: 'en', name: 'Coder', expect_rev: rev('Developer') }, 'Rename role (en) — Developer'],
    ['set_starred', { section: 'projects', item_id: 'p1', starred: true }, 'Star — Acme'],
    ['set_dates', { section: 'projects', item_id: 'p1', dates: { start: '2019' } }, 'Change dates — Acme'],
    ['remove_item', { section: 'work_experiences', item_id: 'w1' }, 'Remove work experiences: Initech'],
    ['reorder', { section: 'work_experiences', item_ids: ['w2', 'w1'], expect_rev: orderRev(c.data, 'work_experiences') }, 'Reorder work experiences — Hooli, Initech'],
    ['remove_registry_entry', { kind: 'skill', entry_id: 's-k8s' }, 'Remove skill: Kubernetes (unused)'],
    ['merge_registry_entries', { kind: 'skill', from_id: 's-k8s', into_id: 's-go' }, 'Merge skill: Kubernetes → Go (unused)'],
    ['create_view', { name: 'New' }, 'Create view "New"'],
    ['update_view', { ...view, name: 'Panel', page_limit: 2 }, 'Change view "Board" (name, page_limit)'],
    ['set_view_style', { ...view, style: { tabulate: true } }, 'Style view "Board" (style)'],
    ['remove_view', view, 'Remove view "Board"'],
    ['add_language', { locale: 'de' }, 'Add language de'],
  ]

  it.each(CASES)('%s %j', (op, args, label) => {
    expect(ok(c, { op, why: WHY, ...args })).toMatchObject({ op, label, why: WHY })
  })

  it('covers every op there is', () => {
    expect([...new Set(CASES.map(([op]) => op))].sort()).toEqual([...OP_NAMES].sort())
  })

  it('names the op that needs a reason and has none', () => {
    for (const name of ['remove_highlight', 'remove_item', 'remove_view', 'unlink', 'remove_registry_entry', 'merge_registry_entries']) {
      const args = CASES.find(([op]) => op === name)![1]
      expect(err(c, { op: name, ...args }), name).toBe(`${name} needs a "why" a person can judge (10+ characters)`)
    }
  })
})
