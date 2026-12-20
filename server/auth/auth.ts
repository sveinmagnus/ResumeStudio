import type { Request, Response, RequestHandler } from 'express'
import { timingSafeEqual } from 'crypto'
import type { AccountsStore, Viewer } from './accounts.js'
import { runtimeConfig } from '../platform/runtimeConfig.js'
import { isDesktop } from '../platform/settings.js'
import type { AuthMode } from '../../shared/contracts.js'

/**
 * Authentication — turning a request into a `Viewer`, or a 401.
 *
 * FOUR MODES, decided by what exists rather than by configuration:
 *
 *  - **accounts** — any user row exists. A session cookie is the way in;
 *    `RESUME_API_TOKEN` still works as a service credential (see below).
 *  - **token** — no users, but `RESUME_API_TOKEN`/`RESUME_API_TOKENS` is set.
 *    The pre-accounts behaviour, kept so an existing server keeps running
 *    across the upgrade and until its operator creates the first account.
 *  - **open** — neither. The desktop build and local dev: one person on
 *    loopback, where a login screen is friction and nothing else.
 *  - **setup** — neither, but accounts are required (`RESUME_REQUIRE_ACCOUNTS`):
 *    every API request is refused until the owner is created.
 *
 * The mode is derived, not declared, because the alternative is an env var that
 * can disagree with the database — and the failure of that disagreement is
 * either a lockout or an open server.
 *
 * WHAT A SERVICE CREDENTIAL IS. `RESUME_API_TOKEN` resolves to a viewer with
 * `userId: null` and `role: 'owner'`. It is a shared secret, so it cannot
 * identify a person and is not treated as one: it sees everything, and any
 * resume it creates is left unowned. Real people get accounts; scripts, CI and
 * curl get this.
 *
 * NAMED TOKENS ARE GONE IN ACCOUNTS MODE. `RESUME_API_TOKENS` is read
 * in `token` mode only, so an un-migrated instance keeps running; bootstrap
 * converts each one into a real account, and from then on the env var
 * authenticates nothing. A nickname on a shared secret cannot be revoked,
 * cannot expire, and names whoever holds it rather than a person — an account
 * does that job properly.
 */

/**
 * Name of the HttpOnly session cookie. The browser client never reads or writes
 * it — it cannot, it is HttpOnly — and its value is now an opaque session id
 * rather than the API token it used to carry, so a database leak yields no
 * usable credential.
 *
 * Renamed from `rs_token` deliberately: a cookie left over from the previous
 * scheme holds a raw token, and under the new scheme it would be looked up as a
 * session id and simply not resolve. A distinct name makes that a clean 401
 * rather than an ambiguous one, and `clearLegacyCookie` sweeps the old one.
 */
export const SESSION_COOKIE = 'rs_session'

/** The pre-accounts cookie. Only ever cleared, never read. */
export const LEGACY_COOKIE = 'rs_token'

export type { AuthMode } from '../../shared/contracts.js'

/**
 * Closes the `open` state: an instance with no accounts and no token answers
 * 401 to everything until the owner account exists, and `setup` is the mode it
 * reports. For a server on a public address, where "no authentication until
 * somebody creates the first account" means anyone who finds the URL first can
 * read and write. A production server does this unless
 * `RESUME_REQUIRE_ACCOUNTS=0` says otherwise (see `runtimeConfig`); the
 * desktop build never does — one person on loopback gains nothing from a lock
 * with no key yet.
 */
export function accountsRequired(): boolean {
  return runtimeConfig.requireAccounts()
}

/** Everything a service credential is allowed to be: everything, but nobody. */
function serviceViewer(name: string | null): Viewer {
  return { userId: null, role: 'owner', name }
}

/**
 * Who is using this install, when there are no accounts to ask.
 *
 * The desktop build never requires a login, but it can still know whose CVs
 * these are: Settings carries a username, display name and email, projected
 * onto env by `settings.applyToEnv`. Read from env rather than imported from
 * `settings.ts` for the reason the translate and backup layers do the same —
 * it keeps the settings module a leaf, and a change takes effect without a
 * restart.
 *
 * This authenticates nothing. It is a label on the person at the keyboard, and
 * the identity a resume carries with it if it later moves to a shared instance.
 */
export interface LocalIdentity {
  username: string
  displayName: string
  email: string
}

export function localIdentity(): LocalIdentity {
  return runtimeConfig.localIdentity()
}

