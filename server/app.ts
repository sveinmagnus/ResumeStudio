import express, { type Express } from 'express'
import path from 'path'
import { fileURLToPath } from 'url'
import rateLimit, { ipKeyGenerator } from 'express-rate-limit'
import { createAuthMiddleware, authMode, presentedSession } from './auth/auth.js'
import { getDefaultDb, type ResumeDb } from './persistence/db.js'
import { isDesktop } from './platform/settings.js'
import { isLoopbackHostname } from './platform/localHost.js'
import { csrfMiddleware } from './auth/csrf.js'
import { SESSION_COOKIE } from './auth/auth.js'
import { createAuthRouter } from './routes/auth.js'
import { createUsersRouter } from './routes/users.js'
import { createResumeRouter } from './routes/resume.js'
import { createRegistryRouter } from './routes/registry.js'
import { createTranslateRouter } from './routes/translate.js'
import { createSummarizeRouter } from './routes/summarize.js'
import { createLlmRouter } from './routes/llm.js'
import { createBackupRouter } from './routes/backup.js'
import { createSettingsRouter } from './routes/settings.js'
import { createUpdateRouter } from './routes/update.js'
import { createDiagnosticsRouter } from './routes/diagnostics.js'
import { recordProblem } from './platform/diagnostics.js'
import { noteWriteActivity } from './update/activity.js'
import { createAgentsRouter } from './routes/agents.js'
import { createMcpRouter } from './mcp/protocol.js'
import { createOAuthRouter } from './mcp/oauth.js'
import { runtimeConfig } from './platform/runtimeConfig.js'
import { RESUME_BODY_LIMIT_BYTES } from '../shared/payloadLimits.js'

// import.meta.url is this module's file URL under tsx/ESM (dev + the VPS
// `tsx` entry), but esbuild emits "" for it in the desktop CJS bundle. Guard so
// we never call fileURLToPath("") at module load. In the bundle this dir-based
// static-file fallback is unused anyway — the launcher always sets
// RESUME_CLIENT_DIR — so the cwd fallback value is moot there.
const __dirname = import.meta.url
  ? path.dirname(fileURLToPath(import.meta.url))
  : process.cwd()

/**
 * True when the HTTP `Host` header names an address that is loopback by
 * definition — a literal, `localhost`, or any name under the reserved
 * `.localhost` TLD (RFC 6761: browsers resolve those internally, and the TLD is
 * not delegated in the DNS root, so nothing an attacker controls can point one
 * elsewhere).
 *
 * Powers the desktop DNS-rebinding guard: a request whose Host is an attacker's
 * own hostname — even one that has rebound its DNS to 127.0.0.1 — is rejected,
 * while the app's own `http://127.0.0.1:<port>` / `http://resumestudio.localhost:<port>`
 * requests pass. Exported for unit testing.
 */
export function isLoopbackHost(host: string | undefined): boolean {
  if (!host) return false
  return isLoopbackHostname(hostnameOf(host))
}

/** Strip the port. IPv6 literals are bracketed in a Host header: `[::1]:3001`. */
function hostnameOf(host: string): string {
  return host.startsWith('[') ? host.slice(1, host.indexOf(']')) : host.split(':')[0]
}

/**
 * The desktop build's accepted Host set: everything loopback-by-definition,
 * plus the ONE name the user configured for this machine.
 *
 * A configured `.local` name is reached through the system hosts file, so it
 * genuinely does resolve to 127.0.0.1 here — but it resolves through DNS
 * machinery, which is what the rebinding guard exists to distrust. It is
 * accepted because the user installed it deliberately on their own machine, and
 * because an attacker who could make a browser send this Host would already
 * have had to control that machine's hosts file.
 */
function isAllowedHost(host: string | undefined): boolean {
  if (isLoopbackHost(host)) return true
  const configured = runtimeConfig.localHostname()
  return !!configured && !!host && hostnameOf(host).toLowerCase() === configured
}

/**
 * Build the Express app (routes, middleware, security headers) WITHOUT
 * starting a listener. `index.ts` calls this then listens; tests call it and
 * drive it with supertest.
 *
 * The database arrives as a GETTER, handed to every router that reads it, so
 * nothing below opens one itself: the default opens the configured database on
 * first use (as `index.ts` relies on, to refuse a damaged one first), and a test
 * can pass its own.
 */
