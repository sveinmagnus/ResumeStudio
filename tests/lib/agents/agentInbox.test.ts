/**
 * @vitest-environment jsdom
 */
/**
 * The inbox's pure logic: accepting proposals, reverting applied changes, and
 * which additions are still unreviewed — including in a view about to export.
 */

import { describe, it, expect } from 'vitest'
import {
  acceptEntries, revertEntries, unreviewedIds, unreviewedInView, attentionCount,
  entryPreview, entryAction, acceptWarning, isRemoval, isUnreviewed, groupPending, groupRefs, localeOrder, entryHeading, decideAcross,
  isPending, entryLocale, refKey, stillWaiting, undoAccepted,
} from '../../../src/lib/agents/agentInbox'
import type { Changeset, ChangesetEntry } from '../../../src/lib/agents/agentApi'
import { emptyStore, makeProject, makeView, makeCourse, makeRole, makeWork, makeKeyCompetency, makeSkill } from '../../fixtures'
import type { Patch } from '../../../shared/agentPatches'
import type { ResumeStore } from '../../../shared/types'

function store(): ResumeStore {
  const s = emptyStore()
  s.projects = [makeProject({ id: 'p1', long_description: { en: '<p>Old</p>' } })]
  s.courses = [makeCourse({ id: 'c1' })]
  return s
}

const entry = (over: Partial<ChangesetEntry>): ChangesetEntry => ({
  op: 'set_text', label: 'l', why: '', cls: 'add', state: 'pending', patches: [], ...over,
})

function cs(entries: ChangesetEntry[], over: Partial<Changeset> = {}): Changeset {
  return {
    id: 'cs1', resume_id: 'r', token_id: 't', token_name: 'Agent', summary: 's', status: 'pending',
    entries, created_at: '2026-01-01T00:00:00Z', resolved_at: null, resolved_by: null, reviewed_at: null, ...over,
  }
}

const fillNo = entry({ patches: [{ kind: 'set_text', section: 'projects', itemId: 'p1', field: 'long_description', locale: 'no', before: '', after: '<p>Ny</p>' }] })
const rewriteEn = entry({ cls: 'replace', patches: [{ kind: 'set_text', section: 'projects', itemId: 'p1', field: 'long_description', locale: 'en', before: '<p>Old</p>', after: '<p>New</p>' }] })
const addCourse = entry({ op: 'add_item', patches: [{ kind: 'insert_item', section: 'courses', item: { id: 'c2', name: { en: 'Rust' }, sort_order: 0, disabled: false, starred: false } }] })

describe('accepting', () => {
  it('applies only the ticked entries and reports indexes against the changeset', () => {
    const r = acceptEntries(store(), cs([fillNo, rewriteEn, addCourse]), [2, 0])
    expect(r.applied).toEqual([0, 2])
    expect(r.stale).toEqual([])
    expect(r.data.projects[0].long_description).toEqual({ en: '<p>Old</p>', no: '<p>Ny</p>' })
    expect(r.data.courses.map((c) => c.id)).toEqual(['c1', 'c2'])
  })

  it('skips — never forces — an entry whose text the person changed since', () => {
    const s = store()
    s.projects[0].long_description = { en: '<p>Edited by me</p>' }
    const r = acceptEntries(s, cs([rewriteEn, fillNo]), [0, 1])
    expect(r.stale).toEqual([0])
    expect(r.applied).toEqual([1])
    expect(r.data.projects[0].long_description.en).toBe('<p>Edited by me</p>')
  })

  it('accepting twice adds nothing the second time', () => {
    const once = acceptEntries(store(), cs([addCourse]), [0])
    const twice = acceptEntries(once.data, cs([addCourse]), [0])
    expect(twice.stale).toEqual([0])
    expect(twice.data.courses).toHaveLength(2)
  })
})

describe('reverting', () => {
  it('undoes applied entries newest-first and leaves edited ones alone', () => {
    const applied = cs([{ ...fillNo, state: 'applied' }, { ...addCourse, state: 'applied' }, { ...rewriteEn, state: 'rejected' }], { status: 'applied' })
    const after = acceptEntries(store(), cs([fillNo, addCourse]), [0, 1]).data
    after.projects[0].long_description = { ...after.projects[0].long_description, no: '<p>Fixed by me</p>' }
    const r = revertEntries(after, applied)
    expect(r.reverted).toEqual([1])
    expect(r.stale).toEqual([0])
    expect(r.data.courses.map((c) => c.id)).toEqual(['c1'])
    expect(r.data.projects[0].long_description.no).toBe('<p>Fixed by me</p>')
  })
})

describe('unreviewed additions', () => {
  const applied = cs([{ ...addCourse, state: 'applied' }], { status: 'applied' })

  it('counts pending and unreviewed-applied changes for the badge', () => {
    expect(attentionCount([cs([fillNo]), applied, cs([], { status: 'rejected' })])).toBe(2)
    // Every change in one batch counts, except those already decided.
    expect(attentionCount([cs([fillNo, fillNo, fillNo])])).toBe(3)
    expect(attentionCount([cs([fillNo, { ...fillNo, state: 'rejected' }])])).toBe(1)
    expect(isUnreviewed({ ...applied, reviewed_at: '2026-01-02T00:00:00Z' })).toBe(false)
  })

  it('collects the ids an agent created that nobody reviewed', () => {
    expect(unreviewedIds([applied])).toEqual(new Set(['c2']))
    expect(unreviewedIds([{ ...applied, reviewed_at: 'x' }])).toEqual(new Set())
  })

  // An apply-tier agent adds to items that already exist as directly as it
  // creates new ones: a highlight on a starred project, a skill linked to it.
  it('flags an existing item an agent added to, and a registry entry made for a link', () => {
    const filled = { ...fillNo, state: 'applied' as const }
    const linked = entry({
      state: 'applied',
      patches: [{
        kind: 'add_link', section: 'projects', itemId: 'p1', field: 'skills',
        link: { id: 'l1', skill_id: 'sk9' }, registry: { section: 'skills', entry: { id: 'sk9' } },
      }],
    })
    expect(unreviewedIds([cs([filled, linked], { status: 'applied' })])).toEqual(new Set(['p1', 'sk9']))
    const s = store()
    const ids = unreviewedIds([cs([filled], { status: 'applied' })])
    expect(unreviewedInView(s, makeView({ sections: [] }), ids)).toBe(1)
    expect(unreviewedInView(s, makeView({ excluded_item_ids: ['p1'] }), ids)).toBe(0)
  })

  it('warns for a view only when it would export one of them', () => {
    const s = acceptEntries(store(), cs([addCourse]), [0]).data
    const ids = unreviewedIds([applied])
    expect(unreviewedInView(s, makeView({ sections: [] }), ids)).toBe(1)
    expect(unreviewedInView(s, makeView({ excluded_item_ids: ['c2'] }), ids)).toBe(0)
    expect(unreviewedInView(s, makeView({ sections: [{ key: 'courses', detail: 'off', sort_order: 0 }] }), ids)).toBe(0)
  })
})

