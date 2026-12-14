/**
 * The country picker's options: ISO 3166-1 alpha-2 codes, named through
 * `Intl.DisplayNames` in the editor's locale. The codes are tabled because
 * Intl has no way to enumerate regions; the NAMES are not, so they never need
 * translating here.
 *
 * Pure module — no React, no DOM.
 */

import type { LocalizedString } from '../../../shared/types'
import { bcp47, LOCALE_CODES } from './locales'

const CODES = (
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
  'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR ' +
  'GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP ' +
  'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT ' +
  'MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW ' +
  'SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG ' +
  'UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'
).split(' ')

export interface CountryOption { code: string; name: string }

/**
 * Stored stand-ins for the cases one country cannot name. NONE is an explicit
 * "no country" — distinct from unset, which means home — so an item can opt
 * out of the home default. MULTI prints as "Multinational" in the reader's
 * language. Neither is two letters, so neither can collide with an ISO code.
 */
export const COUNTRY_NONE = 'NONE'
export const COUNTRY_MULTI = 'MULTI'

const isSentinel = (v: string | null | undefined, s: string) => (v ?? '').trim().toUpperCase() === s
export const isNoCountry = (v: string | null | undefined) => isSentinel(v, COUNTRY_NONE)
export const isMultinational = (v: string | null | undefined) => isSentinel(v, COUNTRY_MULTI)

/** Every country, named in `locale` and sorted by that name. */
export function countryOptions(locale: string): CountryOption[] {
  let names: Intl.DisplayNames | null = null
  try {
    names = new Intl.DisplayNames([bcp47(locale), 'en'], { type: 'region' })
  } catch {
    names = null
  }
  const opts = CODES.map((code) => ({ code, name: names?.of(code) ?? code }))
  let collator: Intl.Collator
  try { collator = new Intl.Collator(bcp47(locale)) } catch { collator = new Intl.Collator('en') }
  return opts.sort((a, b) => collator.compare(a.name, b.name))
}

/** Whether `v` is one of the tabled codes (case-insensitive). */
export function isCountryCode(v: string | null | undefined): boolean {
  return !!v && CODES.includes(v.trim().toUpperCase())
}

/** Lower-cased country name → code, in every offered locale plus English. Built once. */
let nameIndex: Array<[string, string]> | null = null

function countryNameIndex(): Array<[string, string]> {
  if (nameIndex) return nameIndex
  const seen = new Map<string, string>()
  for (const locale of [...LOCALE_CODES, 'en']) {
    let names: Intl.DisplayNames
    try { names = new Intl.DisplayNames([bcp47(locale)], { type: 'region' }) } catch { continue }
    for (const code of CODES) {
      const n = names.of(code)
      if (n && n !== code && !seen.has(n.toLowerCase())) seen.set(n.toLowerCase(), code)
    }
  }
  // Longest first, so "Papua New Guinea" wins over "Guinea".
  nameIndex = [...seen.entries()].sort((a, b) => b[0].length - a[0].length)
  return nameIndex
}

const LETTER = /\p{L}/u

/**
 * The country a free-text place names ("Oslo, Norway", "Bergen, Norge"), or
 * null. Whole-word matches only, so "Oman" does not fire inside "Romania".
 */
export function countryFromText(text: string | null | undefined): string | null {
  const t = (text ?? '').toLowerCase()
  if (!t.trim()) return null
  for (const [name, code] of countryNameIndex()) {
    let at = t.indexOf(name)
    while (at >= 0) {
      const before = at === 0 ? '' : t[at - 1]
      const after = t[at + name.length] ?? ''
      if (!LETTER.test(before) && !LETTER.test(after)) return code
      at = t.indexOf(name, at + 1)
    }
  }
  return null
}

/**
 * The consultant's home country, read from the header's Place of residence in
 * any language column. Null when no column names a country (a bare city).
 * This is what a project with no country of its own is taken to mean.
 */
export function homeCountryCode(placeOfResidence: LocalizedString | null | undefined): string | null {
  for (const v of Object.values(placeOfResidence ?? {})) {
    const code = countryFromText(v)
    if (code) return code
  }
  return null
}

/**
 * Items with no country of their own take the home country — applied on the
 * export copies (like view anonymization), never written back, so a change of
 * residence moves every unset item with it.
 */
export function withHomeCountry<T extends { location_country_code?: string | null }>(
  items: readonly T[], home: string | null,
): T[] {
  return items.map((p) => {
    if (isNoCountry(p.location_country_code)) return { ...p, location_country_code: null }
    return p.location_country_code || !home ? p : { ...p, location_country_code: home }
  })
}

/** When a section prints an item's country. */
export type CountryDisplay = 'always' | 'foreign'

/** A stored `country_display` made safe: anything but 'foreign' is 'always'. */
export function normalizeCountryDisplay(v: unknown): CountryDisplay {
  return v === 'foreign' ? 'foreign' : 'always'
}

/**
 * The export copies' countries as the section asked: every item's (the home
 * country standing in for an unset one), or — 'foreign' — only those that are
 * NOT the home country, which a CV usually leaves unsaid. With no home country
 * known there is nothing to compare against, so every set country shows.
 */
export function applyCountryDisplay<T extends { location_country_code?: string | null }>(
  items: readonly T[], home: string | null, mode: CountryDisplay,
): T[] {
  const filled = withHomeCountry(items, home)
  if (mode !== 'foreign' || !home) return filled
  return filled.map((p) => (p.location_country_code?.toUpperCase() === home.toUpperCase()
    ? { ...p, location_country_code: null }
    : p))
}
