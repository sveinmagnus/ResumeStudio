/**
 * The op validator: every op × its classification, and every way an op can be
 * wrong. Classification is the safety boundary — an op classed `add` lands
 * directly from an apply-tier agent, so a replacement misclassed as an
 * addition is an agent rewriting a person's text unseen.
 */

import { describe, it, expect } from 'vitest'
import { resolveOp, parseYearMonth, type OpContext } from '../../server/mcp/ops'
import { rev, storedText, richToText } from '../../server/mcp/digest'
import { emptyStore, makeProject, makeView, makeKQ, makeSkill, makeCourse } from '../fixtures'

type Rec = Record<string, unknown>

function ctx(over: Partial<OpContext> = {}): OpContext {
  const s = emptyStore() as unknown as Rec
  s.projects = [
    makeProject({ id: 'p1', long_description: { en: '<p>Existing</p>' }, highlights: [{ en: 'One' }], skills: [] }),
    makeProject({ id: 'p2', customer: { en: 'Initech' }, start: { year: 2021, month: 3 } }),
  ]
  s.skills = [makeSkill({ id: 's1', name: { en: 'Kubernetes', no: 'Kubernetes' } })]
  s.key_qualifications = [makeKQ({ id: 'k1' }), makeKQ({ id: 'k2' })]
  s.courses = [makeCourse({ id: 'c1' })]
  s.views = [makeView({ id: 'v1', name: 'Base' })]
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

describe('classification — what may land without a person', () => {
  const c = ctx()
  const cases: Array<[string, Rec, 'add' | 'replace']> = [
    ['filling an empty prose slot', { op: 'set_text', section: 'projects', item_id: 'p1', field: 'long_description', locale: 'no', text: 'Ny' }, 'add'],
    ['replacing existing prose', { op: 'set_text', section: 'projects', item_id: 'p1', field: 'long_description', locale: 'en', text: 'New', expect_rev: rev('<p>Existing</p>') }, 'replace'],
    ['filling an EMPTY identity slot is still a person\'s call', { op: 'set_text', section: 'projects', item_id: 'p1', field: 'customer_x', locale: 'no', text: 'x' }, 'replace'],
    ['adding a highlight', { op: 'add_highlight', item_id: 'p1', text: 'Two' }, 'add'],
    ['adding an item', { op: 'add_item', section: 'courses', fields: { name: 'Go', start: '2024' } }, 'add'],
    ['linking a skill', { op: 'link', item_id: 'p1', kind: 'skill', name: 'Rust' }, 'add'],
    ['starring', { op: 'set_starred', section: 'projects', item_id: 'p1', starred: true }, 'replace'],
    ['changing dates', { op: 'set_dates', section: 'projects', item_id: 'p1', dates: { end: null } }, 'replace'],
    ['removing', { op: 'remove_item', section: 'projects', item_id: 'p1', why: 'Duplicated elsewhere' }, 'replace'],
    ['creating a view', { op: 'create_view', name: 'New' }, 'add'],
    ['changing an existing view', { op: 'update_view', view_id: 'v1', expect_rev: rev((c.data.views as Rec[])[0]), name: 'X' }, 'replace'],
  ]
  for (const [name, op, cls] of cases) {
    it(`${name}`, () => {
      if (op.field === 'customer_x') {
        // An empty identity slot: customer in a locale it does not have.
        const c2 = ctx()
        ;((c2.data.projects as Rec[])[0].customer as Rec) = { en: 'Acme' }
        expect(ok(c2, { ...op, field: 'customer' }).cls).toBe(cls)
        return
      }
      expect(ok(c, op).cls).toBe(cls)
    })
  }

  it("editing the agent's own unreviewed addition stays an addition", () => {
    const c2 = ctx()
    c2.ownUnreviewed = asLeft(c2.data, ['p1', 'v1'])
    expect(ok(c2, { op: 'set_text', section: 'projects', item_id: 'p1', field: 'long_description', locale: 'en', text: 'New', expect_rev: rev('<p>Existing</p>') }).cls).toBe('add')
    expect(ok(c2, { op: 'set_dates', section: 'projects', item_id: 'p1', dates: { end: null } }).cls).toBe('add')
    expect(ok(c2, { op: 'update_view', view_id: 'v1', expect_rev: rev((c2.data.views as Rec[])[0]), name: 'Y' }).cls).toBe('add')
    // A removal never is, even of its own item.
    expect(ok(c2, { op: 'remove_item', section: 'projects', item_id: 'p1', why: 'Added by mistake' }).cls).toBe('replace')
  })

  it("a person's edit ends the claim, even unreviewed: the item's text is theirs again", () => {
    const c2 = ctx()
    c2.ownUnreviewed = asLeft(c2.data, ['p1', 'v1'])
    const projects = c2.data.projects as Rec[]
    projects[0] = { ...projects[0], long_description: { en: '<p>Corrected by hand</p>' } }
    const views = c2.data.views as Rec[]
    views[0] = { ...views[0], name: 'Renamed by hand' }
    expect(ok(c2, { op: 'set_text', section: 'projects', item_id: 'p1', field: 'long_description', locale: 'en', text: 'New', expect_rev: rev('<p>Corrected by hand</p>') }).cls).toBe('replace')
    expect(ok(c2, { op: 'set_dates', section: 'projects', item_id: 'p1', dates: { end: null } }).cls).toBe('replace')
    expect(ok(c2, { op: 'update_view', view_id: 'v1', expect_rev: rev(views[0]), name: 'Y' }).cls).toBe('replace')
  })

  it('a reorder alone does not end the claim — a drag renumbers the whole section', () => {
    const c2 = ctx()
    c2.ownUnreviewed = asLeft(c2.data, ['p1'])
    const projects = c2.data.projects as Rec[]
    projects[0] = { ...projects[0], sort_order: 99 }
    expect(ok(c2, { op: 'set_dates', section: 'projects', item_id: 'p1', dates: { end: null } }).cls).toBe('add')
  })
})

describe('rejections', () => {
  const c = ctx()
  const cases: Array<[string, Rec, RegExp]> = [
    ['an unknown op', { op: 'delete_resume' }, /unknown op/],
    ['an unknown section', { op: 'set_text', section: 'settings', item_id: 'x', field: 'name', locale: 'en', text: 'x' }, /unknown section/],
    ['a prototype key as a section', { op: 'set_text', section: 'constructor', item_id: 'x', field: 'name', locale: 'en', text: 'x' }, /unknown section/],
    ['an unknown field', { op: 'set_text', section: 'projects', item_id: 'p1', field: 'no_such_field', locale: 'en', text: 'x' }, /unknown field/],
    ['a plain field through set_text', { op: 'set_text', section: 'projects', item_id: 'p1', field: 'internal_notes', locale: 'en', text: 'x' }, /use set_field/],
    ['an unknown item', { op: 'set_text', section: 'projects', item_id: 'ghost', field: 'long_description', locale: 'en', text: 'x' }, /no projects item/],
    ['an unsupported locale', { op: 'set_text', section: 'projects', item_id: 'p1', field: 'long_description', locale: 'de', text: 'x' }, /not writable/],
    ['a replace without a rev', { op: 'set_text', section: 'projects', item_id: 'p1', field: 'long_description', locale: 'en', text: 'x' }, /expect_rev/],
    ['a replace with a stale rev', { op: 'set_text', section: 'projects', item_id: 'p1', field: 'long_description', locale: 'en', text: 'x', expect_rev: rev('old') }, /stale/],
    ['an unchanged text', { op: 'set_text', section: 'projects', item_id: 'p1', field: 'long_description', locale: 'en', text: 'Existing', expect_rev: rev('<p>Existing</p>') }, /unchanged/],
    ['two paragraphs in a single-line field', { op: 'set_text', section: 'projects', item_id: 'p1', field: 'short_description', locale: 'en', text: 'a\nb' }, /single line/],
    ['a list field without an index', { op: 'set_text', section: 'projects', item_id: 'p1', field: 'highlights', locale: 'en', text: 'x' }, /index/],
    ['an out-of-range list index', { op: 'set_text', section: 'projects', item_id: 'p1', field: 'highlights', locale: 'en', index: 4, text: 'x' }, /out of range/],
    ['a non-text text', { op: 'set_text', section: 'projects', item_id: 'p1', field: 'long_description', locale: 'no', text: 42 }, /text must be/],
    ['an empty text', { op: 'set_text', section: 'projects', item_id: 'p1', field: 'long_description', locale: 'no', text: '   ' }, /empty/],
    ['an over-long line', { op: 'set_text', section: 'projects', item_id: 'p1', field: 'short_description', locale: 'en', text: 'x'.repeat(601) }, /limited/],
    ['a duplicate highlight', { op: 'add_highlight', item_id: 'p1', text: 'One' }, /already exists/],
    ['add_item to the header', { op: 'add_item', section: 'resume', fields: { full_name: 'x' } }, /does not support/],
    ['add_item with an unknown field', { op: 'add_item', section: 'courses', fields: { name: 'x', internal_notes: 'y' } }, /has no field/],
    ['add_item with no name', { op: 'add_item', section: 'courses', fields: { short_description: 'x' } }, /name\/title/],
    ['add_item with a bad date', { op: 'add_item', section: 'courses', fields: { name: 'x', start: 'last year' } }, /YYYY-MM/],
    ['add_item with a javascript: URL', { op: 'add_item', section: 'projects', fields: { customer: 'x', external_url: 'javascript:alert(1)' } }, /http/],
    ['add_item duplicating an existing one', { op: 'add_item', section: 'projects', fields: { customer: 'INITECH', start: '2021-03' } }, /duplicate/],
    ['a link of an unknown kind', { op: 'link', item_id: 'p1', kind: 'employer', name: 'x' }, /kind/],
    ['an over-long link name', { op: 'link', item_id: 'p1', kind: 'skill', name: 'x'.repeat(121) }, /1-120/],
    ['starring a section without stars', { op: 'set_starred', section: 'spoken_languages', item_id: 'x', starred: true }, /no starred/],
    ['removing the header', { op: 'remove_item', section: 'resume', item_id: 'x', why: 'A good reason here' }, /cannot be removed/],
    ['a remove with no reason', { op: 'remove_item', section: 'projects', item_id: 'p1', why: 'dup' }, /why/],
    ['a view with an unknown section', { op: 'create_view', name: 'X', sections: [{ key: 'settings' }] }, /unknown view section/],
    ['a view including an item from outside its sections', { op: 'create_view', name: 'X', sections: [{ key: 'courses' }], include_item_ids: ['p1'] }, /not in the view/],
    ['a view picking an unknown profile', { op: 'create_view', name: 'X', profile_id: 'nope' }, /no profile/],
    ['updating a view without its rev', { op: 'update_view', view_id: 'v1', name: 'X' }, /expect_rev/],
  ]
  for (const [name, op, re] of cases) {
    it(`${name}`, () => { expect(err(c, op)).toMatch(re) })
  }

  it('a locale grant narrows the writable columns', () => {
    const c2 = ctx({ writableLocales: ['no'] })
    expect(err(c2, { op: 'add_highlight', item_id: 'p1', text: 'English text' })).toMatch(/not writable/)
    expect(ok(c2, { op: 'add_highlight', item_id: 'p1', text: { no: 'Norsk' } }).cls).toBe('add')
  })
})

describe('what gets stored', () => {
  it('rich fields get escaped canonical paragraphs or one list; plain fields stay plain', () => {
    const rich = { key: 'long_description', label: '', prose: true, rich: true }
    const plain = { key: 'short_description', label: '', prose: true }
    expect(storedText(rich, 'One\n\nTwo <b>')).toEqual({ value: '<p>One</p><p>Two &lt;b&gt;</p>' })
    expect(storedText(rich, { bullets: ['a & b', ''] })).toEqual({ value: '<ul><li>a &amp; b</li></ul>' })
    expect(storedText(plain, 'A & <b>B</b>')).toEqual({ value: 'A & <b>B</b>' })
    expect(storedText(plain, { bullets: ['x'] })).toMatchObject({ error: expect.stringMatching(/bullets/) })
  })

  it('strips control characters from agent text', () => {
    const plain = { key: 'short_description', label: '', prose: true }
    expect(storedText(plain, `a${String.fromCharCode(0)}b${String.fromCharCode(7)}c`)).toEqual({ value: 'abc' })
  })

  it('reads rich text back as plain lines', () => {
    expect(richToText('<p>A &amp; B</p><ul><li>One</li><li>Two</li></ul>')).toBe('A & B\n- One\n- Two')
  })

  it('a new project interns names against the registry, case-insensitively, once each', () => {
    const r = ok(ctx(), { op: 'add_item', section: 'projects', fields: { customer: 'Umbrella', skills: ['kubernetes', 'Rust', 'rust'], industries: ['Pharma'] } })
    const kinds = r.patches.map((p) => p.kind)
    expect(kinds).toEqual(['insert_item', 'add_link', 'add_link', 'add_link'])
    const links = r.patches.filter((p) => p.kind === 'add_link') as Array<{ link: Rec; registry?: Rec }>
    expect(links[0].link.skill_id).toBe('s1')
    expect(links[0].registry).toBeUndefined()
    expect(links[1].registry).toBeTruthy()
  })

  it('a new item has exactly its template shape, with a fresh id', () => {
    const r = ok(ctx(), { op: 'add_item', section: 'courses', fields: { name: { en: 'Go', no: 'Go' }, start: '2024-05', description: 'Learned Go.' } })
    const item = (r.patches[0] as { item: Rec }).item
    expect(item).toMatchObject({ name: { en: 'Go', no: 'Go' }, start: { year: 2024, month: 5 }, description: { en: '<p>Learned Go.</p>' } })
    expect('resume_id' in item).toBe(false)
    expect(typeof item.id).toBe('string')
  })

  it('a view lists every section, explicitly OFF where not asked for, and picks one profile', () => {
    const r = ok(ctx(), { op: 'create_view', name: 'T', sections: [{ key: 'projects', detail: 'summary' }], profile_id: 'k2' })
    const view = (r.patches[0] as { view: Rec }).view
    const sections = view.sections as Array<{ key: string; detail: string }>
    expect(sections[0]).toMatchObject({ key: 'projects', detail: 'summary' })
    expect(sections.filter((s) => s.detail !== 'off')).toHaveLength(1)
    expect(view.excluded_item_ids).toEqual(['k1'])
  })
})

describe('parseYearMonth', () => {
  it.each([
    ['2024-03', { year: 2024, month: 3 }], ['2024', { year: 2024, month: null }],
    [{ year: 2020, month: 12 }, { year: 2020, month: 12 }], [null, null],
    ['2024-13', undefined], ['1850', undefined], ['soon', undefined], [42, undefined],
  ])('%j → %j', (input, out) => { expect(parseYearMonth(input)).toEqual(out) })
})

describe('a BLANK slot is an empty one', () => {
  /*
   * Imports and older editors left "empty" fields holding whitespace or
   * word-less markup. Read literally, filling one was a replacement (it needed
   * expect_rev and waited for review), and the editor tidying it to '' on a
   * click made the suggestion stale. Nobody can see a difference, so there is none.
   */
  for (const blank of ['<p></p>', '<p><br></p>', '   ', '<p>&nbsp;</p>']) {
    it(`fills ${JSON.stringify(blank)} as an addition, with no expect_rev, and a "before" of ''`, () => {
      const c = ctx()
      ;((c.data.projects as Rec[])[0].long_description as Rec).no = blank
      const r = ok(c, { op: 'set_text', section: 'projects', item_id: 'p1', field: 'long_description', locale: 'no', text: 'Ny' })
      expect(r.cls).toBe('add')
      expect(r.label).toMatch(/^Fill /)
      expect(r.patches[0]).toMatchObject({ kind: 'set_text', before: '' })
    })
  }

  it('still treats a slot with words in it as text to replace', () => {
    const c = ctx()
    ;((c.data.projects as Rec[])[0].long_description as Rec).no = '<p>Ord</p>'
    expect(err(c, { op: 'set_text', section: 'projects', item_id: 'p1', field: 'long_description', locale: 'no', text: 'Ny' })).toMatch(/expect_rev/)
  })
})

// ─── The refusals and rules the mutation run found unasserted ────────────────

describe('create_view takes everything but its content from the base view', () => {
  it('inherits anonymization, template, locale, photo and the letterhead — as copies', () => {
    const c = ctx()
    const base = (c.data.views as Rec[])[0]
    Object.assign(base, {
      force_anonymized: true, template_id: 'tmpl', export_locale: 'no',
      style: { accent: '#002E6E' }, header: { show_email: false }, footer: { text: 'x' },
      sections: [{ key: 'projects', detail: 'summary', sort_order: 0 }],
    })
    const view = (ok(c, { op: 'create_view', name: 'Bids' }).patches[0] as { view: Rec }).view
    // An agent's view of an anonymized CV must not export the real names.
    expect(view).toMatchObject({
      force_anonymized: true, template_id: 'tmpl', export_locale: 'no',
      style: { accent: '#002E6E' }, header: { show_email: false }, footer: { text: 'x' },
      sections: [{ key: 'projects', detail: 'summary', sort_order: 0 }],
      starred_only: false, page_limit: null, excluded_item_ids: [], last_exported_at: null, name: 'Bids',
    })
    expect(view.style).not.toBe(base.style)
    expect(view.header).not.toBe(base.header)
    expect(view.footer).not.toBe(base.footer)
  })

  it('takes a named base view, and refuses an unknown one', () => {
    const c = ctx()
    ;(c.data.views as Rec[]).push(makeView({ id: 'v2', force_anonymized: true }) as unknown as Rec)
    expect((ok(c, { op: 'create_view', name: 'X', base_view_id: 'v2' }).patches[0] as { view: Rec }).view.force_anonymized).toBe(true)
    expect(err(c, { op: 'create_view', name: 'X', base_view_id: 'nope' })).toMatch(/no view with id "nope"/)
  })

  it('without any view to start from, gets the default sections and plain settings', () => {
    const c = ctx()
    c.data.views = []
    const view = (ok(c, { op: 'create_view', name: 'First' }).patches[0] as { view: Rec }).view
    const sections = view.sections as Array<{ key: string; detail: string }>
    expect(sections.find((s) => s.key === 'projects')?.detail).toBe('full')
    expect(sections.find((s) => s.key === 'promoted_projects')?.detail).toBe('off')
    expect(sections.find((s) => s.key === 'skill_matrix')?.detail).toBe('off')
    expect(view).toMatchObject({ force_anonymized: false, template_id: null, export_locale: null })
    expect('style' in view).toBe(false)
  })

  it('refuses a blank name, and a resume already at 100 views', () => {
    const c = ctx()
    expect(err(c, { op: 'create_view', name: '   ' })).toMatch(/needs a name/)
    c.data.views = Array.from({ length: 100 }, (_, i) => makeView({ id: `v${i}` }))
    expect(err(c, { op: 'create_view', name: 'X' })).toMatch(/already has 100 views/)
  })
})

describe('the editable view fields', () => {
  const c = ctx()
  const view = (op: Rec) => (ok(c, { op: 'create_view', name: 'T', ...op }).patches[0] as { view: Rec }).view

  it('normalizes the name and purpose', () => {
    expect(view({ name: '  Bids \n  2026 ' }).name).toBe('Bids 2026')
    expect(err(c, { op: 'create_view', name: 'x'.repeat(121) })).toMatch(/name must be 1-120/)
    expect(view({ purpose: `  ${'p'.repeat(1200)}` }).purpose).toBe('p'.repeat(1000))
  })

  it('takes a page limit of 1-20 or null, and a real boolean for starred_only', () => {
    expect(view({ page_limit: 1 }).page_limit).toBe(1)
    expect(view({ page_limit: 20 }).page_limit).toBe(20)
    expect(view({ page_limit: null }).page_limit).toBeNull()
    for (const bad of [0, 21, 2.5, '3']) expect(err(c, { op: 'create_view', name: 'T', page_limit: bad })).toMatch(/page_limit must be 1-20/)
    expect(view({ starred_only: true }).starred_only).toBe(true)
    expect(err(c, { op: 'create_view', name: 'T', starred_only: 'yes' })).toMatch(/starred_only must be true or false/)
  })

  it('sections: plain keys or {key, detail}, each once, the rest explicitly off', () => {
    const sections = view({ sections: ['courses', { key: 'projects', detail: 'summary' }, 'courses'] }).sections as Array<Rec>
    expect(sections.slice(0, 2)).toEqual([
      { key: 'courses', detail: 'full', sort_order: 0 }, { key: 'projects', detail: 'summary', sort_order: 1 },
    ])
    expect(sections.filter((s) => s.detail !== 'off')).toHaveLength(2)
    expect(sections.map((s) => s.sort_order)).toEqual(sections.map((_, i) => i))
    expect(err(c, { op: 'create_view', name: 'T', sections: [] })).toMatch(/non-empty list/)
    expect(err(c, { op: 'create_view', name: 'T', sections: 'projects' })).toMatch(/non-empty list/)
    expect(err(c, { op: 'create_view', name: 'T', sections: [{ key: 'projects', detail: 'tiny' }] })).toMatch(/detail must be off, summary or full/)
  })

  it('include_item_ids keeps exactly the named items of the shown sections, profiles aside', () => {
    const v = view({ sections: ['projects', 'courses'], include_item_ids: ['p2', 'k1'] })
    expect(new Set(v.excluded_item_ids as string[])).toEqual(new Set(['p1', 'c1']))
    expect(err(c, { op: 'create_view', name: 'T', include_item_ids: 'p1' })).toMatch(/must be a list of item ids/)
    expect(err(c, { op: 'create_view', name: 'T', include_item_ids: ['p1', 3] })).toMatch(/must be a list of item ids/)
  })

  it('a promoted-projects section includes from the projects', () => {
    const v = view({ sections: ['promoted_projects'], include_item_ids: ['p1'] })
    expect(v.excluded_item_ids).toEqual(['p2'])
  })

  it('choosing a profile excludes the others, and leaves item exclusions alone', () => {
    expect(view({ profile_id: 'k1' }).excluded_item_ids).toEqual(['k2'])
    const both = view({ sections: ['projects'], include_item_ids: ['p1'], profile_id: 'k2' })
    expect(new Set(both.excluded_item_ids as string[])).toEqual(new Set(['p2', 'k1']))
  })

  it('merges a new introduction into the languages the view prints now, as the view’s own', () => {
    const c2 = ctx()
    const v = (c2.data.views as Rec[])[0]
    v.profile = { source_id: 'k1', copied_at: '', base: {}, summary_short: { en: '<p>Hello</p>', no: '<p>Hei</p>' } }
    const r = ok(c2, { op: 'update_view', view_id: 'v1', expect_rev: rev(v), introduction: { no: 'Hallo' } })
    const after = (r.patches[0] as { after: Rec }).after.profile as Rec
    expect(after.summary_short).toEqual({ en: '<p>Hello</p>', no: '<p>Hallo</p>' })
    expect(after.source_id).toBe('k1')
  })

  it('sets the view’s own title against the profile it presents', () => {
    const c2 = ctx()
    const v = (c2.data.views as Rec[])[0]
    const r = ok(c2, { op: 'update_view', view_id: 'v1', expect_rev: rev(v), title: 'Board member' })
    const after = (r.patches[0] as { after: Rec }).after.profile as Rec
    expect(after.tag_line).toEqual({ en: 'Board member' })
    expect(after.summary_short).toBeUndefined()
    expect(r.cls).toBe('replace')
  })

  it('refuses to change a view saved before shape v15 until the app has moved its fields', () => {
    const c2 = ctx()
    const v = (c2.data.views as Rec[])[0]
    v.introduction = { en: 'Old' }
    expect(err(c2, { op: 'update_view', view_id: 'v1', expect_rev: rev(v), name: 'X' })).toMatch(/older version of the app/)
  })
})

describe('update_view', () => {
  it('proposes only what actually changes, named in the label', () => {
    const c = ctx()
    const v = (c.data.views as Rec[])[0]
    const r = ok(c, { op: 'update_view', view_id: 'v1', expect_rev: rev(v), name: v.name, page_limit: 2 })
    expect(r.patches[0]).toEqual({ kind: 'update_view', viewId: 'v1', before: { page_limit: v.page_limit ?? null }, after: { page_limit: 2 } })
    expect(r.label).toBe('Change view "Base" (page_limit)')
  })

  it('refuses a change that changes nothing, an unknown view, and a stale rev', () => {
    const c = ctx()
    const v = (c.data.views as Rec[])[0]
    expect(err(c, { op: 'update_view', view_id: 'v1', expect_rev: rev(v), name: v.name })).toMatch(/no view changes/)
    expect(err(c, { op: 'update_view', view_id: 'nope', expect_rev: rev(v), name: 'X' })).toMatch(/no view with id "nope"/)
    expect(err(c, { op: 'update_view', view_id: 'v1', expect_rev: 'old', name: 'X' })).toMatch(/^stale: the view changed/)
  })
})

describe('set_starred, set_dates, remove_item and link refusals', () => {
  const c = ctx()

  it('set_starred', () => {
    expect(err(c, { op: 'set_starred', section: 'projects', item_id: 'ghost', starred: true })).toMatch(/no projects item/)
    expect(err(c, { op: 'set_starred', section: 'projects', item_id: 'p1', starred: 'yes' })).toMatch(/starred must be true or false/)
    expect(err(c, { op: 'set_starred', section: 'projects', item_id: 'p1', starred: false })).toMatch(/already not starred/)
    const starred = ctx()
    ;(starred.data.projects as Rec[])[0].starred = true
    expect(err(starred, { op: 'set_starred', section: 'projects', item_id: 'p1', starred: true })).toMatch(/already starred/)
    const r = ok(starred, { op: 'set_starred', section: 'projects', item_id: 'p1', starred: false })
    expect(r.patches[0]).toMatchObject({ before: true, after: false })
    expect(r.label).toMatch(/^Unstar — /)
  })

  it('set_dates', () => {
    expect(err(c, { op: 'set_dates', section: 'key_qualifications', item_id: 'k1', dates: {} })).toMatch(/has no dates/)
    expect(err(c, { op: 'set_dates', section: 'projects', item_id: 'ghost', dates: {} })).toMatch(/no projects item/)
    expect(err(c, { op: 'set_dates', section: 'projects', item_id: 'p1', dates: '2024' })).toMatch(/dates must be an object with any of: start, end/)
    expect(err(c, { op: 'set_dates', section: 'projects', item_id: 'p1', dates: { issued: '2024' } })).toMatch(/projects dates are: start, end/)
    expect(err(c, { op: 'set_dates', section: 'projects', item_id: 'p1', dates: { start: 'soon' } })).toMatch(/start: use "YYYY-MM"/)
    expect(err(c, { op: 'set_dates', section: 'projects', item_id: 'p1', dates: {} })).toMatch(/no date changes/)
    const p1 = (c.data.projects as Rec[])[0]
    expect(err(c, { op: 'set_dates', section: 'projects', item_id: 'p1', dates: { start: p1.start ?? null } })).toMatch(/no date changes/)
  })

  it('remove_item', () => {
    expect(err(c, { op: 'remove_item', section: 'nowhere', item_id: 'p1', why: 'A good reason here' })).toMatch(/unknown section/)
    expect(err(c, { op: 'remove_item', section: 'projects', item_id: 'ghost', why: 'A good reason here' })).toMatch(/no projects item/)
    // Ten characters after collapsing whitespace, no fewer.
    expect(ok(c, { op: 'remove_item', section: 'projects', item_id: 'p1', why: 'Duplicated' }).why).toBe('Duplicated')
    expect(err(c, { op: 'remove_item', section: 'projects', item_id: 'p1', why: '  Duplicat  ' })).toMatch(/needs a "why"/)
  })

  it('link and add_highlight', () => {
    expect(err(c, { op: 'link', item_id: 'ghost', kind: 'skill', name: 'Go' })).toMatch(/no project with id/)
    expect(err(c, { op: 'link', item_id: 'p1', kind: 'skill', name: '   ' })).toMatch(/1-120/)
    const linked = ctx()
    ;(linked.data.projects as Rec[])[0].skills = [{ id: 'l1', skill_id: 's1' }]
    expect(err(linked, { op: 'link', item_id: 'p1', kind: 'skill', name: 'KUBERNETES' })).toMatch(/already has that skill/)
    expect(err(c, { op: 'add_highlight', item_id: 'ghost', text: 'x' })).toMatch(/no project with id/)
    const full = ctx()
    ;(full.data.projects as Rec[])[0].highlights = Array.from({ length: 30 }, (_, i) => ({ en: `h${i}` }))
    expect(err(full, { op: 'add_highlight', item_id: 'p1', text: 'one more' })).toMatch(/already has 30 highlights/)
  })

  it('a non-object op and a prototype op name are refused', () => {
    expect(err(c, null as unknown as Rec)).toMatch(/each op must be an object/)
    expect(err(c, { op: 'toString' })).toMatch(/unknown op/)
  })

  it('why is one line, capped at 400 characters', () => {
    const r = ok(c, { op: 'add_highlight', item_id: 'p1', text: 'Fresh', why: `  a\n\n b ${'x'.repeat(500)}` })
    expect(r.why.startsWith('a b x')).toBe(true)
    expect(r.why).toHaveLength(400)
  })
})

describe('add_item, the remaining rules', () => {
  it('a new registry entry for a role or industry joins the end of its custom order', () => {
    const c = ctx()
    c.data.roles = [{ id: 'r1', name: { en: 'Dev' }, sort_order: 0 }]
    const r = ok(c, { op: 'add_item', section: 'projects', fields: { customer: 'X', roles: ['Lead', 'Architect'], industries: ['Energy'] } })
    const regs = r.patches.flatMap((p) => (p.kind === 'add_link' && p.registry ? [p.registry] : []))
    expect(regs.map((g) => [g.section, g.entry.sort_order])).toEqual([['roles', 1], ['roles', 2], ['industries', 0]])
    expect(regs[0].entry).toMatchObject({ name: { en: 'Lead' }, starred: false, disabled: false, years_of_experience: 0 })
    const skill = ok(c, { op: 'add_item', section: 'projects', fields: { customer: 'Y', skills: ['Zig'] } })
    const sreg = skill.patches.flatMap((p) => (p.kind === 'add_link' && p.registry ? [p.registry] : []))[0]
    expect(sreg.entry).toMatchObject({ name: { en: 'Zig' }, category_id: null, proficiency: 0, is_highlighted: false })
    expect('sort_order' in sreg.entry).toBe(false)
  })

  it('a list field takes text or {locale: text} entries, at most 30', () => {
    const c = ctx()
    const item = (ok(c, { op: 'add_item', section: 'projects', fields: { customer: 'X', highlights: ['One', { no: 'To' }] } }).patches[0] as { item: Rec }).item
    expect(item.highlights).toEqual([{ en: 'One' }, { no: 'To' }])
    expect(err(c, { op: 'add_item', section: 'projects', fields: { customer: 'X', highlights: 'One' } })).toMatch(/must be a list \(max 30\)/)
    expect(err(c, { op: 'add_item', section: 'projects', fields: { customer: 'X', highlights: Array.from({ length: 31 }, () => 'h') } })).toMatch(/max 30/)
    expect(err(c, { op: 'add_item', section: 'projects', fields: { customer: 'X', highlights: [{ de: 'x' }] } })).toMatch(/not writable/)
  })

  it('refuses a full section, a missing fields object, and a link list that is not one', () => {
    const c = ctx()
    expect(err(c, { op: 'add_item', section: 'courses' })).toMatch(/needs "fields"/)
    expect(err(c, { op: 'add_item', section: 'courses', fields: ['name'] })).toMatch(/needs "fields"/)
    expect(err(c, { op: 'add_item', section: 'projects', fields: { customer: 'X', skills: 'Go' } })).toMatch(/skills must be a list of names \(max 40\)/)
    expect(err(c, { op: 'add_item', section: 'projects', fields: { customer: 'X', skills: Array.from({ length: 41 }, (_, i) => `s${i}`) } })).toMatch(/max 40/)
    c.data.courses = Array.from({ length: 500 }, (_, i) => makeCourse({ id: `c${i}` }))
    expect(err(c, { op: 'add_item', section: 'courses', fields: { name: 'X' } })).toMatch(/courses is full/)
  })

  it('a duplicate needs the same name AND the same start', () => {
    const c = ctx()
    expect(ok(c, { op: 'add_item', section: 'projects', fields: { customer: 'Initech', start: '2022-03' } }).cls).toBe('add')
    expect(ok(c, { op: 'add_item', section: 'projects', fields: { customer: 'Initrode', start: '2021-03' } }).cls).toBe('add')
    expect(err(c, { op: 'add_item', section: 'projects', fields: { customer: { no: ' initech ' }, start: { year: 2021, month: 3 } } })).toMatch(/duplicate of existing item p2/)
  })
})

describe('parseYearMonth, the edges', () => {
  it.each([
    [' 2024-3 ', { year: 2024, month: 3 }], ['1900', { year: 1900, month: null }], ['2100-12', { year: 2100, month: 12 }],
    [{ year: 2020, month: '3' }, { year: 2020, month: null }],
    ['2101', undefined], ['1899', undefined], ['2024-0', undefined], ['x2024', undefined], ['2024-03x', undefined],
    [{ year: 2020.5 }, undefined], [{ year: 2020, month: 1.5 }, undefined], [{ month: 3 }, undefined],
  ])('%j → %j', (input, out) => { expect(parseYearMonth(input)).toEqual(out) })
})
