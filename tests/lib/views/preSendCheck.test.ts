// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import type { ResumeStore, ResumeView, YearMonth } from '../../../shared/types'
import { groupPreSend, preSendCheck, preSendVerdict, PRE_SEND_GROUPS, type PreSendFinding, type PreSendGroup, type PreSendOptions } from '../../../src/lib/views/preSendCheck'
import { printedText } from '../../../src/lib/views/printedText'
import { buildViewText } from '../../../src/lib/export/viewText'
import {
  emptyStore, makeAward, makeCertification, makeCourse, makeEducation, makeIndustry, makeKQ, makePosition, makePresentation,
  makeProject, makeProjectIndustry, makeProjectRole, makeProjectSkill, makePublication, makeRecommendation, makeReference,
  makeResume, makeRole, makeSkill, makeSkillCategory, makeView, makeWork, viewPackage,
} from '../../fixtures'

const TODAY = new Date(2026, 5, 15)
const both = (en: string, no: string) => ({ en, no })

const check = (store: ResumeStore, view: ResumeView = makeView(), locale = 'no', opts: PreSendOptions = {}) =>
  preSendCheck(store, view, locale, { today: TODAY, ...opts })
const of = (group: PreSendGroup, ...args: Parameters<typeof check>) => check(...args).filter((f) => f.group === group)

/** A project written in both languages, with nothing to report. */
const project = (over: Parameters<typeof makeProject>[0] = {}) => makeProject({
  id: 'p1', customer: both('Acme', 'Acme'), description: both('Billing', 'Fakturering'),
  long_description: both('<p>We built it.</p>', '<p>Vi bygde det.</p>'), ...over,
})
const withProject = (over: Parameters<typeof makeProject>[0] = {}) => ({ ...emptyStore(), projects: [project(over)] })