/** The name to stamp on a save when nobody is signed in. Null when unset. */
function localViewerName(): string | null {
  const id = localIdentity()
  return id.displayName || id.username || null
}

// Read lazily (per request) rather than at import time so tests can vary the
// token with vi.stubEnv. Env doesn't change after boot, so runtime behaviour
// is unchanged.
function configuredToken(): Buffer | null {
  const tok = runtimeConfig.apiToken()
  return tok ? Buffer.from(tok, 'utf8') : null
}

interface NamedToken {
  name: string
  token: Buffer
}

/**
 * `RESUME_API_TOKENS="kari:s3cret1,ola:s3cret2"` — retired in accounts mode.
 *
 * Honoured only in `token` mode, so an instance that has not migrated yet keeps
 * working. Malformed pairs are skipped.
 */
function configuredNamedTokens(): NamedToken[] {
  const raw = runtimeConfig.legacyApiTokens()
  if (!raw) return []
  const out: NamedToken[] = []
  for (const pair of raw.split(',')) {
    const i = pair.indexOf(':')
    if (i <= 0) continue
    const name = pair.slice(0, i).trim()
    const token = pair.slice(i + 1).trim()
    if (name && token) out.push({ name, token: Buffer.from(token, 'utf8') })
  }
  return out
}

/** True when a token is configured at all. */
export function isTokenConfigured(): boolean {
  return configuredToken() !== null || configuredNamedTokens().length > 0
}

/**
 * The names on the configured legacy tokens, for the bootstrap migration to
 * turn into accounts. Secrets are deliberately not exposed: the migration
 * creates locked accounts, never accounts whose password is the old secret.
 */
export function legacyTokenNames(): string[] {
  return configuredNamedTokens().map((t) => t.name)
}

/**
 * Compare in constant time. Length is compared first (and leaks only the
 * length) because `timingSafeEqual` requires equal-length buffers.
 */
function safeCompare(a: string, b: Buffer): boolean {
  const aBuf = Buffer.from(a, 'utf8')
  if (aBuf.length !== b.length) return false
  return timingSafeEqual(aBuf, b)
}

/**
 * Validate a presented token against the single token AND every named token.
 * Every candidate is evaluated with no early return, so response time does not
 * reveal which configured token half-matched.
 */
export function tokenIsValid(provided: string | null | undefined, accounts: AccountsStore | null): boolean {
  if (!provided) return false
  const single = configuredToken()
  let ok = single ? safeCompare(provided, single) : false
  // Named tokens authenticate only until the instance has accounts. Checking
  // the mode here rather than at the call site keeps the one answer to "is this
  // token good" in one place.
  if (authMode(accounts) !== 'accounts') {
    for (const nt of configuredNamedTokens()) {
      if (safeCompare(provided, nt.token)) ok = true
    }
  }
  return ok
}

/** The label behind a presented token, for `saved_by`. Attribution, not identity. */
export function identifyToken(provided: string | null | undefined): string | null {
  if (!provided) return null
  for (const nt of configuredNamedTokens()) {
    if (safeCompare(provided, nt.token)) return nt.name
  }
  return null
}

/** Minimal cookie-header parser — avoids pulling in a cookie-parser dependency. */
export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  if (!header) return out
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq < 0) continue
    const k = part.slice(0, eq).trim()
    if (!k) continue
    const rawVal = part.slice(eq + 1).trim()
    // A malformed percent-escape (e.g. `%zz`) makes decodeURIComponent throw a
    // URIError — which would otherwise become a 500 on every auth-gated route.
    // Fall back to the raw value so a bad cookie is treated as a bad token (401).
    try {
      out[k] = decodeURIComponent(rawVal)
    } catch {
      out[k] = rawVal
    }
  }
  return out
}

/** The session id a browser presented, if any. */
export function presentedSession(req: Request): string | null {
  return parseCookies(req.headers.cookie)[SESSION_COOKIE] || null
}

/**
 * The token presented on a request: `Authorization: Bearer` only.
 *
 * Unlike the previous scheme this does NOT fall back to the cookie — the cookie
 * now means a session, and treating its contents as a token would make a stolen
 * session id usable as a bearer credential.
 */
export function presentedToken(req: Request): string | null {
  const header = req.headers.authorization
  if (header && header.startsWith('Bearer ')) return header.slice(7).trim()
  return null
}

/**
 * The mode for the accounts store it is ASKED about, never one held in a module
 * variable: two apps in one process (a test's beside the default) must each
 * answer from their own database, and a store set by whichever app was built
 * last answered for both.
 */
