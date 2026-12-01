import { describe, it, expect } from 'vitest'
import { datePattern, datePlaceholder, formatIsoDate, parseLocaleDate, shortMonthNames } from '../src/lib/localeDate'
import { countryOptions, isCountryCode } from '../src/lib/countries'

describe('localeDate', () => {
  it('writes a Norwegian date day-first, whatever the browser locale', () => {
    expect(datePattern('no').order).toEqual(['day', 'month', 'year'])
    expect(formatIsoDate('1980-12-31', 'no')).toBe('31.12.1980')
    expect(datePlaceholder('no')).toBe('DD.MM.YYYY')
  })

  it('writes an English date in Intl’s order for "en"', () => {
    expect(formatIsoDate('1980-12-31', 'en')).toBe('12/31/1980')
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
    expect(parseLocaleDate('1/2/1980', 'en')).toBe('1980-01-02')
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
