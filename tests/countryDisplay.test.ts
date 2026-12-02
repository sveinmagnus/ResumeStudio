/**
 * An item's country in the exports: employment and education carry one like a
 * project, an unset one means home, and a section can print it only when it is
 * NOT the home country.
 */
import { describe, it, expect } from 'vitest'
import { applyCountryDisplay, normalizeCountryDisplay, withHomeCountry } from '../src/lib/countries'
import { buildViewHtml } from '../src/lib/viewFilter'
import { buildViewText } from '../src/lib/viewText'
import { emptyStore, makeResume, makeWork, makeEducation, makeProject, makeView } from './fixtures'
import type { ResumeView, SectionStyle } from '../src/types'

describe('applyCountryDisplay', () => {
  const items = [{ location_country_code: 'SE' }, { location_country_code: null }, {}]

  it('fills the home country in, and prints every country by default', () => {
    expect(applyCountryDisplay(items, 'NO', 'always').map((i) => i.location_country_code)).toEqual(['SE', 'NO', 'NO'])
  })

  it('keeps only the countries that are not home when asked', () => {
    expect(applyCountryDisplay(items, 'NO', 'foreign').map((i) => i.location_country_code)).toEqual(['SE', null, null])
    expect(applyCountryDisplay([{ location_country_code: 'no' }], 'NO', 'foreign')[0].location_country_code).toBeNull()
  })

  it('shows every set country when there is no home to compare with', () => {
    expect(applyCountryDisplay(items, null, 'foreign').map((i) => i.location_country_code)).toEqual(['SE', null, undefined])
  })

  it('reads anything but "foreign" as always (untrusted view JSON)', () => {
    expect(normalizeCountryDisplay('foreign')).toBe('foreign')
    expect(normalizeCountryDisplay('toString')).toBe('always')
    expect(normalizeCountryDisplay(undefined)).toBe('always')
  })

  it('never writes the home country back onto the items it was given', () => {
    const src = [{ location_country_code: null }]
    withHomeCountry(src, 'NO')
    expect(src[0].location_country_code).toBeNull()
  })
})

describe('the country in the exports', () => {
  const store = () => ({
    ...emptyStore(),
    resume: makeResume({ full_name: 'Ada', place_of_residence: { en: 'Oslo, Norway' } }),
    work_experiences: [
      makeWork({ id: 'w1', employer: { en: 'Nordic Co' }, location_country_code: null }),
      makeWork({ id: 'w2', employer: { en: 'Svensk AB' }, location_country_code: 'SE' }),
    ],
    educations: [makeEducation({ id: 'e1', school: { en: 'ETH' }, location_country_code: 'CH' })],
    projects: [makeProject({ id: 'p1', customer: { en: 'Kunde' }, location_country_code: null })],
  })
  const view = (style: SectionStyle): ResumeView => makeView({
    sections: [
      { key: 'work_experiences', detail: 'full', sort_order: 0, style: { extras: ['location'], ...style } },
      { key: 'educations', detail: 'full', sort_order: 1, style: { extras: ['location'] } },
      { key: 'projects', detail: 'full', sort_order: 2, style: { extras: ['location'], ...style } },
    ],
  }) as ResumeView

  it('prints employment and education countries, an unset one as home', () => {
    const text = buildViewText(store(), view({}), 'en')
    expect(text).toContain('Norway')
    expect(text).toContain('Sweden')
    expect(text).toContain('Switzerland')
  })

  it('prints only the countries that are not home when the section asks', () => {
    // The header prints the residence ("Oslo, Norway") either way, so count:
    // the two home-country items lose theirs, the foreign ones keep theirs.
    const count = (s: string, word: string) => s.split(word).length - 1
    const always = buildViewHtml(store(), view({}), 'en')
    const foreign = buildViewHtml(store(), view({ country_display: 'foreign' }), 'en')
    expect(count(always, 'Norway') - count(foreign, 'Norway')).toBe(2)
    expect(foreign).toContain('Sweden')
    expect(foreign).toContain('Switzerland')
  })

  it('prints no country at all while the part is off (the default)', () => {
    const v = makeView({ sections: [{ key: 'work_experiences', detail: 'full', sort_order: 0 }] }) as ResumeView
    expect(buildViewText(store(), v, 'en')).not.toContain('Sweden')
  })
})
