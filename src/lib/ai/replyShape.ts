/**
 * The opening checks every assist's reply validator makes: the reply is a JSON
 * object, and (usually) it carries the one array the assist asked for. Each
 * assist keeps its own error class, because callers and tests tell the assists'
 * failures apart by it.
 */

type ReplyError = new (message: string) => Error

/** The reply as a record, or throw `Err`. */
export function replyObject(json: unknown, Err: ReplyError): Record<string, unknown> {
  if (!json || typeof json !== 'object') throw new Err('The reply was not a JSON object.')
  return json as Record<string, unknown>
}

/** The reply's `key` array, or throw `Err` — worded "had no" or "has no", as each assist always has. */
export function replyArray(json: unknown, key: string, Err: ReplyError, tense: 'had' | 'has' = 'had'): unknown[] {
  const raw = replyObject(json, Err)[key]
  if (!Array.isArray(raw)) throw new Err(`The reply ${tense} no "${key}" array.`)
  return raw
}
