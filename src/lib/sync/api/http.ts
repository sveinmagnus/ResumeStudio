import type { RegistryEntry, ResumeStore } from '../../../../shared/types'
import type { ResumeMeta } from '../../../../shared/contracts'

// ─── Auth ──────────────────────────────────────────────────────────────────────
//
// The credential is NOT stored in JS-readable storage. The client POSTs it once
// to /api/auth/login, which sets an HttpOnly + SameSite=Strict session cookie
// carrying an opaque session id; every subsequent request carries that cookie
// automatically (same-origin fetch), so an XSS bug cannot read or exfiltrate it.
// `api.login` / `api.loginWithPassword` / `api.logout` below drive that exchange.
//
// The `rs_csrf` cookie is the deliberate opposite: readable by design, because
// echoing it in a header is the whole double-submit mechanism (server/auth/csrf.ts).
// It is not a credential — it grants nothing without the session cookie.

// ─── Error types ──────────────────────────────────────────────────────────────

export class UnauthorizedError extends Error {
  constructor() {
    super('Unauthorized — API token required')
    this.name = 'UnauthorizedError'
  }
}

export class ServerError extends Error {
  constructor(
    public status: number,
    message: string,
    /** On a 429: the wait the server (or the AI provider behind it) asked for. */
    public retryAfterMs?: number,
  ) {
    super(message)
    this.name = 'ServerError'
  }
}

export class NotFoundError extends Error {
  constructor(message = 'Resource not found') {
    super(message)
    this.name = 'NotFoundError'
  }
}

/**
 * Thrown by `saveResume` on a 409: the resume's server version moved on since
 * the base version we sent (another tab/device wrote in between). Carries the
 * live server state so the caller can diff and offer keep/discard.
 */
export class ConflictError extends Error {
  constructor(public current: { data: ResumeStore; meta: ResumeMeta }) {
    super('Resume changed elsewhere')
    this.name = 'ConflictError'
  }
}

/** A registry entry moved on the server since the client's `base_version`. */
export class RegistryConflictError extends Error {
  constructor(public current: RegistryEntry | null) {
    super('Registry entry changed elsewhere')
    this.name = 'RegistryConflictError'
  }
}

// ─── HTTP base ────────────────────────────────────────────────────────────────

/** Methods the server's CSRF middleware protects. GET/HEAD are not. */
const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

const CSRF_COOKIE = 'rs_csrf'
const CSRF_HEADER = 'x-csrf-token'

/**
 * The double-submit token the server put in a readable cookie.
 *
 * Empty when there is none — an instance running without accounts never sets
 * it, and the middleware only enforces the header on requests that carry a
 * session cookie, so sending nothing is correct rather than merely tolerated.
 */
function csrfToken(): string {
  if (typeof document === 'undefined') return ''
  const match = new RegExp(`(?:^|;\\s*)${CSRF_COOKIE}=([^;]*)`).exec(document.cookie)
  if (!match) return ''
  try {
    return decodeURIComponent(match[1])
  } catch {
    // A malformed escape means the cookie is unusable; an empty header is a
    // clean 403 rather than a decode exception thrown into every save.
    return ''
  }
}

/** Headers for one request: JSON content type + the CSRF echo where it applies. */
export function headersFor(method: string, hasBody: boolean, contentType?: string): Record<string, string> {
  const headers: Record<string, string> = {}
  if (hasBody) headers['Content-Type'] = contentType ?? 'application/json'
  if (UNSAFE_METHODS.has(method)) {
    const token = csrfToken()
    if (token) headers[CSRF_HEADER] = token
  }
  return headers
}

/**
 * One request, with no interpretation of the response.
 *
 * The auth and account endpoints answer 401 with a message the user must read
 * ("Wrong username or password."), so they go through this rather than
 * `request` — turning that into an `UnauthorizedError` would replace the
 * server's wording with a generic one and re-open the login screen the user is
 * already looking at.
 */
export async function send(
  method: string,
  url: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<Response> {
  return fetch(url, {
    method,
    headers: headersFor(method, body !== undefined),
    // Send the HttpOnly session cookie (same-origin). Auth is carried by the
    // cookie set at /api/auth/login — no token is attached from JS.
    credentials: 'same-origin',
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
  })
}

export async function request(
  method: string,
  url: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<Response> {
  const res = await send(method, url, body, signal)
  if (res.status === 401) throw new UnauthorizedError()
  return res
}

/**
 * True when the given error is a fetch abort (caller cancelled via
 * AbortController). Callers typically want to ignore these silently — an
 * abort means the work was superseded, not failed.
 */
export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError'
}

/**
 * The server's `{ error }` message for a failed response, or `fallback` when
 * the body is missing/unparseable/has no message.
 *
 * Every failing endpoint below wants this exact "prefer the server's wording,
 * else say something sensible" behaviour; it was hand-inlined eleven times.
 */
export async function serverMessage(res: Response, fallback: string): Promise<string> {
  try {
    const json = await res.json() as { error?: string }
    if (json.error) return json.error
  } catch { /* no/!json body — use the fallback */ }
  return fallback
}

/** Throw a ServerError carrying the server's message (or `fallback`). */
export async function fail(res: Response, fallback: string): Promise<never> {
  const after = Number(res.headers?.get?.('retry-after') ?? '')
  throw new ServerError(
    res.status,
    await serverMessage(res, `${fallback} (${res.status})`),
    res.status === 429 && Number.isFinite(after) && after >= 0 ? after * 1000 : undefined,
  )
}

/**
 * Run a request that must never throw, returning `fallback` on any failure.
 *
 * Used by the status/probe endpoints: an unreachable or unhappy server should
 * make a feature quietly hide, not break the page. Deliberately swallows
 * everything — callers that need to distinguish failures don't use this.
 */
export async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn()
  } catch {
    return fallback
  }
}