export interface AppDeps {
  db?: () => ResumeDb
}

export function createApp({ db = getDefaultDb }: AppDeps = {}): Express {
  // Sessions resolve against THIS app's accounts store, handed in rather than
  // set on a module: the auth layer never learns how the database is opened,
  // and two apps in one process never answer from each other's.
  const authMiddleware = createAuthMiddleware(() => db().accounts)

  const isProd = runtimeConfig.isProduction()
  const app = express()

  // Trim default Express fingerprinting header.
  app.disable('x-powered-by')

  // Behind a reverse proxy (nginx/caddy on a VPS), the socket peer is the proxy,
  // so `req.ip` (and thus the rate limiter's key) collapses to one address for
  // every user — one attacker's bad-token flood would 429 the whole team. When
  // RESUME_TRUST_PROXY is set we trust X-Forwarded-* so the limiter keys on the
  // real client IP. Value: a hop count ("1"), a boolean ("true"), or an Express
  // preset ("loopback"). Left OFF by default (direct-bind dev/desktop) so a
  // spoofable header is never trusted unless the operator opts in.
  const trustProxy = runtimeConfig.trustProxy()
  if (trustProxy) {
    app.set('trust proxy', /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy === 'true' ? true : trustProxy)
  }

  // Content-Security-Policy for the SPA shell — the second line of defence
  // behind the escape-at-render discipline in viewFilter/exporter. Tuned to
  // the app's real resource usage:
  //   - script-src 'self'          → only the bundled Vite chunks (no inline JS
  //                                   in the built index.html).
  //   - style-src 'unsafe-inline'  → REQUIRED: every component ships an inline
  //                                   <style> block (the project's styling
  //                                   convention) + JSX style={{…}} attrs.
  //   - font-src 'self'            → fonts are self-hosted under /fonts/
  //                                   (no Google Fonts CDN since v0.3.1).
  //   - img-src 'self' data: blob: → brand assets, data: URIs, and the
  //                                   blob: URLs that URL.createObjectURL
  //                                   produces for image uploads (ImageField
  //                                   feeds the picked file through an
  //                                   <Image> element to measure + downscale
  //                                   it on a canvas — without blob: in
  //                                   img-src that <Image> can't load).
  //   - connect-src 'self'         → /api/* only (LibreTranslate is proxied
  //                                   server-side, so the browser never leaves
  //                                   this origin).
  //   - object/base/frame-ancestors locked down.
  // The live-preview <iframe srcdoc> inherits this policy; it stays renderable
  // because the intersection with buildViewHtml's own meta-CSP still permits
  // inline styles, data: images, and the same font origins.
  // Applied globally: inert on JSON API responses, active on the served shell.
  // (Dev's Vite-served shell isn't covered here — Vite needs a looser policy
  // for HMR — but dev isn't the hardening target; prod, served by Express, is.)
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join('; ')

  // Conservative default security headers. We don't pull in helmet to keep the
  // dep tree small — these cover the realistic threats for a single-tenant
  // API + SPA.
  app.use((_req, res, next) => {
    res.setHeader('Content-Security-Policy', csp)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Permissions-Policy', 'interest-cohort=()')
    next()
  })

  // ── DNS-rebinding guard (desktop loopback build only) ─────────────────────
  // The desktop build runs auth-less on 127.0.0.1, relying on the browser's
  // origin model to keep other sites out. The Sec-Fetch-Site brake below stops
  // classic cross-site CSRF, but a DNS-rebinding attack defeats it: a page on
  // `attacker.example` that re-resolves its OWN hostname to 127.0.0.1 issues
  // requests the browser labels 'same-origin', so they slip past the brake AND
  // the cookie's SameSite. Those requests still carry the attacker's hostname in
  // the Host header, so pinning Host to a loopback name closes the hole — for
  // reads too (a rebind could otherwise exfiltrate the CV), hence it runs on
  // every method. Armed only on the desktop build; the VPS is served on a real
  // domain and reads Host legitimately (and requires auth regardless).
  //
  // The accepted set widens to the user's own configured local name — see
  // isAllowedHost, and server/platform/localHost.ts for why `.localhost` is safe to
  // accept unconditionally while a `.local` name has to be configured first.
  if (isDesktop()) {
    app.use((req, res, next) => {
      if (!isAllowedHost(req.headers.host)) {
        res.status(403).json({ error: 'Invalid host' })
        return
      }
      next()
    })
  }

  // ── Cross-site request guard (CSRF brake) ─────────────────────────────────
  // Browsers tag every request with `Sec-Fetch-Site`. Reject state-changing
  // requests a browser reports as cross-site. This matters most on the desktop
  // build, where the API runs auth-less on a loopback port: without it, a web
  // page the user happens to visit could fire a "simple" no-preflight POST at
  // 127.0.0.1 and trigger a side effect (e.g. POST /api/update/install →
  // download + swap + relaunch, or /api/backup/restore). Same-origin SPA
  // fetches send 'same-origin'; non-browser clients (curl, bearer-token API
  // consumers, tests) send no such header and are unaffected. Complements the
  // session cookie's SameSite=Strict, which only helps when auth is enabled.
  const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])
  app.use((req, res, next) => {
    if (!SAFE_METHODS.has(req.method) && req.headers['sec-fetch-site'] === 'cross-site') {
      res.status(403).json({ error: 'Cross-site request blocked' })
      return
    }
    next()
  })
  // ── Same-origin writes (desktop loopback build only) ──────────────────────
  // `Sec-Fetch-Site` calls a page on ANOTHER localhost port 'same-site' (a site
  // ignores the port), so the brake above lets it through — and the desktop
  // API has no credential to stop it. What saves it today is that a JSON body
  // needs a CORS preflight the server never grants; this makes that a rule
  // rather than a side effect: a state-changing request that carries a browser
  // Origin must come from this app's own origin. Our pages always do, and
  // non-browser clients (MCP tools, curl) send no Origin at all. Desktop only,
  // beside the Host guard: behind a server's proxy the Host the app sees need
  // not be the one the browser used.
  if (isDesktop()) {
    app.use((req, res, next) => {
      const origin = req.headers.origin
      if (SAFE_METHODS.has(req.method) || origin === undefined) { next(); return }
      let host = ''
      try { host = new URL(origin).host } catch { /* 'null' or malformed: refused below */ }
      if (!host || host !== req.headers.host) {
        res.status(403).json({ error: 'Cross-origin request blocked' })
        return
      }
      next()
    })
  }

  // 2 MB for everything that is not a resume document, parsed before auth. The
  // previous 50 MB ceiling made unauthenticated body parsing a DoS amplifier.
  // The resume routes skip it and parse AFTER auth with the larger shared limit
  // (below): a resume carries its images inline, and refusing one the editor
  // calls merely heavy fails every save with nothing the user can do about it.
  const smallJson = express.json({ limit: '2mb' })
  app.use((req, res, next) => {
    if (req.path === '/api/resumes' || req.path.startsWith('/api/resumes/')) { next(); return }
    smallJson(req, res, next)
  })

  // ── Rate limiting (auth-gated API only) ───────────────────────────────────
  // `skipSuccessfulRequests` means only responses with status >= 400 count
  // against the window. That makes this a brute-force / failure-flood brake
  // (repeated 401s while guessing the bearer token, or hammering bad requests)
  // WITHOUT throttling a consultant's legitimate auto-save traffic, which is a
  // steady stream of 2xx PUTs (~1/s while editing) that never accumulates.
  // Runs BEFORE authMiddleware so 401s are counted. Env-tunable for ops/tests.
  //
  // Keyed by the signed-in PERSON when the request carries a live session, and
  // by address otherwise. Colleagues behind one office address used to share
  // one bucket, so one person's mistyped passwords (or a burst of 409 save
  // conflicts) stopped everyone else from saving. Only a session that resolves
  // earns its own bucket — a made-up cookie is anonymous and counts against
  // the address, or minting cookies would mint fresh budgets for a guesser.
  const limiterKey = (req: express.Request): string => {
    const sid = presentedSession(req)
    if (sid) {
      const accounts = db().accounts
      if (authMode(accounts) === 'accounts') {
        const user = accounts.resolveSession(sid)
        if (user) return `user:${user.id}`
      }
    }
    return ipKeyGenerator(req.ip ?? '')
  }
  const { max: limitMax, windowMs: limitWindowMs } = runtimeConfig.rateLimit('api')
  const apiLimiter = rateLimit({
    windowMs: limitWindowMs,
    limit: limitMax,
    keyGenerator: limiterKey,
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => { res.status(429).json({ error: 'Too many requests' }) },
  })

  // A SECOND, success-inclusive limiter for the translation proxy only. The
  // main limiter deliberately skips 2xx responses (so auto-save isn't throttled)
  // — but a *successful* translate call can cost real money with a paid DeepL /
  // Google / Azure key, so a token holder (or a leaked token) could otherwise
  // run up the provider bill at wire speed. This caps calls per window
  // regardless of status. Default 60/min is far above human drafting pace.
  const { max: translateMax, windowMs: translateWindowMs } = runtimeConfig.rateLimit('translate')
  const translateLimiter = rateLimit({
    windowMs: translateWindowMs,
    limit: translateMax,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => { res.status(429).json({ error: 'Too many translation requests' }) },
  })

  /**
   * A THIRD limiter, success-inclusive, for the routes that can send mail or
   * spend a credential.
   *
   * `apiLimiter` skips 2xx so auto-save is never throttled — but `/forgot`
   * answers 200 in every case BY DESIGN, so that it cannot be used to discover
   * whether an account exists. Under the main limiter it therefore never spends
   * its budget, and the endpoint that makes the server send email to an address
   * of the caller's choosing is the one endpoint with no ceiling at all. That is
   * a mail bomb aimed at a third party and a fast route to this server's IP
   * landing on a blocklist.
   *
   * Deliberately tight. A human forgets a password a handful of times an hour,
   * never fifty.
   */
  const { max: recoveryMax, windowMs: recoveryWindowMs } = runtimeConfig.rateLimit('recovery')
  const recoveryLimiter = rateLimit({
    windowMs: recoveryWindowMs,
    limit: recoveryMax,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => { res.status(429).json({ error: 'Too many attempts. Try again later.' }) },
  })

  /**
   * The same tight ceiling for invitation acceptance, but counting FAILURES only.
   *
   * `/accept` was in the bucket above, and it does not belong there for the
   * reason that bucket is success-inclusive: that reason is `/forgot`, which
   * answers 200 whatever happens and so would never spend a failure-counted
   * budget. `/accept` answers 400 on a token it does not recognise, so a
   * guesser is counted either way.
   *
   * What the shared bucket cost was onboarding. Accepting an invitation is the
   * one thing here that several DIFFERENT people do at once, and colleagues in
   * one office share one address: five acceptances and the sixth colleague is
   * told "Too many attempts. Try again later.", which reads as a broken
   * invitation rather than a limit. The e2e suite tripped it doing nothing more
   * unusual than inviting somebody.
   *
   * Guessing is bounded exactly as before — five wrong tokens per window — and
   * a token is 32 random bytes, so that ceiling was never what made it safe.
   */
  const acceptLimiter = rateLimit({
    windowMs: recoveryWindowMs,
    limit: recoveryMax,
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => { res.status(429).json({ error: 'Too many attempts. Try again later.' }) },
  })

  // ── Health check (no auth, no rate limit — frontend reachability probe) ────
  // One indexed read, so "up" means the database answers too: a server whose
  // database has gone away (a deleted volume, a full disk, a file another
  // process locked) used to report healthy and fail every real request.
  app.get('/api/health', (_req, res) => {
    try {
      db().accounts.hasAnyUser()
      res.json({ ok: true })
    } catch {
      res.status(503).json({ ok: false, error: 'Database unavailable' })
    }
  })

  // ── Auth (rate-limited, NOT auth-gated — this is how a browser logs in) ────
  // Exchanges the token for an HttpOnly session cookie so it never sits in
  // JS-readable storage. Rate-limited like the rest of the API so login
  // attempts (401s) are throttled against brute force.
  /**
   * The CSRF brake, ahead of every API route.
   *
   * Only bites on a state-changing method that actually carries the session
   * cookie, so a Bearer service client is unaffected — a browser never attaches
   * a bearer header on its own, so there is nothing there to forge. The exempt
   * list (login, bootstrap, and the reset flows) lives in `csrf.ts`.
   */
  app.use('/api', csrfMiddleware(SESSION_COOKIE))

  app.use('/api/auth', apiLimiter, createAuthRouter(db))
  // Not behind authMiddleware as a whole: the reset and invite routes must be
  // reachable by someone who cannot sign in. The router applies it internally,
  // above the routes that need a viewer.
  // The recovery limiter goes on the paths that send mail or spend a credential,
  // ahead of the general one. The verification resend is one of them: it mails
  // whatever address the account carries, and `apiLimiter` counts only failures.
  // The rest of `/me` and the owner routes stay on `apiLimiter` alone — a
  // signed-in owner editing accounts is not the abuse case.
  for (const path of ['/api/users/forgot', '/api/users/reset', '/api/users/recover', '/api/users/me/verify-email']) {
    app.use(path, recoveryLimiter)
  }
  app.use('/api/users/accept', acceptLimiter)
  app.use('/api/users', apiLimiter, createUsersRouter(db))

  // ── Resume API (auth-gated) ──────────────────────────────────────────────
  // A save marks the instance busy, so an automatic update waits for a quiet
  // spell instead of restarting under somebody's typing (webhostUpdate.ts).
  app.use('/api/resumes', (req, _res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') noteWriteActivity()
    next()
  })
  app.use('/api/resumes', apiLimiter, authMiddleware, express.json({ limit: RESUME_BODY_LIMIT_BYTES }), createResumeRouter(db))

  // ── Instance registry (auth-gated) — cross-resume canonical registries ─────
  app.use('/api/registry', apiLimiter, authMiddleware, createRegistryRouter(db))

  // ── Translation proxy (auth-gated) — drafts via self-hosted LibreTranslate ─
  // Both limiters: apiLimiter brakes failure-floods (401s), translateLimiter
  // caps successful (billable) calls too.
  app.use('/api/translate', apiLimiter, translateLimiter, authMiddleware, createTranslateRouter())

  // ── Summarize feature (auth-gated) — one-line short descriptions via the LLM ─
  // Same limiter shape as translate: these calls hit a billable/heavy backend.
  app.use('/api/summarize', apiLimiter, translateLimiter, authMiddleware, createSummarizeRouter())

  // ── The LLM itself (auth-gated) — backend status, model list, and the
  // completions behind every "Run with my AI" button. Same limiter shape: it
  // hits the same billable/heavy model.
  app.use('/api/llm', apiLimiter, translateLimiter, authMiddleware, createLlmRouter())

  // ── Store backup / sync (auth-gated) — desktop build's Drive-folder sync ───
  app.use('/api/backup', apiLimiter, authMiddleware, createBackupRouter(db))

  // ── In-app settings (auth-gated) — desktop build only; env-managed on VPS ──
  /*
   * The three settings endpoints that reach a paid provider carry the
   * success-inclusive limiter, for the same reason /forgot does: `apiLimiter`
   * skips 2xx, and a successful call to somebody else's model is exactly the
   * request that needs a ceiling.
   */
  for (const path of ['/api/settings/llm/test', '/api/settings/llm/models', '/api/settings/translate/test']) {
    app.use(path, translateLimiter)
  }
  app.use('/api/settings', apiLimiter, authMiddleware, createSettingsRouter(db))

  // ── Updates (auth-gated): installed by the desktop and the web-host package ─
  app.use('/api/update', apiLimiter, authMiddleware, createUpdateRouter())

  // ── Diagnostics (auth-gated, owner only): Settings → Version → Copy diagnostics
  app.use('/api/diagnostics', apiLimiter, authMiddleware, createDiagnosticsRouter(db))

  // ── External agents (MCP) ─────────────────────────────────────────────────
  // The person's side — tokens, inbox, decisions — is ordinary session-auth API.
  app.use('/api/agents', apiLimiter, authMiddleware, createAgentsRouter(db))
  // The agent's side authenticates ONLY an agent token (see mcp/protocol.ts),
  // so it sits outside /api: no session middleware, no CSRF cookie semantics.
  // apiLimiter still brakes a flood of bad tokens (it counts failures).
  app.use('/mcp', apiLimiter, createMcpRouter(db))
  // OAuth 2.1 for MCP clients that connect by URL (hosted connectors).
  //
  // Registration is public and SUCCEEDS, so apiLimiter (failures only) never
  // brakes it, and a flood could fill the client table and refuse every real
  // connection until the idle ones age out. A client registers once per
  // connection, so a success-counting ceiling per address costs nobody.
  const { max: registerMax, windowMs: registerWindowMs } = runtimeConfig.rateLimit('oauthRegister')
  app.post('/oauth/register', rateLimit({
    windowMs: registerWindowMs,
    limit: registerMax,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => { res.status(429).json({ error: 'temporarily_unavailable', error_description: 'too many registrations; try again later' }) },
  }))
  app.use(createOAuthRouter(db, apiLimiter))

  // ── JSON error handler for the API and the agent endpoints ─────────────────
  // Express's default handler renders an HTML error page, with a stack trace and
  // its file paths outside NODE_ENV=production (the desktop build); that breaks
  // JSON clients (and a corrupt stored row surfacing as an HTML 500 is a poor
  // failure mode). Honour a status the error already carries (body-parser sets
  // 400 on malformed JSON); everything else is a real server fault → 500. Never
  // echo the underlying message (it could carry a path).
  app.use(['/api', '/mcp', '/oauth', '/.well-known'], (err: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const carried = (err as { status?: unknown; statusCode?: unknown })
    const status = typeof carried?.status === 'number' ? carried.status
      : typeof carried?.statusCode === 'number' ? carried.statusCode
      : 500
    if (status >= 500) {
      console.error('[api] unhandled error:', err)
      recordProblem('server', err instanceof Error ? err.message : String(err))
    }
    if (res.headersSent) return
    // Its own message: "Invalid request" sent the user looking for a fault in
    // a document whose only problem is its size.
    if (status === 413) {
      const resume = req.originalUrl.startsWith('/api/resumes')
      res.status(413).json({
        error: resume
          ? `Too large to save: the limit is ${Math.round(RESUME_BODY_LIMIT_BYTES / 1_000_000)} MB, mostly taken by embedded images`
          : 'Request too large',
      })
      return
    }
    res.status(status).json({ error: status < 500 ? 'Invalid request' : 'Internal server error' })
  })

  // ── Serve the built frontend ──────────────────────────────────────────────
  // VPS prod sets NODE_ENV=production and ships dist/ next to the server; the
  // desktop launcher instead points RESUME_CLIENT_DIR at the bundled dist/.
  // Serve static whenever we have a client dir to serve.
  const clientDir = runtimeConfig.clientDir() || (isProd ? path.join(__dirname, '..', 'dist') : null)
  if (clientDir) {
    app.use(express.static(clientDir))
    // SPA fallback — all non-API routes serve index.html.
    //
    // `{ root }` + a bare filename, NOT an absolute path. `send` defaults to
    // `dotfiles: 'ignore'` and applies it to the WHOLE path it is handed, so
    // `res.sendFile('/…/.something/dist/index.html')` 404s because of a dot
    // segment in the INSTALL path — which has nothing to do with the request.
    // With `root`, only the relative part is dot-checked, so where the app
    // happens to be installed stops mattering.
    //
    // Not hypothetical: served from a directory under `.claude/worktrees/…`,
    // every hard load of a deep route (a bookmark, a reload of
    // `/r/:id/:section`, a nav link opened in a new tab) 404'd while `/` was
    // fine, because `/` is answered by express.static above and never reaches
    // here. Any install path with a dot segment does the same.
    app.get(/^(?!\/api).*/, (_req, res) => {
      res.sendFile('index.html', { root: clientDir })
    })
  }

  return app
}
