// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ResumeStore } from '../../../shared/types'
import { migrateStore } from '../../../shared/migrate'
import { terminologyReport, terminologyTitle } from '../../../src/lib/insights/terminology'
import {
  emptyStore, makeCourse, makeEducation, makeKeyCompetency, makeKQ, makePosition, makeProject, makeRecommendation,
  makeRole, makeSkill, makeWork,
} from '../../fixtures'

/** One project per text, in English. */
const texts = (...list: string[]): ResumeStore => ({
  ...emptyStore(),
  projects: list.map((t, i) => makeProject({ id: `p${i}`, customer: {}, description: {}, long_description: { en: t } })),
})
const run = (s: ResumeStore, secondary: string | null = null) => terminologyReport(s, 'en', secondary).findings
const forms = (s: ResumeStore, secondary: string | null = null) => run(s, secondary).map((f) => f.forms.map((x) => x.text).sort())

describe('terminology: spelling', () => {
  it('groups joined, hyphenated and split forms, with where each is used', () => {
    const s = texts('Built the frontend.', '<p>A new front-end.</p>', 'The front end team.', 'More frontend work.')
    const [f] = run(s)
    expect(f.kind).toBe('spelling')
    expect(f.forms.map((x) => [x.text, x.places.map((p) => p.itemId)])).toEqual([
      ['frontend', ['p0', 'p3']], ['front end', ['p2']], ['front-end', ['p1']],
    ])
    expect(terminologyTitle(f)).toBe('Written 3 ways in English')
  })

  it('takes a split form beside a joined one when the registry holds the term', () => {
    const s = texts('The front end team.')
    expect(forms({ ...s, skills: [makeSkill({ name: { en: 'Frontend' } })] })).toEqual([['front end', 'frontend']])
    expect(forms(texts('The team work was close.', 'Good teamwork.'))).toEqual([])
  })

  it('finds a name written without its own capitals', () => {
    expect(forms(texts('Moved to GitHub.', 'Used Github daily.', 'On github too.'))).toEqual([['GitHub', 'Github', 'github']])
    expect(forms(texts('Ran DevOps.', 'A Dev Ops culture.'))).toEqual([['Dev Ops', 'DevOps']])
  })

  it('finds capitals used and dropped on a registry term, only where the capital was a choice', () => {
    const held = (name: string, ...list: string[]) => forms({ ...texts(...list), skills: [makeSkill({ name: { en: name } })] })
    expect(held('Scrum', 'We ran SCRUM.')).toEqual([['SCRUM', 'Scrum']])
    expect(held('REST', 'The rest was easy. Rest assured.')).toEqual([])
    expect(held('Agile', 'AGILE DELIVERY LEAD')).toEqual([])
    expect(forms(texts('Please READ this.', 'On Read replicas.'))).toEqual([])
  })

  it('leaves a registry name written small alone', () => {
    const s = { ...texts('Ran it on kubernetes.', 'More Kubernetes.'), skills: [makeSkill({ name: { en: 'Kubernetes' } })] }
    expect(forms(s)).toEqual([])
  })

  it('holds the shortest terms it judges, and none shorter', () => {
    const held = (name: string, text: string) => forms({ ...texts(text), skills: [makeSkill({ name: { en: name } })] })
    expect(forms(texts('Sent an email.', 'Sent an e-mail.'))).toEqual([['e-mail', 'email']])
    expect(forms(texts('An xray.', 'An x-ray.'))).toEqual([])
    expect(forms(texts('An iOS app.', 'An IOS app.'))).toEqual([['IOS', 'iOS']])
    expect(forms(texts('A pH test.', 'A PH test.'))).toEqual([])
    expect(held('SAP', 'Moved the Sap module.')).toEqual([['SAP', 'Sap']])
    expect(held('AI', 'Moved the Ai module.')).toEqual([])
  })

  it('reads a one-word field in capitals, but not a heading of several', () => {
    const s = (title: string) => ({ ...emptyStore(), skills: [makeSkill({ name: { en: 'Scrum' } })], projects: [makeProject({ description: { en: title } })] })
    expect(forms(s('SCRUM'))).toEqual([['SCRUM', 'Scrum']])
    expect(forms(s('SCRUM DELIVERY'))).toEqual([])
  })

  it('reads capitals inside a name that opens like a plural', () => {
    expect(forms(texts('Studied at OsloMet.', 'Taught at Oslomet.'))).toEqual([['OsloMet', 'Oslomet']])
  })

  it('takes the plural of an acronym for no name of its own', () => {
    expect(forms(texts('Built APIs.', 'The apis held.'))).toEqual([])
  })

  it('compares words of at most two halves, both of them words', () => {
    expect(forms(texts('The back-end-team.', 'The backend-team.'))).toEqual([])
    expect(forms(texts('Certified to ISO-9001.', 'Certified to ISO9001.'))).toEqual([])
  })

  it('joins only words that stand side by side', () => {
    const s = { ...texts('At the front, end users wait.'), skills: [makeSkill({ name: { en: 'Frontend' } })] }
    expect(forms(s)).toEqual([])
  })

  it('lists a place once per field, however often the word is there', () => {
    const s = {
      ...emptyStore(), skills: [makeSkill({ id: 'gh', name: { en: 'GitHub' } })],
      projects: [makeProject({ id: 'p', description: { en: 'Billing' }, long_description: { en: 'On Github, and Github again.' }, short_description: { en: 'With Github.' } })],
    }
    const [f] = run(s)
    expect(f).toMatchObject({ locale: 'en', term: '' })
    expect(f.forms).toEqual([
      { text: 'Github', places: [
        { section: 'projects', itemId: 'p', itemLabel: 'Acme', fieldLabel: 'Description' },
        { section: 'projects', itemId: 'p', itemLabel: 'Acme', fieldLabel: 'Short description' },
      ] },
      { text: 'GitHub', places: [{ section: 'skills', itemId: 'gh', itemLabel: 'GitHub', fieldLabel: 'Registry name' }] },
    ])
  })

  it('tells items of two sections with one id apart', () => {
    const s = {
      ...texts('On Github.'), courses: [makeCourse({ id: 'p0', description: { en: 'On Github.' } })],
      work_experiences: [makeWork({ long_description: { en: 'On GitHub.' } })],
    }
    expect(run(s)[0].forms.find((x) => x.text === 'Github')!.places.map((p) => p.section)).toEqual(['projects', 'courses'])
  })

  it.each([
    ['Setup', 'We Set Up the room.'], ['Login', 'They log in daily.'], ['Addon', 'We add on more.'], ['Timeout', 'We time out early.'],
    ['Kickoff', 'We kick off soon.'], ['Handover', 'We hand over work.'], ['Breakdown', 'We break down work.'], ['Standby', 'We stand by you.'],
    ['Howto', 'We show how to sell.'], ['Feedback', 'We feed back results.'], ['Walkthrough', 'We walk through plans.'],
    ['Takeaway', 'We take away cost.'], ['Rollout', 'We roll out soon.'], ['Turnaround', 'We turn around cases.'], ['Anyone', 'Pick any one of them.'],
    ['Realtime', 'In real time it ran.'], ['Sometimes', 'At some times it ran.'], ['Everyday', 'It ran every day.'], ['Anywhere', 'Is there any where clause?'],
  ])('lets the phrase stand beside the registry’s %s: %s', (name, text) => {
    expect(forms({ ...texts(text), skills: [makeSkill({ name: { en: name } })] })).toEqual([])
  })

  it.each([
    ['Opplæring', 'Vi tok opp læring.'], ['Innsyn', 'Vi tok inn syn og lyd.'], ['Uttak', 'Vi byttet ut tak.'], ['Avtale', 'En rekke av tale.'],
    ['Påvirkning', 'Vi så på virkning.'], ['Nedbemanning', 'Vi tok ned bemanning.'], ['Tilbud', 'Vi gikk til bud.'], ['Fravær', 'Fri fra vær og vind.'],
    ['Omstilling', 'Vi spurte om stilling.'], ['Forprosjekt', 'Ansvar for prosjekt og drift.'], ['Medarbeider', 'Vi snakket med arbeider.'],
    ['Anlage', 'Er war an Lage interessiert.'], ['Aufbau', 'Er setzte auf Bau.'], ['Abbau', 'Gut ab Bau.'], ['Einkauf', 'Es war ein Kauf.'],
    ['Ausbau', 'Er kam aus Bau.'], ['Zugriff', 'Er kam zu Griff.'],
  ])('lets a preposition stand before the rest of %s: %s', (name, text) => {
    const s = { ...emptyStore(), skills: [makeSkill({ name: { no: name } })], projects: [makeProject({ customer: {}, description: {}, long_description: { no: text } })] }
    expect(terminologyReport(s, 'no', null).findings).toEqual([])
  })

  it.each([
    'github.com', 'See github.com/x/github for it.', 'Mail github@example.com now.', 'Log on to root@github now.', 'See http://intranet/github now.', 'See pages.example.com/github for it.',
  ])('reads no spelling out of an address: %s', (text) => {
    expect(forms(texts('On GitHub.', text))).toEqual([])
  })

  it('ignores ordinary grammar', () => {
    expect(forms(texts(
      'We set up the setup. Log in at the login. A long-term plan in the long term.',
      'Every day is an everyday matter. A real-time feed, in real time. Follow up on the follow-up.',
      'Architecture first. The architecture held.',
    ))).toEqual([])
  })

  it('ignores addresses, and other people’s words', () => {
    expect(forms(texts('See https://github.com/x and me@github.com.', 'On GitHub.'))).toEqual([])
    const s = { ...texts('On GitHub.'), recommendations: [makeRecommendation({ text: { en: 'Great with Github.' } })] }
    expect(forms(s)).toEqual([])
  })

  it('keeps each language to itself', () => {
    const s = { ...emptyStore(), projects: [makeProject({ long_description: { en: 'A front-end.', no: 'En frontend.' } })] }
    expect(forms(s, 'no')).toEqual([])
  })
})

