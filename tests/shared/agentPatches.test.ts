/**
 * The one patch applier for agent changes (server and browser alike), patch
 * kind by patch kind.
 *
 * Every patch is compare-and-swap, and the refusals are the point: a patch
 * whose item is gone, whose before-value no longer holds, or which is already
 * in place must come back STALE and change nothing — otherwise a proposal
 * written against older text overwrites the person's newer edit, or a retried
 * accept adds the same thing twice. The mutation run found most of these
 * refusals deletable with every suite still green; this suite asserts them.
 */
import { describe, it, expect } from 'vitest'
import {
  applyPatches, applyEntries, invertPatch, invertEntry, createdIds, touchedId, stableJson, sameValue,
  textOrEmpty, valueOrNull, type Patch,
} from '../../shared/agentPatches'

type Rec = Record<string, unknown>

function store(): Rec {
  return {
    projects: [
      {
        id: 'p1', sort_order: 3, starred: false, start: { year: 2020, month: 1 }, end: null, team_size: 4,
        long_description: { en: 'Old' }, highlights: [{ en: 'One' }, { en: 'Two' }, { en: 'One' }],
        skills: [{ id: 'l1', skill_id: 's1', name: { en: 'Go' }, sort_order: 0 }], roles: [], industries: [],
      },
      { id: 'p2', sort_order: -2, starred: true, skills: [], roles: [{ id: 'lr', role_id: 'r1' }], industries: [{ id: 'li', industry_id: 'i1' }] },
    ],
    skills: [{ id: 's1' }, { id: 's2' }],
    roles: [{ id: 'r1' }],
    industries: [{ id: 'i1' }],
    courses: [{ id: 'c1', skill_ids: [] }],
    certifications: [],
    work_experiences: [{ id: 'w1', role_ids: [] }],
    positions: [],
    views: [{ id: 'v1', name: 'Base', updated_at: 'then', page_limit: null }],
  }
}

const project = (d: Rec, id = 'p1') => (d.projects as Rec[]).find((p) => p.id === id)!

/** Apply one patch; returns the new data, or null when it came back stale. */
function one(d: Rec, p: Patch): Rec | null {
  const r = applyPatches(d, [p])
  if (r.applied.length) {
    expect(r.stale).toEqual([])
    return r.data
  }
  expect(r.stale).toEqual([0])
  // A stale patch changes nothing, not even a copy of a section.
  expect(stableJson(r.data)).toBe(stableJson(d))
  return null
}

