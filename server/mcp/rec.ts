/** The loose-record helpers every MCP module reads untrusted JSON through. */

export type Rec = Record<string, unknown>

export function isRec(v: unknown): v is Rec {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

export function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

/** A section's items; the header (`resume`, one object) reads as a one-item list. */
export function items(data: Rec, section: string): Rec[] {
  const v = data[section]
  if (isRec(v)) return [v]
  return Array.isArray(v) ? (v as Rec[]).filter(isRec) : []
}

/** Sections that are one object rather than a list: nothing is added to or removed from them. */
export const SINGLE_SECTIONS: readonly string[] = ['resume']

/** An op's stated reason, flattened to one capped line. */
export function why(op: Rec): string {
  return str(op.why).replace(/\s+/g, ' ').trim().slice(0, 400)
}