describe('previews', () => {
  it('shows text, not markup, and flags removals', () => {
    expect(entryPreview(rewriteEn)).toEqual({ before: 'Old', after: 'New' })
    const removal = entry({ cls: 'replace', patches: [{ kind: 'remove_item', section: 'courses', itemId: 'c1', before: { id: 'c1', name: { en: 'A Course' } } }] })
    expect(isRemoval(removal)).toBe(true)
    expect(entryPreview(removal)).toEqual({ before: 'A Course', after: '' })
  })

  it('shows a plain field as a readable value: text, yes/no, a list by name, levels by category', () => {
    const value = (before: unknown, after: unknown) => entryPreview(entry({
      cls: 'replace', patches: [{ kind: 'set_value', section: 'projects', itemId: 'p1', field: 'x', before, after }],
    }))
    expect(value(null, 'https://a.example/')).toEqual({ before: '', after: 'https://a.example/' })
    expect(value(false, true)).toEqual({ before: 'No', after: 'Yes' })
    expect(value(3, 5)).toEqual({ before: '3', after: '5' })
    expect(value([], [{ id: 'c', name: 'Kari', role: {} }, { id: 'd', name: 'Ola' }])).toEqual({ before: '', after: 'Kari, Ola' })
    expect(value({}, { reading: 'C2' })).toEqual({ before: '', after: 'reading: C2' })
  })
})

describe('a linked field previews by name, not by id (the reported bug)', () => {
  const s = emptyStore()
  s.roles = [makeRole({ id: 'r1', name: { en: 'Architect', no: 'Arkitekt' } }), makeRole({ id: 'r2', name: { en: 'Developer' } })]
  s.skills = [makeSkill({ id: 's1', name: { en: 'Rust' } })]
  s.key_competencies = [makeKeyCompetency({ id: 'kc1', title: { en: 'Delivery' } })]
  s.work_experiences = [makeWork({ id: 'w1', employer: { en: 'Acme' } })]
  const ctx = { data: s, locale: 'no' }
  const value = (section: string, field: string, before: unknown, after: unknown, c: typeof ctx = ctx) => entryPreview(entry({
    cls: 'replace', patches: [{ kind: 'set_value', section, itemId: 'x', field, before, after }],
  }), c)

  it('names roles, skills, competencies and an employer in the editor language', () => {
    expect(value('positions', 'role_ids', [], ['r1', 'r2'])).toMatchObject({ before: '', after: 'Arkitekt, Developer' })
    expect(value('work_experiences', 'role_ids', ['r2'], ['r1'])).toMatchObject({ before: 'Developer', after: 'Arkitekt' })
    expect(value('courses', 'skill_ids', [], ['s1'])).toMatchObject({ before: '', after: 'Rust' })
    expect(value('key_qualifications', 'competency_ids', [], ['kc1'])).toMatchObject({ before: '', after: 'Delivery' })
    expect(value('projects', 'work_experience_id', null, 'w1')).toEqual({ before: '', after: 'Acme' })
  })

  it('shows an id nothing carries any more as the id, and stored ids without a resume to read', () => {
    expect(value('positions', 'role_ids', [], ['gone', 'r2'])).toMatchObject({ before: '', after: 'gone, Developer' })
    expect(entryPreview(entry({ patches: [{ kind: 'set_value', section: 'positions', itemId: 'x', field: 'role_ids', before: [], after: ['r1'] }] })))
      .toEqual({ before: '', after: 'r1', diff: true })
  })

  it('shows what a linked list gains and loses, not the old and new lists as an overwrite', () => {
    expect(value('positions', 'role_ids', ['r2'], ['r2', 'r1'])).toEqual({ before: '', after: 'Arkitekt', diff: true })
    expect(value('positions', 'role_ids', ['r1', 'r2'], ['r2'])).toEqual({ before: 'Arkitekt', after: '', diff: true })
    expect(value('positions', 'role_ids', ['r1', 'r2'], ['r2', 'r1'])).toEqual({ before: 'Arkitekt, Developer', after: 'Developer, Arkitekt' })
  })

  it('shows a stored code by its label', () => {
    expect(value('work_experiences', 'employment_type', null, 'part_time').after).toBe('Part-time')
    expect(value('positions', 'position_type', null, 'board_member').after).toBe('Board member')
    expect(value('publications', 'publication_type', 'article', 'book')).toEqual({ before: 'Article', after: 'Book' })
    expect(value('courses', 'category', null, 'finance').after).toBe('Finance & Investments')
    expect(value('projects', 'location_country_code', 'NO', 'SE', { data: s, locale: 'en' })).toEqual({ before: 'Norway', after: 'Sweden' })
    expect(value('projects', 'location_country_code', null, 'NONE').after).toBe('No country')
    expect(value('work_experiences', 'employment_type', null, 'toString').after).toBe('toString')
  })
})

describe('grouping waiting changes by item', () => {
  const fill = (itemId: string, locale: string, label: string, over: Partial<ChangesetEntry> = {}) => entry({
    label, ...over,
    patches: [{ kind: 'set_text', section: 'projects', itemId, field: 'long_description', locale, before: '', after: `<p>${locale}</p>` }],
  })

  it('puts an item’s changes from several agent calls together, languages in reading order', () => {
    const a = cs([fill('p1', 'en', 'Fill Description (en) — Acme'), fill('p2', 'no', 'Fill Description (no) — Beta')],
      { id: 'a', created_at: '2026-01-01T00:00:00Z' })
    const b = cs([fill('p1', 'no', 'Fill Description (no) — Acme')], { id: 'b', created_at: '2026-01-02T00:00:00Z' })
    const groups = groupPending([b, a], localeOrder('no', 'en', ['en', 'no']))
    expect(groups.map((g) => g.title)).toEqual(['Acme', 'Beta'])
    expect(groups[0].changes).toHaveLength(1)
    expect(groups[0].changes[0].heading).toBe('Fill Description')
    expect(groups[0].changes[0].refs.map((r) => r.cs.id)).toEqual(['b', 'a'])
  })

  it('leaves out decided entries and changesets that are no longer pending', () => {
    const decided = cs([fill('p1', 'en', 'Fill Description (en) — Acme', { state: 'applied' }), fill('p1', 'no', 'Fill Description (no) — Acme')])
    const done = cs([fill('p2', 'en', 'Fill Description (en) — Beta')], { id: 'x', status: 'rejected' })
    const groups = groupPending([decided, done], ['en', 'no'])
    expect(groups).toHaveLength(1)
    expect(groupRefs(groups[0]).map((r) => r.index)).toEqual([1])
  })

  it('names a removal by its item, and keeps a new item as its own group', () => {
    const remove = entry({ op: 'remove_item', label: 'Remove projects: Acme', cls: 'replace',
      patches: [{ kind: 'remove_item', section: 'projects', itemId: 'p1', before: { id: 'p1' } }] })
    const groups = groupPending([cs([remove, { ...addCourse, label: 'Add courses: Rust' }])], ['en'])
    expect(groups.map((g) => g.title)).toEqual(['Acme', 'Add courses: Rust'])
    expect(groups[0].changes[0].heading).toBe('Remove projects')
  })

  it('orders languages primary, secondary, then the rest A–Z', () => {
    expect(localeOrder('no', 'en', ['de', 'en', 'se', 'no'])).toEqual(['no', 'en', 'de', 'se'])
    expect(localeOrder('en', null, ['no', 'en'])).toEqual(['en', 'no'])
  })

  it('strips the language from a heading, keeping a list position', () => {
    expect(entryHeading(fill('p1', 'no', 'Rewrite Description (no) — Acme'))).toBe('Rewrite Description')
    expect(entryHeading(fill('p1', 'no', 'Fill Highlight (no, #2) — Acme'))).toBe('Fill Highlight #2')
  })
})

