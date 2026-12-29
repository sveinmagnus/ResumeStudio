// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import type { ResumeStore, ResumeView, SectionStyle } from '../../../shared/types'
import { printedDatesAndLinks, printedText } from '../../../src/lib/views/printedText'
import {
  emptyStore, makeAward, makeCertification, makeCourse, makeKQ, makeProject, makeProjectIndustry, makeProjectRole,
  makeProjectSkill, makePublication, makeRecommendation, makeReference, makeResume, makeSkill, makeSkillCategory,
  makeSpokenLanguage, makeView, makeWork, viewPackage,
} from '../../fixtures'

const both = (en: string, no: string) => ({ en, no })

/** A view that prints one section in full, with a style of its own. */
const only = (key: string, style: SectionStyle = {}, over: Partial<ResumeView> = {}) =>
  makeView({ sections: [{ key, detail: 'full', sort_order: 0, style }], ...over })

const withProject = (over: Parameters<typeof makeProject>[0] = {}): ResumeStore => ({
  ...emptyStore(),
  projects: [makeProject({ id: 'p1', customer: both('Acme', 'Acme AS'), description: both('Billing', 'Fakturering'), long_description: {}, ...over })],
})

const fieldsOf = (store: ResumeStore, view: ResumeView = makeView(), locale = 'no') =>
  printedText(store, view, locale).map((t) => `${t.section}/${t.field}: ${t.text} [${t.from}]`)
const inSection = (section: string, ...args: Parameters<typeof fieldsOf>) =>
  fieldsOf(...args).filter((s) => s.startsWith(`${section}/`))

describe('printedText: which language slot a value prints from', () => {
  const from = (description: Record<string, string>, locale = 'no') =>
    printedText(withProject({ description }), makeView(), locale).find((t) => t.field === 'Project name')

  it('takes the export language, then English, then the first slot that holds anything', () => {
    expect(from({ de: 'Rechnung', en: 'Billing', no: 'Fakturering' })).toMatchObject({ from: 'no', text: 'Fakturering' })
    expect(from({ de: 'Rechnung', en: 'Billing', no: '' })).toMatchObject({ from: 'en', text: 'Billing' })
    expect(from({ se: '', de: 'Rechnung', fr: 'Facture' })).toMatchObject({ from: 'de', text: 'Rechnung' })
    expect(from({ no: '', en: '' })).toBeUndefined()
  })

  it('takes a view heading from the first slot with text, not from English first', () => {
    const heading = (heading_text: Record<string, string>) =>
      printedText(withProject(), only('projects', { heading_text }), 'no').find((t) => t.field === 'Section heading')
    expect(heading({ de: 'Auswahl', en: 'Selected work' })).toMatchObject({ from: 'de', text: 'Auswahl' })
    expect(heading({ no: '  ', en: 'Selected work' })).toMatchObject({ from: 'en', text: 'Selected work' })
  })

  it('passes over a slot that is not text rather than failing on it', () => {
    const store = withProject({ long_description: { en: null } as unknown as Record<string, string> })
    expect(inSection('projects', store)).toEqual(['projects/Project name: Fakturering [no]', 'projects/Customer: Acme AS [no]'])
  })

  it('still finds the text that prints when another language’s slot is null', () => {
    const at = (description: object, locale = 'no') => from(description as Record<string, string>, locale)
    expect(at({ no: null, en: 'Billing' })).toMatchObject({ from: 'en', text: 'Billing' })
    expect(at({ no: null, en: null, de: 'Rechnung' })).toMatchObject({ from: 'de', text: 'Rechnung' })
    expect(at({ no: 'Fakturering', en: null })).toMatchObject({ from: 'no', text: 'Fakturering' })
    const heading_text = { no: null, en: 'Selected work' } as unknown as Record<string, string>
    expect(printedText(withProject(), only('projects', { heading_text }), 'no').find((t) => t.field === 'Section heading')).toMatchObject({ from: 'en' })
  })

  it('gives plain text without the spaces around it', () => {
    expect(from({ no: '  Fakturering ' })?.text).toBe('Fakturering')
  })

  it('counts markup, spaces and non-breaking spaces alone as nothing printed', () => {
    for (const en of ['<p></p>', '<p>&nbsp;</p>', ' \n ']) {
      expect(inSection('projects', withProject({ long_description: { en } })).join()).not.toContain('Description')
    }
  })

  it('gives rich text without its markup', () => {
    const out = printedText(withProject({ long_description: { en: '<p>We <strong>built</strong> it.</p>' } }), makeView(), 'no')
    expect(out.find((t) => t.field === 'Description')?.text).toBe('We built it.')
  })
})

