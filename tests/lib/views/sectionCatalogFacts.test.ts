/**
 * What each descriptor says about an ordinary item and about a bare one, with
 * every optional fact switched on, and the context a view's style hands it.
 */
import { describe, it, expect } from 'vitest'
import {
  SECTION_CATALOG, catalogCtx, isEmptyItemView, projectCustomer, type AnyItem, type CatalogCtx, type ItemView,
} from '../../../src/lib/views/sectionCatalog'
import { resolveSectionStyle, DEFAULT_VIEW_STYLE, ROLE_SEPARATOR_AND } from '../../../src/lib/views/viewStyle'
import { extrasFor } from '../../../src/lib/views/sectionExtras'
import { detailsOf } from '../../helpers/itemDetails'
import type { SectionStyle } from '../../../shared/types'
import {
  makeProject, makeProjectRole, makeWork, makeEducation, makeCourse, makeCertification, makePosition, makePresentation,
  makeAward, makePublication, makeKeyCompetency,
} from '../../fixtures'

const item = (o: object) => o as AnyItem
/** Every optional group of the section on. */
const all = (key: string, over: Partial<CatalogCtx> = {}): CatalogCtx =>
  ({ locale: 'en', extras: new Set(extrasFor(key).map((g) => g.key)), ...over })
const full = (key: string, it: object, over: Partial<CatalogCtx> = {}): ItemView => SECTION_CATALOG[key].full!(item(it), all(key, over))!

describe('a bare item with every optional fact switched on', () => {
  const BARE: Record<string, object> = {
    projects: { description: { en: 'X' } }, work_experiences: { employer: { en: 'X' } }, educations: { school: { en: 'X' } },
    courses: { name: { en: 'X' } }, certifications: { name: { en: 'X' } }, positions: { organisation: { en: 'X' } },
    presentations: { title: { en: 'X' } }, honor_awards: { name: { en: 'X' } }, publications: { title: { en: 'X' } },
    references: { name: 'X', include_in_exports: true }, key_competencies: { title: { en: 'X' } },
  }

  it.each(Object.entries(BARE))('%s prints its name and nothing else', (key, it) => {
    const v = full(key, it)
    expect(v.rows).toMatchObject([{ kind: 'heading', lines: [[{ text: 'X' }]] }])
    expect(v).toMatchObject({ extraLines: [], links: [], tags: [], points: [], body: '', plainBody: '' })
  })

  it('a recommendation with only a name has nothing beside it', () => {
    expect(full('recommendations', { recommender_name: 'Jane' })).toMatchObject({ attribution: 'Jane', attributionMeta: [] })
  })
})

describe('the long text of each section', () => {
  it('comes from the field the editor calls the description', () => {
    const text = { en: '<p>Long</p>' }
    const body: Array<[string, object]> = [
      ['educations', makeEducation({ description: text })], ['courses', makeCourse({ description: text })],
      ['certifications', makeCertification({ description: text })], ['positions', makePosition({ description: text })],
      ['presentations', makePresentation({ description: text })], ['honor_awards', makeAward({ description: text })],
      ['publications', makePublication({ abstract: text })], ['key_competencies', makeKeyCompetency({ description: text })],
      ['projects', makeProject({ long_description: text })], ['work_experiences', makeWork({ long_description: text })],
    ]
    for (const [key, it] of body) expect(full(key, it).body, key).toBe('<p>Long</p>')
  })
})