const work = (id: string, en: string, no: string) => makeWork({ id, employer: { en: `E${id}`, no: `E${id}` }, role_title: { en, no } })

describe('terminology: translations', () => {
  it('finds a title that differs from the registry’s own translation', () => {
    const s = {
      ...emptyStore(), roles: [makeRole({ id: 'r', name: { en: 'Delivery manager', no: 'Leveranseansvarlig' } })],
      work_experiences: [work('w', 'Delivery Manager', 'Leveransesjef')],
    }
    const [f, ...rest] = run(s, 'no')
    expect(rest).toEqual([])
    expect(f).toMatchObject({ kind: 'registry', term: 'Delivery manager', locale: 'no' })
    expect(f.forms).toMatchObject([
      { text: 'Leveranseansvarlig', isRegistry: true }, { text: 'Leveransesjef', places: [{ section: 'work_experiences', itemId: 'w' }] },
    ])
  })

  it('lists prose that uses the same other rendering, and no other prose', () => {
    const p = (id: string, no: string) => makeProject({ id, description: {}, long_description: { en: 'As delivery manager.', no } })
    const s = {
      ...emptyStore(), roles: [makeRole({ name: { en: 'Delivery manager', no: 'Leveranseansvarlig' } })],
      work_experiences: [work('w', 'Delivery manager', 'Leveransesjef')],
      projects: [p('p1', 'Som leveransesjef.'), p('p2', 'Som ansvarlig for leveransen.'), p('p3', 'Leveranseansvarlig, ikke leveransesjef.')],
    }
    expect(run(s, 'no')[0].forms[1].places.map((x) => x.itemId)).toEqual(['w', 'p1'])
    expect(run({ ...s, work_experiences: [] }, 'no')).toEqual([])
  })

  const roles = [makeRole({ id: 'r', name: { en: 'Delivery manager', no: 'Leveranseansvarlig' } })]

  it('accepts an item that follows the registry, and leaves it out when another does not', () => {
    const s = { ...emptyStore(), roles, work_experiences: [work('a', 'Delivery manager', 'leveranseansvarlig')] }
    expect(run(s, 'no')).toEqual([])
    const both = run({ ...s, work_experiences: [...s.work_experiences, work('b', 'Delivery manager', 'Leveransesjef ')] }, 'no')
    expect(both.map((f) => f.forms.map((x) => [x.text, x.places.map((p) => p.itemId)]))).toEqual([[['Leveranseansvarlig', ['r']], ['Leveransesjef', ['b']]]])
    expect(terminologyTitle(both[0])).toBe('“Delivery manager” is not translated as in your registry (Norsk)')
  })

  it('reports a term once, the registry’s own form first, however many others there are', () => {
    const s = {
      ...emptyStore(), roles,
      work_experiences: [work('a', 'Delivery manager', 'Leveransesjef'), work('b', 'Delivery manager', 'Prosjektsjef'), work('c', 'Delivery manager', 'Prosjektsjef')],
    }
    expect(run(s, 'no').map((f) => [f.kind, f.forms.map((x) => x.text)])).toEqual([['registry', ['Leveranseansvarlig', 'Prosjektsjef', 'Leveransesjef']]])
  })

  it('follows no registry entry that is hidden, or that another entry contradicts', () => {
    const s = { ...emptyStore(), work_experiences: [work('w', 'Delivery manager', 'Leveransesjef')] }
    expect(run({ ...s, roles: [{ ...roles[0], disabled: true }] }, 'no')).toEqual([])
    expect(run({ ...s, roles, skills: [makeSkill({ name: { en: 'Delivery manager', no: 'Leveranseleder' } })] }, 'no')).toEqual([])
  })

  it('adds only prose written in both languages to a registry finding', () => {
    const p = (id: string, long_description: Record<string, string>) => makeProject({ id, description: {}, long_description })
    const s = {
      ...emptyStore(), roles, work_experiences: [work('w', 'Delivery manager', 'Leveransesjef')],
      projects: [p('p1', { en: 'As delivery manager.' }), p('p2', { no: 'Som leveransesjef.' }), p('p3', { en: 'As a lead.', no: 'Som leveransesjef.' })],
      courses: [makeCourse({ name: { en: 'Delivery manager training', no: 'Kurs for leveransesjef' } })],
    }
    expect(run(s, 'no')[0].forms[1].places.map((x) => x.itemId)).toEqual(['w'])
  })

  it.each([
    ['a profile title', (no: string) => ({ key_qualifications: [makeKQ({ tag_line: { en: 'Tech lead', no } })] })],
    ['a competency', (no: string) => ({ key_competencies: [makeKeyCompetency({ title: { en: 'Tech lead', no } })] })],
    ['a project name', (no: string) => ({ projects: [makeProject({ description: { en: 'Tech lead', no } })] })],
  ])('compares %s with the other titles', (_what, items) => {
    const s = (no: string) => ({ ...emptyStore(), work_experiences: [work('a', 'Tech lead', 'Teknisk leder')], ...items(no) })
    expect(run(s('Fagleder'), 'no').map((f) => [f.kind, f.forms.map((x) => x.text)])).toEqual([['translation', ['Fagleder', 'Teknisk leder']]])
    expect(run(s('Teknisk leder'), 'no')).toEqual([])
  })

  it('takes a hyphen or a space for no other translation, and a digit for one', () => {
    const s = (a: string, b: string) => ({ ...emptyStore(), work_experiences: [work('a', 'Tech lead', a), work('b', 'Tech-Lead', b)] })
    expect(run(s('Teknisk leder', 'Teknisk-leder'), 'no')).toEqual([])
    expect(run(s('Teknisk leder', 'Tekniskleder'), 'no')).toEqual([])
    expect(run(s('Leder nivå 1', 'Leder nivå 2'), 'no')).toHaveLength(1)
  })

  it('finds one title or organisation translated two ways', () => {
    const s = {
      ...emptyStore(), work_experiences: [work('a', 'Tech lead', 'Teknisk leder')], positions: [makePosition({ name: { en: 'Tech Lead', no: 'Fagleder' }, organisation: {} })],
      projects: [
        makeProject({ customer: { en: 'The Tax Administration', no: 'Skatteetaten' }, description: {} }),
        makeProject({ customer: { en: 'The Tax Administration', no: 'Skattevesenet' }, description: {} }),
      ],
    }
    expect(run(s, 'no').map((f) => [f.kind, f.term])).toEqual([['translation', 'Tech lead'], ['translation', 'The Tax Administration']])
    expect(terminologyTitle(run(s, 'no')[0])).toBe('“Tech lead” is translated 2 ways in Norsk')
  })

  it('accepts the same translation, differing case, an empty column and one language', () => {
    const s = (no: string) => ({ ...emptyStore(), work_experiences: [work('a', 'Tech lead', 'Teknisk leder'), work('b', 'Tech lead', no)] })
    expect(run(s('teknisk Leder'), 'no')).toEqual([])
    expect(run(s(''), 'no')).toEqual([])
    expect(run(s('Fagleder'), null)).toEqual([])
  })

  it('leaves the official names of courses and degrees alone', () => {
    const c = (no: string) => makeCourse({ name: { en: 'Project management', no } })
    expect(run({ ...emptyStore(), courses: [c('Prosjektledelse'), c('Prosjektstyring')] }, 'no')).toEqual([])
  })
})

