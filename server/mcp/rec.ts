/** The loose-record helpers every MCP module reads untrusted JSON through. */

export type Rec = Record<string, unknown>

export function isRec(v: unknown): v is Rec {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

export function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

export function items(data: Rec, section: string): Rec[] {
  const v = data[section]
  return Array.isArray(v) ? (v as Rec[]).filter(isRec) : []
}

/** An op's stated reason, flattened to one capped line. */
export function why(op: Rec): string {
  return str(op.why).replace(/\s+/g, ' ').trim().slice(0, 400)
}