describe('deciding across changesets', () => {
  it('applies accepted entries from several changesets as one result and tells each only its own', () => {
    const a = cs([fillNo], { id: 'a' })
    const b = cs([rewriteEn, addCourse], { id: 'b' })
    const refs = groupPending([a, b], ['en', 'no']).flatMap(groupRefs)
    const accept = refs.filter((r) => r.entry !== addCourse)
    const reject = refs.filter((r) => r.entry === addCourse)
    const r = decideAcross(store(), accept, reject)
    expect(r.data.projects[0].long_description).toEqual({ en: '<p>New</p>', no: '<p>Ny</p>' })
    expect(r.data.courses).toHaveLength(1)
    const byId = [...r.decisions].sort((x, y) => x.cs.id.localeCompare(y.cs.id))
    expect(byId.map((d) => [d.cs.id, d.accepted, d.rejected, d.stale])).toEqual([
      ['a', [0], [], []],
      ['b', [0], [1], []],
    ])
  })

  it('reports a change whose text moved on as stale, and applies nothing for it', () => {
    const r = decideAcross({ ...store(), projects: [makeProject({ id: 'p1', long_description: { en: '<p>Edited</p>' } })] },
      groupPending([cs([rewriteEn])], ['en']).flatMap(groupRefs), [])
    expect(r.decisions[0].stale).toEqual([0])
    expect(r.data.projects[0].long_description).toEqual({ en: '<p>Edited</p>' })
  })
})

// ─── The rest of the rules, one by one ───────────────────────────────────────

describe('what needs a person', () => {
  const applied = entry({ state: 'applied', patches: addCourse.patches })

  it('an applied or partly applied changeset nobody reviewed, with something actually applied', () => {
    expect(isUnreviewed(cs([applied], { status: 'applied' }))).toBe(true)
    expect(isUnreviewed(cs([applied], { status: 'partial' }))).toBe(true)
    expect(isUnreviewed(cs([applied], { status: 'applied', reviewed_at: '2026-01-02T00:00:00Z' }))).toBe(false)
    expect(isUnreviewed(cs([{ ...applied, state: 'stale' }], { status: 'partial' }))).toBe(false)
    expect(isUnreviewed(cs([applied], { status: 'pending' }))).toBe(false)
    expect(isUnreviewed(cs([applied], { status: 'reverted' }))).toBe(false)
  })

  it('pending is pending and nothing else', () => {
    expect(isPending(cs([]))).toBe(true)
    for (const status of ['applied', 'partial', 'rejected', 'reverted', 'withdrawn'] as const) expect(isPending(cs([], { status }))).toBe(false)
  })

  it('the badge counts each change, and none in a reviewed or decided changeset', () => {
    expect(attentionCount([
      cs([entry({ state: 'pending' })]), cs([applied, applied], { id: 'b', status: 'applied' }),
      cs([applied], { id: 'c', status: 'applied', reviewed_at: 'x' }), cs([entry({ state: 'rejected' })], { id: 'd', status: 'rejected' }),
    ])).toBe(3)
  })

  it('collects created ids from applied entries only', () => {
    const notApplied = entry({ state: 'stale', patches: [{ kind: 'insert_item', section: 'courses', item: { id: 'c9' } }] })
    const view = entry({ state: 'applied', patches: [{ kind: 'insert_view', view: { id: 'v9' } }] })
    expect(unreviewedIds([cs([applied, notApplied, view], { status: 'partial' })])).toEqual(new Set(['c2', 'v9']))
  })

  it('a view with nothing unreviewed to export costs no filtering', () => {
    expect(unreviewedInView(store(), makeView(), new Set())).toBe(0)
  })
})

describe('every kind of change previews as words', () => {
  const preview = (p: Record<string, unknown>) => entryPreview(entry({ patches: [p as never] }))

  it.each([
    [{ kind: 'add_list_entry', section: 'projects', itemId: 'p1', field: 'highlights', value: { en: '<b>Faster</b>', no: '', se: 'Snabbare' } }, { before: '', after: 'Faster / Snabbare' }],
    [{ kind: 'insert_item', section: 'courses', item: { id: 'c2', sort_order: 0, name: { en: '', no: '<p>Rust</p>' } } }, { before: '', after: 'Rust' }],
    [{ kind: 'insert_item', section: 'courses', item: { id: 'c2', tags: ['x'] } }, { before: '', after: '' }],
    [{ kind: 'add_link', section: 'projects', itemId: 'p1', field: 'skills', link: { id: 'l', name: { en: 'Go' } } }, { before: '', after: 'Go' }],
    [{ kind: 'add_link', section: 'projects', itemId: 'p1', field: 'skills', link: { id: 'l' } }, { before: '', after: '' }],
    [{ kind: 'set_starred', section: 'projects', itemId: 'p1', before: false, after: true }, { before: 'Not starred', after: 'Starred' }],
    [{ kind: 'set_starred', section: 'projects', itemId: 'p1', before: true, after: false }, { before: 'Starred', after: 'Not starred' }],
    [{ kind: 'set_dates', section: 'projects', itemId: 'p1', before: { start: { year: 2020, month: 3 }, end: null }, after: { start: { year: 2021, month: null }, end: { year: 2022, month: 11 } } },
      { before: 'start: 2020-03, end: —', after: 'start: 2021, end: 2022-11' }],
    [{ kind: 'insert_view', view: { id: 'v', name: 'Bids' } }, { before: '', after: 'Bids' }],
    [{ kind: 'insert_view', view: { id: 'v' } }, { before: '', after: '' }],
    [{ kind: 'update_view', viewId: 'v', before: { name: 'A', page_limit: null }, after: { name: 'B', page_limit: 2 } }, { before: 'name: A\npage limit: —', after: 'name: B\npage limit: 2' }],
    [{ kind: 'remove_link', section: 'projects', itemId: 'p1', field: 'skills', link: { id: 'l' } }, { before: '', after: '' }],
  ])('%j', (p, out) => { expect(preview(p)).toEqual(out) })

  it('an entry with no patches previews as nothing', () => {
    expect(entryPreview(entry({}))).toEqual({ before: '', after: '' })
  })

  it('a plain value reads as a line, whatever its shape', () => {
    const value = (before: unknown, after: unknown) => preview({ kind: 'set_value', section: 'projects', itemId: 'p1', field: 'f', before, after })
    expect(value(null, '')).toEqual({ before: '', after: '' })
    expect(value(undefined, 0)).toEqual({ before: '', after: '0' })
    expect(value(false, true)).toEqual({ before: 'No', after: 'Yes' })
    expect(value(['a', 3, null], [{ name: 'Kari' }, { role: { en: 'CTO' } }, {}])).toEqual({ before: 'a, 3', after: 'Kari, CTO' })
    expect(value({ listening: 'B2', writing: 'C1' }, [])).toEqual({ before: 'listening: B2, writing: C1', after: '' })
  })

  it('a removal of an item or of a link is drawn as a removal; adding one is not', () => {
    expect(isRemoval(entry({ patches: [{ kind: 'remove_link', section: 'projects', itemId: 'p1', field: 'skills', link: { id: 'l' } }] }))).toBe(true)
    expect(isRemoval(entry({ patches: [{ kind: 'add_link', section: 'projects', itemId: 'p1', field: 'skills', link: { id: 'l' } }] }))).toBe(false)
    expect(isRemoval(entry({ patches: [addCourse.patches[0], { kind: 'remove_item', section: 'courses', itemId: 'c1', before: {} }] }))).toBe(true)
  })
})

