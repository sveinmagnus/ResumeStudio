/**
 * The registry editors' free-text filter: does an entry match what was typed?
 *
 * Every language of the name is searched, not just the primary one — a
 * consultant looking for "arkitekt" in an English-primary registry means the
 * Norwegian name, and a registry is exactly where the same thing lives under
 * two spellings. Accents fold on both sides, so "losning" finds "Løsning" from
 * a keyboard without ø — the letters NFKD leaves whole (ø, æ, œ, ß, đ, ł) are
 * mapped by hand. Every whitespace-separated term must match somewhere, so
 * "cloud arch" narrows rather than widens.
 */

import type { LocalizedString } from '../../../shared/types'

const WHOLE_LETTERS: Record<string, string> = { ø: 'o', æ: 'ae', œ: 'oe', ß: 'ss', đ: 'd', ł: 'l' }

function fold(s: string): string {
  return s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[øæœßđł]/g, (c) => WHOLE_LETTERS[c])
}

/** The terms of a query, folded; empty when there is nothing to filter by. */
export function queryTerms(query: string): string[] {
  return fold(query).split(/\s+/).filter(Boolean)
}

/**
 * True when every term of `query` appears in some locale of `name` or in one
 * of `also` (a category name, say). An empty query matches everything.
 */
export function registryQueryMatches(
  name: LocalizedString,
  query: string,
  also: ReadonlyArray<string | null | undefined> = [],
): boolean {
  const terms = queryTerms(query)
  if (!terms.length) return true
  const hay = [...Object.values(name), ...also]
    .filter((v): v is string => typeof v === 'string' && v !== '')
    .map(fold)
  return terms.every((t) => hay.some((h) => h.includes(t)))
}