describe('an anonymized project', () => {
  const client = {
    customer: { en: 'Real Client AS' }, customer_anonymized: { en: 'A bank' }, external_url: 'https://realclient.no/case',
    contacts: [{ id: '1', name: 'Kari', email: 'kari@realclient.no' }, { id: '2', name: 'Ola', email: 'ola@realclient.no' }],
  }

  it('prints neither the client\u2019s contacts nor its link', () => {
    const v = full('projects', makeProject({ ...client, use_anonymized: true } as never))
    expect(detailsOf(v)).toContain('A bank')
    expect(v.extraLines).toEqual([])
    expect(v.links).toEqual([])
    expect(JSON.stringify(v).toLowerCase()).not.toContain('real')
  })

  it('stays anonymous when a malformed import stored the switch as something other than true', () => {
    for (const use_anonymized of [1, 'true']) {
      const v = full('projects', { ...makeProject(), ...client, use_anonymized })
      expect(JSON.stringify(v).toLowerCase(), String(use_anonymized)).not.toContain('real')
    }
  })

  it('says nothing at all in the client\u2019s place when it has no alias', () => {
    expect(projectCustomer({ use_anonymized: true, customer: { en: 'Real' }, customer_anonymized: {} }, 'en')).toBe('')
  })

  it('otherwise names the primary contact first, each on a line of its own', () => {
    const v = full('projects', makeProject({ ...client, contacts: [client.contacts[0], { ...client.contacts[1], primary: true }] } as never))
    expect(v.extraLines).toEqual(['Contact: Ola · ola@realclient.no', 'Contact: Kari · kari@realclient.no'])
    expect(v.links).toEqual([{ href: 'https://realclient.no/case', text: 'realclient.no/case' }])
  })
})

describe('a project\u2019s facts', () => {
  it('joins roles as a list in the reader\u2019s language, for one, two and three', () => {
    const roles = (...names: string[]) => detailsOf(full('projects',
      makeProject({ customer: {}, roles: names.map((n) => makeProjectRole({ name: { en: n } })), start: null, end: null }),
      { roleSep: ROLE_SEPARATOR_AND }))
    expect(roles('Architect')).toEqual(['Architect'])
    expect(roles('Architect', 'Lead')).toEqual(['Architect and Lead'])
    expect(roles('Architect', 'Lead', 'Developer')).toEqual(['Architect, Lead and Developer'])
    expect(roles()).toEqual([])
  })

  it('separates several industries, and labels the skills', () => {
    const v = full('projects', { ...makeProject(), industries: [{ name: { en: 'Banking' } }, { name: { en: 'Energy' } }], skills: [{ name: { en: 'Go' } }] })
    expect(detailsOf(v)).toContain('Banking, Energy')
    expect(v.tagsLabel).toBe('Skills: ')
    expect(full('technology_categories', { name: { en: 'Cloud' }, skills: [{ name: { en: 'AWS' } }] }).tagsLabel).toBe('')
  })

  it('names a link by the words written for it, or by its address when those are blank', () => {
    const text = (label: string) => full('projects', makeProject({ external_url: 'https://acme.no/case', external_url_label: { en: label } } as never)).links[0].text
    expect(text(' The case ')).toBe('The case')
    expect(text('   ')).toBe('acme.no/case')
  })

  it('prints the short description in a summary even when it repeats the long one', () => {
    const p = makeProject({ short_description: { en: ' Same ' }, long_description: { en: 'Same' } } as never)
    const s = SECTION_CATALOG.projects.summary!(item(p), { locale: 'en' })!
    expect(s.rows!.flatMap((r) => (r.kind === 'text' ? r.segs.map((x) => x.text) : []))).toEqual(['Same'])
  })

  it('prints no country for "none", and a word for several', () => {
    const country = (location_country_code: string) => detailsOf(full('projects',
      makeProject({ customer: {}, start: null, end: null, location_country_code })))
    expect(country('NONE')).toEqual([])
    expect(country('MULTI')).toEqual(['Multinational'])
    expect(country(' no ')).toEqual(['Norway'])
  })
})

describe('dates in a grid', () => {
  const ends = (it: object, over: Partial<CatalogCtx> = {}) =>
    SECTION_CATALOG.work_experiences.summary!(item(it), { locale: 'en', detail: 'tabulated', ...over })!
      .parts.filter((p) => p.key === 'start' || p.key === 'end').map((p) => p.value)
  const job = makeWork({ start: { year: 2020, month: 1 }, end: { year: 2021, month: 6 } })

  it('close the range with its duration, after the end date', () => {
    const [start, end] = ends(job)
    expect(ends(job, { duration: 'compact' })).toEqual([start, `${end} (1y 6m)`])
  })

  it('show the duration alone where an ongoing range is left open', () => {
    const open = { ...job, end: null }
    const [, end] = ends(open, { duration: 'compact', ongoing: '{open}' })
    expect(end).toMatch(/^\(\d+y( \d+m)?\)$/)
    expect(ends(open, { ongoing: '{open}' })).toHaveLength(1)
  })

  it('draw a grid as parts and a plain summary as rows', () => {
    const at = (detail: CatalogCtx['detail']) => SECTION_CATALOG.work_experiences.summary!(item(job), { locale: 'en', detail })!
    expect(at('tabulated').rows).toBeUndefined()
    expect(at('plain').rows!.length).toBeGreaterThan(0)
  })
})

