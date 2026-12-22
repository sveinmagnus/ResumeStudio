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
  isPending, entryLocale, refKey,
} from '../../../src/lib/agents/agentInbox'
import type { Changeset, ChangesetEntry } from '../../../src/lib/agents/agentApi'
import { emptyStore, makeProject, makeView, makeCourse, makeRole, makeWork, makeKeyCompetency, makeSkill } from '../../fixtures'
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
