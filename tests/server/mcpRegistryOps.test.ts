/**
 * Registry ops over MCP: removing and merging skill/role/industry entries.
 *
 * Both are replacements by construction — a person accepts every one in the
 * inbox — and both resolve into ordinary compare-and-swap patches, so this
 * suite pins the three things that would fail silently: the class, that no
 * reference is left pointing at a deleted id, and that apply / revert / stale
 * work through the one shared applier.
 */

import { describe, it, expect } from 'vitest'
import { resolveOp, type OpContext } from '../../server/mcp/ops'
import { applyEntries, invertEntry } from '../../shared/agentPatches'
import { entryPreview, isRemoval } from '../../src/lib/agents/agentInbox'
import type { ChangesetEntry } from '../../src/lib/agents/agentApi'
import {
  emptyStore, makeProject, makeSkill, makeRole, makeIndustry, makeCourse, makeWork, makePosition,
  makeProjectSkill, makeProjectRole, makeProjectIndustry,
} from '../fixtures'

type Rec = Record<string, unknown>

function ctx(): OpContext {
  const s = emptyStore() as unknown as Rec
  s.skills = [
    makeSkill({ id: 's-js', name: { en: 'JS' } }),
    makeSkill({ id: 's-javascript', name: { en: 'JavaScript', no: 'JavaScript' } }),
    makeSkill({ id: 's-unused', name: { en: 'Fortran' } }),
  ]
  s.roles = [makeRole({ id: 'r-dev', name: { en: 'Dev' } }), makeRole({ id: 'r-developer', name: { en: 'Developer' } })]
  s.industries = [makeIndustry({ id: 'i-fin', name: { en: 'Finance' } }), makeIndustry({ id: 'i-bank', name: { en: 'Banking' } })]
  s.projects = [
    makeProject({
      id: 'p1',
      skills: [makeProjectSkill({ id: 'l1', skill_id: 's-js', name: { en: 'JS' } }), makeProjectSkill({ id: 'l2', skill_id: 's-javascript', name: { en: 'JavaScript' } })],
      roles: [makeProjectRole({ id: 'l3', role_id: 'r-dev', name: { en: 'Dev' } })],
      industries: [makeProjectIndustry({ id: 'l4', industry_id: 'i-bank', name: { en: 'Banking' } })],
    }),
    makeProject({ id: 'p2', skills: [makeProjectSkill({ id: 'l5', skill_id: 's-js', name: { en: 'JS' } })] }),
  ]
  s.courses = [makeCourse({ id: 'c1', skill_ids: ['s-js', 's-javascript'] })]
  s.work_experiences = [makeWork({ id: 'w1', role_ids: ['r-dev'] })]
  s.positions = [makePosition({ id: 'pos1', role_ids: ['r-dev', 'r-developer'] })]
  return { data: s, locales: ['en', 'no'], primary: 'en', writableLocales: null, ownUnreviewed: new Map() }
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

const WHY = 'Same skill spelled two ways'

function entry(r: ReturnType<typeof ok>): ChangesetEntry {
  return { op: r.op, label: r.label, why: r.why, cls: r.cls, patches: r.patches, state: 'pending' }
}

describe('merge_registry_entries', () => {
  it('is a replacement, even from a token that created the entry', () => {
    const base = ctx()
    const c = { ...base, ownUnreviewed: new Map((base.data.skills as Rec[]).filter((s) => s.id === 's-js').map((s) => [String(s.id), s])) }
    expect(ok(c, { op: 'merge_registry_entries', kind: 'skill', from_id: 's-js', into_id: 's-javascript', why: WHY }).cls).toBe('replace')
  })

  it('moves every skill reference to the target and leaves none on the source', () => {
    const c = ctx()
    const r = ok(c, { op: 'merge_registry_entries', kind: 'skill', from_id: 's-js', into_id: 's-javascript', why: WHY })
    expect(r.label).toBe('Merge skill: JS → JavaScript (used by 3 items)')
    const out = applyEntries(c.data, [r.patches])
    expect(out.stale).toEqual([])
    const d = out.data as Rec
    expect((d.skills as Rec[]).map((s) => s.id)).toEqual(['s-javascript', 's-unused'])
    const [p1, p2] = d.projects as Rec[]
    // p1 listed both: one link survives, not two.
    expect((p1.skills as Rec[]).map((l) => l.skill_id)).toEqual(['s-javascript'])
    expect((p2.skills as Rec[])[0]).toMatchObject({ skill_id: 's-javascript', name: { en: 'JavaScript', no: 'JavaScript' } })
    expect((d.courses as Rec[])[0].skill_ids).toEqual(['s-javascript'])
    expect(JSON.stringify(d)).not.toContain('"s-js"')
  })

  it('rewrites role links on projects, employments and other roles', () => {
    const c = ctx()
    const r = ok(c, { op: 'merge_registry_entries', kind: 'role', from_id: 'r-dev', into_id: 'r-developer', why: WHY })
    const d = applyEntries(c.data, [r.patches]).data as Rec
    expect(((d.projects as Rec[])[0].roles as Rec[])[0]).toMatchObject({ role_id: 'r-developer', name: { en: 'Developer' } })
    expect((d.work_experiences as Rec[])[0].role_ids).toEqual(['r-developer'])
    expect((d.positions as Rec[])[0].role_ids).toEqual(['r-developer'])
    expect(JSON.stringify(d)).not.toContain('"r-dev"')
  })

  it('reverts to exactly what it found', () => {
    const c = ctx()
    const r = ok(c, { op: 'merge_registry_entries', kind: 'industry', from_id: 'i-bank', into_id: 'i-fin', why: WHY })
    const merged = applyEntries(c.data, [r.patches]).data
    const back = applyEntries(merged, [invertEntry(r.patches)])
    expect(back.stale).toEqual([])
    const d = back.data as Rec
    expect(d.projects).toEqual(c.data.projects)
    expect((d.industries as Rec[]).map((i) => i.id).sort()).toEqual(['i-bank', 'i-fin'])
  })

  it('goes stale, as a unit, when a person edited a referencing item since', () => {
    const c = ctx()
    const r = ok(c, { op: 'merge_registry_entries', kind: 'skill', from_id: 's-js', into_id: 's-javascript', why: WHY })
    const edited = { ...c.data, projects: (c.data.projects as Rec[]).map((p) => (p.id === 'p2' ? { ...p, skills: [] } : p)) }
    const out = applyEntries(edited, [r.patches])
    expect(out.stale).toEqual([0])
    expect((out.data.skills as Rec[]).map((s) => s.id)).toContain('s-js')
  })

  it('refuses what it cannot do', () => {
    const c = ctx()
    expect(err(c, { op: 'merge_registry_entries', kind: 'tool', from_id: 's-js', into_id: 's-javascript', why: WHY })).toMatch(/kind must be/)
    expect(err(c, { op: 'merge_registry_entries', kind: 'skill', from_id: 'ghost', into_id: 's-javascript', why: WHY })).toMatch(/from_id/)
    expect(err(c, { op: 'merge_registry_entries', kind: 'skill', from_id: 's-js', into_id: 'r-dev', why: WHY })).toMatch(/into_id/)
    expect(err(c, { op: 'merge_registry_entries', kind: 'skill', from_id: 's-js', into_id: 's-js', why: WHY })).toMatch(/same entry/)
    expect(err(c, { op: 'merge_registry_entries', kind: 'skill', from_id: 's-js', into_id: 's-javascript', why: 'dup' })).toMatch(/needs a "why"/)
  })

  it('previews as source → target in the inbox, not as a removal', () => {
    const e = entry(ok(ctx(), { op: 'merge_registry_entries', kind: 'skill', from_id: 's-js', into_id: 's-javascript', why: WHY }))
    expect(entryPreview(e)).toEqual({ before: 'JS', after: 'JavaScript' })
    expect(isRemoval(e)).toBe(false)
  })
})

describe('remove_registry_entry', () => {
  it('is a replacement that needs a reason', () => {
    const c = ctx()
    expect(ok(c, { op: 'remove_registry_entry', kind: 'skill', entry_id: 's-unused', why: 'Never used anywhere' })).toMatchObject({
      cls: 'replace', label: 'Remove skill: Fortran (unused)',
    })
    expect(err(c, { op: 'remove_registry_entry', kind: 'skill', entry_id: 's-unused', why: 'old' })).toMatch(/needs a "why"/)
    expect(err(c, { op: 'remove_registry_entry', kind: 'skill', entry_id: 'r-dev', why: 'Never used anywhere' })).toMatch(/no skill with id/)
  })

  it('takes every reference with it, and reverts them', () => {
    const c = ctx()
    const r = ok(c, { op: 'remove_registry_entry', kind: 'role', entry_id: 'r-dev', why: 'Too vague a title' })
    expect(r.label).toBe('Remove role: Dev (used by 3 items)')
    const d = applyEntries(c.data, [r.patches]).data as Rec
    expect((d.roles as Rec[]).map((x) => x.id)).toEqual(['r-developer'])
    expect((d.projects as Rec[])[0].roles).toEqual([])
    expect((d.work_experiences as Rec[])[0].role_ids).toEqual([])
    expect((d.positions as Rec[])[0].role_ids).toEqual(['r-developer'])
    const back = applyEntries(d, [invertEntry(r.patches)]).data as Rec
    expect(back.projects).toEqual(c.data.projects)
    expect(back.positions).toEqual(c.data.positions)
  })

  it('is drawn as a removal in the inbox', () => {
    const e = entry(ok(ctx(), { op: 'remove_registry_entry', kind: 'industry', entry_id: 'i-fin', why: 'Not an industry I work in' }))
    expect(isRemoval(e)).toBe(true)
    expect(entryPreview(e).before).toBe('Finance')
  })
})
