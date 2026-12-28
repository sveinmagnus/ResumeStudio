/**
 * PURE: where a name occurs in running text, as a whole word.
 *
 * `\b` is ASCII-only, so it reads the "ø" in "Skydriftsmiljø" as a boundary.
 * A name can also end in a symbol ("C++", "C#"), where `\b` never matches; the
 * edges here are "no letter or digit beside it", and "C" is not found in "C#".
 */

export interface TermHit { start: number; end: number }

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Every whole-word occurrence of `term` in `text`, left to right. */
export function findTerm(text: string, term: string, caseSensitive = false): TermHit[] {
  const t = term.trim()
  if (!t) return []
  // Two linear scans before the regex: these passes ask about hundreds of
  // names per field, and nearly all of them are absent.
  if (caseSensitive ? !text.includes(t) : !text.toLowerCase().includes(t.toLowerCase())) return []
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(t)}(?![\\p{L}\\p{N}+#])`, caseSensitive ? 'gu' : 'giu')
  return [...text.matchAll(re)].map((m) => ({ start: m.index, end: m.index + m[0].length }))
}

/** A little of the text around a hit, on one line. */
export function snippetAt(text: string, hit: TermHit, reach = 40): string {
  const from = Math.max(0, hit.start - reach)
  const to = Math.min(text.length, hit.end + reach)
  return `${from > 0 ? '…' : ''}${text.slice(from, to).replace(/\s+/g, ' ').trim()}${to < text.length ? '…' : ''}`
}

/** Whether a position opens a sentence, where a capital letter says nothing. */
export function opensSentence(text: string, at: number): boolean {
  return /(?:^|[.!?:•\n]|\d\.)[\s"'“”«»(–—-]*$/u.test(text.slice(Math.max(0, at - 12), at))
    || text.slice(0, at).trim() === ''
}
