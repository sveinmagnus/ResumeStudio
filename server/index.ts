import { loadDotEnv } from './platform/env.js'
import { createApp } from './app.js'
import { getAccounts, getDefaultDb, isCorruptDbError, describeCorruptDb } from './persistence/db.js'
import { resolvePaths } from './platform/config.js'
import { authMode, isTokenConfigured } from './auth/auth.js'
import { issueBootstrapCode, bootstrapBanner, declaredBootstrapCode } from './auth/bootstrap.js'
import { applyServerSettings } from './platform/settings.js'
import { mayLoseSecureFlag } from './auth/cookies.js'
import { runtimeConfig } from './platform/runtimeConfig.js'

/**
 * Runs before `PORT` below and before `createApp()` is CALLED — not before the
 * imports, which ESM evaluates first whatever order the statements are written
 * in. That is enough only because server modules read env lazily rather than at
 * import time (CLAUDE.md §10), which is the invariant this line depends on: put
 * an import-time `process.env` read in one of them and it would see the
 * environment as it was before `.env` was applied.
 */
const dotenv = loadDotEnv()

// After `.env`, before anything reads the result: what an owner saved in the
// app wins over the environment for the keys they are allowed to change. Only
// the desktop launcher used to do this, so a hosted owner could configure mail,
// watch it work, and find it gone after the next restart.
applyServerSettings()

const PORT    = runtimeConfig.port()
const IS_PROD = runtimeConfig.isProduction()

/**
 * Open the database before serving anything.
 *
 * Without this the server starts, answers the health check, and then throws
 * from `node:sqlite` on the first request that touches storage — so a damaged
 * file presents as intermittent 500s rather than as the one thing it is. The
 * desktop launcher has explained this properly for a while; there is no reason
 * a server operator should get less.
 */
try {
  getDefaultDb()
} catch (err) {
  if (!isCorruptDbError(err)) throw err
  for (const line of describeCorruptDb(resolvePaths().dbPath, err)) console.error(line)
  process.exit(1)
}

const app = createApp()

/**
 * Where to listen. An OPEN instance (no accounts, no token, not required to set
 * up) treats every caller as its owner, so it listens on loopback only: the
 * person running `npm run dev` on a café network is not offering their CVs to
 * the room. Anything that authenticates listens on every interface, as before.
 * `RESUME_HOST` overrides both — set it to `0.0.0.0` for an open instance
 * deliberately reachable from elsewhere (a container behind its own gate).
 */
const HOST = runtimeConfig.listenHost()
  || (authMode(getAccounts()) === 'open' ? '127.0.0.1' : undefined)

const onListening = (): void => {
  const mode = IS_PROD ? 'production' : 'development (API only)'
  const url = `http://localhost:${PORT}`
  if (HOST === '127.0.0.1') console.log('[listen] open mode: listening on 127.0.0.1 only (set RESUME_HOST to change)')
  console.log(`Resume Studio server [${mode}] → ${url}`)

  /*
   * The `Secure` flag follows the connection now (server/auth/cookies.ts), which
   * fixes sign-in over plain http but introduces one way to be quietly worse
   * off: TLS terminated upstream, with `trust proxy` unset, means the app sees
   * http and omits the flag. Previously that combination produced a login loop
   * — broken, but visible. This makes the downgrade visible instead.
   */
  if (mayLoseSecureFlag()) {
    console.warn([
      '',
      '[cookies] RESUME_TRUST_PROXY is not set.',
      '  If TLS terminates at a reverse proxy in front of this server, set it',
      '  (e.g. RESUME_TRUST_PROXY=1) - otherwise session cookies will NOT be',
      '  marked Secure, because the app cannot tell the connection was HTTPS.',
      '',
    ].join('\n'))
  }

  if (dotenv.file) {
    const skipped = dotenv.skipped.length
      ? `, ${dotenv.skipped.length} already set in the environment`
      : ''
    console.log(`[env] .env: ${dotenv.applied.length} variable(s) applied${skipped}`)
  }

  /**
   * An instance with no accounts needs a way to create the first one, and the
   * code is printed here because stdout and the log are the two places an
   * operator can reach without already being inside the app.
   *
   * Skipped once any account exists, and skipped on a token-only instance that
   * has not chosen to migrate — printing a setup code at every boot of a
   * working server is noise that trains people to ignore it.
   */
  try {
    const accounts = getAccounts()
    if (!accounts.hasAnyUser()) {
      const wantsAccounts = !isTokenConfigured() || runtimeConfig.setupRequested()
      if (wantsAccounts) {
        if (runtimeConfig.bootstrapCodeSupplied() && !declaredBootstrapCode()) {
          console.warn('[bootstrap] RESUME_BOOTSTRAP_CODE is ignored: it needs at least 20 letters or digits of your own, not a placeholder.')
        }
        const code = issueBootstrapCode()
        // A code the operator chose is theirs already; echoing it into a log
        // that more people can read than the panel it was typed into helps nobody.
        console.log(declaredBootstrapCode()
          ? '\n  No accounts yet. Create the owner account with the code set in RESUME_BOOTSTRAP_CODE,'
            + '\n  then remove that variable.\n'
          : bootstrapBanner(code, url))
      } else {
        console.log(
          '\n  This instance authenticates with RESUME_API_TOKEN and has no user accounts.'
          + '\n  Start with RESUME_SETUP=1 to create the first account and migrate.\n',
        )
      }
    }
  } catch (err) {
    // A server that cannot read its own accounts table still serves; the first
    // request touching the database will report the real problem.
    console.warn('[bootstrap] could not check for existing accounts:', err)
  }
}

if (HOST) app.listen(PORT, HOST, onListening)
else app.listen(PORT, onListening)
