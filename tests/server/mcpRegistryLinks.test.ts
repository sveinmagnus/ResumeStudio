/**
 * Skills, roles and industries by name on every item that holds them, one
 * link taken off one item, and registry names in every language.
 *
 * Before this an agent could add a role BY NAME only to a project; on a job
 * or position it had to send the whole id list of entries that already
 * existed, as a reviewed replacement — so the same role applied at once on a
 * project and waited on a position. It could take a link off one item only by
 * deleting the registry entry everywhere, and could not translate a name it
 * had created in the primary language.
 */

import { describe, it, expect } from 'vitest'
import { resolveOp, LINK_SITES, type OpContext } from '../../server/mcp/ops'
import { REGISTRY_KINDS } from '../../server/mcp/registryOps'
import { rev } from '../../server/mcp/digest'
import { applyEntries, applyPatches, invertEntry } from '../../shared/agentPatches'
import { entryPreview, entryAction, entryHeading, isRemoval } from '../../src/lib/agents/agentInbox'
import type { ChangesetEntry } from '../../src/lib/agents/agentApi'
import {
  emptyStore, makeProject, makeSkill, makeRole, makeIndustry, makeCourse, makeCertification, makeWork, makePosition,
  makeProjectSkill, makeProjectRole,
} from '../fixtures'

type Rec = Record<string, unknown>

function ctx(over: Partial<OpContext> = {}): OpContext {
  const s = emptyStore() as unknown as Rec
  s.skills = [makeSkill({ id: 's-go', name: { en: 'Go' } })]
  s.roles = [makeRole({ id: 'r-arch', name: { en: 'Architect', no: 'Arkitekt' } }), makeRole({ id: 'r-dev', name: { en: 'Developer' } })]
  s.industries = [makeIndustry({ id: 'i-bank', name: { en: 'Banking' } })]
  s.projects = [makeProject({
    id: 'p1', customer: { en: 'Acme' },
    skills: [makeProjectSkill({ id: 'l1', skill_id: 's-go', name: { en: 'Go' } })],
    roles: [makeProjectRole({ id: 'l2', role_id: 'r-dev', name: { en: 'Developer' } })],
  })]
  s.work_experiences = [makeWork({ id: 'w1', employer: { en: 'Initech' }, role_ids: ['r-dev'] })]
  s.positions = [makePosition({ id: 'pos1', name: { en: 'Lead' }, role_ids: [] })]
  s.courses = [makeCourse({ id: 'c1', skill_ids: ['s-go'] })]
  s.certifications = [makeCertification({ id: 'cert1', skill_ids: [] })]
  return { data: s, locales: ['en', 'no'], primary: 'en', writableLocales: null, ownUnreviewed: new Map(), ...over }
}

function ok(c: OpContext, op: Rec) {
  const r = resolveOp(c, op)
  if (!r.ok) throw new Error(r.error)
  return r.resolved
}
function err(c: OpContext, op: Rec): string {
  const r = resolveOp(c, op)
  if (r.ok) throw new Error('expected an error')
  return r.error
}
const entry = (r: ReturnType<typeof ok>): ChangesetEntry => ({ op: r.op, label: r.label, why: r.why, cls: r.cls, patches: r.patches, state: 'pending' })
const item = (data: Rec, section: string, id: string) => (data[section] as Rec[]).find((x) => x.id === id)!
const WHY = 'Not a role they held there'

describe('every place a link can go is a place a merge repoints', () => {
  it('mirrors the registry ops table', () => {
    for (const kind of ['skill', 'role', 'industry'] as const) {
      expect(Object.entries(LINK_SITES[kind]).filter(([s]) => s !== 'projects')).toEqual(REGISTRY_KINDS[kind].idLists.map(([s, f]) => [s, f]))
    }
  })
})

