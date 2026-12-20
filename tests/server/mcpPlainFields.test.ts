/**
 * Plain (non-localized) fields over MCP: every one readable in get_items and
 * writable through set_field / add_item, and every change ALWAYS a person's
 * call. Before this, a publication's link and category (and two dozen fields
 * like them) could not be read at all and could be set only when an agent
 * created the item.
 */

import { describe, it, expect } from 'vitest'
import { resolveOp, type OpContext } from '../../server/mcp/ops'
import { rev, itemView, itemMatches, itemLabel } from '../../server/mcp/digest'
import { SCALAR_FIELDS } from '../../server/mcp/scalars'
import { applyPatches, invertPatch, type Patch } from '../../shared/agentPatches'
import {
  emptyStore, makeProject, makePublication, makeWork, makeRole, makeSpokenLanguage, makeKQ, makeKeyCompetency, makeCourse, makeSkill, makeRecommendation,
} from '../fixtures'

type Rec = Record<string, unknown>

function ctx(over: Partial<OpContext> = {}): OpContext {
  const s = emptyStore() as unknown as Rec
  s.publications = [makePublication({ id: 'pub1', title: { en: 'Paper' }, url: null, category: null })]
  s.projects = [makeProject({ id: 'p1', external_url: 'https://old.example/', contacts: [] })]
  s.work_experiences = [makeWork({ id: 'w1', employer: { en: 'Acme' } })]
  s.roles = [makeRole({ id: 'r1' })]
  s.skills = [makeSkill({ id: 's1' })]
  s.courses = [makeCourse({ id: 'c1' })]
  s.spoken_languages = [makeSpokenLanguage({ id: 'l1', name: { en: 'Norwegian' }, level: { en: 'Native' } })]
  s.key_competencies = [makeKeyCompetency({ id: 'kc1' }), makeKeyCompetency({ id: 'kc2' })]
  s.key_qualifications = [makeKQ({ id: 'k1', competency_ids: ['kc1'] })]
  return { data: s, locales: ['en', 'no'], primary: 'en', writableLocales: null, ownUnreviewed: new Map(), ...over }
}

