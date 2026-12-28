// @vitest-environment jsdom
/**
 * What an agent can propose about a view, a highlight and the languages: the
 * things a person can do in the editor that had no op. Each is reversible,
 * quotes what it read, and a removal says why.
 */

import { describe, it, expect } from 'vitest'
import { resolveOp, orderRev, type OpContext } from '../../server/mcp/ops'
import { rev } from '../../server/mcp/digest'
import { applyEntries, invertEntry } from '../../shared/agentPatches'
import { entryAction, entryPreview } from '../../src/lib/agents/agentInbox'
import { DEFAULT_VIEW_HEADER, withHeaderDefaults } from '../../src/lib/views/viewHeader'
import { buildViewHtml } from '../../src/lib/export/viewHtml'
import type { ChangesetEntry } from '../../src/lib/agents/agentApi'
import type { ResumeStore, ResumeView } from '../../shared/types'
import { emptyStore, makeKQ, makeKeyCompetency, makeProject, makeResume, makeView } from '../fixtures'

type Rec = Record<string, unknown>
const WHY = 'no longer relevant to this reader'

function ctx(): OpContext {
  const s = emptyStore() as unknown as Rec
  s.resume = makeResume({ id: 'me', supported_locales: ['en', 'no'] })
  s.projects = [
    makeProject({ id: 'p1', customer: { en: 'Acme' }, sort_order: 0, highlights: [{ en: 'One' }, { en: 'Two', no: 'To' }, { en: 'Three' }] }),
    makeProject({ id: 'p2', customer: { en: 'Globex' }, sort_order: 1 }),
  ]
  s.key_competencies = [makeKeyCompetency({ id: 'c1' }), makeKeyCompetency({ id: 'c2' })]
  s.key_qualifications = [makeKQ({ id: 'k1', tag_line: { en: 'Architect' }, summary: { en: '<p>Master</p>' }, competency_ids: ['c1'] })]
  s.views = [
    makeView({
      id: 'v1', name: 'Board', sort_order: 0, header: structuredClone(DEFAULT_VIEW_HEADER), force_anonymized: true,
      sections: [
        { key: 'projects', detail: 'full', sort_order: 0, sort: 'alpha', style: { density: 'compact', heading_text: { en: 'Work' } } },
        { key: 'courses', detail: 'full', sort_order: 1 },
      ],
    } as Partial<ResumeView>),
    makeView({ id: 'v2', name: 'Sales', sort_order: 1 } as Partial<ResumeView>),
  ]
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
const view = (data: Rec, id = 'v1') => (data.views as Rec[]).find((v) => v.id === id)!
const viewRev = (c: OpContext) => rev(view(c.data))
/** Applies the op and checks that undoing it restores what was there. */
function applied(c: OpContext, op: Rec): Rec {
  const r = ok(c, op)
  const done = applyEntries(c.data, [r.patches])
  expect(done.stale).toEqual([])
  const undone = applyEntries(done.data, [invertEntry(r.patches)])
  expect(undone.stale).toEqual([])
  // A restored view keeps its sort_order but goes to the end of the array, and
  // a view that had no profile package gets an explicit null: both read the same.
  const clean = (d: Rec) => {
    const views = [...(d.views as Rec[])].sort((a, b) => String(a.id).localeCompare(String(b.id)))
    return JSON.parse(JSON.stringify({ ...d, views }, (k, v) => (k === 'updated_at' || (k === 'profile' && v === null) ? undefined : v))) as Rec
  }
  expect(clean(undone.data)).toEqual(clean(c.data))
  return done.data
}

describe('highlights', () => {
  const h = (c: OpContext) => rev((c.data.projects as Rec[])[0].highlights)

  it('removes one, says so in the inbox, and undo puts it back in its place', () => {
    const c = ctx()
    const op = { op: 'remove_highlight', item_id: 'p1', index: 1, expect_rev: h(c), why: WHY }
    expect((applied(c, op).projects as Rec[])[0].highlights).toEqual([{ en: 'One' }, { en: 'Three' }])
    const r = ok(c, op)
    expect(r.cls).toBe('replace')
    expect(entryAction(entry(r))).toBe('removes')
    expect(entryPreview(entry(r)).before).toBe('Two / To')
  })

  it('removes one of two that say the same, and undo brings that one back', () => {
    const c = ctx()
    ;(c.data.projects as Rec[])[0].highlights = [{ en: 'Same' }, { en: 'Other' }, { en: 'Same' }]
    const op = { op: 'remove_highlight', item_id: 'p1', index: 0, expect_rev: h(c), why: WHY }
    // `applied` also undoes the op and checks the document is as it was.
    expect((applied(c, op).projects as Rec[])[0].highlights).toEqual([{ en: 'Other' }, { en: 'Same' }])
    expect(ok(c, op).patches[0]).toMatchObject({ kind: 'remove_list_entry', at: 0, others: 1 })
    // A highlight nothing else repeats carries no count.
    expect('others' in ok(c, { ...op, index: 1 }).patches[0]).toBe(false)
  })

  it('needs the rev, a reason and an index that exists', () => {
    const c = ctx()
    expect(err(c, { op: 'remove_highlight', item_id: 'p1', index: 0, why: WHY })).toMatch(/expect_rev/)
    expect(err(c, { op: 'remove_highlight', item_id: 'p1', index: 0, expect_rev: h(c) })).toMatch(/why/)
    expect(err(c, { op: 'remove_highlight', item_id: 'p1', index: 3, expect_rev: h(c), why: WHY })).toMatch(/0-2/)
  })

  it('reorders them, naming each in the inbox', () => {
    const c = ctx()
    const op = { op: 'reorder_highlights', item_id: 'p1', order: [2, 0, 1], expect_rev: h(c) }
    expect(((applied(c, op).projects as Rec[])[0].highlights as Rec[]).map((x) => x.en)).toEqual(['Three', 'One', 'Two'])
    expect(entryPreview(entry(ok(c, op)))).toEqual({ before: 'One, Two, Three', after: 'Three, One, Two' })
    expect(entryAction(entry(ok(c, op)))).toBe('reorders')
    for (const order of [[0, 1], [0, 0, 1], [0, 1, 7], [0, 1, 'length']]) {
      expect(err(c, { ...op, order })).toMatch(/every index/)
    }
  })
})

describe('views', () => {
  it('removes one only with its rev and a reason, always as a proposal', () => {
    const c = ctx()
    const op = { op: 'remove_view', view_id: 'v1', expect_rev: viewRev(c), why: WHY }
    expect((applied(c, op).views as Rec[]).map((v) => v.id)).toEqual(['v2'])
    expect(ok({ ...c, ownUnreviewed: new Map([['v1', view(c.data)]]) }, op).cls).toBe('replace')
    expect(entryAction(entry(ok(c, op)))).toBe('removes')
    expect(err(c, { ...op, expect_rev: undefined })).toMatch(/expect_rev/)
    expect(err(c, { ...op, why: '' })).toMatch(/why/)
  })

  it('reorders the list', () => {
    const c = ctx()
    const after = applied(c, { op: 'reorder', section: 'views', item_ids: ['v2', 'v1'], expect_rev: orderRev(c.data, 'views') })
    expect(view(after, 'v2').sort_order).toBe(0)
  })

  it('keeps a section\'s styling and sort when update_view changes the section list', () => {
    const c = ctx()
    const after = applied(c, { op: 'update_view', view_id: 'v1', expect_rev: viewRev(c), sections: [{ key: 'courses' }, { key: 'projects', detail: 'summary' }] })
    expect((view(after).sections as Rec[]).find((s) => s.key === 'projects'))
      .toMatchObject({ detail: 'summary', sort: 'alpha', style: { density: 'compact', heading_text: { en: 'Work' } } })
  })

  it('changes single settings, clears one with null, and shows the values in the inbox', () => {
    const c = ctx()
    const op = {
      op: 'set_view_style', view_id: 'v1', expect_rev: viewRev(c),
      style: { page_margin: 'tight' }, footer: { note: { no: 'Fortrolig' } },
      section: 'projects', section_style: { density: null, heading_text: { no: 'Arbeid' }, link_lead: '{case_study}' },
    }
    const v = view(applied(c, op))
    expect(v.style).toMatchObject({ page_margin: 'tight' })
    expect((v.sections as Rec[])[0].style).toEqual({ heading_text: { en: 'Work', no: 'Arbeid' }, link_lead: '{case_study}' })
    const p = entryPreview(entry(ok(c, op)))
    expect(p.after).toContain('style page margin: tight')
    expect(p.after).toContain('sections: projects style heading text no: Arbeid')
    expect(p.before).toContain('sections: projects style density: compact')
  })

  it('refuses a setting or value that does not exist', () => {
    const c = ctx()
    const set = (x: Rec) => err(c, { op: 'set_view_style', view_id: 'v1', expect_rev: viewRev(c), ...x })
    expect(set({ style: { margin: 'tight' } })).toMatch(/no setting "margin"/)
    expect(set({ style: { toString: 'x' } })).toMatch(/no setting/)
    expect(set({ style: { accent_color: 'red;}' } })).toMatch(/#RRGGBB/)
    expect(set({ style: { heading_font: 'Comic Sans' } })).toMatch(/one of/)
    expect(set({ style: { heading_separator: 'a\u0000b' } })).toMatch(/plain text/)
    expect(set({ section: 'projects', section_style: { full_parts: [{ key: 'dates' }] } })).toMatch(/group/)
    expect(set({ section_style: { density: 'compact' } })).toMatch(/section/)
    expect(set({})).toMatch(/needs style/)
  })

  it('hides the parts an arranged list leaves out, in what the view prints', () => {
    const c = ctx()
    const after = applied(c, {
      op: 'set_view_style', view_id: 'v1', expect_rev: viewRev(c), section: 'projects',
      section_style: { full_parts: [{ key: 'name', group: 'heading' }, { key: 'highlights', group: 'content' }] },
    })
    const html = buildViewHtml(after as unknown as ResumeStore, view(after) as unknown as ResumeView, 'en')
    expect(html).toContain('Two')
    const before = buildViewHtml(c.data as unknown as ResumeStore, view(c.data) as unknown as ResumeView, 'en')
    expect(before).not.toContain('Two')
  })

  it('arranges a section\'s items for this view only', () => {
    const c = ctx()
    const op = { op: 'set_view_style', view_id: 'v1', expect_rev: viewRev(c), section: 'projects', item_order: ['p2'] }
    expect((view(applied(c, op)).sections as Rec[])[0]).toMatchObject({ sort: 'view', order: ['p2', 'p1'] })
    expect(err(c, { ...op, item_order: ['nope'] })).toMatch(/not found: nope/)
  })

  it('changes header rows in place', () => {
    const c = ctx()
    const v = view(applied(c, { op: 'set_view_style', view_id: 'v1', expect_rev: viewRev(c), header: { photo_shape: 'circle', fields: [{ key: 'linkedin', show: true, label: 'LinkedIn:' }] } }))
    const header = v.header as Rec
    const row = (header.fields as Rec[]).find((f) => f.key === 'linkedin')!
    expect(row).toMatchObject({ show: true, label: { en: 'LinkedIn: ' } })
    expect(header.photo_shape).toBe('circle')
    expect((header.fields as Rec[]).map((f) => f.key)).toEqual(DEFAULT_VIEW_HEADER.fields.map((f) => f.key))
  })

  it('styling a section the view does not list leaves it printing as it did', () => {
    // An unlisted section prints in full (a view saved before the section
    // existed); only the two that start off stay off.
    const c = ctx()
    const style = (section: string) => (view(applyEntries(c.data, [ok(c, {
      op: 'set_view_style', view_id: 'v1', expect_rev: viewRev(c), section, section_style: { density: 'compact' },
    }).patches]).data).sections as Rec[]).find((s) => s.key === section)!
    expect(style('educations')).toMatchObject({ detail: 'full', style: { density: 'compact' } })
    expect(style('skill_matrix')).toMatchObject({ detail: 'off' })
  })

  it('on a view that stores no header, changing one row leaves the default rows showing', () => {
    // A view an agent just created has no header: it prints the default rows.
    // Storing only the row the agent named would hide phone, email and location.
    const c = ctx()
    delete view(c.data).header
    const op = { op: 'set_view_style', view_id: 'v1', expect_rev: viewRev(c), header: { fields: [{ key: 'linkedin', show: true }] } }
    const data = applyEntries(c.data, [ok(c, op).patches]).data
    const rows = (view(data).header as Rec).fields as Rec[]
    expect(rows.map((f) => f.key)).toEqual(DEFAULT_VIEW_HEADER.fields.map((f) => f.key))
    const shown = withHeaderDefaults(view(data).header as never).fields.filter((f) => f.show).map((f) => f.key)
    expect(shown).toEqual(['phone', 'email', 'location', 'languages', 'linkedin'])
    expect(rows.find((f) => f.key === 'email')).toMatchObject({ same_line: true, sort_order: 1 })
  })

  it('words the description and competencies for one view, and takes them from the profile again', () => {
    const c = ctx()
    const data = applied(c, { op: 'update_view', view_id: 'v1', expect_rev: viewRev(c), description: 'For the board', competency_ids: ['c2'] })
    expect(view(data).profile).toMatchObject({ summary: { en: '<p>For the board</p>' }, competency_ids: ['c2'] })
    const c2 = { ...c, data }
    const back = applyEntries(data, [ok(c2, { op: 'update_view', view_id: 'v1', expect_rev: viewRev(c2), follow_profile: ['description', 'competency_ids'] }).patches]).data
    expect(view(back).profile).toBeNull()
  })

  it('never turns anonymization off or changes contact details without a person, even on the agent\'s own view', () => {
    const c = ctx()
    const own = { ...c, ownUnreviewed: new Map([['v1', view(c.data)]]) }
    const op = { op: 'update_view', view_id: 'v1', expect_rev: viewRev(c) }
    expect(ok(own, { ...op, force_anonymized: false }).cls).toBe('replace')
    expect(ok(own, { ...op, export_locale: 'no' }).cls).toBe('add')
    const style = { op: 'set_view_style', view_id: 'v1', expect_rev: viewRev(c) }
    expect(ok(own, { ...style, style: { page_margin: 'tight' } }).cls).toBe('add')
    expect(ok(own, { ...style, header: { email_override: 'a@example.com' } }).cls).toBe('replace')
    expect(ok(c, { op: 'create_view', name: 'Copy', base_view_id: 'v1', force_anonymized: false }).cls).toBe('replace')
    expect(ok(c, { op: 'create_view', name: 'Copy', base_view_id: 'v1' }).cls).toBe('add')
  })

  it('says in its label why a copy that unhides client names waits for a person', () => {
    // The inbox shows a new view by its label and name alone: without the
    // reason there, the change waits and nothing says why.
    const c = ctx()
    expect(ok(c, { op: 'create_view', name: 'Copy', base_view_id: 'v1', force_anonymized: false }).label)
      .toBe('Create view "Copy", showing the client names its base view hides')
    expect(ok(c, { op: 'create_view', name: 'Copy', base_view_id: 'v1' }).label).toBe('Create view "Copy"')
  })
})

describe('languages', () => {
  it('adds one the app offers, as a proposal', () => {
    const c = ctx()
    expect((applied(c, { op: 'add_language', locale: 'de' }).resume as Rec).supported_locales).toEqual(['en', 'no', 'de'])
    expect(ok(c, { op: 'add_language', locale: 'de' }).cls).toBe('replace')
    expect(err(c, { op: 'add_language', locale: 'no' })).toMatch(/already/)
    expect(err(c, { op: 'add_language', locale: 'xx' })).toMatch(/one of/)
    expect(err({ ...c, writableLocales: ['en'] }, { op: 'add_language', locale: 'de' })).toMatch(/not writable/)
  })
})