export function authMode(accounts: AccountsStore | null): AuthMode {
  if (accounts?.hasAnyUser()) return 'accounts'
  if (isTokenConfigured()) return 'token'
  return accountsRequired() ? 'setup' : 'open'
}

/** Whether the client must present something. Drives the login screen. */
export function isAuthRequired(accounts: AccountsStore | null): boolean {
  return authMode(accounts) !== 'open'
}

/**
 * Resolve a request to a viewer, or null.
 *
 * Order matters: a session is checked first so that in `accounts` mode the
 * common case costs one indexed lookup, and a service token cannot shadow a
 * real user's identity on a request that carried both.
 */
export function resolveViewer(req: Request, accounts: AccountsStore | null): Viewer | null {
  const mode = authMode(accounts)
  // An unauthenticated install still has an author: whoever filled in Settings.
  if (mode === 'open') return serviceViewer(localViewerName())
  // Nobody exists to be yet; the bootstrap route is the only way forward.
  if (mode === 'setup') return null

  if (mode === 'accounts' && accounts) {
    const sid = presentedSession(req)
    if (sid) {
      const user = accounts.resolveSession(sid)
      if (user) return { userId: user.id, role: user.role, name: user.display_name }
    }
  }

  const token = presentedToken(req)
  if (token && tokenIsValid(token, accounts)) return serviceViewer(identifyToken(token))

  // In `token` mode the cookie carries the token itself — there is no session
  // table to key on — because that is what `POST /api/auth/login` sets. Without
  // this branch a browser could log in and then be rejected on every subsequent
  // request, since the token would only be honoured as a Bearer header.
  if (mode === 'token') {
    const cookieToken = presentedSession(req)
    if (cookieToken && tokenIsValid(cookieToken, accounts)) return serviceViewer(identifyToken(cookieToken))
  }

  return null
}

/**
 * Auth middleware over the accounts store `accounts()` returns. Attaches
 * `res.locals.viewer` on success.
 *
 * All failure paths return the same generic 401: distinguishing "missing" from
 * "wrong" leaks what the parser saw.
 */
export function createAuthMiddleware(accounts: () => AccountsStore | null): RequestHandler {
  return (req, res, next) => {
    const store = accounts()
    const viewer = resolveViewer(req, store)
    if (!viewer) {
      res.status(401).json({ error: 'Unauthorized' })
      return
    }
    res.locals.viewer = viewer
    // Kept for the routes that stamp attribution; a service token still supplies
    // its label, a real user supplies their display name.
    res.locals.userName = viewer.name
    // An open-mode viewer and an owner who signed in look alike; the guards
    // that must tell them apart read this.
    res.locals.authMode = authMode(store)
    next()
  }
}

/** The viewer a route handler should act as. Throws only if the middleware was skipped. */
export function viewerOf(res: Response): Viewer {
  const v = (res.locals as { viewer?: Viewer }).viewer
  if (!v) throw new Error('authMiddleware did not run for this route')
  return v
}

/** Guard for owner-only routes. Responds 403 and returns false when refused. */
export function requireOwner(res: Response): boolean {
  if (viewerOf(res).role === 'owner') return true
  res.status(403).json({ error: 'Forbidden' })
  return false
}

/** `requireOwner` as middleware, for routes that are owner-only throughout. */
export const ownerOnly: RequestHandler = (_req, res, next) => {
  if (requireOwner(res)) next()
}

/**
 * True when the request reached a server (not the desktop build) that has
 * neither accounts nor a token, so every visitor resolves to the owner because
 * nobody can be told apart. On the desktop that is the person at the keyboard
 * on loopback; on a server it is whoever found the address.
 */
export function isOpenServer(res: Response): boolean {
  return !isDesktop() && (res.locals as { authMode?: AuthMode }).authMode === 'open'
}

/**
 * Refuses instance configuration on an open server.
 *
 * Settings written there persist in `settings.json` and outlive the owner's
 * bootstrap: a visitor who pointed the mail relay and `app_base_url` at their
 * own host before the owner arrived received every reset link the instance sent
 * afterwards. The desktop build stays open and keeps its whole settings surface.
 */
export const notOnOpenServer: RequestHandler = (_req, res, next) => {
  if (isOpenServer(res)) {
    res.status(403).json({ error: 'Create the owner account before changing settings on a server.' })
    return
  }
  next()
}