describe('printedText: what the view leaves out', () => {
  it('omits a part that is off, a section that is off, and a disabled link', () => {
    const store = withProject({
      highlights: [both('Cut cost', 'Kuttet kostnad')],
      roles: [makeProjectRole({ name: { en: 'Developer' } }), makeProjectRole({ name: { en: 'Tester' }, disabled: true })],
    })
    expect(inSection('projects', store).join()).not.toMatch(/Highlights|Tester/)
    expect(inSection('projects', store, only('projects', { extras: ['highlights'] })).join()).toContain('Highlights: Kuttet kostnad')
    expect(inSection('projects', store, makeView({ sections: [{ key: 'projects', detail: 'off', sort_order: 0 }] }))).toEqual([])
  })

  it('names the alias and never the client it stands in for', () => {
    const store = withProject({ customer_anonymized: { en: 'A bank' } })
    expect(inSection('projects', store).join()).not.toContain('A bank')
    const hidden = inSection('projects', store, makeView({ force_anonymized: true })).join()
    expect(hidden).toContain('Anonymised customer: A bank [en]')
    expect(hidden).not.toContain('Acme')
  })

  it('prints nothing for a document without a resume record', () => {
    expect(printedText({ ...withProject(), resume: null }, makeView(), 'no')).toEqual([])
  })

  it('ignores private-use characters that are part of the document’s own text', () => {
    const own = `${String.fromCharCode(0xe000)}999${String.fromCharCode(0xe001)}`
    expect(inSection('projects', withProject({ description: { no: `Kode ${own}` } }))).toHaveLength(2)
    expect(printedText(withProject({ description: { no: `Kode ${own}` } }), makeView(), 'no').every((t) => t.section)).toBe(true)
  })
})

describe('printedText: the same text in two fields', () => {
  const lead = only('projects', { extras: ['lead'] })

  it('keeps the renderer’s rule that a lead repeating the description is dropped', () => {
    const same = { en: 'Only English' }
    const out = inSection('projects', withProject({ short_description: same, long_description: same }), lead)
    expect(out.filter((s) => s.includes('Only English'))).toHaveLength(1)
    const differ = inSection('projects', withProject({ short_description: { en: 'Short' }, long_description: same }), lead)
    expect(differ.filter((s) => s.includes('[en]'))).toHaveLength(2)
  })

  it('does not call text a fallback when the export language holds the same words', () => {
    const project = { short_description: { en: 'Acme Pay' }, long_description: { no: 'Acme Pay' } }
    const base = withProject()
    const store = { ...base, projects: [{ ...project, ...base.projects[0], ...project }] }
    expect(inSection('projects', store)).toContain('projects/Description: Acme Pay [no]')
    // The same two fields, met in the other order.
    const turned = { long_description: project.long_description, short_description: project.short_description }
    const { short_description: _short, long_description: _long, ...rest } = base.projects[0]
    expect(inSection('projects', { ...base, projects: [{ ...rest, ...turned }] })).toContain('projects/Description: Acme Pay [no]')
  })

  it('points at the field that prints when a hidden client has the same name', () => {
    const store = withProject({ customer: { en: 'Acme' }, customer_anonymized: { en: 'A bank' }, description: { en: 'Acme' }, use_anonymized: true })
    const hit = printedText(store, makeView(), 'no').filter((t) => t.text === 'Acme')
    expect(hit).toMatchObject([{ field: 'Project name', isName: false }])
  })

  it('still names the registry entry of a link worded like another field', () => {
    const store = withProject({ description: { en: 'Architect' }, roles: [makeProjectRole({ role_id: 'r9', name: { en: 'Architect' } })] })
    expect(printedText(store, makeView(), 'no').filter((t) => t.text === 'Architect').map((t) => t.linkId)).toEqual(expect.arrayContaining([undefined, 'r9']))
  })
})

