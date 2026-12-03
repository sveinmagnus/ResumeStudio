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
  entryPreview, isRemoval, isUnreviewed,
} from '../src/lib/agentInbox'
import type { Changeset, ChangesetEntry } from '../src/lib/agentApi'
import { emptyStore, makeProject, makeView, makeCourse } from './fixtures'
import type { ResumeStore } from '../src/types'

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
})