describe('link by name, on any item that holds the kind', () => {
  it('adds an existing role to a position as an addition, matched in any language', () => {
    const c = ctx()
    const r = ok(c, { op: 'link', section: 'positions', item_id: 'pos1', kind: 'role', name: 'arkitekt' })
    expect(r.cls).toBe('add')
    expect(r.label).toBe('Link role "arkitekt" — Lead')
    expect(r.patches).toHaveLength(1)
    const out = applyPatches(c.data, r.patches)
    expect(item(out.data, 'positions', 'pos1').role_ids).toEqual(['r-arch'])
  })

  it('creates a role that does not exist yet, and the whole entry applies and reverts as one', () => {
    const c = ctx()
    const r = ok(c, { op: 'link', section: 'work_experiences', item_id: 'w1', kind: 'role', name: 'Scrum Master' })
    expect(r.cls).toBe('add')
    const applied = applyEntries(c.data, [r.patches])
    const roles = applied.data.roles as Rec[]
    const created = roles.find((x) => (x.name as Rec).en === 'Scrum Master')!
    expect(item(applied.data, 'work_experiences', 'w1').role_ids).toEqual(['r-dev', created.id])
    expect(roles.at(-1)).toBe(created)
    const reverted = applyEntries(applied.data, [invertEntry(r.patches)])
    expect(reverted.data.roles).toEqual(c.data.roles)
    expect(item(reverted.data, 'work_experiences', 'w1').role_ids).toEqual(['r-dev'])
  })

  it('previews a new role by its name before anything is accepted', () => {
    const c = ctx()
    const e = entry(ok(c, { op: 'link', section: 'positions', item_id: 'pos1', kind: 'role', name: 'Scrum Master' }))
    expect(entryPreview(e, { data: c.data as never, locale: 'en' })).toEqual({ before: '', after: 'Scrum Master', diff: true })
    expect(entryPreview(e)).toEqual({ before: '', after: 'Scrum Master', diff: true })
    expect(entryHeading(e)).toBe('Add roles')
    expect(entryAction(e)).toBe('adds')
  })

  it('adds skills to courses and certifications; a project still gets a link object', () => {
    const c = ctx()
    expect(applyPatches(c.data, ok(c, { op: 'link', section: 'certifications', item_id: 'cert1', kind: 'skill', name: 'Go' }).patches)
      .data.certifications).toMatchObject([{ skill_ids: ['s-go'] }])
    expect(ok(c, { op: 'link', item_id: 'p1', kind: 'role', name: 'Architect' }).patches[0]).toMatchObject({ kind: 'add_link', field: 'roles' })
  })

  it('refuses a kind where it cannot go, an item that already has it, and an unknown item', () => {
    const c = ctx()
    expect(err(c, { op: 'link', section: 'courses', item_id: 'c1', kind: 'role', name: 'Architect' })).toMatch(/role can be linked to: projects, work_experiences, positions/)
    expect(err(c, { op: 'link', section: 'positions', item_id: 'pos1', kind: 'industry', name: 'Banking' })).toMatch(/industry can be linked to: projects/)
    expect(err(c, { op: 'link', section: 'courses', item_id: 'c1', kind: 'skill', name: 'GO' })).toMatch(/already has that skill/)
    expect(err(c, { op: 'link', section: 'positions', item_id: 'ghost', kind: 'role', name: 'Architect' })).toMatch(/no positions item/)
    expect(err(c, { op: 'link', section: 'toString', item_id: 'pos1', kind: 'role', name: 'Architect' })).toMatch(/can be linked to/)
  })

  it('add_item takes role and skill names on jobs, positions, courses and certifications', () => {
    const c = ctx()
    const r = ok(c, { op: 'add_item', section: 'positions', fields: { name: 'Chair', roles: ['Architect', 'architect', 'Board Chair'] } })
    expect(r.cls).toBe('add')
    const out = applyEntries(c.data, [r.patches]).data
    const chair = (out.positions as Rec[]).find((p) => (p.name as Rec).en === 'Chair')!
    const board = (out.roles as Rec[]).find((x) => (x.name as Rec).en === 'Board Chair')!
    expect(chair.role_ids).toEqual(['r-arch', board.id])
    expect(err(c, { op: 'add_item', section: 'courses', fields: { name: 'K8s', roles: ['Architect'] } })).toMatch(/has no field "roles"/)
  })
})