describe('printedText: where each text is stored', () => {
  it('names the registry entry behind a skill, a role and an industry', () => {
    const store = withProject({
      skills: [makeProjectSkill({ skill_id: 's1', name: { en: 'Rust' } })],
      roles: [makeProjectRole({ role_id: 'r1', name: { en: 'Developer' } })],
      industries: [makeProjectIndustry({ industry_id: 'i1', name: { en: 'Finance' } })],
    })
    const style: SectionStyle = { extras: ['industries'] }
    const links = printedText(store, only('projects', style), 'no').filter((t) => t.linkId)
    expect(links.map((t) => [t.field, t.linkId, t.isName]).sort()).toEqual([
      ['Industry', 'i1', false], ['Role', 'r1', false], ['Skill', 's1', true],
    ])
  })

  it('counts organisations and skills as names, and a course or an employment title as text', () => {
    const store: ResumeStore = {
      ...emptyStore(),
      work_experiences: [makeWork()],
      courses: [makeCourse({ program: { en: 'Coursera' } })],
      skill_categories: [makeSkillCategory({ id: 'c1' })],
      skills: [makeSkill({ id: 's1', category_id: 'c1', is_highlighted: true })],
    }
    const names = new Map(printedText(store, makeView(), 'no').map((t) => [t.text, t.isName]))
    expect(Object.fromEntries(names)).toMatchObject({
      BigCo: true, Engineer: false, Coursera: true, 'A Course': false, TypeScript: true, Frontend: false,
    })
  })

  it('places a skill category on the registry page, where it has no card', () => {
    const store: ResumeStore = {
      ...emptyStore(), skill_categories: [makeSkillCategory({ id: 'c1', name: both('Frontend', '') })],
      skills: [makeSkill({ id: 's1', category_id: 'c1', is_highlighted: true })],
    }
    expect(printedText(store, makeView(), 'no').find((t) => t.text === 'Frontend')).toMatchObject({
      section: 'skills', itemId: null, itemLabel: 'Frontend', field: 'Name', from: 'en',
    })
  })

  it('names items in the language the person edits in', () => {
    const at = (labelLocale?: string) => printedText(withProject(), makeView(), 'no', labelLocale).find((t) => t.itemId === 'p1')
    expect(at('en')?.itemLabel).toBe('Acme')
    expect(at()?.itemLabel).toBe('Acme AS')
  })

  it('files personal details under the header, with no item', () => {
    const store = { ...emptyStore(), resume: makeResume({ place_of_residence: { en: 'Oslo' } }) }
    expect(printedText(store, makeView(), 'no').filter((t) => t.section === 'header')).toMatchObject([
      { field: 'Title', text: 'Konsulent', itemId: null, itemLabel: 'Personal details' },
      { field: 'Place of residence', text: 'Oslo', itemId: null, itemLabel: 'Personal details' },
    ])
  })

  it('labels the nationality a header shows', () => {
    const store = { ...emptyStore(), resume: makeResume({ nationality: { en: 'Norwegian' } }) }
    const base = makeView()
    const view = { ...base, header: { ...base.header, fields: base.header.fields.map((f) => ({ ...f, show: f.key === 'nationality' })) } }
    expect(inSection('header', store, view)).toContain('header/Nationality: Norwegian [en]')
  })

  it('gives every field that prints a label a person can read', () => {
    const store: ResumeStore = {
      ...withProject({
        external_url: 'https://acme.no', external_url_label: { en: 'Read more' },
        contacts: [{ id: 'k1', name: 'Kari', role: { en: 'Owner' }, phone: null, email: null, primary: true }],
      }),
      key_qualifications: [makeKQ({ key_points: [{ id: 'kp', name: { en: 'Point' }, long_description: {}, sort_order: 0, disabled: false }] })],
      spoken_languages: [makeSpokenLanguage()],
      references: [makeReference({ include_in_exports: true })],
    }
    const view = makeView({
      sections: [
        { key: 'projects', detail: 'full', sort_order: 0, style: { extras: ['links', 'contacts'] } },
        { key: 'key_qualifications', detail: 'full', sort_order: 1, style: { extras: ['key_points'] } },
        { key: 'references', detail: 'full', sort_order: 2, style: { extras: ['contact'] } },
      ],
    })
    const label = new Map(printedText(store, view, 'no').map((t) => [t.text, t.field]))
    expect(Object.fromEntries(label)).toMatchObject({
      'Read more': 'Link text', Owner: 'Contact role', Point: 'Key point', English: 'Name', Native: 'Level', 'Former manager': 'Relationship',
    })
  })
})

describe('printedText: the view’s own text', () => {
  it('reads the profile, the headings and notes, and the footer', () => {
    const view = only('projects', { heading_text: { en: 'Selected work' }, note_text: { en: 'A selection.' } }, {
      profile: viewPackage({ tag_line: { en: 'Architect' }, summary_short: { en: '<p>Hello.</p>' } }),
      footer: { separator: 'none', copyright: 'custom', copyright_custom: { en: 'Acme Ltd' }, note: { en: 'Confidential' }, note_placement: 'after' },
    })
    expect(inSection('views', withProject(), view)).toEqual([
      'views/Title: Architect [en]', 'views/Introduction: Hello. [en]',
      'views/Section heading: Selected work [en]', 'views/Section note: A selection. [en]',
      'views/Copyright holder: Acme Ltd [en]', 'views/Footer note: Confidential [en]',
    ])
    expect(printedText(withProject(), view, 'no').find((t) => t.section === 'views')).toMatchObject({ itemId: null, itemLabel: 'This view' })
  })

  it('reads a profile description the view has rewritten as the view’s, not the profile’s', () => {
    const store = { ...emptyStore(), key_qualifications: [makeKQ({ id: 'k1' })] }
    const view = makeView({ profile: viewPackage({ summary: { en: 'Rewritten' } }, 'k1') })
    expect(fieldsOf(store, view)).toContain('views/Profile description: Rewritten [en]')
    expect(fieldsOf(store, view).join()).not.toContain('Summary here')
  })

  it('takes a view stored before views had a footer', () => {
    const view = makeView({ footer: undefined })
    expect(inSection('projects', withProject(), view)).toHaveLength(2)
  })
})

