/**
 * Reading a JSON request body, once, the same way in every route.
 *
 * `express.json()` leaves `req.body` undefined when there was no body and
 * hands over whatever the client sent otherwise, so every field is untrusted
 * and is narrowed where it is used. These helpers only settle the container:
 * an absent body reads as `{}`, and a route that needs an object can refuse
 * anything else with a 400.
 */
import type { Request, Response } from 'express'

export type Rec = Record<string, unknown>

export function isRec(v: unknown): v is Rec {
  return typeof v === 'object' && v !== null
}

/** The body's fields, or `{}` when there is no body. Values are untrusted. */
export function bodyOf(req: Request): Rec {
  const body: unknown = req.body
  return isRec(body) ? body : {}
}

/**
 * The body when it is a JSON object; otherwise answers 400 with `message` and
 * returns null, so the route only has to `if (!body) return`.
 */
export function objectBody(req: Request, res: Response, message = 'Request body must be a JSON object'): Rec | null {
  const body: unknown = req.body
  if (isRec(body)) return body
  res.status(400).json({ error: message })
  return null
}

/** A string field, trimmed; '' for anything that is not a string. */
export function trimmedString(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}