describe('preSendCheck: text in another language', () => {
  it('names each field whose export slot is empty, and the language it prints in', () => {
    const out = of('language', withProject({ long_description: { en: '<p>We built it.</p>' }, description: { en: 'Billing' } }))
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ level: 'problem', section: 'projects', itemId: 'p1' })
    expect(out[0].title).toBe('Project name, Description print in English')
  })

  it('names the language resolve() reaches when English is empty too', () => {
    expect(of('language', withProject({ description: { se: 'Fakturor', de: 'Rechnung' } }))[0].title).toBe('Project name prints in Svenska')
  })

  it('leaves out a field the view does not print', () => {
    const store = withProject({ short_description: { en: 'Only English' }, long_description: both('Long', 'Lang') })
    expect(of('language', store)).toEqual([])
    const lead = makeView({ sections: [{ key: 'projects', detail: 'full', sort_order: 0, style: { extras: ['lead'] } }] })
    expect(of('language', store, lead)[0].title).toContain('Short description')
  })

  it('leaves out an excluded item and a section that is off', () => {
    const store = withProject({ description: { en: 'Billing' } })
    expect(of('language', store, makeView({ excluded_item_ids: ['p1'] }))).toEqual([])
    expect(of('language', store, makeView({ sections: [{ key: 'projects', detail: 'off', sort_order: 0 }] }))).toEqual([])
  })

  it('reaches embedded links and highlights', () => {
    const view = makeView({ sections: [{ key: 'projects', detail: 'full', sort_order: 0, style: { extras: ['highlights'] } }] })
    const store = withProject({ roles: [makeProjectRole({ name: { en: 'Developer' } })], highlights: [{ en: 'Cut cost' }] })
    expect(of('language', store, view)[0].title).toBe('Role, Highlights print in English')
  })

  it('reports an organisation or a skill as a note, never as a problem', () => {
    const out = of('language', withProject({ customer: { en: 'Acme' }, skills: [makeProjectSkill({ name: { en: 'TypeScript' } })] }))
    expect(out.every((f) => f.level === 'note')).toBe(true)
    expect(out.map((f) => f.title).join()).toContain('TypeScript')
  })

  it('covers the introduction, personal details, and the view’s own headings', () => {
    const store = {
      ...withProject(), resume: makeResume({ place_of_residence: { en: 'Oslo, Norway' } }),
    }
    const view = makeView({
      profile: viewPackage({ summary_short: { en: '<p>Hello.</p>' } }),
      sections: [{ key: 'projects', detail: 'full', sort_order: 0, style: { heading_text: { en: 'Selected work' } } }],
    })
    const out = of('language', store, view)
    expect(out.find((f) => f.section === 'header')?.title).toBe('Place of residence prints in English')
    const own = out.filter((f) => f.where === 'This view').map((f) => f.title).join()
    expect(own).toContain('Introduction')
    expect(own).toContain('Section heading')
  })

  it('reports a fallback when the export slot is null rather than empty', () => {
    const description = { no: null, en: 'Billing' } as unknown as Record<string, string>
    expect(of('language', withProject({ description })).map((f) => f.title)).toEqual(['Project name prints in English'])
  })

  it('counts a slot holding only empty markup as nothing to print', () => {
    expect(of('language', withProject({ short_description: { en: '<p></p>' } }))).toEqual([])
  })

  it('says where the text is, and that the fallback is why', () => {
    const [out] = of('language', withProject({ description: { en: 'Billing' } }))
    expect(out.where).toBe('Projects · Acme')
    expect(out.detail).toContain('Norsk version is empty')
    expect(of('language', withProject({ customer: { en: 'Acme' } }))[0].detail).toContain('Fine for a name')
  })

  it('keeps two items apart even when they are named alike, and names a field once', () => {
    const roles = [makeProjectRole({ name: { en: 'Developer' } }), makeProjectRole({ name: { en: 'Tester' } })]
    const store = { ...emptyStore(), projects: [project({ roles }), project({ id: 'p2', description: { en: 'Billing' } })] }
    expect(of('language', store).map((f) => [f.itemId, f.title])).toEqual([
      ['p1', 'Role prints in English'], ['p2', 'Project name prints in English'],
    ])
  })

  it('reports each language an item falls back to on its own', () => {
    const out = of('language', withProject({ description: { en: 'Billing' }, long_description: { de: 'Wir bauten es.' } }))
    expect(out.map((f) => f.title)).toEqual(['Project name prints in English', 'Description prints in Deutsch'])
  })

  it('reports a skill category heading by its name, one finding each', () => {
    const cat = (id: string, name: string, sort_order: number) => makeSkillCategory({ id, name: { en: name }, sort_order })
    const skill = (id: string, category_id: string) => makeSkill({ id, category_id, is_highlighted: true, name: both(id, id) })
    const store = { ...emptyStore(), skill_categories: [cat('c1', 'Databases', 0), cat('c2', 'Languages', 1)], skills: [skill('Oracle', 'c1'), skill('Rust', 'c2')] }
    expect(of('language', store)).toMatchObject([
      { level: 'problem', section: 'skills', itemId: null, where: 'Skill Registry · Databases' },
      { level: 'problem', section: 'skills', itemId: null, where: 'Skill Registry · Languages' },
    ])
  })

  it('passes over text with no letters in it', () => {
    expect(of('language', withProject({ description: { en: '2024 – 100 %' } }))).toEqual([])
  })

  it('points at this view, not at an editor section, for the view’s own text', () => {
    const view = makeView({ footer: { separator: 'none', copyright: 'none', copyright_custom: {}, note: { en: 'Confidential' }, note_placement: 'after' } })
    expect(of('language', withProject(), view)).toMatchObject([{ section: null, itemId: null, where: 'This view', title: 'Footer note prints in English' }])
  })

  it('leaves the document it was asked about untouched', () => {
    const store = withProject({ description: { en: 'Billing' } })
    const before = JSON.stringify(store)
    printedText(store, makeView(), 'no')
    expect(JSON.stringify(store)).toBe(before)
    expect(buildViewText(store, makeView(), 'no')).not.toMatch(/[\ue000-\uf8ff]/)
  })
})