describe('a summary with nothing to name it by', () => {
  it('says so in the reader\u2019s language', () => {
    const title = (locale: string) => SECTION_CATALOG.courses.summary!({}, { locale })!.parts.map((p) => p.value)
    expect(title('en')).toEqual(['Untitled'])
    expect(title('no')[0]).toBeTruthy()
    expect(title('no')).not.toEqual(['Untitled'])
  })
})

describe('catalogCtx — a view\u2019s style, as every target hands it on', () => {
  const ctx = (style: SectionStyle, tabulated?: boolean, detail: 'full' | 'summary' = 'full') =>
    catalogCtx(resolveSectionStyle(DEFAULT_VIEW_STYLE, style, 'projects'), 'en', detail, tabulated)

  it('leaves links and highlights plain by default', () => {
    expect(ctx({}).linkLine).toEqual({ lead: '', bold: false, italic: false })
    expect(ctx({})).not.toHaveProperty('pointsLead')
  })

  it('carries the lead-ins and their emphasis', () => {
    expect(ctx({ link_lead: 'See:', link_bold: true, link_lead_bold: true, link_lead_italic: true }).linkLine)
      .toEqual({ lead: 'See:', bold: true, italic: false, leadBold: true, leadItalic: true })
    expect(ctx({ highlights_lead: 'Results:', highlights_lead_italic: true }).pointsLead)
      .toEqual({ text: 'Results:', bold: false, italic: true })
  })

  it('asks for a summary when the section is one, and for the grid when it is tabulated', () => {
    expect(ctx({}).itemMode).toBe('full')
    expect(ctx({}, false, 'summary')).toMatchObject({ itemMode: 'summary' })
    expect(ctx({}, false, 'summary')).not.toHaveProperty('detail')
    expect(ctx({}, true, 'summary')).toMatchObject({ itemMode: 'summary', detail: 'tabulated' })
  })

  it('reaches an item only where it has links or highlights to introduce', () => {
    const linkLine = { lead: 'See:', bold: true, italic: false }
    const pointsLead = { text: 'Results:', bold: true }
    const bare = full('projects', makeProject(), { linkLine, pointsLead })
    expect(bare).not.toHaveProperty('linkLine')
    expect(bare).not.toHaveProperty('pointsLead')
    const rich = full('projects', makeProject({ external_url: 'https://acme.no', highlights: [{ en: 'Won' }] } as never), { linkLine, pointsLead })
    expect(rich).toMatchObject({ linkLine, pointsLead })
    const unset = full('projects', makeProject({ external_url: 'https://acme.no', highlights: [{ en: 'Won' }] } as never))
    expect(unset).not.toHaveProperty('linkLine')
    expect(unset).not.toHaveProperty('pointsLead')
  })
})

describe('values of the wrong type', () => {
  it('print nothing for an employment type that is not text', () => {
    const v = full('work_experiences', { ...makeWork({ role_title: {}, start: null, end: null }), employment_type: { evil: 1 } })
    expect(detailsOf(v)).toEqual([])
  })

  it('trim a headcount and a referee\u2019s details', () => {
    expect(full('work_experiences', makeWork({ company_size_local: ' 50 ' } as never)).extraLines).toEqual([expect.stringContaining(': 50 (')])
    expect(full('references', { name: 'Jane', title: ' CTO ', company: ' Acme ', include_in_exports: true }).rows![1])
      .toMatchObject({ lines: [[{ text: 'CTO, Acme' }]] })
  })
})

describe('isEmptyItemView — an inline item', () => {
  it('is not empty while one of its segments has text', () => {
    const v = full('spoken_languages', { name: { en: 'French' } })
    expect(isEmptyItemView({ ...v, title: '', meta: ['', 'Good'] })).toBe(false)
    expect(isEmptyItemView({ ...v, title: '', meta: ['', ''] })).toBe(true)
  })
})