describe('headings and locales', () => {
  const text = (locale: string, label: string, index?: number) => entry({
    label, patches: [{ kind: 'set_text', section: 'projects', itemId: 'p1', field: 'highlights', locale, before: '', after: 'x', ...(index !== undefined ? { index } : {}) }],
  })

  it('reads the locale off a text entry only', () => {
    expect(entryLocale(text('no', 'x'))).toBe('no')
    expect(entryLocale(addCourse)).toBeNull()
    expect(entryLocale(entry({}))).toBeNull()
  })

  it('names a non-text change by what comes before its colon', () => {
    expect(entryHeading({ ...addCourse, label: 'Add courses: Rust' })).toBe('Add courses')
    expect(entryHeading({ ...addCourse, label: 'Star — Acme' })).toBe('Star')
  })

  it('leaves a heading alone when the language is not where it is expected', () => {
    expect(entryHeading(text('no', 'Fill Highlight — Acme'))).toBe('Fill Highlight')
    expect(entryHeading(text('no', 'Fill Highlight (en) — Acme'))).toBe('Fill Highlight (en)')
    // " (no, #2" with no closing parenthesis is not a list position.
    expect(entryHeading(text('no', 'Fill Highlight (no, #2 — Acme'))).toBe('Fill Highlight (no, #2')
  })
})

describe('grouping, the remaining shapes', () => {
  const at = (id: string, created_at: string, entries: ChangesetEntry[]) => cs(entries, { id, created_at })
  const viewEdit = (viewId: string, label: string) => entry({ label, patches: [{ kind: 'update_view', viewId, before: {}, after: {} }] })

  it('groups a view\'s changes by the view, and keeps each new view on its own', () => {
    const newView = entry({ label: 'Create view "Bids"', patches: [{ kind: 'insert_view', view: { id: 'v9' } }] })
    const removeView = entry({ label: 'Remove view', patches: [{ kind: 'remove_view', viewId: 'v1', before: {} }] })
    const groups = groupPending([at('a', '1', [viewEdit('v1', 'Change view "Base" (name)'), newView, removeView, newView])], ['en'])
    expect(groups.map((g) => [g.key, g.section, g.changes.length])).toEqual([
      ['view:v1', null, 2], ['new-view:a:1', null, 1], ['new-view:a:3', null, 1],
    ])
    expect(groups[0].title).toBe('Change view "Base" (name)')
  })

  it('an entry without patches is a group of its own, named by its label', () => {
    const groups = groupPending([cs([entry({ label: 'Odd' })])], ['en'])
    expect(groups).toEqual([{ key: 'entry:cs1:0', section: null, title: 'Odd', changes: [expect.objectContaining({ key: 'entry:cs1:0', heading: 'Odd' })] }])
  })

  it('keeps two entries of one list field apart, and the same entry in two languages together', () => {
    const t = (locale: string, index: number) => entry({
      label: `Fill Highlight (${locale}, #${index + 1}) — Acme`,
      patches: [{ kind: 'set_text', section: 'projects', itemId: 'p1', field: 'highlights', locale, index, before: '', after: 'x' }],
    })
    const g = groupPending([cs([t('en', 0), t('en', 1), t('no', 0)])], ['en', 'no'])[0]
    expect(g.changes.map((c) => [c.key, c.refs.map((r) => r.index)])).toEqual([['text:highlights:0', [0, 2]], ['text:highlights:1', [1]]])
  })

  it('takes changesets oldest first, whatever order they come in, and puts an unknown language last', () => {
    const t = (locale: string) => entry({
      label: `Fill Description (${locale}) — Acme`,
      patches: [{ kind: 'set_text', section: 'projects', itemId: 'p1', field: 'long_description', locale, before: '', after: 'x' }],
    })
    const groups = groupPending([at('late', '2026-03', [t('de')]), at('early', '2026-01', [t('en')]), at('mid', '2026-02', [t('no')])], ['no', 'en'])
    expect(groups[0].changes[0].refs.map((r) => r.cs.id)).toEqual(['mid', 'early', 'late'])
  })

  it('names one waiting entry by its changeset and position', () => {
    expect(refKey({ cs: cs([], { id: 'abc' }), index: 3, entry: entry({}) })).toBe('abc#3')
  })
})

describe('deciding, the remaining cases', () => {
  it('a changeset with only rejections changes nothing and says so', () => {
    const refs = groupPending([cs([rewriteEn, addCourse])], ['en']).flatMap(groupRefs)
    const r = decideAcross(store(), [], refs)
    expect(r.data).toEqual(store())
    expect(r.decisions.map((d) => [d.accepted, d.rejected, d.stale])).toEqual([[[], [0, 1], []]])
  })

  it('reports indexes in ascending order however they were ticked', () => {
    const c = cs([fillNo, addCourse])
    const refs = groupPending([c], ['en', 'no']).flatMap(groupRefs).reverse()
    const r = decideAcross(store(), refs, [])
    expect(r.decisions[0].accepted).toEqual([0, 1])
  })

  it('accepting applies entries in changeset order, not tick order', () => {
    const second = entry({ patches: [{ kind: 'set_text', section: 'projects', itemId: 'p1', field: 'long_description', locale: 'en', before: '<p>New</p>', after: '<p>Newer</p>' }] })
    const c = cs([rewriteEn, second])
    const r = acceptEntries(store(), c, [1, 0])
    expect(r.applied).toEqual([0, 1])
    expect(r.data.projects[0].long_description).toEqual({ en: '<p>Newer</p>' })
  })
})

