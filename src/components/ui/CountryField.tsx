import { useMemo } from 'react'
import { useStore } from '../../store/useStore'
import { countryOptions, homeCountryCode, COUNTRY_NONE, COUNTRY_MULTI, isNoCountry, isMultinational } from '../../lib/core/countries'
import { Autocomplete } from './Autocomplete'

/**
 * Where something took place — a project, an employment, a school — as a
 * searchable country picker. Unset means "from home": it shows, and exports
 * as, the country named in the header's Place of residence, so most items need
 * nothing picked at all. Only a view with the item's Country part shown prints
 * it, and a section can print it only when it is NOT the home country.
 * Two picks sit above the countries for what one country cannot say: "No
 * country" (prints nothing, overriding the home default) and "Multinational".
 */
const NONE_LABEL = 'No country'
const MULTI_LABEL = 'Multinational'

export function CountryField({ value, onChange }: { value: string | null | undefined; onChange: (v: string | null) => void }) {
  const primaryLocale = useStore((st) => st.primaryLocale)
  const residence = useStore((st) => st.data.resume?.place_of_residence)
  const options = useMemo(() => countryOptions(primaryLocale), [primaryLocale])
  const home = homeCountryCode(residence)
  const nameOf = (code: string) => {
    if (isNoCountry(code)) return NONE_LABEL
    if (isMultinational(code)) return MULTI_LABEL
    return options.find((o) => o.code === code.toUpperCase())?.name ?? code
  }
  const current = (value ?? '').trim()
  const homeLabel = home ? `${nameOf(home)} (home)` : ''
  const shown = current ? nameOf(current) : homeLabel
  const picks = [
    ...(home ? [{ id: '', label: homeLabel, sublabel: 'From Place of residence' }] : []),
    { id: COUNTRY_NONE, label: NONE_LABEL, sublabel: home ? 'Prints nothing, not the home country' : 'Prints nothing' },
    { id: COUNTRY_MULTI, label: MULTI_LABEL, sublabel: 'Spans several countries' },
    ...options.map((o) => ({ id: o.code, label: o.name })),
  ]
  return (
    <div className="pf-wrap cf-country">
      <span className="pf-label" aria-hidden="true">Country</span>
      <Autocomplete
        key={`${current}|${homeLabel}`}
        options={picks}
        onPick={(id) => onChange(id || null)}
        initialQuery={shown}
        selectOnFocus
        clearOnPick={false}
        maxResults={300}
        ariaLabel="Country"
        placeholder="Search a country…"
      />
      {!current && !home && (
        <span className="cf-country-home">Add a country to Place of residence to set a home default.</span>
      )}
      <style>{`
        .cf-country .ac-pop { right: auto; min-width: 100%; width: max-content; max-width: min(22rem, 80vw); }
        .cf-country-home { display: block; margin-top: 3px; font-size: 11px; color: var(--ink-faint); }
      `}</style>
    </div>
  )
}