describe('terminology: the report', () => {
  it('drops a dismissed finding until the date passes', () => {
    const s = texts('On GitHub.', 'On Github.')
    const key = run(s)[0].dismissKey
    const at = (until: string) => terminologyReport(s, 'en', null, { [key]: until }, new Date('2026-06-01')).findings
    expect(at('2027-01-01')).toEqual([])
    expect(at('2026-01-01')).toHaveLength(1)
    expect(at('2026-06-01')).toHaveLength(1)
    expect(at('not a date')).toHaveLength(1)
  })

  it('keeps a dismissal to the forms it was made for, in whatever order they come', () => {
    const until = (s: ResumeStore) => ({ [run(s)[0].dismissKey]: '2027-01-01' })
    const left = (s: ResumeStore, d: Record<string, string>) =>
      terminologyReport(s, 'en', null, d, new Date('2026-06-01')).findings.map((f) => f.forms.map((x) => x.text).sort())
    const dismissed = until(texts('On GitHub.', 'On Github.'))
    expect(left(texts('Elsewhere.', 'On Github.', 'On GitHub.'), dismissed)).toEqual([])
    expect(left(texts('On GitHub.', 'On Github.', 'In DevOps.', 'In Devops.'), dismissed)).toEqual([['DevOps', 'Devops']])
    expect(left(texts('On GitHub.', 'On Github.', 'On github.'), dismissed)).toHaveLength(1)
  })

  it('keeps the key a dismissal is stored under in the document', () => {
    // A key built another way would bring back every finding people have dismissed.
    expect(run(texts('On Github.', 'On GitHub.'))[0].dismissKey).toBe('term:spelling:en::GitHub|Github')
    const s = { ...emptyStore(), work_experiences: [work('a', 'Tech lead', 'Teknisk leder'), work('b', 'Tech lead', 'Fagleder')] }
    expect(run(s, 'no')[0].dismissKey).toBe('term:translation:no:tech lead:Fagleder|Teknisk leder')
  })

  it('counts no text in a language slot that is null', () => {
    const description = { en: 'Billing', no: null } as unknown as Record<string, string>
    const s = { ...emptyStore(), projects: [makeProject({ customer: {}, description, long_description: {} })] }
    expect(terminologyReport(s, 'en', 'no').checked).toBe(1)
  })

  it('counts the texts it read, once per language on screen', () => {
    const s = { ...emptyStore(), projects: [makeProject({ customer: { en: 'Acme' }, description: { en: 'Billing', no: 'Faktura', de: 'Rechnung' }, long_description: { en: ' ' } })] }
    expect(terminologyReport(s, 'en', 'no').checked).toBe(3)
    expect(terminologyReport(s, 'en', null).checked).toBe(2)
  })

  it('reads one language once when both columns show it', () => {
    const s = texts('On GitHub.', 'On Github.')
    expect(terminologyReport(s, 'en', 'en')).toEqual(terminologyReport(s, 'en', null))
  })

  it('is quiet on the ordinary fixtures', () => {
    const s = {
      ...emptyStore(), projects: [makeProject(), makeProject()], work_experiences: [makeWork()], educations: [makeEducation()],
      courses: [makeCourse()], positions: [makePosition()], skills: [makeSkill()], roles: [makeRole()],
      key_qualifications: [makeKQ()], key_competencies: [makeKeyCompetency()],
    }
    const r = terminologyReport(s, 'en', 'no')
    expect(r.findings).toEqual([])
    expect(r.checked).toBeGreaterThan(5)
    for (const f of ['v1-unstamped', 'v8', 'v14']) {
      const old = migrateStore(JSON.parse(readFileSync(`tests/fixtures/shapes/${f}.json`, 'utf8')))
      expect(terminologyReport(old, 'en', 'no').findings, f).toEqual([])
    }
  })
})