describe('what a change does, in words that do not claim text is being rewritten (the reported wording)', () => {
  const ids = (before: unknown, after: unknown, field = 'role_ids') => entry({
    op: 'set_field', cls: 'replace', label: 'Set Roles — Lead',
    patches: [{ kind: 'set_value', section: 'positions', itemId: 'x', field, before, after }],
  })
  const text = (before: string) => entry({ cls: before ? 'replace' : 'add', label: 'Rewrite Description (en) — Acme',
    patches: [{ kind: 'set_text', section: 'projects', itemId: 'p1', field: 'long_description', locale: 'en', before, after: '<p>New</p>' }] })

  it('tells adding links apart from removing, changing and reordering them — roles, skills and competencies alike', () => {
    expect(entryAction(ids([], ['r1']))).toBe('adds')
    expect(entryAction(ids(null, ['r1']))).toBe('adds')
    expect(entryAction(ids(['r1'], ['r1', 'r2']))).toBe('adds')
    expect(entryAction(ids(['r1', 'r2'], ['r1']))).toBe('removes')
    expect(entryAction(ids(['r1'], ['r2']))).toBe('changes')
    expect(entryAction(ids(['r1', 'r2'], ['r2', 'r1']))).toBe('reorders')
    expect(entryAction(ids([], ['s1'], 'skill_ids'))).toBe('adds')
    expect(entryAction(ids(['kc1'], [], 'competency_ids'))).toBe('removes')
  })

  it('a link added or removed on a project, and text, plain values and items', () => {
    expect(entryAction(entry({ patches: [{ kind: 'add_link', section: 'projects', itemId: 'p1', field: 'industries', link: { id: 'l' } }] }))).toBe('adds')
    expect(entryAction(entry({ patches: [{ kind: 'remove_link', section: 'projects', itemId: 'p1', field: 'industries', link: { id: 'l', name: { en: 'Banking' } } }] }))).toBe('removes')
    expect(entryPreview(entry({ patches: [{ kind: 'remove_link', section: 'projects', itemId: 'p1', field: 'skills', link: { id: 'l', name: { en: 'Go' } } }] })))
      .toEqual({ before: 'Go', after: '' })
    expect(entryAction(text('<p>Old</p>'))).toBe('rewrites')
    expect(entryAction(text(''))).toBe('adds')
    expect(entryAction(ids(null, 'https://a.example/', 'url'))).toBe('sets')
    expect(entryAction(ids('https://a.example/', 'https://b.example/', 'url'))).toBe('changes')
    expect(entryAction(addCourse)).toBe('adds')
  })

  it('removing links is a removal; adding them is not', () => {
    expect(isRemoval(ids(['r1'], []))).toBe(true)
    expect(isRemoval(ids([], ['r1']))).toBe(false)
  })

  it('headings say "Add roles", "Remove skills", whatever the stored label said', () => {
    expect(entryHeading(ids(['r1'], ['r1', 'r2']))).toBe('Add roles')
    expect(entryHeading(ids(['r1'], [], 'skill_ids'))).toBe('Remove skills')
    expect(entryHeading(ids(['kc1'], ['kc2'], 'competency_ids'))).toBe('Change competencies')
    expect(entryHeading(ids(['a', 'b'], ['b', 'a']))).toBe('Reorder roles')
  })

  it('accepting only additions — new roles, filled fields — needs no warning', () => {
    expect(acceptWarning([ids([], ['r1']), ids(['r1'], ['r1', 'r2'], 'skill_ids'), ids(null, 'x', 'url'), text('')])).toBeNull()
  })

  it('the warning names what is at stake, and claims rewritten text only for text', () => {
    expect(acceptWarning([ids(['r1'], [])])).toBe('Of these, 1 removes something that is there now. You can undo the whole batch with Ctrl+Z.')
    expect(acceptWarning([ids(['r1'], ['r2'])])).not.toMatch(/text/)
    expect(acceptWarning([text('<p>Old</p>'), text('<p>Old</p>'), ids(['r1'], []), ids(['r1'], ['r2']), ids([], ['r3'])]))
      .toBe('Of these, 2 rewrite text you wrote, 1 removes something that is there now and 1 changes a value or link that is set now. You can undo the whole batch with Ctrl+Z.')
  })
})

describe('one change accepted by itself, out of a call whose changes build on each other', () => {
  const skill = { id: 's9', name: { en: 'Rust' } }
  const creates = entry({ state: 'pending', patches: [{ kind: 'add_link', section: 'projects', itemId: 'p1', field: 'skills', link: { id: 'l1', skill_id: 's9' }, registry: { section: 'skills', entry: skill } }] })
  const uses = entry({ state: 'pending', patches: [{ kind: 'add_link', section: 'projects', itemId: 'p1', field: 'skills', link: { id: 'l2', skill_id: 's9' } }] })
  const linked = (d: ResumeStore) => d.projects[0].skills.map((l) => l.id)
  const start = () => ({ ...store(), projects: [makeProject({ id: 'p1' })] })

  it('waits for the change that creates what it links to, instead of leaving a broken link', () => {
    const c = cs([creates, uses])
    const alone = acceptEntries(start(), c, [1])
    expect(alone).toMatchObject({ applied: [], stale: [], waiting: [1] })
    expect(linked(alone.data)).toEqual([])
    expect(linked(acceptEntries(start(), c, [0, 1]).data)).toEqual(['l1', 'l2'])
    const first = acceptEntries(start(), c, [0]).data
    expect(acceptEntries(first, cs([{ ...creates, state: 'applied' }, uses]), [1]).applied).toEqual([1])
  })

  it('is stale, not waiting, once that change was rejected', () => {
    expect(acceptEntries(start(), cs([{ ...creates, state: 'rejected' }, uses]), [1])).toMatchObject({ stale: [1], waiting: [] })
    expect(acceptEntries(start(), cs([creates, uses]), [1], [0])).toMatchObject({ stale: [1], waiting: [] })
  })

  it('a second rewrite waits for the first, and a really stale one does not', () => {
    const rewrite = (before: string, after: string) => entry({ state: 'pending', patches: [{ kind: 'set_text', section: 'projects', itemId: 'p1', field: 'description', locale: 'en', before, after }] })
    const s = { ...store(), projects: [makeProject({ id: 'p1', description: { en: 'A' } })] }
    const c = cs([rewrite('A', 'B'), rewrite('B', 'C')])
    expect(decideAcross(s, [{ cs: c, index: 1, entry: c.entries[1] }], []).decisions[0]).toMatchObject({ accepted: [], stale: [], waiting: [1] })
    expect(acceptEntries(s, cs([rewrite('X', 'Y')]), [0])).toMatchObject({ stale: [0], waiting: [] })
  })

  it('an addition checked on its own stops counting and is left out of a revert', () => {
    const done = entry({ state: 'applied', reviewed: true, patches: creates.patches })
    const live = entry({ state: 'applied', patches: [{ kind: 'set_starred', section: 'projects', itemId: 'p2', before: false, after: true }] })
    const c = cs([done, live], { status: 'applied' })
    expect(attentionCount([c])).toBe(1)
    expect(unreviewedIds([c])).toEqual(new Set(['p2']))
    const s = { ...store(), projects: [makeProject({ id: 'p2', starred: true })] }
    expect(revertEntries(s, c).reverted).toEqual([1])
    expect(isUnreviewed(cs([done], { status: 'applied' }))).toBe(false)
  })
})

// ─── Acting on what the server still holds ───────────────────────────────────

