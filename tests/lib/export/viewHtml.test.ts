// @vitest-environment jsdom
/**
 * The HTML adapter's own share of a view: the markup and per-section CSS around
 * facts the shared modules already decided. Assertions read the parsed document,
 * so they state what a reader of the preview or the exported file gets.
 */
import { describe, it, expect } from 'vitest'
import { buildViewHtml } from '../../../src/lib/export/viewHtml'
import { DEFAULT_VIEW_STYLE } from '../../../src/lib/views/viewStyle'
import { withHeaderDefaults } from '../../../src/lib/views/viewHeader'
import type { SpillFit } from '../../../src/lib/views/pageBreaks'
import {
  emptyStore, makeResume, makeProject, makeProjectSkill, makeProjectRole, makeWork, makeCourse, makeKQ, makeRecommendation,
  makeReference, makeSkill, makeSkillCategory, makeSpokenLanguage, makeView,
} from '../../fixtures'
import type { ResumeStore, ResumeView, SectionDetail, SectionStyle } from '../../../shared/types'

type PartList = NonNullable<SectionStyle['summary_parts']>
type Shown = Omit<PartList[number], 'show'>

/** A stored part list showing just these parts, in this order: a part the list does not name is hidden. */
const onlyParts = (shown: Shown[]): PartList =>
  shown.map((p) => ({ ...p, show: true, ...(p.group ? { head: p.group === 'heading' } : {}) }))

function storeWith(over: Partial<ResumeStore>): ResumeStore {
  return { ...emptyStore(), resume: makeResume({ full_name: 'Ada Example' }), ...over }
}

function viewOf(key: string, detail: SectionDetail, style: SectionStyle = {}, over: Partial<ResumeView> = {}): ResumeView {
  return makeView({ sections: [{ key, detail, sort_order: 0, style }], ...over })
}

const parse = (html: string): Document => new DOMParser().parseFromString(html, 'text/html')

const render = (store: ResumeStore, view: ResumeView, fit?: SpillFit): Document =>
  parse(buildViewHtml(store, view, 'en', undefined, fit))

