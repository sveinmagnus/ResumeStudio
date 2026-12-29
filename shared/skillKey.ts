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

/**
 * normalizeKey plus ONE alias rule: a trailing "js" token is dropped, so
 * React.js ≡ React and Node ≡ Node.js whichever spelling each side uses.
 *
 * Deliberately no fuzzy/subset matching beyond that. It is tempting to collapse
 * names that share a head, but "Spring Boot" is not "Spring" and "Java" is not
 * "JavaScript" — merging those would corrupt the registry far worse than an
 * occasional duplicate suggestion, which the user simply doesn't tick. Anything
 * this rule misses surfaces as a NEW entry (unticked), which fails safe.
 */
export function skillKey(name: string): string {
  const parts = normalizeKey(name).split(' ').filter(Boolean)
  if (parts.length > 1 && parts[parts.length - 1] === 'js') parts.pop()
  return parts.join(' ')
}

/**
 * The key for telling names apart inside ONE resume. `skillKey` keeps only a–z
 * and digits, so C, C# and C++ share a key and a name in another script has
 * none; a name it cannot represent is matched on its own text instead. Never
 * stored, so it is free to be stricter than the registry's key. Empty for a
 * name with nothing to match on (blank, digits or punctuation only).
 */
export function distinctSkillKey(name: string): string {
  const exact = name.trim().toLowerCase().replace(/\s+/g, ' ')
  const folded = exact.normalize('NFKD').replace(COMBINING_MARKS, '')
  return /[\p{L}\p{N}][+#]|[^\P{L}a-z]/u.test(folded) ? exact : skillKey(exact)
}