describe('unlink: one link off one item, always a person\u2019s call', () => {
  it('takes a role off a job, leaves the registry entry, and is a removal (a reason is optional)', () => {
    const c = ctx()
    expect(ok(c, { op: 'unlink', section: 'work_experiences', item_id: 'w1', kind: 'role', entry_id: 'r-dev' }).cls).toBe('replace')
    const r = ok(c, { op: 'unlink', section: 'work_experiences', item_id: 'w1', kind: 'role', entry_id: 'r-dev', why: WHY })
    expect(r.cls).toBe('replace')
    expect(r.label).toBe('Unlink role "Developer" — Initech')
    const out = applyPatches(c.data, r.patches).data
    expect(item(out, 'work_experiences', 'w1').role_ids).toEqual([])
    expect(out.roles).toEqual(c.data.roles)
    const e = entry(r)
    expect(isRemoval(e)).toBe(true)
    expect(entryHeading(e)).toBe('Remove roles')
    expect(entryPreview(e, { data: c.data as never, locale: 'en' })).toEqual({ before: 'Developer', after: '', diff: true })
  })

  it('takes a skill off a project by name, keeping the registry entry and other items\u2019 links', () => {
    const c = ctx()
    const r = ok(c, { op: 'unlink', item_id: 'p1', kind: 'skill', name: 'go', why: 'Never used Go on this one' })
    const out = applyPatches(c.data, r.patches).data
    expect(item(out, 'projects', 'p1').skills).toEqual([])
    expect(out.skills).toEqual(c.data.skills)
    expect(item(out, 'courses', 'c1').skill_ids).toEqual(['s-go'])
    expect(entryPreview(entry(r))).toEqual({ before: 'Go', after: '' })
  })

  it('refuses a link the item does not have and an entry that does not exist', () => {
    const c = ctx()
    expect(err(c, { op: 'unlink', section: 'positions', item_id: 'pos1', kind: 'role', entry_id: 'r-arch', why: WHY })).toMatch(/has no role "Architect"/)
    expect(err(c, { op: 'unlink', item_id: 'p1', kind: 'role', entry_id: 'ghost', why: WHY })).toMatch(/no role matching/)
  })
})

describe('set_registry_name: translate or rename an entry', () => {
  it('fills a missing translation as an addition', () => {
    const c = ctx()
    const r = ok(c, { op: 'set_registry_name', kind: 'role', entry_id: 'r-dev', locale: 'no', name: 'Utvikler' })
    expect(r.cls).toBe('add')
    expect(r.label).toBe('Name role (no) — Developer')
    expect((item(applyPatches(c.data, r.patches).data, 'roles', 'r-dev').name)).toEqual({ en: 'Developer', no: 'Utvikler' })
    const e = entry(r)
    expect(entryHeading(e)).toBe('Name role')
    expect(entryAction(e)).toBe('adds')
  })

  it('a rename is reviewed, and refused when the rev it sends is stale', () => {
    const c = ctx()
    const op = { op: 'set_registry_name', kind: 'role', entry_id: 'r-arch', locale: 'en', name: 'Solution Architect' }
    expect(ok(c, op).cls).toBe('replace')
    expect(err(c, { ...op, expect_rev: 'nope' })).toMatch(/stale/)
    const r = ok(c, { ...op, expect_rev: rev('Architect') })
    expect(r.cls).toBe('replace')
    expect(entryAction(entry(r))).toBe('rewrites')
  })

  it('refuses a name another entry has (merge instead), markup, an unknown locale and no change', () => {
    const c = ctx()
    expect(err(c, { op: 'set_registry_name', kind: 'role', entry_id: 'r-dev', locale: 'no', name: 'arkitekt' })).toMatch(/merge_registry_entries/)
    expect(err(c, { op: 'set_registry_name', kind: 'role', entry_id: 'r-dev', locale: 'no', name: '<b>x</b>' })).toMatch(/no markup/)
    expect(err(c, { op: 'set_registry_name', kind: 'role', entry_id: 'r-dev', locale: 'de', name: 'Entwickler' })).toMatch(/not writable/)
    expect(err(c, { op: 'set_registry_name', kind: 'role', entry_id: 'r-dev', locale: 'en', name: 'Developer', expect_rev: rev('Developer') })).toMatch(/unchanged/)
    expect(err(c, { op: 'set_registry_name', kind: 'skill', entry_id: 'r-dev', locale: 'en', name: 'X' })).toMatch(/no skill with id/)
  })
})

