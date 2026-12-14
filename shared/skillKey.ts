/**
 * The skill-name match key: case, punctuation, diacritics and version tokens
 * folded away, and a trailing "js" dropped, so React / React.js / react land
 * on one registry entry.
 *
 * Shared because both sides intern on it — the editor when a skill is typed,
 * the server when it promotes every resume's skills into the instance
 * registry. Two copies would split one skill across two canonical entries the
 * moment they drifted.
 */

// Combining diacritical marks block U+0300–U+036F. Built with fromCharCode so
// the range survives being written to source as-is (see the Unicode-escape note
// in the project memory) — a literal-character class here is fragile.
const COMBINING_MARKS = new RegExp(`[${String.fromCharCode(0x300)}-${String.fromCharCode(0x36f)}]`, 'g')

/** Lower-case, ASCII-fold, and keep only meaningful alphanumeric tokens. */
export function normalizeKey(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD').replace(COMBINING_MARKS, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t && !/^\d+$/.test(t) && !/^v\d[\d.]*$/.test(t))
    .join(' ')
}

/** normalizeKey plus dropping a trailing "js" token. */
export function skillKey(name: string): string {
  const parts = normalizeKey(name).split(' ').filter(Boolean)
  if (parts.length > 1 && parts[parts.length - 1] === 'js') parts.pop()
  return parts.join(' ')
}
