import { describe, it, expect } from 'vitest'
import { cardFacts, countryLabel } from '../../../src/lib/editor/cardFacts'
import { makeProject, makeWork, makeEducation, makeProjectIndustry } from '../../fixtures'

const rec = (x: object) => x as Record<string, unknown>

describe('cardFacts — what a collapsed card shows', () => {
  it('lists a project’s country, industries, team and allocation', () => {
    const p = makeProject({
      location_country_code: 'SE', team_size: 7, percent_allocated: 50,
      industries: [makeProjectIndustry({ name: { en: 'Energy' } })],
    })
    expect(cardFacts('projects', rec(p), 'en')).toEqual(['Sweden', 'Energy', 'Team of 7', '50% allocated'])
  })

  it('leaves out an unset country — that means home — and an explicit none', () => {
    expect(cardFacts('work_experiences', rec(makeWork({ location_country_code: null })), 'en')).toEqual([])
    expect(cardFacts('work_experiences', rec(makeWork({ location_country_code: 'NONE' })), 'en')).toEqual([])
    expect(countryLabel('MULTI', 'en')).toBe('Multinational')
  })

  it('names the country in the editing language', () => {
    expect(countryLabel('SE', 'no')).toBe('Sverige')
  })

  it('shows an education’s country, study abroad and grade', () => {
    const e = makeEducation({ location_country_code: 'CH', exchange: true, grade: 'A' })
    expect(cardFacts('educations', rec(e), 'en')).toEqual(['Switzerland', 'Study abroad', 'Grade: A'])
  })

  it('has nothing for a section without facts', () => {
    expect(cardFacts('courses', {}, 'en')).toEqual([])
  })
})