describe('preSendCheck: client names', () => {
  it('reports a hidden client left in the prose, and where', () => {
    const store = withProject({ use_anonymized: true, customer_anonymized: both('A bank', 'En bank'), long_description: both('For Acme.', 'Hos Acme.') })
    const out = of('names', store)
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ level: 'problem', section: 'projects', itemId: 'p1', title: '“Acme” is still visible' })
    expect(out[0].detail).toContain('Description')
  })

  it('points at a recommendation that names the client in a plain field', () => {
    const store = {
      ...withProject(), recommendations: [makeRecommendation({ id: 'r1', recommender_company: 'Acme', text: both('Good', 'Bra'), recommender_title: {}, relationship: {} })],
    }
    const out = of('names', store, makeView({ force_anonymized: true }))
    expect(out.map((f) => f.itemId)).toContain('r1')
  })

  const recommending = (over: Parameters<typeof makeRecommendation>[0] = {}) =>
    makeRecommendation({ id: 'r1', recommender_company: 'Acme', text: both('Good', 'Bra'), recommender_title: {}, relationship: {}, ...over })
  const hiding = makeView({ force_anonymized: true })

  it('reports a name once per place, however often it is written there, and lists the fields', () => {
    const store = {
      ...emptyStore(),
      projects: [
        project({ description: both('Acme billing', 'Acme-faktura'), long_description: both('x', 'Acme valgte oss. Acme ble fornøyd.') }),
        project({ id: 'p2', customer: both('Other', 'Annen'), long_description: both('x', 'Som hos Acme.') }),
        project({ id: 'p3', customer: both('Third', 'Tredje'), disabled: true, long_description: both('x', 'Acme') }),
      ],
    }
    const out = of('names', store, hiding)
    expect(out.map((f) => [f.itemId, f.detail])).toEqual([
      ['p1', 'Customer name, in Project name, Description'], ['p2', 'Customer name, in Description'],
    ])
    expect(out[1].where).toBe('Projects · Annen')
  })

  it('names a recommender’s company once, and only where it is printed and is the client', () => {
    const store = (...recommendations: ReturnType<typeof makeRecommendation>[]) => ({ ...withProject(), recommendations })
    expect(of('names', store(recommending()), hiding)).toMatchObject([{ section: 'recommendations', itemId: 'r1', where: 'Recommendations · Jane Colleague', detail: 'Customer name' }])
    const alsoInText = of('names', store(recommending({ text: both('x', 'Acme takker.') })), hiding)
    expect(alsoInText).toHaveLength(1)
    expect(alsoInText[0].detail).toMatch(/^Customer name, in /)
    const others = [recommending({ id: 'r2', recommender_company: 'BigCo' }), recommending({ id: 'r3', recommender_company: null })]
    expect(of('names', store(recommending(), ...others), hiding).map((f) => f.itemId)).toEqual(['r1'])
    expect(of('names', store(recommending(), recommending({ id: 'r4' })), makeView({ force_anonymized: true, excluded_item_ids: ['r4'] })).map((f) => f.itemId)).toEqual(['r1'])
    expect(of('names', store(recommending({ recommender_name: 'Acme', recommender_company: null })), hiding).map((f) => f.itemId)).toEqual(['r1'])
  })

  it('points at a referee who names a client the project hides', () => {
    const referee = (over: object) => makeReference({ id: 'f1', relationship: {}, include_in_exports: true, ...over })
    const store = (over: object) => ({ ...withProject({ use_anonymized: true, customer_anonymized: both('A bank', 'En bank') }), references: [referee(over)] })
    expect(of('names', store({ company: 'Acme' }))).toMatchObject([{ section: 'references', itemId: 'f1' }])
    expect(of('names', store({ name: 'Acme', company: null }))).toMatchObject([{ section: 'references', itemId: 'f1' }])
  })

  it('does not blame a referee the view has already reduced to initials', () => {
    const store = {
      ...withProject({ long_description: both('x', 'Sammen med BigCo.') }),
      references: [makeReference({ id: 'f1', company: 'BigCo', relationship: {}, include_in_exports: true })],
    }
    expect(of('names', store, hiding).map((f) => f.itemId)).toEqual(['p1'])
  })

  it('still reports a name it cannot place in any item', () => {
    const store = { ...withProject(), resume: makeResume({ company_name: 'Acme' }) }
    const view = makeView({ force_anonymized: true, footer: { separator: 'none', copyright: 'company', copyright_custom: {}, note: {}, note_placement: 'after' } })
    const out = of('names', store, view)
    expect(out).toMatchObject([{ level: 'problem', section: null, itemId: null, where: 'This view', title: '“Acme” is still visible' }])
    expect(out[0].detail).toMatch(/^Customer name: .*©/)
  })

  it('says nothing when the view hides no names', () => {
    expect(of('names', withProject({ long_description: both('For Acme.', 'Hos Acme.') }))).toEqual([])
  })
})