describe('unlink and link — every refusal, and names in other languages', () => {
  it.each([
    [{ op: 'unlink', item_id: 'p1', kind: 'tag', entry_id: 's-go', why: WHY }, /kind must be skill, role or industry/],
    [{ op: 'unlink', section: 'courses', item_id: 'c1', kind: 'role', entry_id: 'r-dev', why: WHY }, /role is linked only to: projects, work_experiences, positions/],
    [{ op: 'unlink', section: 'work_experiences', item_id: 'ghost', kind: 'role', entry_id: 'r-dev', why: WHY }, /no work_experiences item with id "ghost"/],
    [{ op: 'unlink', item_id: 'ghost', kind: 'skill', entry_id: 's-go', why: WHY }, /no projects item with id "ghost"/],
    [{ op: 'unlink', item_id: 'p1', kind: 'industry', entry_id: 'i-bank', why: WHY }, /the project has no industry "Banking"/],
    [{ op: 'unlink', item_id: 'p1', kind: 'role', name: 'Nobody', why: WHY }, /no role matching "Nobody"/],
    [{ op: 'link', item_id: 'p1', kind: 'tag', name: 'Go' }, /kind must be skill, role or industry/],
    [{ op: 'link', item_id: 'ghost', kind: 'skill', name: 'Rust' }, /no project with id "ghost"/],
    [{ op: 'link', item_id: 'p1', kind: 'skill', name: 'go' }, /the project already has that skill/],
  ])('%j', (op, message) => {
    expect(err(ctx(), op)).toMatch(message)
  })

  it('a project unlink removes exactly the link object it found', () => {
    const r = ok(ctx(), { op: 'unlink', item_id: 'p1', kind: 'role', entry_id: 'r-dev', why: WHY })
    expect(r.patches).toEqual([{ kind: 'remove_link', section: 'projects', itemId: 'p1', field: 'roles', link: (item(ctx().data, 'projects', 'p1').roles as Rec[])[0] }])
  })

  it('labels an entry by the primary language, then any other, then its id', () => {
    const c = ctx()
    ;(c.data.roles as Rec[]).push(
      makeRole({ id: 'r-no', name: { en: '  ', no: ' Rådgiver ' } }) as unknown as Rec,
      makeRole({ id: 'r-blank', name: { en: '' } }) as unknown as Rec,
    )
    ;(item(c.data, 'work_experiences', 'w1').role_ids as string[]).push('r-no', 'r-blank')
    expect(ok(c, { op: 'unlink', section: 'work_experiences', item_id: 'w1', kind: 'role', entry_id: 'r-no', why: WHY }).label)
      .toBe('Unlink role "Rådgiver" — Initech')
    expect(ok(c, { op: 'unlink', section: 'work_experiences', item_id: 'w1', kind: 'role', entry_id: 'r-blank', why: WHY }).label)
      .toBe('Unlink role "r-blank" — Initech')
  })

  it('links into an item that has no list yet, recording the missing value as null', () => {
    const c = ctx()
    delete item(c.data, 'certifications', 'cert1').skill_ids
    const r = ok(c, { op: 'link', section: 'certifications', item_id: 'cert1', kind: 'skill', name: 'Go' })
    expect(r.patches[0]).toMatchObject({ kind: 'set_value', before: null, after: ['s-go'] })
  })

  it('add_item refuses a name list that is not a list, or longer than 40', () => {
    const c = ctx()
    expect(err(c, { op: 'add_item', section: 'positions', fields: { name: 'Chair', roles: 'Architect' } })).toMatch(/roles must be a list of names \(max 40\)/)
    const many = Array.from({ length: 41 }, (_, i) => `Role ${i}`)
    expect(err(c, { op: 'add_item', section: 'positions', fields: { name: 'Chair', roles: many } })).toMatch(/max 40/)
    expect(ok(c, { op: 'add_item', section: 'positions', fields: { name: 'Chair', roles: many.slice(0, 40) } }).cls).toBe('add')
  })
})