const setText = (before: string, after: string, over: Partial<Extract<Patch, { kind: 'set_text' }>> = {}): Patch =>
  ({ kind: 'set_text', section: 'projects', itemId: 'p1', field: 'long_description', locale: 'en', before, after, ...over })

describe('dropping what is no longer waiting before a decision', () => {
  const shown = cs([fillNo, addCourse], { id: 'a' })
  const refs = [{ cs: shown, index: 0, entry: fillNo }, { cs: shown, index: 1, entry: addCourse }]

  it('keeps what the server still has pending, as the server has it now', () => {
    const live = cs([{ ...fillNo, why: 'reread' }, addCourse], { id: 'a' })
    const kept = stillWaiting(refs, [cs([rewriteEn], { id: 'other' }), live])
    expect(kept).toEqual([{ cs: live, index: 0, entry: live.entries[0] }, { cs: live, index: 1, entry: live.entries[1] }])
    expect(kept[0].cs).toBe(live)
  })

  it('drops an entry decided in another tab, and keeps its neighbour', () => {
    const live = cs([{ ...fillNo, state: 'rejected' }, addCourse], { id: 'a' })
    expect(stillWaiting(refs, [live]).map((r) => r.index)).toEqual([1])
  })

  it('drops everything of a changeset the agent withdrew, or that is gone, or that lost the entry', () => {
    expect(stillWaiting(refs, [cs([fillNo, addCourse], { id: 'a', status: 'withdrawn' })])).toEqual([])
    expect(stillWaiting(refs, [])).toEqual([])
    expect(stillWaiting(refs, [cs([fillNo], { id: 'a' })]).map((r) => r.index)).toEqual([0])
  })
})

describe('taking back an acceptance the server refused', () => {
  const twice = cs([entry({ patches: [setText('<p>Old</p>', '<p>B</p>')] }), entry({ patches: [setText('<p>B</p>', '<p>C</p>')] }), addCourse], { id: 'a' })
  const later = cs([entry({ patches: [setText('<p>C</p>', '<p>D</p>')] })], { id: 'b' })
  const all = [...twice.entries.map((e, index) => ({ cs: twice, index, entry: e })), { cs: later, index: 0, entry: later.entries[0] }]

  it('restores the resume when changes built on each other, within a changeset and across two', () => {
    const r = decideAcross(store(), all, [])
    expect(r.data.projects[0].long_description).toEqual({ en: '<p>D</p>' })
    const undone = undoAccepted(r.data, r.decisions)
    expect(undone.projects[0].long_description).toEqual({ en: '<p>Old</p>' })
    expect(undone.courses.map((c) => c.id)).toEqual(['c1'])
  })

  it('takes out only what the refused decisions accepted', () => {
    const c = cs([fillNo, addCourse])
    const r = decideAcross(store(), [{ cs: c, index: 1, entry: addCourse }], [{ cs: c, index: 0, entry: fillNo }])
    const undone = undoAccepted(r.data, r.decisions)
    expect(undone.courses.map((x) => x.id)).toEqual(['c1'])
    expect(undone.projects).toEqual(r.data.projects)
    expect(undoAccepted(r.data, [])).toEqual(r.data)
  })

  it('leaves alone what the person edited in between, and still takes out the rest', () => {
    const c = cs([fillNo, addCourse])
    const r = decideAcross(store(), [{ cs: c, index: 0, entry: fillNo }, { cs: c, index: 1, entry: addCourse }], [])
    const edited = { ...r.data, projects: [{ ...r.data.projects[0], long_description: { en: '<p>Old</p>', no: '<p>Mitt</p>' } }] }
    const undone = undoAccepted(edited, r.decisions)
    expect(undone.projects[0].long_description).toEqual({ en: '<p>Old</p>', no: '<p>Mitt</p>' })
    expect(undone.courses.map((x) => x.id)).toEqual(['c1'])
  })
})

describe('a view change, spelled out setting by setting', () => {
  const s = emptyStore()
  s.projects = [makeProject({ id: 'p1', customer: { en: 'Acme' } }), makeProject({ id: 'p2', customer: { en: 'Beta' } })]
  s.courses = [makeCourse({ id: 'c1', name: { en: 'Rust' } })]
  s.key_competencies = [makeKeyCompetency({ id: 'kc1', title: { en: 'Delivery' } })]
  const change = (before: Record<string, unknown>, after: Record<string, unknown>) =>
    entryPreview(entry({ op: 'update_view', patches: [{ kind: 'update_view', viewId: 'v', before, after }] }), { data: s, locale: 'en' })

  it('names the items a view leaves out and takes back in, and nothing it already left out', () => {
    expect(change({ excluded_item_ids: ['p1', 'p2'] }, { excluded_item_ids: ['p2', 'c1'] }))
      .toEqual({ before: 'left out: —\nincluded again: —', after: 'left out: Rust\nincluded again: Acme' })
    expect(change({ excluded_item_ids: [] }, { excluded_item_ids: ['p1', 'p2'] })).toEqual({ before: 'left out: —', after: 'left out: Acme, Beta' })
    expect(change({ excluded_item_ids: ['p1'] }, { excluded_item_ids: [] })).toEqual({ before: 'included again: —', after: 'included again: Acme' })
    expect(change({ excluded_item_ids: null }, { excluded_item_ids: ['p1'] }).after).toBe('left out: Acme')
  })

  it('shows only the settings that differ', () => {
    expect(change({ style: { page_margin: 10, anonymize: false } }, { style: { page_margin: 20, anonymize: false } }))
      .toEqual({ before: 'style page margin: 10', after: 'style page margin: 20' })
    expect(change({ style: null }, { style: { page_margin: 20 } })).toEqual({ before: 'style page margin: —', after: 'style page margin: 20' })
  })

  it('tells a changed section from a moved one, without repeating the stored positions', () => {
    const projects = { key: 'projects', detail: 'full', sort_order: 0 }
    const courses = { key: 'courses', detail: 'full', sort_order: 1 }
    expect(change({ sections: [projects, courses] }, { sections: [projects, { ...courses, detail: 'summary' }] }))
      .toEqual({ before: 'sections: courses detail: full', after: 'sections: courses detail: summary' })
    expect(change({ sections: [projects, courses] }, { sections: [{ ...courses, sort_order: 0 }, { ...projects, sort_order: 1 }] }))
      .toEqual({ before: 'sections order: projects, courses', after: 'sections order: courses, projects' })
  })

  it('shows a section added to a list that had others, and a whole list where there was none', () => {
    const projects = { key: 'projects', detail: 'full', sort_order: 0 }
    const work = { key: 'work_experiences', detail: 'summary', sort_order: 1 }
    const added = change({ sections: [projects] }, { sections: [projects, work] })
    expect(added.before.split('\n')).toContain('sections: work experiences detail: —')
    expect(added.after.split('\n')).toContain('sections: work experiences detail: summary')
    // Said once that it is new, and never as "key: work_experiences" under its own name.
    expect(added.before.split('\n')[0]).toBe('sections: work experiences: —')
    expect(added.after.split('\n')[0]).toBe('sections: work experiences: added')
    expect(added.after).not.toMatch(/key/)
    // One taken away is one line: its settings are no longer anything to read.
    expect(change({ sections: [projects, work] }, { sections: [projects] }))
      .toEqual({ before: 'sections: work experiences: there', after: 'sections: work experiences: removed' })
    expect(change({ sections: [] }, { sections: [projects, work] })).toEqual({ before: 'sections: —', after: 'sections: projects, work_experiences' })
  })

  it('names the items of an arranged order', () => {
    const section = (order: string[]) => ({ sections: [{ key: 'projects', detail: 'full', sort_order: 0, order }] })
    expect(change(section(['p1', 'p2']), section(['p2', 'p1'])))
      .toEqual({ before: 'sections: projects order: Acme, Beta', after: 'sections: projects order: Beta, Acme' })
  })

  it('shows a profile override as the parts the view will print, never its bookkeeping', () => {
    const profile = {
      source_id: 'k1', copied_at: '2026-01-01', base: { summary: { en: '<p>Master</p>' } },
      summary: { en: '<p>Hello</p>' }, competency_ids: ['kc1'],
    }
    expect(change({ profile: null }, { profile }))
      .toEqual({ before: 'profile summary en: —\nprofile competency ids: —', after: 'profile summary en: Hello\nprofile competency ids: Delivery' })
  })

  it('says "A picture" for one, never its data', () => {
    expect(change({ header: { photo: null } }, { header: { photo: 'data:image/png;base64,AAAA' } }))
      .toEqual({ before: 'header photo: —', after: 'header photo: A picture' })
  })

  it('says that one picture replaces another, where both sides would read the same', () => {
    const a = 'data:image/png;base64,AAAA'
    const b = 'data:image/png;base64,BBBB'
    expect(change({ header: { photo: a } }, { header: { photo: b } }))
      .toEqual({ before: 'header photo: The current picture', after: 'header photo: A new picture' })
    const photo = (before: unknown, after: unknown) => entryPreview(entry({
      cls: 'replace', patches: [{ kind: 'set_value', section: 'resume', itemId: 'r', field: 'photo', before, after }],
    }))
    expect(photo(a, b)).toEqual({ before: 'The current picture', after: 'A new picture' })
    // Taking a picture away is not a swap.
    expect(photo(a, null)).toEqual({ before: 'A picture', after: '' })
  })

  it('a removed view previews by its name', () => {
    const removed = (before: Record<string, unknown>) => entryPreview(entry({ patches: [{ kind: 'remove_view', viewId: 'v', before }] }))
    expect(removed({ id: 'v', name: 'Bids' })).toEqual({ before: 'Bids', after: '' })
    expect(removed({ id: 'v' })).toEqual({ before: '', after: '' })
  })
})

