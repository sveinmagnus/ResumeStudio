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
