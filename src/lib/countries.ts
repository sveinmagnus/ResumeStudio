/**
 * The country picker's options: ISO 3166-1 alpha-2 codes, named through
 * `Intl.DisplayNames` in the editor's locale. The codes are tabled because
 * Intl has no way to enumerate regions; the NAMES are not, so they never need
 * translating here.
 *
 * Pure module — no React, no DOM.
 */

import { bcp47 } from './locales'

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