describe('preSendCheck: dates', () => {
  const titles = (over: Parameters<typeof makeProject>[0]) => of('dates', withProject(over)).map((f) => f.title)

  it('flags an end before the start', () => {
    expect(titles({ start: { year: 2023, month: 5 }, end: { year: 2023, month: 2 } })).toEqual(['It ends before it starts'])
  })
  it('does not compare months it does not know', () => {
    expect(titles({ start: { year: 2023, month: 5 }, end: { year: 2023, month: null } })).toEqual([])
  })
  it('flags a start in the future, not one this month or an end ahead', () => {
    expect(titles({ start: { year: 2026, month: 7 }, end: null })).toEqual(['The start date is in the future'])
    expect(titles({ start: { year: 2026, month: 6 }, end: { year: 2027, month: 1 } })).toEqual([])
  })
  it('flags a month outside 1 to 12', () => {
    expect(titles({ start: { year: 2023, month: 13 }, end: { year: 2024, month: 1 } })).toEqual(['The start date has no such month'])
  })
  it('flags an item running implausibly long, and not one inside the limit', () => {
    expect(titles({ start: { year: 2001, month: 1 }, end: null })).toEqual(['It prints as still running'])
    expect(titles({ start: { year: 2008, month: 1 }, end: null })).toEqual([])
  })
  it('flags a year far outside the rest of the CV, once', () => {
    const store = { ...withProject({ start: { year: 1923, month: 1 }, end: null }), educations: [makeEducation(), makeEducation()] }
    expect(of('dates', store).map((f) => f.title)).toEqual(['The start date is 1923'])
  })
  it('needs enough dates to compare against', () => {
    expect(titles({ start: { year: 1923, month: 1 }, end: { year: 1924, month: 1 } })).toEqual([])
  })
  it('flags a certificate that expires before it was issued, only where the expiry prints', () => {
    const store = { ...emptyStore(), certifications: [makeCertification({ issued: { year: 2024, month: 1 }, expires: { year: 2022, month: 1 } })] }
    const view = makeView({ sections: [{ key: 'certifications', detail: 'full', sort_order: 0, style: { extras: ['expiry'] } }] })
    expect(of('dates', store, view).map((f) => f.title)).toEqual(['It expires before it was issued'])
    expect(of('dates', store)).toEqual([])
  })
  const at = (year: number, month: number | null = null): YearMonth => ({ year, month })

  /** Each section with a range, the longest it may plausibly run, and how to make one. */
  const RUNNING: ReadonlyArray<[string, number, (start: YearMonth) => Partial<ResumeStore>]> = [
    ['projects', 20, (start) => ({ projects: [project({ start, end: null })] })],
    ['work_experiences', 50, (start) => ({ work_experiences: [makeWork({ start })] })],
    ['positions', 50, (start) => ({ positions: [makePosition({ start })] })],
    ['educations', 12, (start) => ({ educations: [makeEducation({ start, end: null })] })],
    ['courses', 10, (start) => ({ courses: [makeCourse({ start })] })],
    ['presentations', 30, (start) => ({ presentations: [makePresentation({ start })] })],
  ]
  it.each(RUNNING)('lets %s run for %i years without an end date, and no longer', (section, limit, make) => {
    const running = (years: number) => of('dates', { ...emptyStore(), ...make(at(2026 - years)) })
    expect(running(limit)).toEqual([])
    expect(running(limit + 1)).toMatchObject([{ level: 'problem', section, title: 'It prints as still running' }])
  })
  it('flags every item running too long, not only the first', () => {
    const store = { ...emptyStore(), projects: [project({ start: at(2000), end: null }), project({ id: 'p2', start: at(2001, 3), end: null })] }
    expect(of('dates', store).map((f) => [f.itemId, f.detail])).toEqual([
      ['p1', 'Started 2000, with no end date.'], ['p2', 'Started mar. 2001, with no end date.'],
    ])
  })

  it('accepts January and December, and flags month 0, 13 and half a month', () => {
    const month = (m: number) => titles({ start: at(2023, m), end: at(2024, 12) })
    for (const m of [1, 12]) expect(month(m)).toEqual([])
    for (const m of [0, 13, 5.5]) expect(month(m)).toEqual(['The start date has no such month'])
    const [bad] = of('dates', withProject({ start: at(2025, 1), end: at(2023, 13) }))
    expect(bad).toMatchObject({ title: 'The end date has no such month', detail: 'Month 13 of 2023.', where: 'Projects · Acme' })
  })

  it('names an expiry date with an impossible month, and passes over a year that is no number', () => {
    const store = { ...emptyStore(), certifications: [makeCertification({ issued: at(2023, 1), expires: at(2024, 13) })] }
    const view = makeView({ sections: [{ key: 'certifications', detail: 'full', sort_order: 0, style: { extras: ['expiry'] } }] })
    expect(of('dates', store, view).map((f) => f.title)).toEqual(['The expiry date has no such month'])
    expect(of('dates', withProject({ start: at(Number.NaN, 1), end: at(2024, 1) }))).toEqual([])
  })

  it('compares years first, then months, and accepts the same month twice', () => {
    const order = (start: YearMonth, end: YearMonth) => of('dates', withProject({ start, end })).map((f) => f.detail)
    expect(order(at(2022, 11), at(2023, 2))).toEqual([])
    expect(order(at(2023, 5), at(2023, 5))).toEqual([])
    expect(order(at(2023), at(2023, 5))).toEqual([])
    expect(order(at(2023, 5), at(2022, 11))).toEqual(['mai 2023 – nov. 2022'])
    expect(order(at(2023), at(2022))).toEqual(['2023 – 2022'])
  })

  it('writes a date with an impossible month as its year', () => {
    expect(of('dates', withProject({ start: at(2023, 13), end: at(2022, 5) })).map((f) => f.detail)).toContain('2023 – mai 2022')
  })

  it('flags an issue date or a single date in the future, and not an end or expiry date', () => {
    const later = at(2026, 7)
    const store = (d: YearMonth) => ({
      ...emptyStore(), projects: [project({ start: at(2026, 1), end: at(2030) })],
      certifications: [makeCertification({ issued: d, expires: at(2099) })],
      honor_awards: [makeAward({ date: d })], publications: [makePublication({ date: d })],
    })
    const view = makeView({ sections: [{ key: 'certifications', detail: 'full', sort_order: 0, style: { extras: ['expiry'] } }] })
    expect(of('dates', store(later), view).map((f) => [f.section, f.title, f.detail]).sort()).toEqual([
      ['certifications', 'The issue date is in the future', 'jul. 2026'],
      ['honor_awards', 'The date is in the future', 'jul. 2026'],
      ['publications', 'The date is in the future', 'jul. 2026'],
    ])
    expect(of('dates', store(at(2026, 6)), view)).toEqual([])
  })

  it('shows both dates of a certificate that expires too early', () => {
    const store = { ...emptyStore(), certifications: [makeCertification({ issued: at(2024, 1), expires: at(2023, 12) })] }
    const view = makeView({ sections: [{ key: 'certifications', detail: 'full', sort_order: 0, style: { extras: ['expiry'] } }] })
    expect(of('dates', store, view).map((f) => f.detail)).toEqual(['jan. 2024 – des. 2023'])
    const fine = { ...emptyStore(), certifications: [makeCertification({ issued: at(2024, 1), expires: at(2024, 1) })] }
    expect(of('dates', fine, view)).toEqual([])
  })

  describe('a year far from the rest of the CV', () => {
    const edu = (over: object = {}) => makeEducation({ start: at(2010), end: at(2010), ...over })
    it('allows fifty years from the middle, either way, and no more', () => {
      const year = (y: number) => of('dates', { ...withProject({ start: at(y), end: at(2010) }), educations: [edu(), edu()] }).map((f) => f.title)
      expect(year(1960)).toEqual([])
      expect(year(1959)).toEqual(['The start date is 1959'])
      const end = (y: number) => of('dates', { ...withProject({ start: at(2010), end: at(y) }), educations: [edu(), edu()] }).map((f) => f.title)
      expect(end(2060)).toEqual([])
      expect(end(2061)).toEqual(['The end date is 2061'])
    })
    it('compares from four dates up, counting only enabled items', () => {
      const store = (over: object) => ({ ...withProject({ start: at(1900), end: at(2010) }), courses: [makeCourse({ start: at(2020), end: at(2020), ...over })] })
      expect(of('dates', store({})).map((f) => f.title)).toEqual(['The start date is 1900'])
      expect(of('dates', store({ disabled: true }))).toEqual([])
      expect(of('dates', store({ start: null }))).toEqual([])
    })
    it('takes the middle by year, not by where the date stands in the CV', () => {
      const store = {
        ...withProject({ start: at(2010), end: at(2012) }), work_experiences: [makeWork({ start: at(1900), end: at(2012) })],
      }
      expect(of('dates', store)).toMatchObject([{ section: 'work_experiences', title: 'The start date is 1900', detail: expect.stringContaining('around 2012') as string }])
    })
    it('says a typing error once, not also as a date in the future', () => {
      const store = { ...withProject({ start: at(2203), end: null }), educations: [edu(), edu()] }
      expect(of('dates', store).map((f) => f.title)).toEqual(['The start date is 2203'])
    })
    it('lets an expiry date lie as far ahead as it likes', () => {
      const store = { ...emptyStore(), educations: [edu(), edu()], certifications: [makeCertification({ issued: at(2010), expires: at(2099) })] }
      const view = makeView({ sections: [{ key: 'certifications', detail: 'full', sort_order: 0, style: { extras: ['expiry'] } }] })
      expect(of('dates', store, view)).toEqual([])
    })
  })

  it('reports the item the date belongs to', () => {
    const store = { ...emptyStore(), projects: [project(), project({ id: 'p2', customer: both('Beta', 'Beta'), start: at(2023), end: at(2022) })] }
    expect(of('dates', store)).toMatchObject([{ itemId: 'p2', where: 'Projects · Beta', title: 'It ends before it starts' }])
  })

  it('leaves out an item the view excludes', () => {
    const store = withProject({ start: { year: 2023, month: 5 }, end: { year: 2022, month: 2 } })
    expect(of('dates', store, makeView({ excluded_item_ids: ['p1'] }))).toEqual([])
  })
})

