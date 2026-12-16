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
  entryPreview, isRemoval, isUnreviewed, groupPending, groupRefs, localeOrder, entryHeading, decideAcross,
} from '../../../src/lib/agents/agentInbox'
import type { Changeset, ChangesetEntry } from '../../../src/lib/agents/agentApi'
import { emptyStore, makeProject, makeView, makeCourse } from '../../fixtures'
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

  it('counts pending and unreviewed-applied changesets for the badge', () => {
    expect(attentionCount([cs([fillNo]), applied, cs([], { status: 'rejected' })])).toBe(2)
    expect(isUnreviewed({ ...applied, reviewed_at: '2026-01-02T00:00:00Z' })).toBe(false)
  })

  it('collects the ids an agent created that nobody reviewed', () => {
    expect(unreviewedIds([applied])).toEqual(new Set(['c2']))
    expect(unreviewedIds([{ ...applied, reviewed_at: 'x' }])).toEqual(new Set())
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