const texts = (root: ParentNode, selector: string): string[] =>
  [...root.querySelectorAll(selector)].map((el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim())

const bodyText = (doc: Document): string => (doc.body.textContent ?? '').replace(/\s+/g, ' ').trim()

function one(doc: Document, selector: string): Element {
  const found = doc.querySelectorAll(selector)
  expect(found.length, selector).toBe(1)
  return found[0]
}

/** What the document's stylesheet gives an element for `prop`, by specificity and then order. */
function cssOf(doc: Document, el: Element, prop: string): string | null {
  const css = (doc.querySelector('style')?.textContent ?? '').replace(/\/\*[\s\S]*?\*\//g, '')
  let best = -1
  let value: string | null = null
  for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const decl = body.split(';').map((d) => d.split(':')).filter(([name]) => name.trim() === prop).pop()
    if (!decl || selectors.includes('@')) continue
    for (const selector of selectors.split(',').map((s) => s.trim())) {
      if (!el.matches(selector)) continue
      const plain = selector.replace(/:not\(/g, ' ')
      const weight = (plain.match(/[.:][a-z]/g) ?? []).length * 100 + (plain.match(/(^|[\s>+~])[a-z]/g) ?? []).length
      if (weight >= best) { best = weight; value = decl.slice(1).join(':').trim() }
    }
  }
  return value
}

const course = (over: Parameters<typeof makeCourse>[0] = {}) => makeCourse({
  id: 'c1', name: { en: 'Kubernetes' }, program: { en: 'CNCF' }, description: { en: 'Clusters.' },
  start: { year: 2021, month: 1 }, end: { year: 2022, month: 2 }, ...over,
})

describe('hostile text stays text (security)', () => {
  const EVIL = '<img src=x onerror=alert(1)>'
  const en = { en: EVIL }

  const hostile = (): ResumeStore => storeWith({
    skill_categories: [makeSkillCategory({ id: 'cat', name: en })],
    skills: [makeSkill({ id: 'k1', name: en, category_id: 'cat', is_highlighted: true })],
    projects: [makeProject({
      id: 'p1', description: en, customer: en, short_description: { en: `Short ${EVIL}` }, long_description: en, highlights: [en],
      skills: [makeProjectSkill({ skill_id: 'k1', name: en })], roles: [makeProjectRole({ name: en })],
      external_url: 'https://case.example', external_url_label: en,
    })],
    key_qualifications: [makeKQ({
      id: 'kq', tag_line: en, summary: en,
      key_points: [{ id: 'kp', name: en, long_description: en, sort_order: 0, disabled: false }],
    })],
    recommendations: [makeRecommendation({
      id: 'r1', recommender_name: EVIL, recommender_title: en, relationship: en, text: en, contact_url: 'https://rec.example',
    })],
    references: [makeReference({ id: 'f1', name: EVIL, title: EVIL, company: EVIL, email: EVIL, include_in_exports: true })],
    spoken_languages: [makeSpokenLanguage({ id: 'l1', name: en, level: en })],
  })

  const KEYS = [
    'projects', 'key_qualifications', 'recommendations', 'references', 'spoken_languages',
    'technology_categories', 'skill_matrix',
  ]
  const STYLES: Array<[string, SectionDetail, SectionStyle]> = [
    ['full, chips', 'full', { tag_style: 'chips' }],
    ['full, inline tags and bullets', 'full', { tag_style: 'inline', item_bullets: true }],
    ['summary', 'summary', {}],
    ['aligned columns', 'summary', { tabulate: true }],
    ['side-by-side columns', 'summary', { summary_columns: 2, tag_style: 'inline', item_bullets: true }],
  ]

  for (const key of KEYS) {
    it.each(STYLES)(`${key}: %s`, (_name, detail, style) => {
      const doc = render(hostile(), viewOf(key, detail, {
        ...style, heading_text: en, note_text: en, link_lead: EVIL, highlights_lead: EVIL,
        extras: ['links', 'highlights', 'lead', 'contact'], kq_show_tagline: true,
      }))
      expect(doc.querySelectorAll('img, script, [onerror]')).toHaveLength(0)
      expect(one(doc, `.ve-sec-${key} h2`).textContent).toContain(EVIL)
    })
  }

  it.each(['full', 'summary'] as const)('a crafted item id cannot leave its attribute (%s)', (detail) => {
    const id = `"><img src=x onerror=alert(1)><i a="`
    const doc = render(storeWith({ courses: [course({ id })] }), viewOf('courses', detail))
    expect(doc.querySelectorAll('img, [onerror]')).toHaveLength(0)
    expect(one(doc, '.ve-item').getAttribute('data-item')).toBe(id)
  })

  it('a crafted item id cannot leave its attribute (aligned columns)', () => {
    const id = `"><img src=x onerror=alert(1)><i a="`
    const doc = render(storeWith({ courses: [course({ id })] }), viewOf('courses', 'summary', { tabulate: true }))
    expect(doc.querySelectorAll('img, [onerror]')).toHaveLength(0)
    expect(one(doc, '.ve-tab-row').getAttribute('data-item')).toBe(id)
  })

  it('a group separator from an imported view is printed, never parsed', () => {
    const sep = '<img src=x>'
    const groups: SectionStyle['full_groups'] = [{ id: 'heading', sep }, { id: 'details', sep }]
    const store = storeWith({ courses: [course()] })
    // Lines of one emphasis and lines that mix it are joined in different places.
    for (const mixed of [false, true]) {
      const heading = render(store, viewOf('courses', 'full', {
        full_parts: onlyParts([{ key: 'name', group: 'heading' }, { key: 'program', group: 'heading', bold: !mixed }]),
        full_groups: groups,
      }))
      const details = render(store, viewOf('courses', 'full', {
        full_parts: onlyParts([
          { key: 'name', group: 'heading' }, { key: 'program', group: 'details', italic: true }, { key: 'dates', group: 'details', italic: !mixed },
        ]),
        full_groups: groups,
      }))
      expect(heading.querySelectorAll('img')).toHaveLength(0)
      expect(one(heading, 'h3').textContent).toBe(`Kubernetes${sep}CNCF`)
      expect(details.querySelectorAll('img')).toHaveLength(0)
      expect(one(details, '.ve-meta').textContent).toMatch(/^CNCF<img src=x>Jan 2021/)
    }
    const summary = render(store, viewOf('courses', 'summary', { summary_groups: groups }))
    expect(summary.querySelectorAll('img')).toHaveLength(0)
    expect(one(summary, '.ve-item').textContent).toContain(sep)
  })

  it('a note in each of its places is printed, never parsed', () => {
    for (const note_position of ['below', 'beside', 'after'] as const) {
      const doc = render(storeWith({ courses: [course()] }), viewOf('courses', 'full', { note_text: en, note_position }))
      expect(doc.querySelectorAll('img')).toHaveLength(0)
      expect(texts(doc, '.ve-sec-note')).toEqual([EVIL])
    }
  })
})

describe('the document around the sections', () => {
  it('prints nothing but the name when there is nothing else to say', () => {
    const store = storeWith({ resume: makeResume({
      full_name: 'Ada Example', title: {}, email: '', phone: null, linkedin_url: null, website_url: null,
    }) })
    const header = { ...withHeaderDefaults(undefined), fields: [] }
    const doc = render(store, makeView({ header }))
    expect(one(doc, 'h1').textContent).toBe('Ada Example')
    expect(doc.querySelectorAll('.ve-header-contact, .ve-header-title, .ve-intro, .ve-section')).toHaveLength(0)
    expect(one(doc, '.ve-header').className).toBe('ve-header')
    expect(bodyText(doc)).toBe('Ada Example')
  })

  it('prints a contact detail after its label, or bare when it has none, all of it as text', () => {
    const store = storeWith({ resume: makeResume({ full_name: 'Ada Example', email: 'a<b>@x.example', phone: '900' }) })
    const header = {
      ...withHeaderDefaults(undefined), separator: ' <hr> ',
      fields: [
        { key: 'email' as const, show: true, label: { en: '<b>Mail</b>: ' }, same_line: false, sort_order: 0 },
        { key: 'phone' as const, show: true, label: { en: '' }, same_line: true, sort_order: 1 },
      ],
    }
    const doc = render(store, makeView({ header }))
    expect(texts(doc, '.ve-hline')).toEqual(['<b>Mail</b>: a<b>@x.example <hr> 900'])
    expect(doc.querySelectorAll('.ve-header-contact :is(b, hr)')).toHaveLength(0)
    expect(texts(doc, '.ve-hlabel')).toEqual(['<b>Mail</b>:'])
  })
})

describe('between sections', () => {
  it('prints nothing of its own', () => {
    const doc = render(storeWith({ courses: [course()], work_experiences: [makeWork({ id: 'w1' })] }), makeView({ sections: [
      { key: 'courses', detail: 'summary', sort_order: 0 }, { key: 'work_experiences', detail: 'summary', sort_order: 1 },
    ] }))
    const first = one(doc, '.ve-sec-courses')
    expect(first.nextSibling?.textContent?.trim()).toBe('')
    expect(first.nextElementSibling?.matches('.ve-sec-work_experiences')).toBe(true)
  })
})

describe('item anchors', () => {
  it('marks each item once, on its outer element, in every arrangement', () => {
    const store = storeWith({ courses: [course({ id: 'c1' }), course({ id: 'c2', sort_order: 1 })] })
    const cases: Array<[SectionDetail, SectionStyle, string]> = [
      ['full', {}, '.ve-item'], ['summary', {}, '.ve-item'], ['summary', { tabulate: true }, '.ve-tab-row'],
    ]
    for (const [detail, style, outer] of cases) {
      const doc = render(store, viewOf('courses', detail, style))
      const marked = [...doc.querySelectorAll('[data-item]')]
      expect(marked.map((el) => el.getAttribute('data-item'))).toEqual(['c1', 'c2'])
      expect(marked.every((el) => el.matches(outer))).toBe(true)
    }
  })

  it('leaves an item without an id unmarked', () => {
    const doc = render(storeWith({ courses: [course({ id: '' })] }), viewOf('courses', 'full'))
    expect(one(doc, '.ve-item').hasAttribute('data-item')).toBe(false)
  })
})

describe('section notes', () => {
  const noted = (style: SectionStyle) =>
    render(storeWith({ courses: [course()] }), viewOf('courses', 'full', { note_text: { en: 'See below' }, ...style }))

  it('sets a note after the items below them, with its gap above it', () => {
    const doc = noted({ note_position: 'after', note_space: 'tight' })
    const note = one(doc, '.ve-sec-note')
    expect(note.previousElementSibling?.matches('.ve-item')).toBe(true)
    expect(cssOf(doc, note, 'margin')).toBe('7px 0 0')
  })

  it('sets a note below the heading above the items, with its gap under it', () => {
    const doc = noted({ note_position: 'below', note_space: 'tight' })
    const note = one(doc, '.ve-sec-note')
    expect(note.previousElementSibling?.matches('h2')).toBe(true)
    expect(note.nextElementSibling?.matches('.ve-item')).toBe(true)
    expect(cssOf(doc, note, 'margin')).toBe('0 0 7px')
  })
})

describe('link lead-ins', () => {
  const quoted = (style: SectionStyle) => render(
    storeWith({ recommendations: [makeRecommendation({ id: 'r1', contact_url: 'https://rec.example/x' })] }),
    viewOf('recommendations', 'full', { extras: ['links'], ...style }),
  )

  it('prints a quote’s lead-in before its link, with the lead-in’s own emphasis', () => {
    const doc = quoted({ link_lead: 'Source:', link_lead_bold: true })
    expect(texts(doc, '.ve-linkline')).toEqual(['Source: rec.example/x'])
    const lead = one(doc, '.ve-link-lead')
    expect(cssOf(doc, lead, 'font-weight')).toBe('700')
    expect(cssOf(doc, lead, 'font-style')).toBe('normal')
    const italic = quoted({ link_lead: 'Source:', link_lead_italic: true })
    expect(cssOf(italic, one(italic, '.ve-link-lead'), 'font-style')).toBe('italic')
  })

  it('applies the link’s own emphasis on a quote without a lead-in', () => {
    const bold = quoted({ link_bold: true })
    expect(cssOf(bold, one(bold, '.ve-linkline'), 'font-weight')).toBe('700')
    const italic = quoted({ link_italic: true })
    expect(cssOf(italic, one(italic, '.ve-linkline'), 'font-style')).toBe('italic')
    expect(texts(italic, '.ve-linkline')).toEqual(['rec.example/x'])
  })

  it('leaves a plain quote link on the attribution line, after a dot', () => {
    const doc = quoted({})
    expect(doc.querySelectorAll('.ve-linkline')).toHaveLength(0)
    expect(texts(doc, '.ve-rec-attrib')[0]).toMatch(/ · rec\.example\/x$/)
  })
})

describe('summary lines', () => {
  const courses = [course(), course({ id: 'c2', name: { en: 'Terraform' }, sort_order: 1 })]
  const summary = (style: SectionStyle, list = courses) =>
    render(storeWith({ courses: list }), viewOf('courses', 'summary', style))

  it('draws one list, not a column grid, when the view asks for one column', () => {
    const doc = summary({})
    expect(doc.querySelectorAll('.ve-sumcols, .ve-tabstops')).toHaveLength(0)
    expect(doc.querySelectorAll('.ve-sec-courses > .ve-item')).toHaveLength(2)
  })

  it('puts a bullet in its own column beside the line', () => {
    const doc = summary({ item_bullets: true })
    const items = [...doc.querySelectorAll('.ve-item')]
    expect(items.map((el) => el.children.length)).toEqual([2, 2])
    expect(items.every((el) => el.children[0].matches('.ve-bullet[aria-hidden="true"]') && el.children[1].matches('.ve-item-main'))).toBe(true)
    expect(items.every((el) => cssOf(doc, el, 'display') === 'flex')).toBe(true)
  })

  it('breaks between two heading lines, and only there', () => {
    const doc = summary({
      summary_parts: onlyParts([
        { key: 'name', group: 'heading' }, { key: 'program', group: 'heading', br: true }, { key: 'dates', group: 'details' },
      ]),
    }, [course()])
    const item = one(doc, '.ve-item')
    expect(item.querySelectorAll('br')).toHaveLength(1)
    expect(item.innerHTML).toMatch(/Kubernetes<\/\w+><br><\w+[^>]*>CNCF/)
    expect(item.lastElementChild?.matches('.ve-summary-short-below')).toBe(true)
  })

  it('does not break before a heading line that follows the details', () => {
    const doc = summary({
      summary_parts: onlyParts([{ key: 'name', group: 'heading' }, { key: 'program', group: 'details' }]),
      summary_groups: [{ id: 'details' }, { id: 'heading' }],
    }, [course()])
    const item = one(doc, '.ve-item')
    expect(texts(item, '.ve-summary-short-below')).toEqual(['CNCF'])
    expect(item.textContent).toBe('CNCFKubernetes')
    expect(item.querySelectorAll('br')).toHaveLength(0)
  })

  it('sizes the details and the content lines each by their own group', () => {
    const withShort = course({ short_description: { en: 'Hands-on labs' } })
    const doc = summary({
      summary_parts: onlyParts([
        { key: 'name', group: 'heading' }, { key: 'program', group: 'details' }, { key: 'short', group: 'content' },
      ]),
      summary_groups: [{ id: 'heading', size: 2 }, { id: 'details', size: 1 }, { id: 'content', size: -1 }],
    }, [withShort])
    const [details, content] = [...doc.querySelectorAll('.ve-summary-short-below')]
    expect([details.textContent, content.textContent]).toEqual(['CNCF', 'Hands-on labs'])
    expect(cssOf(doc, one(doc, '.ve-item'), 'font-size')).toBe('13pt')
    expect(cssOf(doc, details, 'font-size')).toBe('12pt')
    expect(cssOf(doc, content, 'font-size')).toBe('10pt')
  })
})

describe('tab stops in a summary line', () => {
  const tabbed = (parts: Shown[], style: SectionStyle = {}, list = [course()]) =>
    render(storeWith({ courses: list }), viewOf('courses', 'summary', { summary_parts: onlyParts(parts), ...style }))
  const TWO: Shown[] = [{ key: 'name', group: 'heading', tab: true }, { key: 'program', group: 'heading' }]

  it('lays the items into one grid with a track per column', () => {
    const doc = tabbed(TWO, {}, [course(), course({ id: 'c2', name: { en: 'Terraform' }, program: {}, sort_order: 1 })])
    const grid = one(doc, '.ve-tabstops')
    expect(grid.getAttribute('style')).toBe('grid-template-columns:repeat(1, max-content) minmax(0, 1fr)')
    expect([...grid.children].map((row) => texts(row, '.ve-tcol'))).toEqual([['Kubernetes', 'CNCF'], ['Terraform', '']])
  })

  it('adds a track for each further stop', () => {
    const doc = tabbed([
      { key: 'name', group: 'heading', tab: true }, { key: 'program', group: 'heading', tab: true }, { key: 'dates', group: 'heading' },
    ])
    expect(one(doc, '.ve-tabstops').getAttribute('style')).toContain('repeat(2, max-content)')
    expect(texts(doc, '.ve-tcol')).toHaveLength(3)
  })

  it('puts the bullet in the first column only', () => {
    const doc = tabbed(TWO, { item_bullets: true })
    expect([...doc.querySelectorAll('.ve-tcol')].map((c) => c.querySelectorAll('.ve-bullet').length)).toEqual([1, 0])
  })

  it('runs a second heading line and a details line across the whole grid', () => {
    const doc = tabbed([
      ...TWO, { key: 'dates', group: 'heading', br: true }, { key: 'short', group: 'details' },
    ], { item_bullets: true }, [course({ short_description: { en: 'Hands-on labs' } })])
    const row = one(doc, '.ve-tabbed')
    expect([...row.children].map((el) => el.className.split(' ')[0])).toEqual(['ve-tcol', 've-tcol', 've-sum-line', 've-summary-short'])
    expect(texts(row, '.ve-sum-line')[0]).toMatch(/^Jan 2021 – Feb 2022$/)
    expect(texts(row, '.ve-summary-short-below')).toEqual(['Hands-on labs'])
    for (const el of row.querySelectorAll('.ve-sum-line, .ve-summary-short-below')) {
      expect(cssOf(doc, el, 'grid-column')).toBe('1 / -1')
    }
    expect(row.querySelectorAll('.ve-bullet')).toHaveLength(1)
  })
})

describe('aligned columns', () => {
  it('sets only the columns the view made italic in italics', () => {
    const doc = render(storeWith({ courses: [course()] }), viewOf('courses', 'summary', {
      tabulate: true,
      summary_parts: onlyParts([{ key: 'name', head: true }, { key: 'program', head: true, italic: true }]),
    }))
    const cells = [...doc.querySelectorAll('.ve-tab-row > span')]
    expect(cells.map((c) => [c.textContent, cssOf(doc, c, 'font-style')])).toEqual([['Kubernetes', null], ['CNCF', 'italic']])
  })

  it('leaves the range mark out when an item has only one of its dates', () => {
    const doc = render(storeWith({ courses: [
      course(), course({ id: 'c2', start: null, end: { year: 2023, month: 5 }, sort_order: 1 }),
    ] }), viewOf('courses', 'summary', { tabulate: true }))
    expect(texts(doc, '.ve-tab-sep')).toEqual(['·', ''])
  })
})

describe('full items', () => {
  const work = makeWork({
    id: 'w1', employer: { en: 'BigCo' }, role_title: { en: 'Engineer' }, long_description: { en: 'Led delivery.' },
    short_description: { en: 'Platform lead' }, company_size_local: '50', start: { year: 2020, month: 1 }, end: { year: 2021, month: 1 },
  })
  const project = makeProject({
    id: 'p1', description: { en: 'Payments' }, customer: { en: 'Acme' }, long_description: { en: 'Rebuilt it.' },
    skills: [makeProjectSkill()],
  })
  const full = (parts: Shown[], style: SectionStyle = {}) => render(
    storeWith({ work_experiences: [work] }),
    viewOf('work_experiences', 'full', { full_parts: onlyParts(parts), ...style }),
  )

  it('keeps an italic heading italic, and an ordinary one plain', () => {
    const italic = full([{ key: 'employer', group: 'heading', bold: true, italic: true }])
    expect(one(italic, 'h3').innerHTML).toBe('<em>BigCo</em>')
    const plain = full([{ key: 'employer', group: 'heading', bold: true }])
    expect(one(plain, 'h3').innerHTML).toBe('BigCo')
  })

  it('drops a heading part that is not bold to the body weight, in place', () => {
    const doc = full([{ key: 'employer', group: 'heading', bold: true }, { key: 'title', group: 'heading', bold: false }])
    expect(one(doc, 'h3').textContent).toBe('BigCo • Engineer')
    const light = one(doc, 'h3 > span')
    expect(light.textContent).toBe('Engineer')
    expect(cssOf(doc, light, 'font-weight')).toBe('400')
  })

  it('prints facts placed after the description on a line below it, a step under the content', () => {
    const doc = full([
      { key: 'employer', group: 'heading', bold: true }, { key: 'description', group: 'content' }, { key: 'title', group: 'content' },
    ], { full_groups: [{ id: 'content', size: 1 }] })
    const facts = one(doc, '.ve-facts')
    expect(facts.textContent).toBe('Engineer')
    expect(facts.previousElementSibling?.matches('.ve-desc')).toBe(true)
    expect(cssOf(doc, one(doc, '.ve-desc'), 'font-size')).toBe('12pt')
    expect(cssOf(doc, facts, 'font-size')).toBe('11pt')
  })

  it('shows a short description without any emphasis of its own', () => {
    const doc = full([{ key: 'employer', group: 'heading', bold: true }, { key: 'short', group: 'content' }])
    expect(one(doc, '.ve-lead').textContent).toBe('Platform lead')
    expect(cssOf(doc, one(doc, '.ve-lead'), 'font-weight')).toBeNull()
  })

  it.each(['details', 'details2'] as const)('prints a description moved to %s at that group’s size', (group) => {
    const parts: Shown[] = [{ key: 'employer', group: 'heading', bold: true }, { key: 'title', group }, { key: 'description', group }]
    const at = (size?: -2 | 1) => {
      const doc = full(parts, { full_groups: [{ id: group, show: true, ...(size ? { size } : {}) }] })
      return { facts: cssOf(doc, one(doc, '.ve-meta'), 'font-size'), desc: cssOf(doc, one(doc, '.ve-desc'), 'font-size') }
    }
    expect(at()).toEqual({ facts: '9pt', desc: '9pt' })
    expect(at(1)).toEqual({ facts: '12pt', desc: '12pt' })
  })

  it('keeps a content description at the content size while the details change', () => {
    const doc = full([
      { key: 'employer', group: 'heading', bold: true }, { key: 'title', group: 'details' }, { key: 'description', group: 'content' },
    ], { full_groups: [{ id: 'details', size: 2 }] })
    expect(cssOf(doc, one(doc, '.ve-meta'), 'font-size')).toBe('13pt')
    expect(cssOf(doc, one(doc, '.ve-desc'), 'font-size')).toBe('10pt')
  })

  it('steps the heading from the item-heading size, not the body size', () => {
    const small = { ...DEFAULT_VIEW_STYLE, body_size: 'small' as const }
    const doc = render(storeWith({ work_experiences: [work] }), viewOf('work_experiences', 'full', {
      full_groups: [{ id: 'heading', size: 2 }],
    }, { style: small }))
    expect(cssOf(doc, one(doc, 'h3'), 'font-size')).toBe('12pt')
  })

  it('draws each detail line once, in the group its part was moved to', () => {
    const store = storeWith({ references: [makeReference({
      id: 'f1', name: 'Kari', email: 'kari@x.example', phone: '+47 900', include_in_exports: true,
    })] })
    const doc = render(store, viewOf('references', 'full', {
      full_parts: onlyParts([
        { key: 'name', group: 'heading', bold: true }, { key: 'email', group: 'details' }, { key: 'phone', group: 'content' },
      ]),
    }))
    expect(texts(doc, '.ve-extra')).toEqual(['kari@x.example', '+47 900'])
    expect(texts(doc, '.ve-in-details')).toEqual(['kari@x.example'])
  })

  it('prints a whole item with nothing but its facts between the marks', () => {
    const doc = render(storeWith({ projects: [project] }), viewOf('projects', 'full', { hide_dates: true }))
    expect(texts(doc, '.ve-item')[0]).toBe('PaymentsAcme Rebuilt it. TypeScript')
    expect(bodyText(doc)).toMatch(/Rebuilt it\. TypeScript$/)
  })
})

describe('the profile', () => {
  it('takes its sizes from the list of the detail it prints in', () => {
    const store = storeWith({ key_qualifications: [makeKQ({ id: 'kq', summary: { en: 'Architect.' } })] })
    const style: SectionStyle = {
      full_groups: [{ id: 'content', size: 2 }], summary_groups: [{ id: 'content', size: 1 }],
    }
    const size = (detail: SectionDetail) => {
      const doc = render(store, viewOf('key_qualifications', detail, style))
      return cssOf(doc, one(doc, '.ve-desc'), 'font-size')
    }
    expect(size('full')).toBe('13pt')
    expect(size('summary')).toBe('12pt')
  })
})

describe('the skill matrix', () => {
  const matrix = (style: SectionStyle) => render(storeWith({
    skills: [makeSkill({ id: 'k1', name: { en: 'Kotlin' }, proficiency: 4 }), makeSkill({ id: 'k2', name: { en: 'Go' }, proficiency: 3 })],
  }), viewOf('skill_matrix', 'full', style))

  it('draws the rule between rows the view chose, or none', () => {
    const rule = (style: SectionStyle) => {
      const doc = matrix(style)
      return cssOf(doc, doc.querySelectorAll('.ve-matrix tbody td')[0], 'border-bottom')
    }
    expect(rule({ divider_style: 'dashed' })).toMatch(/^[\d.]+px dashed #002E6E[0-9a-f]{2}$/i)
    expect(rule({ item_divider: false })).toBe('none')
  })

  it('packs its rows by the section’s density', () => {
    const pad = (density: SectionStyle['density']) => {
      const doc = matrix({ density })
      return parseFloat(cssOf(doc, doc.querySelectorAll('.ve-matrix tbody td')[0], 'padding-top') ?? '')
    }
    expect(pad('compact')).toBeLessThan(pad('spacious'))
  })

  it('prints only the table when its heading is hidden, and keeps the space above it', () => {
    const doc = matrix({ hide_heading: true })
    const section = one(doc, '.ve-sec-skill_matrix')
    expect([...section.children].map((el) => el.tagName)).toEqual(['TABLE'])
    expect(section.textContent?.trim()).toBe(one(doc, '.ve-matrix').textContent)
    expect(cssOf(doc, section, 'margin-top')).toBe('28px')
  })
})

describe('the spill fit', () => {
  it('tightens the section it names, and no other', () => {
    const store = storeWith({
      courses: [course(), course({ id: 'c2', sort_order: 1 })],
      work_experiences: [makeWork({ id: 'w1' }), makeWork({ id: 'w2', sort_order: 1 })],
    })
    const view = makeView({ sections: [
      { key: 'courses', detail: 'full', sort_order: 0 }, { key: 'work_experiences', detail: 'full', sort_order: 1 },
    ] })
    const gap = (fit: SpillFit | undefined, key: string) => {
      const doc = render(store, view, fit)
      return parseFloat(cssOf(doc, doc.querySelectorAll(`.ve-sec-${key} .ve-item`)[0], 'margin-bottom') ?? '')
    }
    expect(gap({ courses: 2 }, 'courses')).toBeLessThan(gap(undefined, 'courses'))
    expect(gap({ courses: 2 }, 'work_experiences')).toBe(gap(undefined, 'work_experiences'))
  })
})