describe('preSendCheck: agent additions', () => {
  it('lists an unreviewed item the view prints, and not one it leaves out', () => {
    const unreviewed = new Set(['p1', 'gone'])
    expect(of('agent', withProject(), makeView(), 'no', { unreviewed })).toMatchObject([{ section: 'projects', itemId: 'p1', level: 'problem' }])
    expect(of('agent', withProject(), makeView({ excluded_item_ids: ['p1'] }), 'no', { unreviewed })).toEqual([])
  })

  it('counts a registry entry only when a printed item names it', () => {
    const skills = [makeSkill({ id: 's1', name: both('Rust', 'Rust') }), makeSkill({ id: 's2' })]
    const store = { ...withProject({ skills: [makeProjectSkill({ skill_id: 's1', name: both('Rust', 'Rust') })] }), skills }
    expect(of('agent', store, makeView(), 'no', { unreviewed: new Set(['s1', 's2']) })).toMatchObject([{ section: 'skills', itemId: 's1' }])
  })

  it('names the item, and sends a linked entry to its own registry', () => {
    const store = {
      ...withProject({
        skills: [makeProjectSkill({ skill_id: 's1', name: both('Rust', 'Rust') })],
        roles: [makeProjectRole({ role_id: 'r1', name: both('Architect', 'Arkitekt') })],
        industries: [makeProjectIndustry({ industry_id: 'i1', name: both('Finance', 'Finans') })],
      }),
      skills: [makeSkill({ id: 's0' }), makeSkill({ id: 's1', name: both('Rust', 'Rust') })],
      roles: [makeRole({ id: 'r0' }), makeRole({ id: 'r1', name: both('Architect', 'Arkitekt') })],
      industries: [makeIndustry({ id: 'i0' }), makeIndustry({ id: 'i1', name: both('Finance', 'Finans') })],
    }
    const out = of('agent', store, makeView(), 'no', { unreviewed: new Set(['p1', 's1', 'r1', 'r0', 's0', 'i0']), labelLocale: 'en' })
    expect(Object.fromEntries(out.map((f) => [f.itemId, [f.section, f.where, f.title]]))).toEqual({
      p1: ['projects', 'Projects · Acme', 'Acme has an unreviewed addition'],
      s1: ['skills', 'Skill Registry · Rust', 'Rust has an unreviewed addition'],
      r1: ['roles', 'Role Registry · Architect', 'Architect has an unreviewed addition'],
    })
  })

  it('lists an industry only when the view prints a project in it', () => {
    const store = {
      ...withProject({ industries: [makeProjectIndustry({ industry_id: 'i1', name: both('Finance', 'Finans') })] }),
      industries: [makeIndustry({ id: 'i1', name: both('Finance', 'Finans') })],
    }
    const unreviewed = new Set(['i1'])
    expect(of('agent', store, makeView(), 'no', { unreviewed })).toMatchObject([{ section: 'industries', itemId: 'i1' }])
    expect(of('agent', store, makeView({ excluded_item_ids: ['p1'] }), 'no', { unreviewed })).toEqual([])
  })

  it('lists a showcase skill, and never a finding that names nothing', () => {
    const store = {
      ...emptyStore(), skill_categories: [makeSkillCategory({ id: 'c1', name: both('Databases', 'Databaser') })],
      skills: [makeSkill({ id: 's1', category_id: 'c1', is_highlighted: true, name: both('Oracle', 'Oracle') })],
    }
    const out = of('agent', store, makeView(), 'no', { unreviewed: new Set(['s1', 'c1']) })
    expect(out.map((f) => f.title)).toContain('Oracle has an unreviewed addition')
    expect(out.filter((f) => /^\s*has /.test(f.title))).toEqual([])
  })

  it('lists a showcase heading an agent added, and sends the reader to the Skill Registry for it', () => {
    const store = {
      ...emptyStore(), skill_categories: [makeSkillCategory({ id: 'c1', name: both('Databases', 'Databaser') })],
      skills: [makeSkill({ id: 's1', category_id: 'c1', is_highlighted: true, name: both('Oracle', 'Oracle') })],
    }
    const on = makeView({ sections: [{ key: 'technology_categories', detail: 'full', sort_order: 0 }] })
    expect(of('agent', store, on, 'no', { unreviewed: new Set(['c1']) })).toMatchObject([{
      key: 'agent:c1', level: 'problem', section: 'skills', itemId: null,
      where: 'Skills Showcase · Databaser', title: 'Databaser has an unreviewed addition',
    }])
    expect(of('agent', store, on, 'no', { unreviewed: new Set(['other']) })).toEqual([])
    const off = makeView({ sections: [{ key: 'technology_categories', detail: 'off', sort_order: 0 }] })
    expect(of('agent', store, off, 'no', { unreviewed: new Set(['c1']) })).toEqual([])
  })

  it('lists a profile whose introduction prints although its section is off', () => {
    const store = { ...emptyStore(), key_qualifications: [makeKQ({ id: 'k1', tag_line: both('Architect', 'Arkitekt') })] }
    const view = makeView({ sections: [{ key: 'key_qualifications', detail: 'off', sort_order: 0 }] })
    expect(of('agent', store, view, 'no', { unreviewed: new Set(['k1']) })).toMatchObject([{ section: 'key_qualifications', itemId: 'k1' }])
  })

  it('sends a promoted project to the projects page', () => {
    const view = makeView({ sections: [{ key: 'projects', detail: 'off', sort_order: 0 }, { key: 'promoted_projects', detail: 'full', sort_order: 1 }] })
    const store = withProject({ starred: true })
    expect(of('agent', store, view, 'no', { unreviewed: new Set(['p1']) })).toMatchObject([{ section: 'projects', where: 'Projects · Acme' }])
  })

  it('lists a skill the matrix prints', () => {
    const store = { ...emptyStore(), skills: [makeSkill({ id: 's1', name: both('Rust', 'Rust') })] }
    const view = makeView({ sections: [{ key: 'skill_matrix', detail: 'full', sort_order: 0 }] })
    expect(of('agent', store, view, 'no', { unreviewed: new Set(['s1']) })).toMatchObject([{ section: 'skills', itemId: 's1' }])
  })

  it('reports a change to the view itself', () => {
    const view = makeView({ id: 'v1' })
    expect(of('agent', withProject(), view, 'no', { unreviewed: new Set(['v1']) })).toMatchObject([{
      level: 'problem', section: null, where: 'This view', title: 'An AI agent changed this view',
    }])
  })
})

