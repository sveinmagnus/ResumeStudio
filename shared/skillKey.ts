/**
 * The match key for a registry name: case, punctuation, diacritics and version
 * tokens folded away, and for a skill a trailing "js" dropped, so React /
 * React.js / react land on one registry entry.
 *
 * Shared because both sides intern on it: the editor when a skill is typed or
 * published, the server when it stores an instance registry entry
 * (`registry_entries.key`). Two copies would split one skill across two
 * canonical entries the moment they drifted.
 */

// Combining diacritical marks block U+0300–U+036F. Built with fromCharCode so
// the range survives being written to source as-is (see the Unicode-escape note
// in the project memory) — a literal-character class here is fragile.
const COMBINING_MARKS = new RegExp(`[${String.fromCharCode(0x300)}-${String.fromCharCode(0x36f)}]`, 'g')

const isVersionToken = (t: string): boolean => /^\d+$/.test(t) || /^v\d[\d.]*$/.test(t)

/**
 * Lower-case, ASCII-fold, and keep only a–z and digit tokens. This was the
 * registry key until names in other alphabets and names told apart by a "+" or
 * "#" had to be kept apart; it stays for the skill taxonomy match, whose word
 * model is built on these tokens, and to recognise a link the old key made
 * (`linkedByLegacyKeyOnly`). Never use it for a new key.
 */
export function normalizeKey(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD').replace(COMBINING_MARKS, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t && !isVersionToken(t))
    .join(' ')
}

/**
 * The tokens of a name in any alphabet. A "+" or "#" is part of a name only
 * where it is attached to one (C++, C#, A+), so "React + Redux" and
 * "#kubernetes" read as their words.
 */
export function nameKey(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD').replace(COMBINING_MARKS, '')
    .replace(/(?<![\p{L}\p{M}\p{N}+#])[+#]+/gu, ' ')
    .replace(/[^\p{L}\p{M}\p{N}+#]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t && !isVersionToken(t))
    .join(' ')
}

const dropTrailingJs = (key: string): string => {
  const parts = key.split(' ').filter(Boolean)
  if (parts.length > 1 && parts[parts.length - 1] === 'js') parts.pop()
  return parts.join(' ')
}

/**
 * nameKey plus ONE alias rule: a trailing "js" token is dropped, so
 * React.js ≡ React and Node ≡ Node.js whichever spelling each side uses.
 *
 * Deliberately no fuzzy/subset matching beyond that. It is tempting to collapse
 * names that share a head, but "Spring Boot" is not "Spring" and "Java" is not
 * "JavaScript" — merging those would corrupt the registry far worse than an
 * occasional duplicate suggestion, which the user simply doesn't tick. Anything
 * this rule misses surfaces as a NEW entry (unticked), which fails safe.
 * Empty for a name with nothing to match on (blank, digits or punctuation only).
 */
export function skillKey(name: string): string {
  return dropTrailingJs(nameKey(name))
}

type Localized = Readonly<Record<string, string | undefined>>

const tokenKey = (kind: string, name: string): string => (kind === 'skill' ? skillKey(name) : nameKey(name))
const legacyKey = (kind: string, name: string): string =>
  (kind === 'skill' ? dropTrailingJs(normalizeKey(name)) : normalizeKey(name))
const exactText = (name: string): string => name.trim().toLowerCase().replace(/\s+/g, ' ')
const textsOf = (name: Localized | null | undefined): string[] =>
  Object.values(name ?? {}).filter((v): v is string => typeof v === 'string')

/**
 * The key an instance registry entry is stored and matched under: the first
 * locale of its name that has tokens decides, and a name with none (a skill
 * called "365") is matched on its own text, so it never shares the empty key
 * with every other such name.
 */
export function registryKeyOf(kind: string, name: Localized | null | undefined): string {
  const texts = textsOf(name)
  for (const t of texts) {
    const key = tokenKey(kind, t)
    if (key) return key
  }
  return texts.map(exactText).find(Boolean) ?? ''
}

/** `registryKeyOf` for a name in one language. */
export function registryKey(kind: string, name: string): string {
  return registryKeyOf(kind, { name })
}

/**
 * Whether two names share a key only under the key the registry used before:
 * C and C++, or two names in another alphabet beside the same English word.
 * A link between a resume's entry and a shared entry that rests on that alone
 * joined two different names, and following it would rename one to the other.
 */
export function linkedByLegacyKeyOnly(kind: string, a: Localized | null | undefined, b: Localized | null | undefined): boolean {
  const keys = (name: Localized | null | undefined, keyOf: (kind: string, text: string) => string): Set<string> =>
    new Set(textsOf(name).map((t) => keyOf(kind, t)).filter(Boolean))
  const share = (keyOf: (kind: string, text: string) => string): boolean => {
    const theirs = keys(b, keyOf)
    return [...keys(a, keyOf)].some((k) => theirs.has(k))
  }
  return share(legacyKey) && !share(tokenKey)
}
