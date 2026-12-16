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
  return { data: s, locales: ['en', 'no'], primary: 'en', writableLocales: null, ownUnreviewed: new Set(), ...over }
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
    const c2 = ctx({ ownUnreviewed: new Set(['p1', 'v1']) })
    expect(ok(c2, { op: 'set_text', section: 'projects', item_id: 'p1', field: 'long_description', locale: 'en', text: 'New', expect_rev: rev('<p>Existing</p>') }).cls).toBe('add')
    expect(ok(c2, { op: 'set_dates', section: 'projects', item_id: 'p1', dates: { end: null } }).cls).toBe('add')
    expect(ok(c2, { op: 'update_view', view_id: 'v1', expect_rev: rev((c2.data.views as Rec[])[0]), name: 'Y' }).cls).toBe('add')
    // A removal never is, even of its own item.
    expect(ok(c2, { op: 'remove_item', section: 'projects', item_id: 'p1', why: 'Added by mistake' }).cls).toBe('replace')
  })
})

describe('rejections', () => {
  const c = ctx()
  const cases: Array<[string, Rec, RegExp]> = [
    ['an unknown op', { op: 'delete_resume' }, /unknown op/],
    ['an unknown section', { op: 'set_text', section: 'references', item_id: 'x', field: 'name', locale: 'en', text: 'x' }, /unknown section/],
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
    ['add_item to references', { op: 'add_item', section: 'references', fields: { name: 'x' } }, /does not support/],
    ['add_item with an unknown field', { op: 'add_item', section: 'courses', fields: { name: 'x', internal_notes: 'y' } }, /has no field/],
    ['add_item with no name', { op: 'add_item', section: 'courses', fields: { short_description: 'x' } }, /name\/title/],
    ['add_item with a bad date', { op: 'add_item', section: 'courses', fields: { name: 'x', start: 'last year' } }, /YYYY-MM/],
    ['add_item with a javascript: URL', { op: 'add_item', section: 'projects', fields: { customer: 'x', external_url: 'javascript:alert(1)' } }, /http/],
    ['add_item duplicating an existing one', { op: 'add_item', section: 'projects', fields: { customer: 'INITECH', start: '2021-03' } }, /duplicate/],
    ['a link of an unknown kind', { op: 'link', item_id: 'p1', kind: 'employer', name: 'x' }, /kind/],
    ['an over-long link name', { op: 'link', item_id: 'p1', kind: 'skill', name: 'x'.repeat(121) }, /1-120/],
    ['starring a section without stars', { op: 'set_starred', section: 'honor_awards', item_id: 'x', starred: true }, /no starred/],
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

  it('a new item has exactly its template shape, with a fresh id and the resume id', () => {
    const r = ok(ctx(), { op: 'add_item', section: 'courses', fields: { name: { en: 'Go', no: 'Go' }, start: '2024-05', description: 'Learned Go.' } })
    const item = (r.patches[0] as { item: Rec }).item
    expect(item).toMatchObject({ name: { en: 'Go', no: 'Go' }, start: { year: 2024, month: 5 }, description: { en: '<p>Learned Go.</p>' }, resume_id: 'resume-1' })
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
