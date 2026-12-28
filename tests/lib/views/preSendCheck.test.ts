// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import type { ResumeStore, ResumeView } from '../../../shared/types'
import { groupPreSend, preSendCheck, preSendVerdict, type PreSendGroup, type PreSendOptions } from '../../../src/lib/views/preSendCheck'
import { printedText } from '../../../src/lib/views/printedText'
import { buildViewText } from '../../../src/lib/export/viewText'
import {
  emptyStore, makeCertification, makeCourse, makeEducation, makeKQ, makeProject, makeProjectRole, makeProjectSkill,
  makeRecommendation, makeReference, makeResume, makeSkill, makeView, makeWork, viewPackage,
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

  it('counts a slot holding only empty markup as nothing to print', () => {
    expect(of('language', withProject({ short_description: { en: '<p></p>' } }))).toEqual([])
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

  it('reports a change to the view itself', () => {
    const view = makeView({ id: 'v1' })
    expect(of('agent', withProject(), view, 'no', { unreviewed: new Set(['v1']) })).toMatchObject([{ section: null, where: 'This view' }])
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

  it('notes a section that is on, has entries, and prints none', () => {
    const store = { ...emptyStore(), courses: [makeCourse({ id: 'c1' })] }
    expect(of('sections', store, makeView({ excluded_item_ids: ['c1'] }))).toMatchObject([{ level: 'note', title: 'Courses is on but prints nothing' }])
    expect(of('sections', store)).toEqual([])
    expect(of('sections', emptyStore())).toEqual([])
    expect(of('sections', { ...emptyStore(), references: [makeReference()] })).toEqual([])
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

  it('reads as ready with notes only, and groups problems first', () => {
    const notes = check(withProject({ customer: { en: 'Acme' } }))
    expect(preSendVerdict(notes, 'no')).toEqual({ ready: true, text: 'Nothing to fix. 1 note to look over before you send this in Norsk.' })
    const mixed = check(withProject({ customer: { en: 'Acme' }, description: { en: 'Billing' } }))
    expect(preSendVerdict(mixed, 'no').ready).toBe(false)
    expect(groupPreSend(mixed)[0].findings.map((f) => f.level)).toEqual(['problem', 'note'])
  })
})
