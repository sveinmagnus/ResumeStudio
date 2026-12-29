/**
 * @vitest-environment jsdom
 *
 * jsdom: a stored value is flattened from rich text (DOMParser).
 *
 * The harvest, the scoping and the size limits are also covered in
 * tests/assistHygieneAts.test.ts. This is which names are left alone.
 */
import { describe, it, expect } from 'vitest'
import { buildGlossary, glossaryFor, mentions } from '../../../src/lib/ai/glossary'
import {
  emptyStore, makeAward, makeCertification, makeCourse, makeEducation, makePosition, makeProject, makePublication,
  makeSkillCategory, makeWork,
} from '../../fixtures'
import type { LocalizedString, ResumeStore } from '../../../shared/types'

const withStore = (over: Partial<ResumeStore>): ResumeStore => ({ ...emptyStore(), ...over })
/** One job per employer name, with no other text to harvest. */
const employers = (...names: LocalizedString[]) =>
  withStore({ work_experiences: names.map((employer) => makeWork({ employer, role_title: {} })) })
const keep = (s: ResumeStore, drafting = '') => buildGlossary(s, 'no', 'en', drafting).keep

describe('a name whose other column is still empty', () => {
  const org = { no: 'Havbruk' }
  const title = { no: 'Utvikler' }

  it.each<[string, Partial<ResumeStore>]>([
    ['the customer of a project', { projects: [makeProject({ customer: org, description: title })] }],
    ['an employer', { work_experiences: [makeWork({ employer: org, role_title: title })] }],
    ['the organisation of another role', { positions: [makePosition({ organisation: org, name: title })] }],
    ['a school', { educations: [makeEducation({ school: org, degree: title })] }],
    ['a course provider', { courses: [makeCourse({ program: org, name: title })] }],
    ['the issuer of a certification', { certifications: [makeCertification({ organiser: org, name: title })] }],
    ['a publisher', { publications: [makePublication({ publisher: org, title })] }],
    ['the issuer of an award', { honor_awards: [makeAward({ issuer: org, name: title })] }],
  ])('is left alone when it is %s, and the title beside it is not', (_what, over) => {
    expect(keep(withStore(over))).toEqual(['Havbruk'])
  })
})

describe('what is worth protecting', () => {
  it('leaves out an empty value, a number, a single letter and a sentence', () => {
    const same = (v: string) => ({ no: v, en: v })
    expect(keep(employers({}, same('2024'), same('X'), same('x'.repeat(61)), same('NAV')))).toEqual(['NAV'])
  })

  it('harvests the skill categories with the other registries', () => {
    const s = withStore({ skill_categories: [makeSkillCategory({ name: { no: 'Skytjenester', en: 'Cloud services' } })] })
    expect(buildGlossary(s, 'no', 'en').terms).toEqual([{ from: 'Skytjenester', to: 'Cloud services', origin: 'registry' }])
  })
})

/**
 * Draft on a field that holds nothing but a name. Protecting the name hands the
 * source straight back, so it takes another field to say it stays as it is.
 */
describe('drafting a field that is itself a name', () => {
  const same = { no: 'Havbruk', en: 'Havbruk' }

  it('leaves it alone when another field says the same in both languages', () => {
    expect(keep(employers(same, { no: 'Havbruk' }), 'Havbruk')).toEqual(['Havbruk'])
    expect(keep(employers(same, same), 'Havbruk')).toEqual(['Havbruk'])
  })

  it('translates it when the only field in both languages is the one being drafted', () => {
    expect(keep(employers(same), 'Havbruk')).toEqual([])
    const translatedElsewhere = { ...employers(same), projects: [makeProject({ customer: { no: 'Havbruk', en: 'Aquaculture' }, description: {} })] }
    expect(keep(translatedElsewhere, 'Havbruk')).toEqual([])
  })

  it('does not take other untranslated fields as a reason', () => {
    expect(keep(employers({ no: 'Havbruk' }, { no: 'Havbruk' }), 'Havbruk')).toEqual([])
    expect(glossaryFor(employers({ no: 'Havbruk' }, { no: 'Havbruk' }), 'no', 'en', 'Havbruk')).toBeUndefined()
  })
})

describe('mentions', () => {
  it('reads the punctuation in a name as itself', () => {
    expect(mentions('We write C++ here', 'C++')).toBe(true)
    expect(mentions('We write C here', 'C++')).toBe(false)
    expect(mentions('Built on .NET', '.NET')).toBe(true)
    expect(mentions('Built on a VNET', '.NET')).toBe(false)
  })

  it.each(['a(b', 'a[b', 'a\\b', 'a{2,1}', 'a|b', '*a', 'a/b-c', 'a^$?.'])('takes %s as a term without failing', (term) => {
    expect(mentions(`x ${term} x`, term)).toBe(true)
    expect(mentions('nothing of it', term)).toBe(false)
  })
})
