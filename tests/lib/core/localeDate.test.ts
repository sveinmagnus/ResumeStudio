import { describe, it, expect } from 'vitest'
import { datePattern, datePlaceholder, formatIsoDate, parseLocaleDate, shortMonthNames, spellIsoDate } from '../../../src/lib/core/localeDate'
import { countryOptions, isCountryCode, countryFromText, homeCountryCode, withHomeCountry } from '../../../src/lib/core/countries'

describe('localeDate', () => {
  it('writes a Norwegian date day-first, whatever the browser locale', () => {
    expect(datePattern('no').order).toEqual(['day', 'month', 'year'])
    expect(formatIsoDate('1980-12-31', 'no')).toBe('31.12.1980')
    expect(datePlaceholder('no')).toBe('DD.MM.YYYY')
  })

  it('writes English day-first, as the British flag and every other offered locale do', () => {
    expect(formatIsoDate('1980-12-31', 'en')).toBe('31/12/1980')
    expect(datePlaceholder('en')).toBe('DD/MM/YYYY')
  })

  it('reads English day-first: 31/12/1980 is accepted, 03/04/1980 is 3 April', () => {
    expect(parseLocaleDate('31/12/1980', 'en')).toBe('1980-12-31')
    expect(parseLocaleDate('03/04/1980', 'en')).toBe('1980-04-03')
  })

  it('spells a date out with the month as a word, for echoing what was typed', () => {
    expect(spellIsoDate('1980-04-03', 'en')).toBe('3 April 1980')
    expect(spellIsoDate('not a date', 'en')).toBe('')
  })

  it('maps the CVpartner-style codes (se, dk) through bcp47', () => {
    expect(formatIsoDate('1980-12-31', 'dk')).toMatch(/^31.12.1980$/)
    expect(formatIsoDate('1980-12-31', 'se')).toBe('1980-12-31')
  })

  it('passes a non-ISO stored value through untouched', () => {
    expect(formatIsoDate('sometime in 1980', 'no')).toBe('sometime in 1980')
  })

  it('reads a date typed in the locale’s order, with any separator', () => {
    expect(parseLocaleDate('31.12.1980', 'no')).toBe('1980-12-31')
    expect(parseLocaleDate('1/2/1980', 'no')).toBe('1980-02-01')
    expect(parseLocaleDate('1/2/1980', 'en')).toBe('1980-02-01')
    expect(parseLocaleDate('1980-12-31', 'no')).toBe('1980-12-31')
    expect(parseLocaleDate('  ', 'no')).toBe('')
  })

  it('refuses a date that does not exist or is incomplete', () => {
    expect(parseLocaleDate('31.02.1980', 'no')).toBeNull()
    expect(parseLocaleDate('29.02.1981', 'no')).toBeNull()
    expect(parseLocaleDate('29.02.1980', 'no')).toBe('1980-02-29')
    expect(parseLocaleDate('31.12.80', 'no')).toBeNull()
    expect(parseLocaleDate('31.12', 'no')).toBeNull()
    expect(parseLocaleDate('1980-13-01', 'no')).toBeNull()
  })

  it('names the months in the locale', () => {
    expect(shortMonthNames('en')[0]).toBe('Jan')
    expect(shortMonthNames('no')[4].toLowerCase()).toContain('mai')
    expect(shortMonthNames('no')).toHaveLength(12)
  })
})

describe('countries', () => {
  it('names every country in the locale and sorts by that name', () => {
    const no = countryOptions('no')
    expect(no.find((c) => c.code === 'SE')?.name).toBe('Sverige')
    const names = no.map((c) => c.name)
    expect([...names].sort(new Intl.Collator('no').compare)).toEqual(names)
  })

  it('knows a code case-insensitively and rejects free text', () => {
    expect(isCountryCode('no')).toBe(true)
    expect(isCountryCode('NO')).toBe(true)
    expect(isCountryCode('Norway')).toBe(false)
    expect(isCountryCode(null)).toBe(false)
  })
})

describe('the home country', () => {
  it('finds the country a place names, in any offered language', () => {
    expect(countryFromText('Oslo, Norway')).toBe('NO')
    expect(countryFromText('Bergen, Norge')).toBe('NO')
    expect(countryFromText('Göteborg, Sverige')).toBe('SE')
    expect(countryFromText('Port Moresby, Papua New Guinea')).toBe('PG')
  })

  it('matches whole words only, and gives up on a bare city', () => {
    expect(countryFromText('Romania')).toBe('RO')
    expect(countryFromText('Oslo')).toBeNull()
    expect(countryFromText('')).toBeNull()
  })

  it('reads the residence from whichever language column names a country', () => {
    expect(homeCountryCode({ no: 'Oslo', en: 'Oslo, Norway' })).toBe('NO')
    expect(homeCountryCode({ no: 'Oslo' })).toBeNull()
    expect(homeCountryCode(undefined)).toBeNull()
  })

  it('fills only the projects with no country of their own, on copies', () => {
    const own = { id: 'a', location_country_code: 'SE' }
    const unset = { id: 'b', location_country_code: null }
    const out = withHomeCountry([own, unset], 'NO')
    expect(out.map((p) => p.location_country_code)).toEqual(['SE', 'NO'])
    expect(unset.location_country_code).toBeNull()
    expect(withHomeCountry([unset], null)[0].location_country_code).toBeNull()
  })
})