describe('printedDatesAndLinks', () => {
  const dates = (store: ResumeStore, view: ResumeView = makeView()) =>
    printedDatesAndLinks(store, view, 'no').dates.map((d) => `${d.section}/${d.itemId}/${d.field}`)

  it('lists each date that prints, and no date that is not there', () => {
    expect(dates(withProject())).toEqual(['projects/p1/start', 'projects/p1/end'])
    expect(dates(withProject({ end: null }))).toEqual(['projects/p1/start'])
    expect(dates(withProject({ end: { year: '2020', month: null } as unknown as null }))).not.toContain('projects/p1/end')
  })

  it('leaves out hidden dates and items the view does not print', () => {
    expect(dates(withProject(), only('projects', { hide_dates: true }))).toEqual([])
    expect(dates(withProject(), makeView({ excluded_item_ids: ['p1'] }))).toEqual([])
  })

  it('reads single dates and issue dates, and an expiry only where it prints', () => {
    const date = { year: 2020, month: 1 }
    const store: ResumeStore = {
      ...emptyStore(), honor_awards: [makeAward({ id: 'a1', date })], publications: [makePublication({ id: 'b1', date })],
      certifications: [makeCertification({ id: 'c1', issued: date, expires: date })],
    }
    expect(dates(store).sort()).toEqual(['certifications/c1/issued', 'honor_awards/a1/date', 'publications/b1/date'])
    expect(dates(store, only('certifications', { extras: ['expiry'] }))).toContain('certifications/c1/expires')
  })

  it('is not confused by long numbers in the text', () => {
    const store = withProject({ start: null, end: null, long_description: { no: 'Ring 7310000000 eller 17310000000.' } })
    expect(dates({ ...store, projects: [...store.projects, makeProject({ id: 'p2', disabled: true })] }).filter((d) => d.includes('/p1/'))).toEqual([])
  })

  const links = (store: ResumeStore, view: ResumeView) => printedDatesAndLinks(store, view, 'no').blockedLinks

  it('lists the addresses the export refuses, trimmed, and passes good and blank ones', () => {
    const view = only('projects', { extras: ['links'] })
    const url = (external_url: string | null) => links(withProject({ external_url }), view)
    expect(url('  ftp://acme.no/case ')).toEqual([{ section: 'projects', itemId: 'p1', url: 'ftp://acme.no/case' }])
    for (const ok of ['https://acme.no', 'acme.no/case', '   ', '', null]) expect(url(ok)).toEqual([])
  })

  it('tells the tenth bad address from the first, and leaves out one that does not print', () => {
    const projects = Array.from({ length: 11 }, (_, i) => makeProject({ id: `p${i}`, external_url: `bad ${i}`, sort_order: i }))
    const view = only('projects', { extras: ['links'] }, { excluded_item_ids: ['p1'] })
    expect(links({ ...emptyStore(), projects }, view).map((l) => l.itemId)).toEqual(projects.map((p) => p.id).filter((id) => id !== 'p1'))
  })

  it('checks every section that can print a link', () => {
    const bad = 'not a link'
    const store: ResumeStore = {
      ...emptyStore(),
      work_experiences: [makeWork({ id: 'w1', company_url: bad })],
      certifications: [makeCertification({ id: 'c1', credential_url: bad })],
      publications: [makePublication({ id: 'b1', url: bad })],
      recommendations: [makeRecommendation({ id: 'm1', contact_url: bad })],
      references: [makeReference({ id: 'f1', linkedin_url: bad, include_in_exports: true })],
    }
    const keys = ['work_experiences', 'certifications', 'publications', 'recommendations', 'references']
    const view = makeView({ sections: keys.map((key, i) => ({ key, detail: 'full' as const, sort_order: i, style: { extras: ['links'] } })) })
    expect(links(store, view).map((l) => l.itemId).sort()).toEqual(['b1', 'c1', 'f1', 'm1', 'w1'])
    expect(links(store, makeView())).toEqual([])
  })
})