describe('preSendCheck: links, references and empty sections', () => {
  it('reports an address the export refuses, only where links print', () => {
    const store = withProject({ external_url: 'javascript:alert(1)' })
    const view = makeView({ sections: [{ key: 'projects', detail: 'full', sort_order: 0, style: { extras: ['links'] } }] })
    expect(of('links', store, view)).toMatchObject([{ itemId: 'p1' }])
    expect(of('links', store)).toEqual([])
    expect(of('links', withProject({ external_url: 'acme.no/case' }), view)).toEqual([])
  })

  it('reports a printed referee who declined', () => {
    const ref = (over: object) => ({ ...emptyStore(), references: [makeReference({ id: 'r1', relationship: {}, include_in_exports: true, ...over })] })
    expect(of('consent', ref({ consent_status: 'declined' }))).toMatchObject([{ itemId: 'r1' }])
    expect(of('consent', ref({ consent_status: 'not_asked' }))).toEqual([])
    expect(of('consent', ref({ consent_status: 'declined', include_in_exports: false }))).toEqual([])
  })

  it('finds a declined referee in every shape the section can take, and names them', () => {
    const store = {
      ...emptyStore(),
      references: [makeReference({ id: 'r0', name: 'Kari', relationship: {}, include_in_exports: true }), makeReference({ id: 'r1', relationship: {}, include_in_exports: true, consent_status: 'declined' })],
    }
    for (const [detail, tabulate] of [['full', false], ['summary', false], ['summary', true]] as const) {
      const view = makeView({ sections: [{ key: 'references', detail, sort_order: 0, style: { tabulate } }] })
      expect(of('consent', store, view)).toMatchObject([
        { level: 'problem', section: 'references', itemId: 'r1', where: 'References · Jane Doe', title: 'Jane Doe declined to be listed' },
      ])
    }
  })

  it('names the address and the item of a link that will not print', () => {
    const store = { ...emptyStore(), projects: [project(), project({ id: 'p2', customer: both('Beta', 'Beta'), external_url: 'ftp://beta.no' })] }
    const view = makeView({ sections: [{ key: 'projects', detail: 'full', sort_order: 0, style: { extras: ['links'] } }] })
    expect(of('links', store, view)).toMatchObject([
      { level: 'problem', section: 'projects', itemId: 'p2', where: 'Projects · Beta', title: '“ftp://beta.no” is not a web address' },
    ])
  })

  it('counts the enabled entries an empty section holds', () => {
    const store = (...courses: ReturnType<typeof makeCourse>[]) => ({ ...emptyStore(), courses })
    const starred = makeView({ starred_only: true })
    expect(of('sections', store(makeCourse(), makeCourse({ disabled: true })), starred)[0]).toMatchObject({
      section: null, itemId: null, where: 'This view', detail: 'The CV has 1 entry for it, and this view prints none.',
    })
    expect(of('sections', store(makeCourse(), makeCourse()), starred)[0].detail).toContain('2 entries')
    expect(of('sections', store(makeCourse({ disabled: true })))).toEqual([])
  })

  it('notes promoted projects with nothing starred, and not a showcase with nothing highlighted', () => {
    const store = { ...withProject(), skills: [makeSkill()] }
    const view = makeView({ sections: [{ key: 'promoted_projects', detail: 'full', sort_order: 0 }] })
    expect(of('sections', store, view)).toMatchObject([{ title: 'Promoted Projects is on but prints nothing' }])
  })

  it('notes a section that is on, has entries, and prints none', () => {
    const store = { ...emptyStore(), courses: [makeCourse({ id: 'c1' })] }
    expect(of('sections', store, makeView({ excluded_item_ids: ['c1'] }))).toMatchObject([{ level: 'note', title: 'Courses is on but prints nothing' }])
    expect(of('sections', store)).toEqual([])
    expect(of('sections', emptyStore())).toEqual([])
    expect(of('sections', { ...emptyStore(), references: [makeReference()] })).toEqual([])
  })
})