describe('stableJson / sameValue', () => {
  it('ignores key order, at every depth', () => {
    expect(stableJson({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: null } })).toBe('{"a":{"c":null,"d":[1,{"x":1,"y":2}]},"b":1}')
    expect(sameValue({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true)
  })

  it('keeps array order, and tells values apart', () => {
    expect(sameValue([1, 2], [2, 1])).toBe(false)
    expect(sameValue({ a: 1 }, { a: '1' })).toBe(false)
    expect(sameValue({ a: [] }, { a: {} })).toBe(false)
    expect(sameValue(undefined, null)).toBe(true)
  })
})

describe('textOrEmpty / valueOrNull', () => {
  it('reads a slot with no words as empty', () => {
    for (const blank of ['', '  ', '<p></p>', '<p><br></p>', '&nbsp;', '&#160;', '<p>&#xA0;</p>']) expect(textOrEmpty(blank), blank).toBe('')
    expect(textOrEmpty('<p>x</p>')).toBe('<p>x</p>')
  })

  it('reads absent, null, blank text and an empty list as nothing', () => {
    for (const v of [undefined, null, '', '   ', []]) expect(valueOrNull(v)).toBeNull()
    for (const v of [' x ', 0, false, ['a'], {}]) expect(valueOrNull(v)).toEqual(v)
  })
})

describe('set_text', () => {
  const p = (over: Partial<Extract<Patch, { kind: 'set_text' }>> = {}): Patch =>
    ({ kind: 'set_text', section: 'projects', itemId: 'p1', field: 'long_description', locale: 'en', before: 'Old', after: 'New', ...over })

  it('replaces the slot when it still holds the before-text', () => {
    const d = one(store(), p())!
    expect(project(d).long_description).toEqual({ en: 'New' })
  })

  it('fills an empty or blank slot, and a missing field', () => {
    expect(project(one(store(), p({ locale: 'no', before: '' }))!).long_description).toEqual({ en: 'Old', no: 'New' })
    const s = store()
    project(s).long_description = { en: 'Old', no: '<p></p>' }
    expect((project(one(s, p({ locale: 'no', before: '' }))!).long_description as Rec).no).toBe('New')
    expect(project(one(store(), p({ field: 'description', before: '' }))!).description).toEqual({ en: 'New' })
  })

  it('removes the slot when writing empty, so a revert restores the shape it found', () => {
    expect(project(one(store(), p({ after: '' }))!).long_description).toEqual({})
  })

  it('is stale when the text changed, the item is gone, or the section is not a list', () => {
    expect(one(store(), p({ before: 'Older' }))).toBeNull()
    expect(one(store(), p({ itemId: 'ghost' }))).toBeNull()
    expect(one({ ...store(), projects: 'x' }, p())).toBeNull()
    expect(one(store(), p({ section: 'nowhere' }))).toBeNull()
  })

  it('writes one entry of a list field, and refuses an index outside it', () => {
    const d = one(store(), p({ field: 'highlights', index: 1, before: 'Two', after: 'Deux' }))!
    expect(project(d).highlights).toEqual([{ en: 'One' }, { en: 'Deux' }, { en: 'One' }])
    expect(one(store(), p({ field: 'highlights', index: 3, before: '' }))).toBeNull()
    expect(one(store(), p({ field: 'highlights', index: -1, before: '' }))).toBeNull()
    expect(one(store(), p({ field: 'highlights', index: 0, before: 'Two' }))).toBeNull()
  })

  it('leaves the input untouched', () => {
    const s = store()
    const before = stableJson(s)
    applyPatches(s, [p()])
    expect(stableJson(s)).toBe(before)
  })
})

describe('add_list_entry / remove_list_entry', () => {
  const add = (value: Rec): Patch => ({ kind: 'add_list_entry', section: 'projects', itemId: 'p1', field: 'highlights', value: value as Record<string, string> })
  const remove = (value: Rec): Patch => ({ kind: 'remove_list_entry', section: 'projects', itemId: 'p1', field: 'highlights', value: value as Record<string, string> })

  it('appends a new entry; one already there is stale, not a duplicate', () => {
    expect(project(one(store(), add({ en: 'Three' }))!).highlights).toEqual([{ en: 'One' }, { en: 'Two' }, { en: 'One' }, { en: 'Three' }])
    expect(one(store(), add({ en: 'Two' }))).toBeNull()
  })

  it('starts a list on an item that has none', () => {
    expect(project(one(store(), { ...add({ en: 'x' }), itemId: 'p2' } as Patch)!, 'p2').highlights).toEqual([{ en: 'x' }])
  })

  it('removes the LAST matching entry, and is stale when there is none', () => {
    expect(project(one(store(), remove({ en: 'One' }))!).highlights).toEqual([{ en: 'One' }, { en: 'Two' }])
    expect(one(store(), remove({ en: 'Nope' }))).toBeNull()
  })

  it('removes the entry the op named when two say the same, falling back to the last match', () => {
    const at = (i: number): Patch => ({ ...remove({ en: 'One' }), at: i } as Patch)
    expect(project(one(store(), at(0))!).highlights).toEqual([{ en: 'Two' }, { en: 'One' }])
    expect(project(one(store(), at(2))!).highlights).toEqual([{ en: 'One' }, { en: 'Two' }])
    // The list moved since: index 1 now holds something else, so the last match goes.
    expect(project(one(store(), at(1))!).highlights).toEqual([{ en: 'One' }, { en: 'Two' }])
    expect(project(one(store(), at(9))!).highlights).toEqual([{ en: 'One' }, { en: 'Two' }])
    expect(project(one(store(), at(-1))!).highlights).toEqual([{ en: 'One' }, { en: 'Two' }])
  })

  it('puts back one of several identical entries, once, in the place it was taken from', () => {
    // The store holds 'One' twice. Removing the first and undoing that came
    // back stale: the other 'One' made it look already there.
    const removal: Patch = { ...remove({ en: 'One' }), at: 0, others: 1 } as Patch
    const removed = one(store(), removal)!
    expect(project(removed).highlights).toEqual([{ en: 'Two' }, { en: 'One' }])
    const restored = one(removed, invertPatch(removal))!
    expect(project(restored).highlights).toEqual([{ en: 'One' }, { en: 'Two' }, { en: 'One' }])
    // Already back: undoing it a second time adds no third.
    expect(one(restored, invertPatch(removal))).toBeNull()
    // And not while the other one has gone too: that is no longer the list it was taken from.
    expect(one(one(removed, remove({ en: 'One' }))!, invertPatch(removal))).toBeNull()
  })

  it('is stale for an item that is gone', () => {
    expect(one(store(), { ...add({ en: 'x' }), itemId: 'ghost' } as Patch)).toBeNull()
    expect(one(store(), { ...remove({ en: 'One' }), itemId: 'ghost' } as Patch)).toBeNull()
  })
})

describe('insert_item / remove_item', () => {
  it('adds at the top of the custom order, below every existing sort_order', () => {
    const d = one(store(), { kind: 'insert_item', section: 'projects', item: { id: 'p3', sort_order: 99 } })!
    expect(project(d, 'p3').sort_order).toBe(-3)
    const fresh = one(store(), { kind: 'insert_item', section: 'courses', item: { id: 'c2', sort_order: 5 } })!
    expect((fresh.courses as Rec[])[1].sort_order).toBe(-1)
  })

  it('keeps its order when asked (a revert), and leaves an item without one alone', () => {
    expect(project(one(store(), { kind: 'insert_item', section: 'projects', item: { id: 'p3', sort_order: 99 }, keepOrder: true })!, 'p3').sort_order).toBe(99)
    expect('sort_order' in project(one(store(), { kind: 'insert_item', section: 'projects', item: { id: 'p3' } })!, 'p3')).toBe(false)
  })

  it('creates the section when it is missing, and is stale for an id already there', () => {
    expect(one({}, { kind: 'insert_item', section: 'courses', item: { id: 'c9' } })!.courses).toEqual([{ id: 'c9' }])
    expect(one(store(), { kind: 'insert_item', section: 'projects', item: { id: 'p1' } })).toBeNull()
  })

  it('removes only the item exactly as the patch saw it', () => {
    const s = store()
    const before = { ...project(s) }
    expect((one(s, { kind: 'remove_item', section: 'projects', itemId: 'p1', before })!.projects as Rec[]).map((p) => p.id)).toEqual(['p2'])
    expect(one(s, { kind: 'remove_item', section: 'projects', itemId: 'p1', before: { ...before, team_size: 5 } })).toBeNull()
    expect(one(s, { kind: 'remove_item', section: 'projects', itemId: 'ghost', before })).toBeNull()
  })

  it('a loose removal (undoing an insert) ignores only sort_order', () => {
    const s = store()
    const before = { ...project(s), sort_order: 42 }
    expect(one(s, { kind: 'remove_item', section: 'projects', itemId: 'p1', before })).toBeNull()
    expect(one(s, { kind: 'remove_item', section: 'projects', itemId: 'p1', before, loose: true })).not.toBeNull()
    expect(one(s, { kind: 'remove_item', section: 'projects', itemId: 'p1', before: { ...before, team_size: 9 }, loose: true })).toBeNull()
  })
})

describe('undoing the insert of a registry entry', () => {
  // One agent call links a new role to two positions; the person reverts the
  // first link only. The role must stay while the second still points at it.
  const undo = (section: string, id: string): Patch => ({ kind: 'remove_item', section, itemId: id, before: { id }, loose: true })

  it('keeps the entry while anything still links to it, and reports the undo as done', () => {
    for (const [section, id] of [['skills', 's1'], ['roles', 'r1'], ['industries', 'i1']] as const) {
      const r = applyPatches(store(), [undo(section, id)])
      expect(r.applied, section).toEqual([0])
      expect((r.data[section] as Rec[]).map((e) => e.id), section).toContain(id)
    }
    const s = store()
    ;(s.work_experiences as Rec[])[0].role_ids = ['r2']
    ;(s.roles as Rec[]).push({ id: 'r2' })
    expect((applyPatches(s, [undo('roles', 'r2')]).data.roles as Rec[]).map((e) => e.id)).toEqual(['r1', 'r2'])
  })

  it('undoes a whole entry cleanly whichever order it wrote the link and the entry in', () => {
    const insert: Patch = { kind: 'insert_item', section: 'roles', item: { id: 'r9' }, keepOrder: true }
    const use: Patch = { kind: 'set_value', section: 'work_experiences', itemId: 'w1', field: 'role_ids', before: [], after: ['r9'] }
    for (const entry of [[insert, use], [use, insert]]) {
      const applied = applyPatches(store(), entry)
      expect(applied.stale).toEqual([])
      const undone = applyPatches(applied.data, invertEntry(entry))
      expect(undone.stale).toEqual([])
      expect(stableJson(undone.data)).toBe(stableJson(store()))
    }
  })

  it('removes it once nothing does', () => {
    expect((one(store(), undo('skills', 's2'))!.skills as Rec[]).map((e) => e.id)).toEqual(['s1'])
  })

  it('still removes an item of any other section, whatever shares its id', () => {
    const s = store()
    ;(s.courses as Rec[])[0] = { id: 's1', skill_ids: [] }
    expect(one(s, { kind: 'remove_item', section: 'courses', itemId: 's1', before: { id: 's1', skill_ids: [] }, loose: true })!.courses).toEqual([])
  })

  it('a strict removal (a person-approved delete) is not held back by a reference', () => {
    expect((one(store(), { kind: 'remove_item', section: 'skills', itemId: 's1', before: { id: 's1' } })!.skills as Rec[]).map((e) => e.id)).toEqual(['s2'])
  })
})

describe('add_link / remove_link', () => {
  const link = (over: Rec = {}) => ({ id: 'l2', skill_id: 's2', name: { en: 'Rust' }, ...over })
  const add = (over: Partial<Extract<Patch, { kind: 'add_link' }>> = {}): Patch =>
    ({ kind: 'add_link', section: 'projects', itemId: 'p1', field: 'skills', link: link(), ...over })

  it('appends the link at the end of the list order', () => {
    const skills = project(one(store(), add())!).skills as Rec[]
    expect(skills.map((l) => [l.id, l.sort_order])).toEqual([['l1', 0], ['l2', 1]])
  })

  it('creates the registry entry the link needs, once', () => {
    const d = one(store(), add({ link: link({ skill_id: 's9' }), registry: { section: 'skills', entry: { id: 's9' } } }))!
    expect((d.skills as Rec[]).map((s) => s.id)).toEqual(['s1', 's2', 's9'])
    const again = one(store(), add({ registry: { section: 'skills', entry: { id: 's2' } } }))!
    expect((again.skills as Rec[]).map((s) => s.id)).toEqual(['s1', 's2'])
  })

  it('is stale for a link already there, or an item that is gone', () => {
    expect(one(store(), add({ link: link({ id: 'l1' }) }))).toBeNull()
    expect(one(store(), add({ itemId: 'ghost' }))).toBeNull()
  })

  it('removes a link, and is stale when it is not there', () => {
    const d = one(store(), { kind: 'remove_link', section: 'projects', itemId: 'p1', field: 'skills', link: { id: 'l1' } })!
    expect(project(d).skills).toEqual([])
    expect((d.skills as Rec[]).map((s) => s.id)).toEqual(['s1', 's2'])
    expect(one(store(), { kind: 'remove_link', section: 'projects', itemId: 'p1', field: 'skills', link: { id: 'nope' } })).toBeNull()
    expect(one(store(), { kind: 'remove_link', section: 'projects', itemId: 'ghost', field: 'skills', link: { id: 'l1' } })).toBeNull()
  })

  it('a removal that created a registry entry takes it away again — unless something else still uses it', () => {
    const rm = (s: Rec, section: string, field: string, linkId: string, regId: string) => one(s, {
      kind: 'remove_link', section: 'projects', itemId: field === 'skills' ? 'p1' : 'p2', field, link: { id: linkId },
      registry: { section, entry: { id: regId } },
    })!
    // Nothing else references s1: it goes.
    expect((rm(store(), 'skills', 'skills', 'l1', 's1').skills as Rec[]).map((s) => s.id)).toEqual(['s2'])
    // Another project's link still does.
    const s = store()
    project(s, 'p2').skills = [{ id: 'lx', skill_id: 's1' }]
    expect((rm(s, 'skills', 'skills', 'l1', 's1').skills as Rec[]).map((x) => x.id)).toEqual(['s1', 's2'])
    // A course's or a certification's skill list does.
    const c = store();
    (c.courses as Rec[])[0].skill_ids = ['s1']
    expect((rm(c, 'skills', 'skills', 'l1', 's1').skills as Rec[]).map((x) => x.id)).toEqual(['s1', 's2'])
    const cert = { ...store(), certifications: [{ id: 'z', skill_ids: ['s1'] }] }
    expect((rm(cert, 'skills', 'skills', 'l1', 's1').skills as Rec[]).map((x) => x.id)).toEqual(['s1', 's2'])
    // Roles: a work experience or a position may hold the role.
    expect(rm(store(), 'roles', 'roles', 'lr', 'r1').roles).toEqual([])
    const w = store();
    (w.work_experiences as Rec[])[0].role_ids = ['r1']
    expect(rm(w, 'roles', 'roles', 'lr', 'r1').roles).toEqual([{ id: 'r1' }])
    const pos = { ...store(), positions: [{ id: 'x', role_ids: ['r1'] }] }
    expect(rm(pos, 'roles', 'roles', 'lr', 'r1').roles).toEqual([{ id: 'r1' }])
    // Industries are referenced from project links only.
    expect(rm(store(), 'industries', 'industries', 'li', 'i1').industries).toEqual([])
    const i = store()
    project(i).industries = [{ id: 'ly', industry_id: 'i1' }]
    expect(rm(i, 'industries', 'industries', 'li', 'i1').industries).toEqual([{ id: 'i1' }])
  })

  it('only looks at the matching link kind when deciding a registry entry is still used', () => {
    // A role id that happens to equal a skill id is not a reference to the skill.
    const s = store();
    (s.work_experiences as Rec[])[0].role_ids = ['s1']
    expect(one(s, {
      kind: 'remove_link', section: 'projects', itemId: 'p1', field: 'skills', link: { id: 'l1' },
      registry: { section: 'skills', entry: { id: 's1' } },
    })!.skills).toEqual([{ id: 's2' }])
  })
})

describe('set_starred / set_dates / set_value', () => {
  it('stars only from the state the patch saw', () => {
    expect(project(one(store(), { kind: 'set_starred', section: 'projects', itemId: 'p1', before: false, after: true })!).starred).toBe(true)
    expect(one(store(), { kind: 'set_starred', section: 'projects', itemId: 'p1', before: true, after: false })).toBeNull()
    expect(one(store(), { kind: 'set_starred', section: 'projects', itemId: 'ghost', before: false, after: true })).toBeNull()
  })

  it('reads a missing star as unstarred', () => {
    expect(one(store(), { kind: 'set_starred', section: 'courses', itemId: 'c1', before: false, after: true })).not.toBeNull()
  })

  it('changes dates only when every before-date still holds', () => {
    const d = one(store(), { kind: 'set_dates', section: 'projects', itemId: 'p1', before: { end: null }, after: { end: { year: 2021, month: null } } })!
    expect(project(d)).toMatchObject({ start: { year: 2020, month: 1 }, end: { year: 2021, month: null } })
    expect(one(store(), { kind: 'set_dates', section: 'projects', itemId: 'p1', before: { start: null }, after: { start: null } })).toBeNull()
    // A date the item does not have reads as null.
    expect(one(store(), { kind: 'set_dates', section: 'projects', itemId: 'p2', before: { start: null }, after: { start: { year: 2000, month: null } } })).not.toBeNull()
    expect(one(store(), { kind: 'set_dates', section: 'projects', itemId: 'ghost', before: {}, after: {} })).toBeNull()
  })

  it('sets a plain value from what it was, an empty one matching any form of empty', () => {
    expect(project(one(store(), { kind: 'set_value', section: 'projects', itemId: 'p1', field: 'team_size', before: 4, after: 5 })!).team_size).toBe(5)
    expect(one(store(), { kind: 'set_value', section: 'projects', itemId: 'p1', field: 'team_size', before: 3, after: 5 })).toBeNull()
    expect(one(store(), { kind: 'set_value', section: 'projects', itemId: 'p1', field: 'external_url', before: '', after: 'https://x/' })).not.toBeNull()
    expect(one(store(), { kind: 'set_value', section: 'projects', itemId: 'p1', field: 'external_url', before: [], after: 'https://x/' })).not.toBeNull()
    expect(one(store(), { kind: 'set_value', section: 'projects', itemId: 'ghost', field: 'team_size', before: 4, after: 5 })).toBeNull()
  })
})

describe('views', () => {
  const view = () => (store().views as Rec[])[0]

  it('inserts a view once', () => {
    expect((one(store(), { kind: 'insert_view', view: { id: 'v2' } })!.views as Rec[]).map((v) => v.id)).toEqual(['v1', 'v2'])
    expect(one(store(), { kind: 'insert_view', view: { id: 'v1' } })).toBeNull()
    expect(one({}, { kind: 'insert_view', view: { id: 'v2' } })!.views).toEqual([{ id: 'v2' }])
  })

  it('removes a view only as the patch saw it, its updated_at aside', () => {
    expect(one(store(), { kind: 'remove_view', viewId: 'v1', before: { ...view(), updated_at: 'later' } })!.views).toEqual([])
    expect(one(store(), { kind: 'remove_view', viewId: 'v1', before: { ...view(), name: 'Renamed' } })).toBeNull()
    expect(one(store(), { kind: 'remove_view', viewId: 'nope', before: view() })).toBeNull()
  })

  it('updates the fields it names from what they were, and stamps updated_at', () => {
    const d = one(store(), { kind: 'update_view', viewId: 'v1', before: { name: 'Base', purpose: null }, after: { name: 'New', purpose: 'Bids' } })!
    const v = (d.views as Rec[])[0]
    expect(v).toMatchObject({ name: 'New', purpose: 'Bids', page_limit: null })
    expect(v.updated_at).not.toBe('then')
    expect(one(store(), { kind: 'update_view', viewId: 'v1', before: { name: 'Other' }, after: { name: 'New' } })).toBeNull()
    expect(one(store(), { kind: 'update_view', viewId: 'nope', before: {}, after: {} })).toBeNull()
  })
})

describe('applyPatches / applyEntries', () => {
  const good: Patch = { kind: 'set_starred', section: 'projects', itemId: 'p1', before: false, after: true }
  const bad: Patch = { kind: 'set_starred', section: 'projects', itemId: 'ghost', before: false, after: true }
  const other: Patch = { kind: 'set_value', section: 'projects', itemId: 'p1', field: 'team_size', before: 4, after: 7 }

  it('applies what still fits and reports the rest by index', () => {
    const r = applyPatches(store(), [bad, good, bad, other])
    expect(r.applied).toEqual([1, 3])
    expect(r.stale).toEqual([0, 2])
    expect(project(r.data)).toMatchObject({ starred: true, team_size: 7 })
  })

  it('later patches see earlier ones', () => {
    const r = applyPatches(store(), [other, { ...other, before: 7, after: 8 }])
    expect(r.applied).toEqual([0, 1])
    expect(project(r.data).team_size).toBe(8)
  })

  it('applies an entry whole or not at all', () => {
    const r = applyEntries(store(), [[good], [other, bad], [other]])
    expect(r.applied).toEqual([0, 2])
    expect(r.stale).toEqual([1])
    // The half-applicable entry left no trace: team_size went 4 → 7 once, by entry 2.
    expect(project(r.data)).toMatchObject({ starred: true, team_size: 7 })
  })
})

describe('inverting', () => {
  it('every patch applied then inverted gives back what it found', () => {
    const s = store()
    const patches: Patch[] = [
      { kind: 'set_text', section: 'projects', itemId: 'p1', field: 'long_description', locale: 'no', before: '', after: 'Ny' },
      { kind: 'add_list_entry', section: 'projects', itemId: 'p1', field: 'highlights', value: { en: 'Three' } },
      { kind: 'insert_item', section: 'courses', item: { id: 'c2', sort_order: 0 } },
      { kind: 'add_link', section: 'projects', itemId: 'p1', field: 'skills', link: { id: 'l9', skill_id: 's9' }, registry: { section: 'skills', entry: { id: 's9' } } },
      { kind: 'set_starred', section: 'projects', itemId: 'p1', before: false, after: true },
      { kind: 'set_dates', section: 'projects', itemId: 'p1', before: { end: null }, after: { end: { year: 2022, month: 2 } } },
      { kind: 'set_value', section: 'projects', itemId: 'p1', field: 'team_size', before: 4, after: 6 },
      { kind: 'insert_view', view: { id: 'v2', name: 'x' } },
    ]
    for (const p of patches) {
      const applied = applyPatches(s, [p])
      expect(applied.applied, p.kind).toEqual([0])
      const undone = applyPatches(applied.data, [invertPatch(p)])
      expect(undone.applied, `${p.kind} inverted`).toEqual([0])
      expect(stableJson(undone.data), p.kind).toBe(stableJson(s))
    }
  })

  it('maps each kind onto its opposite', () => {
    const item = { id: 'c2' }
    expect(invertPatch({ kind: 'insert_item', section: 'courses', item })).toEqual({ kind: 'remove_item', section: 'courses', itemId: 'c2', before: item, loose: true })
    expect(invertPatch({ kind: 'remove_item', section: 'courses', itemId: 'c2', before: item })).toEqual({ kind: 'insert_item', section: 'courses', item, keepOrder: true })
    expect(invertPatch({ kind: 'remove_list_entry', section: 'p', itemId: 'i', field: 'f', value: {} }).kind).toBe('add_list_entry')
    expect(invertPatch({ kind: 'remove_link', section: 'p', itemId: 'i', field: 'f', link: {} }).kind).toBe('add_link')
    expect(invertPatch({ kind: 'remove_view', viewId: 'v', before: { id: 'v' } })).toEqual({ kind: 'insert_view', view: { id: 'v' } })
    expect(invertPatch({ kind: 'update_view', viewId: 'v', before: { a: 1 }, after: { a: 2 } })).toEqual({ kind: 'update_view', viewId: 'v', before: { a: 2 }, after: { a: 1 } })
  })

  it('inverts an entry in reverse order', () => {
    const a: Patch = { kind: 'set_value', section: 's', itemId: 'i', field: 'f', before: 1, after: 2 }
    const b: Patch = { kind: 'set_value', section: 's', itemId: 'i', field: 'f', before: 2, after: 3 }
    expect(invertEntry([a, b])).toEqual([invertPatch(b), invertPatch(a)])
  })
})

describe('createdIds / touchedId', () => {
  it('names what a patch creates and what it touches', () => {
    expect(createdIds({ kind: 'insert_item', section: 'courses', item: { id: 'c2' } })).toEqual(['c2'])
    expect(createdIds({ kind: 'insert_view', view: { id: 'v2' } })).toEqual(['v2'])
    expect(createdIds({ kind: 'set_starred', section: 'p', itemId: 'i', before: false, after: true })).toEqual([])
    expect(touchedId({ kind: 'insert_item', section: 'courses', item: { id: 'c2' } })).toBe('c2')
    expect(touchedId({ kind: 'insert_view', view: { id: 'v2' } })).toBe('v2')
    expect(touchedId({ kind: 'remove_view', viewId: 'v1', before: {} })).toBe('v1')
    expect(touchedId({ kind: 'update_view', viewId: 'v1', before: {}, after: {} })).toBe('v1')
    expect(touchedId({ kind: 'set_value', section: 'p', itemId: 'i', field: 'f', before: 1, after: 2 })).toBe('i')
  })
})

describe('the header, one object rather than a list', () => {
  const title = (over: Partial<Extract<Patch, { kind: 'set_text' }>> = {}): Patch =>
    ({ kind: 'set_text', section: 'resume', itemId: 'h', field: 'title', locale: 'en', before: 'Dev', after: 'Architect', ...over })

  it('is changed in place and stays an object', () => {
    expect(one({ resume: { id: 'h', title: { en: 'Dev' } } }, title())!.resume).toEqual({ id: 'h', title: { en: 'Architect' } })
  })

  it('a resume with no header makes the change stale instead of failing the whole call', () => {
    expect(one({ resume: null }, title())).toBeNull()
  })
})

describe('damaged or unusual shapes', () => {
  it('fills a text field stored as null', () => {
    const s = store()
    project(s).long_description = null
    const p: Patch = { kind: 'set_text', section: 'projects', itemId: 'p1', field: 'long_description', locale: 'en', before: '', after: 'New' }
    expect(project(one(s, p)!).long_description).toEqual({ en: 'New' })
  })

  it('looks past an empty link when asking whether a registry entry is still used', () => {
    const s = store()
    project(s, 'p2').skills = [null, { id: 'lx', skill_id: 's2' }]
    const undo: Patch = { kind: 'remove_item', section: 'skills', itemId: 's2', before: { id: 's2' }, loose: true }
    expect((applyPatches(s, [undo]).data.skills as Rec[]).map((e) => e.id)).toEqual(['s1', 's2'])
  })

  it('does not take a role id for a use of the industry that shares it', () => {
    const s = store()
    ;(s.work_experiences as Rec[])[0].role_ids = ['i1']
    expect(one(s, {
      kind: 'remove_link', section: 'projects', itemId: 'p2', field: 'industries', link: { id: 'li' },
      registry: { section: 'industries', entry: { id: 'i1' } },
    })!.industries).toEqual([])
  })
})
