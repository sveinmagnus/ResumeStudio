/**
 * PURE: does a sentence the model QUOTED occur in the text it was shown?
 *
 * Several advisors ask for a quote as proof, and a made-up quote reads exactly
 * like a real one: a person skimming the row sees quotation marks and moves on.
 * This is the one place that decides, so every advisor means the same thing by
 * "quoted".
 *
 * Forgiving about how a model copies, never about what it copies. Case,
 * whitespace, list markers, quote marks and dashes are normalised away; the ends may be
 * trimmed at a word; the middle may be elided, and then every piece has to
 * occur in order inside ONE field, so a sentence stitched from two items fails.
 */

const QUOTE_MARKS = /["'`´‘’‚‛“”„‟«»‹›′″]/g
const DASHES = /\s*[-‐‑‒–—―−]+\s*/g
/** Zero-width characters and the soft hyphen: invisible in an editor, fatal to a comparison. */
const INVISIBLE = /[\u00ad\u200b-\u200d\u2060\ufeff]/g
/** A bullet or a number opening a line. A model copying two list items rarely keeps it. */
const LIST_MARKER = /^[ \t]*(?:[-*•‣◦▪–—]|\d{1,2}[.)])[ \t]+/gm
/** NFKC has already turned "…" into three full stops. */
const ELISION = /[[(]?\s*\.{3,}\s*[\])]?/
/** Punctuation a model adds or drops where it cuts a sentence short. */
const LOOSE_ENDS = /^[\s.,;:!?'()[\]-]+|[\s.,;:!?'()[\]-]+$/g

function normalise(text: string): string {
  return text
    .normalize('NFKC')
    .replace(INVISIBLE, '')
    .replace(LIST_MARKER, '')
    .replace(QUOTE_MARKS, '\'')
    .replace(DASHES, '-')
    .replace(/\s+/g, ' ')
    .toLowerCase()
}

const isWordChar = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c)

/** The end of the first whole-word occurrence of `piece` at or after `from`; -1 when there is none. */
function endOfPiece(field: string, piece: string, from: number): number {
  for (let at = field.indexOf(piece, from); at !== -1; at = field.indexOf(piece, at + 1)) {
    const end = at + piece.length
    const cutsStart = isWordChar(piece[0]) && isWordChar(field[at - 1])
    const cutsEnd = isWordChar(piece[piece.length - 1]) && isWordChar(field[end])
    if (!cutsStart && !cutsEnd) return end
  }
  return -1
}

/** True when `quote` was copied from one of `fields`. An empty quote never is. */
export function quoteOccurs(quote: string, fields: readonly string[]): boolean {
  const pieces = normalise(quote).split(ELISION)
    .map((p) => p.replace(LOOSE_ENDS, ''))
    .filter(Boolean)
  if (!pieces.length) return false
  return fields.some((field) => {
    const text = normalise(field)
    let from = 0
    return pieces.every((piece) => {
      from = endOfPiece(text, piece, from)
      return from !== -1
    })
  })
}