describe('preSendCheck: a view with everything wrong twice', () => {
  it('gives every finding a key of its own, a title and an explanation', () => {
    const referee = (id: string) => makeReference({ id, relationship: {}, include_in_exports: true, consent_status: 'declined' })
    const bad = (month: number): YearMonth => ({ year: 2023, month })
    const store: ResumeStore = {
      ...emptyStore(), resume: makeResume({ company_name: 'Acme Beta' }),
      projects: [
        project({ start: bad(13), end: bad(14) }), project({ id: 'p2', customer: both('Beta', 'Beta') }),
      ],
      references: [referee('r1'), referee('r2')],
      publications: [makePublication({ id: 'b1', url: 'ftp://a.no' }), makePublication({ id: 'b2', url: 'ftp://b.no' })],
      courses: [makeCourse({ id: 'c1' })], educations: [makeEducation({ id: 'e1' })],
    }
    const view = makeView({
      id: 'v1', force_anonymized: true, excluded_item_ids: ['c1', 'e1'],
      footer: { separator: 'none', copyright: 'company', copyright_custom: {}, note: {}, note_placement: 'after' },
      sections: [{ key: 'publications', detail: 'full', sort_order: 0, style: { extras: ['links'] } }],
    })
    const out = check(store, view, 'no', { unreviewed: new Set(['v1', 'p1', 'p2']) })
    const count = (group: PreSendGroup) => out.filter((f) => f.group === group).length
    expect(['names', 'agent', 'dates', 'consent', 'links', 'sections'].map((g) => count(g as PreSendGroup))).toEqual([2, 3, 2, 2, 2, 2])
    expect(new Set(out.map((f) => f.key)).size).toBe(out.length)
    for (const f of out) {
      expect(f.title, f.key).not.toBe('')
      expect(f.detail, f.key).not.toBe('')
    }
  })
})

