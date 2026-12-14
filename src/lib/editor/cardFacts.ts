/**
 * PURE: the short facts a COLLAPSED editor card shows under its subtitle — the
 * small structured fields (a country, a team size, a grade) that otherwise
 * only appear once the card is opened, so a list can be scanned for them.
 *
 * Editor chrome, so English labels (CLAUDE.md §12); the country is named in the
 * editing language through Intl. A country shows only when it was set: an
 * unset one means home, and "home" on every card would be noise.
 */
import { bcp47, resolve } from '../core/locales'
import { isMultinational, isNoCountry } from '../core/countries'
import type { LocalizedString } from '../../../shared/types'

type Rec = Record<string, unknown>

/** A set country's name, "Multinational", or '' for unset / explicitly none. */
export function countryLabel(code: unknown, locale: string): string {
  if (typeof code !== 'string' || !code.trim() || isNoCountry(code)) return ''
  if (isMultinational(code)) return 'Multinational'
  try {
    return new Intl.DisplayNames([bcp47(locale)], { type: 'region' }).of(code.trim().toUpperCase()) ?? code
  } catch {
    return code
  }
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null)

/** The facts for one item of `section`, in reading order; empty when it has none. */
export function cardFacts(section: string, item: Rec, locale: string): string[] {
  const country = countryLabel(item.location_country_code, locale)
  switch (section) {
    case 'projects': {
      const industries = Array.isArray(item.industries)
        ? (item.industries as Rec[])
          .filter((i) => i && !i.disabled)
          .map((i) => resolve(i.name as LocalizedString | undefined, locale))
          .filter(Boolean)
        : []
      const team = num(item.team_size)
      const share = num(item.percent_allocated)
      return [
        country,
        industries.join(', '),
        team ? `Team of ${team}` : '',
        share ? `${share}% allocated` : '',
      ].filter(Boolean)
    }
    case 'work_experiences':
      return [country].filter(Boolean)
    case 'educations':
      return [
        country,
        item.exchange === true ? 'Study abroad' : '',
        str(item.grade) ? `Grade: ${str(item.grade)}` : '',
      ].filter(Boolean)
    default:
      return []
  }
}
