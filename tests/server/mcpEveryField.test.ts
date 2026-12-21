/**
 * Every field the editor shows, reachable by an agent, under the same
 * safeguards as every other change: a replacement quotes the rev it read, a
 * removal says why, and both wait for a person in the inbox.
 *
 * Before this an agent could not set a project's industries the way it set a
 * job's roles (`set_field` had no `industries`), could only add or remove one
 * link at a time, and could not reorder, hide (`disabled`), or touch the
 * header, references, cover letters or the registries' own fields.
 */

import { describe, it, expect } from 'vitest'
import { resolveOp, orderRev, type OpContext } from '../../server/mcp/ops'
import { rev } from '../../server/mcp/digest'
import { applyEntries, applyPatches, invertEntry } from '../../shared/agentPatches'
import { entryAction, entryHeading, entryPreview, groupPending } from '../../src/lib/agents/agentInbox'
import type { Changeset, ChangesetEntry } from '../../src/lib/agents/agentApi'
import {
  emptyStore, makeProject, makeIndustry, makeRole, makeSkill, makeResume, makeReference, makeSkillCategory,
  makeProjectIndustry, makeProjectRole,
} from '../fixtures'

type Rec = Record<string, unknown>

function ctx(): OpContext {
  const s = emptyStore() as unknown as Rec
  s.resume = makeResume({ id: 'me', full_name: 'Kari Nordmann', email: 'kari@example.com', title: { en: 'Consultant' }, phone: null })
  s.industries = [
    makeIndustry({ id: 'i-bank', name: { en: 'Banking' } }),
    makeIndustry({ id: 'i-pub', name: { en: 'Public sector', no: 'Offentlig sektor' } }),
  ]
  s.roles = [makeRole({ id: 'r-dev', name: { en: 'Developer' } })]
  s.skills = [makeSkill({ id: 's-go', name: { en: 'Go' }, category_id: 'cat-1', proficiency: 0, is_highlighted: false })]
  s.skill_categories = [makeSkillCategory({ id: 'cat-1', name: { en: 'Languages' } })]
  s.projects = [
    makeProject({
      id: 'p1', customer: { en: 'Acme' }, sort_order: 0,
      industries: [makeProjectIndustry({ id: 'li1', industry_id: 'i-bank', name: { en: 'Banking' }, sort_order: 0 })],
      roles: [makeProjectRole({ id: 'lr1', role_id: 'r-dev', name: { en: 'Developer' }, sort_order: 0 })],
    }),
    makeProject({ id: 'p2', customer: { en: 'Initech' }, sort_order: 1, disabled: false }),
    makeProject({ id: 'p3', customer: { en: 'Globex' }, sort_order: 2 }),
  ]
  s.references = [makeReference({ id: 'ref1', name: 'Ola' })]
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
const entry = (r: ReturnType<typeof ok>): ChangesetEntry => ({ op: r.op, label: r.label, why: r.why, cls: r.cls, patches: r.patches, state: 'pending' })
const item = (data: Rec, section: string, id: string) => (data[section] as Rec[]).find((x) => x.id === id)!
const ids = (links: unknown) => (links as Rec[]).map((l) => l.industry_id)
const WHY = 'Not an industry this project was in'

describe('a project\'s industries as a whole list', () => {
  const p1Rev = (c: OpContext) => rev(item(c.data, 'projects', 'p1').industries)
  const set = (c: OpContext, value: unknown) => ({ op: 'set_field', section: 'projects', item_id: 'p1', field: 'industries', value, expect_rev: p1Rev(c) })

  it('replacing the list needs the rev that was read, and is always reviewed', () => {
    const c = ctx()
    const { expect_rev: _rev, ...noRev } = set(c, ['Banking', 'Public sector'])
    expect(err(c, noRev)).toMatch(/expect_rev/)
    expect(err(c, { ...noRev, expect_rev: rev([]) })).toMatch(/stale/)
    expect(ok(c, set(c, ['Banking', 'Public sector'])).cls).toBe('replace')
  })

  it('adds one by name (any language), keeping the link that was there', () => {
    const c = ctx()
    const r = ok(c, set(c, ['Banking', 'offentlig sektor']))
    const p = item(applyPatches(c.data, r.patches).data, 'projects', 'p1')
    expect(ids(p.industries)).toEqual(['i-bank', 'i-pub'])
    expect((p.industries as Rec[])[0].id).toBe('li1')
    const e = entry(r)
    expect(entryHeading(e)).toBe('Add industries')
    expect(entryPreview(e, { data: c.data as never, locale: 'en' })).toEqual({ before: '', after: 'Public sector', diff: true })
  })

  it('removes, replaces and reorders', () => {
    const c = ctx()
    const removed = ok(c, set(c, []))
    expect(entryAction(entry(removed))).toBe('removes')
    expect(item(applyPatches(c.data, removed.patches).data, 'projects', 'p1').industries).toEqual([])

    const replaced = ok(c, set(c, ['i-pub']))
    expect(entryAction(entry(replaced))).toBe('changes')
    expect(entryPreview(entry(replaced), { data: c.data as never, locale: 'en' })).toEqual({ before: 'Banking', after: 'Public sector', diff: true })

    const two = applyPatches(c.data, ok(c, set(c, ['Banking', 'Public sector'])).patches).data
    const c2 = { ...c, data: two }
    const reordered = ok(c2, set(c2, ['Public sector', 'Banking']))
    expect(entryAction(entry(reordered))).toBe('reorders')
    expect(ids(item(applyPatches(two, reordered.patches).data, 'projects', 'p1').industries)).toEqual(['i-pub', 'i-bank'])
  })

  it('creates an industry it does not know, and accepting then reverting leaves nothing behind', () => {
    const c = ctx()
    const r = ok(c, set(c, ['Banking', 'Energy']))
    const out = applyEntries(c.data, [r.patches]).data
    const energy = (out.industries as Rec[]).find((i) => (i.name as Rec).en === 'Energy')!
    expect(ids(item(out, 'projects', 'p1').industries)).toEqual(['i-bank', energy.id])
    const back = applyEntries(out, [invertEntry(r.patches)])
    expect(back.stale).toEqual([])
    expect(back.data.industries).toEqual(c.data.industries)
    expect(item(back.data, 'projects', 'p1').industries).toEqual(item(c.data, 'projects', 'p1').industries)
  })

  it('refuses the same list again, and an id that matches nothing', () => {
    const c = ctx()
    expect(err(c, set(c, ['Banking']))).toMatch(/unchanged/)
    expect(err(c, set(c, ['5e1d2c3b-aaaa-4bbb-8ccc-0123456789ab']))).toMatch(/no industry with id/)
  })

  it('hides a role on one project without unlinking it', () => {
    const c = ctx()
    const roles = item(c.data, 'projects', 'p1').roles
    const r = ok(c, { op: 'set_field', section: 'projects', item_id: 'p1', field: 'roles', value: [{ id: 'r-dev', disabled: true }], expect_rev: rev(roles) })
    expect(r.cls).toBe('replace')
    expect(item(applyPatches(c.data, r.patches).data, 'projects', 'p1').roles).toEqual([
      expect.objectContaining({ id: 'lr1', role_id: 'r-dev', disabled: true }),
    ])
  })
})

describe('fields the editor shows that agents could not reach', () => {
  it('disables an item (left out of every export) as a reviewed change, quoting what it read', () => {
    const c = ctx()
    const op = { op: 'set_field', section: 'projects', item_id: 'p2', field: 'disabled', value: true }
    expect(err(c, op)).toMatch(/expect_rev/)
    const r = ok(c, { ...op, expect_rev: rev(false) })
    expect(r.cls).toBe('replace')
    expect(item(applyPatches(c.data, r.patches).data, 'projects', 'p2').disabled).toBe(true)
  })

  it('writes the header, a single object, through set_text and set_field', () => {
    const c = ctx()
    const title = ok(c, { op: 'set_text', section: 'resume', item_id: 'me', field: 'title', locale: 'no', text: 'Rådgiver' })
    const phone = ok(c, { op: 'set_field', section: 'resume', item_id: 'me', field: 'phone', value: '+47 900 00 000' })
    const out = applyEntries(c.data, [title.patches, phone.patches])
    expect(out.stale).toEqual([])
    const resume = out.data.resume as Rec
    expect(Array.isArray(resume)).toBe(false)
    expect((resume.title as Rec).no).toBe('Rådgiver')
    expect(resume.phone).toBe('+47 900 00 000')
    expect(title.label).toMatch(/Kari Nordmann$/)
    expect(phone.cls).toBe('replace')
    expect(err(c, { op: 'set_text', section: 'resume', item_id: 'me', field: 'title', locale: 'en', text: 'Partner' })).toMatch(/expect_rev/)
    expect(err(c, { op: 'set_field', section: 'resume', item_id: 'me', field: 'email', value: 'not-an-email' })).toMatch(/email/)
    expect(err(c, { op: 'set_field', section: 'resume', item_id: 'me', field: 'profile_photo', value: 'data:image/svg+xml;base64,PHN2Zz4=' })).toMatch(/PNG/)
  })

  it('edits a reference and dates a confirmed consent', () => {
    const c = ctx()
    const ref = item(c.data, 'references', 'ref1')
    const r = ok(c, { op: 'set_field', section: 'references', item_id: 'ref1', field: 'consent_status', value: 'confirmed', expect_rev: rev(ref.consent_status ?? null) })
    const out = item(applyPatches(c.data, r.patches).data, 'references', 'ref1')
    expect(out.consent_status).toBe('confirmed')
    expect(typeof out.consent_confirmed_at).toBe('string')
    expect(ok(c, { op: 'add_item', section: 'references', fields: { name: 'Per', email: 'per@example.com' } }).cls).toBe('add')
  })

  it('adds a cover letter, keeping its body as plain paragraphs', () => {
    const c = ctx()
    const r = ok(c, { op: 'add_item', section: 'cover_letters', fields: { name: 'Statnett', body: 'First.\nSecond.' } })
    const insert = r.patches[0]
    if (insert.kind !== 'insert_item') throw new Error('expected an insert')
    expect((insert.item.body as Rec).en).toBe('First.\n\nSecond.')
  })

  it('sets a skill\'s own fields and a skill category\'s name', () => {
    const c = ctx()
    const out = applyEntries(c.data, [
      ok(c, { op: 'set_field', section: 'skills', item_id: 's-go', field: 'proficiency', value: 4, expect_rev: rev(0) }).patches,
      ok(c, { op: 'set_field', section: 'skills', item_id: 's-go', field: 'is_highlighted', value: true, expect_rev: rev(false) }).patches,
      ok(c, { op: 'set_text', section: 'skill_categories', item_id: 'cat-1', field: 'name', locale: 'no', text: 'Språk' }).patches,
    ])
    expect(out.stale).toEqual([])
    expect(item(out.data, 'skills', 's-go')).toMatchObject({ proficiency: 4, is_highlighted: true })
    expect(item(out.data, 'skill_categories', 'cat-1').name).toEqual({ en: 'Languages', no: 'Språk' })
    expect(err(c, { op: 'set_field', section: 'skills', item_id: 's-go', field: 'proficiency', value: 9 })).toMatch(/0-5/)
  })
})

describe('removals need a reason, and take their references', () => {
  it('removing an industry through remove_item unlinks it from every project', () => {
    const c = ctx()
    expect(err(c, { op: 'remove_item', section: 'industries', item_id: 'i-bank' })).toMatch(/needs a "why"/)
    const r = ok(c, { op: 'remove_item', section: 'industries', item_id: 'i-bank', why: WHY })
    expect(r.cls).toBe('replace')
    const out = applyEntries(c.data, [r.patches]).data
    expect((out.industries as Rec[]).map((i) => i.id)).toEqual(['i-pub'])
    expect(item(out, 'projects', 'p1').industries).toEqual([])
  })

  it('removing a skill category uncategorises its skills', () => {
    const c = ctx()
    expect(err(c, { op: 'remove_item', section: 'skill_categories', item_id: 'cat-1' })).toMatch(/needs a "why"/)
    const out = applyEntries(c.data, [ok(c, { op: 'remove_item', section: 'skill_categories', item_id: 'cat-1', why: 'Folded into Programming' }).patches]).data
    expect(out.skill_categories).toEqual([])
    expect(item(out, 'skills', 's-go').category_id).toBeNull()
  })
})

describe('reorder', () => {
  it('needs the order it read, and moves the listed items among the places they hold', () => {
    const c = ctx()
    const order = orderRev(c.data, 'projects')!
    expect(err(c, { op: 'reorder', section: 'projects', item_ids: ['p3', 'p1'] })).toMatch(/order_rev/)
    expect(err(c, { op: 'reorder', section: 'projects', item_ids: ['p3', 'p1'], expect_rev: rev(['p2', 'p1', 'p3']) })).toMatch(/stale/)
    const r = ok(c, { op: 'reorder', section: 'projects', item_ids: ['p3', 'p1'], expect_rev: order })
    expect(r.cls).toBe('replace')
    const out = applyEntries(c.data, [r.patches]).data
    const sorted = [...(out.projects as Rec[])].sort((a, b) => (a.sort_order as number) - (b.sort_order as number)).map((p) => p.id)
    expect(sorted).toEqual(['p3', 'p2', 'p1'])
    const e = entry(r)
    expect(entryAction(e)).toBe('reorders')
    expect(entryPreview(e, { data: c.data as never, locale: 'en' })).toEqual({ before: 'Acme, Globex', after: 'Globex, Acme' })
    const cs = { id: 'cs1', status: 'pending', created_at: '2026-01-01', entries: [e] } as unknown as Changeset
    expect(groupPending([cs], ['en'])).toHaveLength(1)
  })

  it('refuses the order it already has, unknown ids, and the header', () => {
    const c = ctx()
    const order = orderRev(c.data, 'projects')!
    expect(err(c, { op: 'reorder', section: 'projects', item_ids: ['p1', 'p2'], expect_rev: order })).toMatch(/already the order/)
    expect(err(c, { op: 'reorder', section: 'projects', item_ids: ['p1', 'nope'], expect_rev: order })).toMatch(/no projects item/)
    expect(err(c, { op: 'reorder', section: 'resume', item_ids: ['me', 'me2'] })).toMatch(/cannot reorder/)
    expect(orderRev(c.data, 'resume')).toBeNull()
  })
})