describe('previews, the remaining shapes', () => {
  const value = (section: string, field: string, before: unknown, after: unknown): Patch =>
    ({ kind: 'set_value', section, itemId: 'x', field, before, after })

  it('names a new item by its first field with words, past its dates and blank languages', () => {
    const item = { id: 'c2', start: { year: 2020, month: 3 }, name: { en: '  ', no: 'Kurs' } }
    expect(entryPreview(entry({ patches: [{ kind: 'insert_item', section: 'courses', item }] })).after).toBe('Kurs')
  })

  it('a removed list entry shows the languages it had text in', () => {
    const p: Patch = { kind: 'remove_list_entry', section: 'projects', itemId: 'p1', field: 'highlights', value: { en: 'Faster', no: '', se: 'Snabbare' } }
    expect(entryPreview(entry({ patches: [p] }))).toEqual({ before: 'Faster / Snabbare', after: '' })
  })

  it('names each registry entry the same change creates, in the editor language', () => {
    const e = entry({ patches: [
      value('positions', 'role_ids', [], ['n1', 'n2']),
      { kind: 'insert_item', section: 'roles', item: { id: 'n1', name: { en: 'Owner', no: 'Eier' } } },
      { kind: 'insert_item', section: 'roles', item: { id: 'n2', name: { en: 'Tester' } } },
    ] })
    expect(entryPreview(e, { data: emptyStore(), locale: 'no' }).after).toBe('Eier, Tester')
    expect(entryPreview(e).after).toBe('Owner, Tester')
  })

  it('a picture field and a country read as words, the country in the editor language', () => {
    const ctx = { data: emptyStore(), locale: 'no' }
    expect(entryPreview(entry({ patches: [value('resume', 'photo', null, 'data:image/png;base64,AAAA')] }), ctx).after).toBe('A picture')
    expect(entryPreview(entry({ patches: [value('projects', 'location_country_code', null, 'SE')] }), ctx).after).toBe('Sverige')
  })

  it('a merge shows source and target, without the count the label ends with', () => {
    const merge = (label: string) => entryPreview(entry({
      op: 'merge_registry_entries', label,
      patches: [{ kind: 'remove_item', section: 'skills', itemId: 's1', before: { id: 's1', name: { en: 'JS' } } }],
    }))
    expect(merge('Merge skill: JS → JavaScript (unused)')).toEqual({ before: 'JS', after: 'JavaScript' })
    expect(merge('Merge skill: JS → JavaScript (used by 1 item)').after).toBe('JavaScript')
    expect(merge('Merge skill: JS → JavaScript (used by 12 items)').after).toBe('JavaScript')
    // Only the count at the end is the server's; the rest is the entry's own name.
    expect(merge('Merge skill: JS → Legacy (unused) JS (used by 3 items)').after).toBe('Legacy (unused) JS')
  })

  it('a reorder lists the moved items by name in the old and new order, one without a position first', () => {
    const s = { ...emptyStore(), views: [makeView({ id: 'v1', name: 'Base' }), makeView({ id: 'v2', name: 'Bids' })] }
    const move = (itemId: string, before: unknown, after: number): Patch => ({ kind: 'set_value', section: 'views', itemId, field: 'sort_order', before, after })
    const e = entry({ op: 'reorder', patches: [move('v1', 1, 0), move('v2', null, 1)] })
    expect(entryPreview(e, { data: s, locale: 'en' })).toEqual({ before: 'Bids, Base', after: 'Base, Bids' })
  })
})