/** The agent's record of `ids`: each exactly as it stands now, so untouched since. */
function asLeft(data: Rec, ids: string[]): Map<string, Rec> {
  const out = new Map<string, Rec>()
  for (const v of Object.values(data)) {
    if (!Array.isArray(v)) continue
    for (const x of v as Rec[]) if (x && ids.includes(String(x.id))) out.set(String(x.id), x)
  }
  return out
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
const item = (c: OpContext, section: string, id: string) => (c.data[section] as Rec[]).find((x) => x.id === id)!

describe("a publication's link and category (the reported gap)", () => {
  it('reads both in get_items, empty ones as null with a rev', () => {
    const c = ctx()
    const v = itemView('publications', item(c, 'publications', 'pub1'), c.locales, { primary: 'en' })
    expect(v.values).toMatchObject({
      url: { value: null, rev: rev(null) },
      category: { value: null, rev: rev(null) },
      publication_type: { value: 'article' },
      co_authors: { value: [] },
    })
  })

  it('proposes setting them, always for review, and the proposal applies', () => {
    const c = ctx()
    const url = ok(c, { op: 'set_field', section: 'publications', item_id: 'pub1', field: 'url', value: 'https://doi.example/x' })
    const cat = ok(c, { op: 'set_field', section: 'publications', item_id: 'pub1', field: 'category', value: 'architecture_design' })
    expect(url.cls).toBe('replace')
    expect(cat.cls).toBe('replace')
    expect(url.label).toMatch(/^Set Link — Paper/)
    const r = applyPatches(c.data, [...url.patches, ...cat.patches])
    expect(r.stale).toEqual([])
    expect(item({ ...c, data: r.data }, 'publications', 'pub1')).toMatchObject({ url: 'https://doi.example/x', category: 'architecture_design' })
  })
})

describe('set_field', () => {
  it('is reviewed even when the field is empty, but not on the token\'s own unreviewed item', () => {
    expect(ok(ctx(), { op: 'set_field', section: 'courses', item_id: 'c1', field: 'category', value: 'finance' }).cls).toBe('replace')
    const own = ctx()
    own.ownUnreviewed = asLeft(own.data, ['c1'])
    expect(ok(own, { op: 'set_field', section: 'courses', item_id: 'c1', field: 'category', value: 'finance' }).cls).toBe('add')
  })

  it('replaces a value that is set with or without a rev, and refuses a stale one', () => {
    const c = ctx()
    const op = { op: 'set_field', section: 'projects', item_id: 'p1', field: 'external_url', value: 'https://new.example/' }
    expect(ok(c, op).patches[0]).toMatchObject({ before: 'https://old.example/', after: 'https://new.example/' })
    expect(err(c, { ...op, expect_rev: rev('https://older.example/') })).toMatch(/stale/)
    expect(ok(c, { ...op, expect_rev: rev('https://old.example/') }).label).toMatch(/^Change Link/)
  })

  it('clears with null, and refuses a no-op', () => {
    const c = ctx()
    expect(ok(c, { op: 'set_field', section: 'projects', item_id: 'p1', field: 'external_url', value: null, expect_rev: rev('https://old.example/') }).label).toMatch(/^Clear/)
    expect(err(c, { op: 'set_field', section: 'publications', item_id: 'pub1', field: 'url', value: null })).toMatch(/unchanged/)
    // '' and null are both "nothing": still a no-op.
    expect(err(c, { op: 'set_field', section: 'publications', item_id: 'pub1', field: 'url', value: '' })).toMatch(/unchanged/)
  })

  it('validates every kind', () => {
    const c = ctx()
    const bad: Array<[string, string, string, unknown, RegExp]> = [
      ['a non-http link', 'publications', 'url', 'javascript:alert(1)', /http\(s\) URL/],
      ['an unknown category', 'publications', 'category', 'astrology', /one of/],
      ['an unknown publication type', 'publications', 'publication_type', 'poem', /one of/],
      ['co-authors that are not a list', 'publications', 'co_authors', 'Ann', /list/],
      ['a fraction of a team', 'projects', 'team_size', 2.5, /whole number/],
      ['allocation over 100', 'projects', 'percent_allocated', 120, /whole number/],
      ['a country name', 'projects', 'location_country_code', 'Norway', /ISO/],
      ['an employer that does not exist', 'projects', 'work_experience_id', 'ghost', /existing work_experiences/],
      ['a bool as text', 'projects', 'use_anonymized', 'yes', /true or false/],
      ['a contact without a name', 'projects', 'contacts', [{ phone: '1' }], /name/],
      ['a contact with a bad email', 'projects', 'contacts', [{ name: 'A', email: 'nope' }], /email/],
      ['two primary contacts', 'projects', 'contacts', [{ name: 'A', primary: true }, { name: 'B', primary: true }], /one contact/],
    ]
    for (const [name, section, field, value, re] of bad) {
      const id = (c.data[section] as Rec[])[0].id
      expect(err(c, { op: 'set_field', section, item_id: id, field, value }), name).toMatch(re)
    }
  })

  it('reads id lists against what exists, and keeps their order without repeats', () => {
    const c = ctx()
    expect(err(c, { op: 'set_field', section: 'key_qualifications', item_id: 'k1', field: 'competency_ids', value: ['ghost'] })).toMatch(/not an existing key_competencies id/)
    // A registry list also takes names; an id that matches nothing is refused, never turned into a name.
    expect(err(c, { op: 'set_field', section: 'work_experiences', item_id: 'w1', field: 'role_ids', value: ['0b6f0c0e-1111-4222-8333-944455556666'] })).toMatch(/no role with id/)
    const r = ok(c, { op: 'set_field', section: 'key_qualifications', item_id: 'k1', field: 'competency_ids', value: ['kc2', 'kc1', 'kc2'], expect_rev: rev(['kc1']) })
    expect(r.patches[0]).toMatchObject({ kind: 'set_value', after: ['kc2', 'kc1'] })
  })

  it('takes CEFR levels on a spoken language, which is now a section of its own', () => {
    const c = ctx()
    const r = ok(c, { op: 'set_field', section: 'spoken_languages', item_id: 'l1', field: 'cefr', value: { reading: 'C2', writing: 'C1' } })
    expect(r.patches[0]).toMatchObject({ after: { reading: 'C2', writing: 'C1' } })
    expect(err(c, { op: 'set_field', section: 'spoken_languages', item_id: 'l1', field: 'cefr', value: { reading: 'D1' } })).toMatch(/A1/)
    expect(err(c, { op: 'set_starred', section: 'spoken_languages', item_id: 'l1', starred: true })).toBeTruthy()
  })

  it('keeps a contact\'s id when the list is edited in place', () => {
    const c = ctx()
    ;(item(c, 'projects', 'p1') as Rec).contacts = [{ id: 'pc1', name: 'Kari', role: {}, phone: null, email: null, primary: true }]
    const r = ok(c, {
      op: 'set_field', section: 'projects', item_id: 'p1', field: 'contacts',
      value: [{ name: 'Kari', phone: '+47 900', primary: true }, { name: 'Ola', role: 'CTO' }],
      expect_rev: rev((item(c, 'projects', 'p1') as Rec).contacts),
    })
    const after = (r.patches[0] as Extract<Patch, { kind: 'set_value' }>).after as Rec[]
    expect(after[0]).toMatchObject({ id: 'pc1', phone: '+47 900' })
    expect(after[1]).toMatchObject({ name: 'Ola', role: { en: 'CTO' }, primary: false })
    expect(after[1].id).not.toBe('pc1')
  })

  it('reads and proposes internal notes', () => {
    const c = ctx()
    const v = itemView('projects', item(c, 'projects', 'p1'), c.locales, { primary: 'en' })
    expect(v.values).toHaveProperty('internal_notes')
    expect(ok(c, { op: 'set_field', section: 'projects', item_id: 'p1', field: 'internal_notes', value: 'Ask about the\nrenewal' }).cls).toBe('replace')
  })

  it('points a text field, a date or an unknown name at the right op', () => {
    const c = ctx()
    expect(err(c, { op: 'set_field', section: 'publications', item_id: 'pub1', field: 'title', value: 'x' })).toMatch(/set_text/)
    expect(err(c, { op: 'set_field', section: 'publications', item_id: 'pub1', field: 'date', value: '2024' })).toMatch(/set_dates/)
    expect(err(c, { op: 'set_field', section: 'publications', item_id: 'pub1', field: 'nope', value: 'x' })).toMatch(/fields: url/)
  })
})

describe('the localized fields that were missing', () => {
  it('reads and proposes the anonymized customer and link text, and the language name and level', () => {
    const c = ctx()
    const anon = ok(c, { op: 'set_text', section: 'projects', item_id: 'p1', field: 'customer_anonymized', locale: 'en', text: 'A Nordic bank' })
    expect(anon.cls).toBe('replace')
    expect(ok(c, { op: 'set_text', section: 'projects', item_id: 'p1', field: 'external_url_label', locale: 'en', text: 'Case study' }).cls).toBe('replace')
    expect(ok(c, { op: 'set_text', section: 'spoken_languages', item_id: 'l1', field: 'level', locale: 'no', text: 'Morsmål' }).cls).toBe('replace')
    const v = itemView('spoken_languages', item(c, 'spoken_languages', 'l1'), c.locales, { primary: 'en' })
    expect(v.label).toBe('Norwegian')
    expect(v.fields).toHaveProperty('level')
  })
})

describe('add_item takes plain fields', () => {
  it('sets a new publication\'s link, category, type and co-authors in one op', () => {
    const r = ok(ctx(), {
      op: 'add_item', section: 'publications',
      fields: { title: 'New paper', url: 'https://doi.example/y', category: 'finance', publication_type: 'report', co_authors: ['Ann', 'Bo'], date: '2024-05' },
    })
    expect(r.cls).toBe('add')
    expect(r.patches[0]).toMatchObject({
      kind: 'insert_item',
      item: { url: 'https://doi.example/y', category: 'finance', publication_type: 'report', co_authors: ['Ann', 'Bo'], date: { year: 2024, month: 5 } },
    })
  })

  it('adds a spoken language', () => {
    const r = ok(ctx(), { op: 'add_item', section: 'spoken_languages', fields: { name: 'German', level: 'Conversational', cefr: { listening: 'B2' } } })
    expect(r.patches[0]).toMatchObject({ item: { name: { en: 'German' }, level: { en: 'Conversational' }, cefr: { listening: 'B2' } } })
  })

  it('refuses a bad plain value with the same message set_field gives', () => {
    expect(err(ctx(), { op: 'add_item', section: 'courses', fields: { name: 'Go', category: 'astrology' } })).toMatch(/category: one of/)
  })
})

describe('search reaches plain text', () => {
  it('finds a co-author, a grade-like line or a note', () => {
    const pub = makePublication({ id: 'x', co_authors: ['Ingrid Bergman'] }) as unknown as Rec
    expect(itemMatches('publications', pub, 'bergman')).toContain('co_authors')
  })
})

describe('the set_value patch', () => {
  const data = (v: unknown): Rec => ({ publications: [{ id: 'pub1', url: v }] })
  const patch = (before: unknown, after: unknown): Patch => ({ kind: 'set_value', section: 'publications', itemId: 'pub1', field: 'url', before, after })

  it('applies over any empty form, and goes stale once someone set a value', () => {
    for (const empty of [null, '', undefined]) expect(applyPatches(data(empty), [patch(null, 'https://a/')]).stale, String(empty)).toEqual([])
    expect(applyPatches(data('https://mine/'), [patch(null, 'https://a/')]).stale).toEqual([0])
  })

  it('reverts to exactly what it replaced', () => {
    const p = patch('https://old/', 'https://new/')
    const applied = applyPatches(data('https://old/'), [p]).data
    const back = applyPatches(applied, [invertPatch(p)])
    expect((back.data.publications as Rec[])[0].url).toBe('https://old/')
  })
})

describe('the table', () => {
  it('describes every field with a label and a kind', () => {
    for (const [section, fields] of Object.entries(SCALAR_FIELDS)) {
      for (const f of fields) {
        expect(f.label, `${section}.${f.key}`).toBeTruthy()
        if (f.kind === 'enum') expect(f.values?.length, `${section}.${f.key}`).toBeGreaterThan(0)
        if (f.kind === 'ref' || f.kind === 'ids') expect(f.target, `${section}.${f.key}`).toBeTruthy()
      }
    }
  })
})

describe('linked values and labels name things, never just ids', () => {
  it('a change to a linked list is labelled by what it adds or removes', () => {
    const c = ctx()
    ;(c.data.roles as Rec[]).push(makeRole({ id: 'r2' }) as unknown as Rec)
    item(c, 'work_experiences', 'w1').role_ids = ['r1']
    const base = { op: 'set_field', section: 'work_experiences', item_id: 'w1', field: 'role_ids', expect_rev: rev(['r1']) }
    expect(ok(c, { ...base, value: ['r1', 'r2'] }).label).toMatch(/^Add to Roles — Acme/)
    expect(ok(c, { ...base, value: [] }).label).toMatch(/^Remove from Roles/)
    expect(ok(c, { ...base, value: ['r2'] }).label).toMatch(/^Change Roles/)
    item(c, 'work_experiences', 'w1').role_ids = ['r1', 'r2']
    expect(ok(c, { ...base, expect_rev: rev(['r1', 'r2']), value: ['r2', 'r1'] }).label).toMatch(/^Reorder Roles/)
  })

  it('get_items carries the names behind an id list and a single ref', () => {
    const c = ctx()
    item(c, 'work_experiences', 'w1').role_ids = ['r1', 'gone']
    ;(c.data.roles as Rec[])[0].name = { en: 'Architect', no: 'Arkitekt' }
    const w = itemView('work_experiences', item(c, 'work_experiences', 'w1'), c.locales, { primary: 'no', data: c.data })
    expect((w.values as Rec).role_ids).toMatchObject({ value: ['r1', 'gone'], names: ['Arkitekt'] })

    item(c, 'projects', 'p1').work_experience_id = 'w1'
    const p = itemView('projects', item(c, 'projects', 'p1'), c.locales, { primary: 'en', data: c.data })
    expect((p.values as Rec).work_experience_id).toMatchObject({ value: 'w1', name: 'Acme' })
  })

  it('a recommendation or profile with no identity text is labelled by what it says, not its id', () => {
    const rec = makeRecommendation({ id: 'rec1', recommender_title: {}, relationship: {}, recommender_name: 'Jane Colleague' })
    expect(itemLabel('recommendations', rec as unknown as Rec, 'en')).toBe('Jane Colleague')
    const kq = makeKQ({ id: 'k9', tag_line: {}, summary: { en: '<p>Twenty years of building payment systems for Nordic banks and insurers.</p>' } })
    const label = itemLabel('key_qualifications', kq as unknown as Rec, 'en')
    expect(label).toMatch(/^Twenty years of building/)
    expect(label.length).toBeLessThanOrEqual(60)
    expect(itemLabel('key_qualifications', { id: 'bare' }, 'en')).toBe('bare')
  })

  it('a new item still needs its own name — prose alone does not make one', () => {
    const c = ctx()
    expect(err(c, { op: 'add_item', section: 'key_qualifications', fields: { summary: 'Only a description.' } }))
      .toMatch(/needs at least its name\/title/)
  })
})