describe('preSendCheck: a clean view', () => {
  it('finds nothing in an ordinary bilingual CV, and says so', () => {
    const store = {
      ...withProject(),
      key_qualifications: [makeKQ({ tag_line: both('Architect', 'Arkitekt'), summary: both('Text', 'Tekst') })],
      work_experiences: [makeWork({ employer: both('BigCo', 'BigCo'), role_title: both('Engineer', 'Ingeniør') })],
      educations: [makeEducation({ school: both('University', 'Universitetet'), degree: both('BSc', 'Bachelor') })],
    }
    for (const locale of ['en', 'no']) {
      const out = check(store, makeView(), locale)
      expect(out).toEqual([])
      expect(preSendVerdict(out, locale).ready).toBe(true)
    }
    expect(preSendVerdict([], 'no').text).toBe('Nothing found. This view is ready to send in Norsk.')
  })

  it('counts problems and notes apart', () => {
    const f = (level: 'problem' | 'note'): PreSendFinding =>
      ({ key: level, group: 'dates', level, section: null, itemId: null, where: '', title: '', detail: '' })
    expect(preSendVerdict([f('problem'), f('note')], 'no')).toEqual({ ready: false, text: '1 thing to fix before you send this in Norsk.' })
    expect(preSendVerdict([f('problem'), f('problem')], 'en').text).toBe('2 things to fix before you send this in English.')
    expect(preSendVerdict([f('note'), f('note')], 'no').text).toContain('2 notes to look over')
  })

  it('files each finding under its own heading, problems first, and drops empty headings', () => {
    const f = (group: PreSendGroup, level: 'problem' | 'note', key: string): PreSendFinding =>
      ({ key, group, level, section: null, itemId: null, where: '', title: '', detail: '' })
    const groups = PRE_SEND_GROUPS.map((g) => g.id)
    expect(groups).toEqual(['names', 'agent', 'language', 'dates', 'consent', 'links', 'sections'])
    const mixed = [...groups].reverse().flatMap((g) => [f(g, 'note', 'n1'), f(g, 'problem', 'p1'), f(g, 'note', 'n2'), f(g, 'problem', 'p2')])
    const out = groupPreSend(mixed)
    expect(out.map((g) => g.id)).toEqual(groups)
    for (const g of out) {
      expect(g.label).not.toBe('')
      expect(g.findings.every((x) => x.group === g.id)).toBe(true)
      expect(g.findings.map((x) => x.key)).toEqual(['p1', 'p2', 'n1', 'n2'])
    }
    expect(groupPreSend([f('links', 'problem', 'a')]).map((g) => g.id)).toEqual(['links'])
    expect(groupPreSend([])).toEqual([])
  })

  it('reads as ready with notes only, and groups problems first', () => {
    const notes = check(withProject({ customer: { en: 'Acme' } }))
    expect(preSendVerdict(notes, 'no')).toEqual({ ready: true, text: 'Nothing to fix. 1 note to look over before you send this in Norsk.' })
    const mixed = check(withProject({ customer: { en: 'Acme' }, description: { en: 'Billing' } }))
    expect(preSendVerdict(mixed, 'no').ready).toBe(false)
    expect(groupPreSend(mixed)[0].findings.map((f) => f.level)).toEqual(['problem', 'note'])
  })
})