describe('what a change does, the remaining kinds', () => {
  const setValue = (before: unknown, after: unknown, field = 'x') => entry({ patches: [{ kind: 'set_value', section: 'projects', itemId: 'p1', field, before, after }] })

  it('filling a plain field that holds nothing sets it; one that holds anything, zero and "no" included, is changed', () => {
    for (const before of [null, undefined, '', [], {}]) expect(entryAction(setValue(before, 'v')), JSON.stringify(before)).toBe('sets')
    for (const before of ['a', 0, false, ['a'], { reading: 'C1' }]) expect(entryAction(setValue(before, 'v')), JSON.stringify(before)).toBe('changes')
  })

  it('a linked list the item never had gains links', () => {
    expect(entryAction(setValue(undefined, ['r1'], 'role_ids'))).toBe('adds')
  })

  it('links kept in the same order are changed, not added or reordered', () => {
    const link = (name: string) => [{ id: 'l1', skill_id: 's1', name: { en: name } }]
    expect(entryAction(setValue(link('JS'), link('JavaScript'), 'skills'))).toBe('changes')
  })

  it('stars, dates and a view\'s settings are changes, and so is an entry with no patches', () => {
    expect(entryAction(entry({ patches: [{ kind: 'set_starred', section: 'projects', itemId: 'p1', before: false, after: true }] }))).toBe('changes')
    expect(entryAction(entry({ patches: [{ kind: 'set_dates', section: 'projects', itemId: 'p1', before: {}, after: {} }] }))).toBe('changes')
    expect(entryAction(entry({ patches: [{ kind: 'update_view', viewId: 'v', before: {}, after: {} }] }))).toBe('changes')
    expect(entryAction(entry({}))).toBe('changes')
  })

  it('writing over blank text adds: there was nothing of the person\'s to rewrite', () => {
    expect(entryAction(entry({ patches: [setText('   ', '<p>New</p>')] }))).toBe('adds')
  })
})

describe('waiting on an earlier change, the remaining cases', () => {
  const role = (id: string): Patch => ({ kind: 'insert_item', section: 'roles', item: { id, name: { en: id } } })
  const setRoles = (before: string[], after: string[], itemId = 'w1'): Patch => ({ kind: 'set_value', section: 'work_experiences', itemId, field: 'role_ids', before, after })
  const start = (): ResumeStore => ({ ...store(), work_experiences: [makeWork({ id: 'w1' }), makeWork({ id: 'w2' })] })

  it('a link to a role that an undecided change creates as an item waits; it never lands dangling', () => {
    const r = acceptEntries(start(), cs([entry({ patches: [role('r9')] }), entry({ patches: [setRoles([], ['r9'])] })]), [1])
    expect(r).toMatchObject({ applied: [], stale: [], waiting: [1] })
    expect(r.data.work_experiences[0].role_ids).toEqual([])
  })

  it('plain links to entries already in the resume do not wait for each other', () => {
    const link = (id: string, skill_id: string) => entry({ patches: [{ kind: 'add_link', section: 'projects', itemId: 'p1', field: 'skills', link: { id, skill_id } }] })
    const s = { ...store(), projects: [makeProject({ id: 'p1' })], skills: [makeSkill({ id: 's1' }), makeSkill({ id: 's2' })] }
    expect(acceptEntries(s, cs([link('l1', 's1'), link('l2', 's2')]), [1])).toMatchObject({ applied: [1], waiting: [] })
  })

  it('waits when the undecided change touches the same item among others', () => {
    const c = cs([entry({ patches: [role('r9'), setRoles([], ['r9'])] }), entry({ patches: [setRoles(['r1'], ['r2'])] })])
    expect(acceptEntries(start(), c, [1])).toMatchObject({ stale: [], waiting: [1] })
  })

  it('is stale when the undecided change is about something else, or the earlier one is already decided', () => {
    const outdated = entry({ patches: [setText('<p>Never was</p>', '<p>X</p>')] })
    expect(acceptEntries(store(), cs([addCourse, outdated]), [1])).toMatchObject({ stale: [1], waiting: [] })
    expect(acceptEntries(store(), cs([{ ...fillNo, state: 'applied' }, outdated]), [1])).toMatchObject({ stale: [1], waiting: [] })
  })

  it('a change built on one that waits, waits too', () => {
    const c = cs([['<p>Old</p>', 'B'], ['B', 'C'], ['C', 'D']].map(([before, after]) => entry({ patches: [setText(before, after)] })))
    expect(acceptEntries(store(), c, [1, 2])).toMatchObject({ applied: [], stale: [], waiting: [1, 2] })
  })
})

describe('reverting, the remaining cases', () => {
  const applied = (patches: Patch[]) => entry({ state: 'applied', patches })

  it('unwinds two rewrites of one text back to the first', () => {
    const c = cs([applied([setText('<p>Old</p>', '<p>B</p>')]), applied([setText('<p>B</p>', '<p>C</p>')])], { status: 'applied' })
    const now = { ...store(), projects: [makeProject({ id: 'p1', long_description: { en: '<p>C</p>' } })] }
    const r = revertEntries(now, c)
    expect(r.stale).toEqual([])
    expect(r.data.projects[0].long_description).toEqual({ en: '<p>Old</p>' })
  })

  it('reverts only the entry it is asked to', () => {
    const c = cs([{ ...fillNo, state: 'applied' }, { ...addCourse, state: 'applied' }], { status: 'applied' })
    const now = acceptEntries(store(), cs([fillNo, addCourse]), [0, 1]).data
    const r = revertEntries(now, c, [1])
    expect(r.reverted).toEqual([1])
    expect(r.data.courses.map((x) => x.id)).toEqual(['c1'])
    expect(r.data.projects[0].long_description).toEqual({ en: '<p>Old</p>', no: '<p>Ny</p>' })
  })
})

describe('order and grouping, whatever order things arrive in', () => {
  it('sorts the languages after the leading two', () => {
    expect(localeOrder('no', 'en', ['se', 'fr', 'de', 'se'])).toEqual(['no', 'en', 'de', 'fr', 'se'])
  })

  it('lists items in the order the agent first touched them, though the newest changeset comes first', () => {
    const on = (itemId: string, label: string) => entry({ label: `Fill Description (en) — ${label}`, patches: [setText('', 'x', { itemId })] })
    const groups = groupPending([
      cs([on('p2', 'Beta')], { id: 'new', created_at: '2026-01-02' }), cs([on('p1', 'Acme')], { id: 'old', created_at: '2026-01-01' }),
    ], ['en'])
    expect(groups.map((g) => g.title)).toEqual(['Acme', 'Beta'])
  })

  it('a new item keeps the section it goes into', () => {
    expect(groupPending([cs([{ ...addCourse, label: 'Add courses: Rust' }])], ['en'])[0]).toMatchObject({ key: 'new:cs1:0', section: 'courses' })
  })

  it('a reorder is a group of its own, apart from the changes to the item it moves first', () => {
    const move: Patch = { kind: 'set_value', section: 'projects', itemId: 'p1', field: 'sort_order', before: 1, after: 0 }
    const groups = groupPending([cs([
      entry({ label: 'Fill Description (en) — Acme', patches: [setText('', 'x')] }),
      entry({ op: 'reorder', label: 'Reorder projects — Acme, Beta', patches: [move] }),
      entry({ op: 'reorder', label: 'Reorder projects', patches: [move] }),
    ])], ['en'])
    expect(groups.map((g) => [g.section, g.title])).toEqual([['projects', 'Acme'], ['projects', 'Acme, Beta'], ['projects', 'Reorder projects']])
  })

  it('reports rejections in ascending order, and nothing as waiting', () => {
    const c = cs([fillNo, rewriteEn, addCourse])
    const d = decideAcross(store(), [], [2, 0, 1].map((index) => ({ cs: c, index, entry: c.entries[index] }))).decisions[0]
    expect(d).toMatchObject({ accepted: [], rejected: [0, 1, 2], stale: [], waiting: [] })
  })
})
