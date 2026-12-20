/**
 * Every environment variable the server READS, typed, in one place.
 *
 * Each getter reads `process.env` at call time, never at import. That is
 * load-bearing: on the desktop, Settings projects saved values onto the
 * environment (`settings.ts → applyToEnv`) and the next request must see them
 * without a restart, and tests vary configuration with `vi.stubEnv`.
 *
 * Writers stay where they are — the env-file loader (`env.ts`), the settings
 * projection, the web-host defaults and the desktop launcher set variables for
 * the process. Modules that take an injectable `env = process.env` argument
 * (llm, translate, mail, bootstrap, config) already read through a parameter.
 * Anything else reads here; ESLint refuses a `process.env.X` read elsewhere in
 * server/.
 *
 * A string getter answers '' for unset: every caller treats unset and empty the
 * same, and one representation keeps that true.
 */

const text = (key: string): string => process.env[key]?.trim() ?? ''

/** A positive number from the environment, or the default when unset or not a number. */
const count = (key: string, fallback: number): number => Number(process.env[key]) || fallback

export interface RateLimit {
  max: number
  windowMs: number
}

const MINUTE = 60 * 1000

export const runtimeConfig = {
  isProduction: (): boolean => process.env.NODE_ENV === 'production',

  /** The API port for the dev/VPS entry. `PORT` is honoured there only (see CLAUDE.md §11). */
  port: (): number => parseInt(process.env.PORT ?? '3001', 10),

  // ── Network ──────────────────────────────────────────────────────────────
  /** A hop count, "true", or an Express preset; '' = trust no forwarding headers. */
  trustProxy: (): string => text('RESUME_TRUST_PROXY'),
  /** The configured `.localhost`/`.local` name, lower-cased; '' = loopback only. */
  localHostname: (): string => text('RESUME_LOCAL_HOSTNAME').toLowerCase(),
  /** The public base URL, without a trailing slash; '' = derive it from the request. */
  appBaseUrl: (): string => text('RESUME_APP_BASE_URL').replace(/\/+$/, ''),
  /** The built client to serve; '' = the default beside the server (production) or none (dev). */
  clientDir: (): string => text('RESUME_CLIENT_DIR'),

  rateLimit: (kind: 'api' | 'translate' | 'recovery' | 'oauthRegister'): RateLimit => {
    switch (kind) {
      case 'api':
        return { max: count('RESUME_RATE_LIMIT_MAX', 50), windowMs: count('RESUME_RATE_LIMIT_WINDOW_MS', 15 * MINUTE) }
      case 'translate':
        return { max: count('RESUME_TRANSLATE_RATE_LIMIT_MAX', 60), windowMs: count('RESUME_TRANSLATE_RATE_LIMIT_WINDOW_MS', MINUTE) }
      case 'recovery':
        return { max: count('RESUME_RECOVERY_RATE_LIMIT_MAX', 5), windowMs: count('RESUME_RECOVERY_RATE_LIMIT_WINDOW_MS', 15 * MINUTE) }
      case 'oauthRegister':
        return { max: count('RESUME_OAUTH_REGISTER_RATE_LIMIT_MAX', 20), windowMs: count('RESUME_OAUTH_REGISTER_RATE_LIMIT_WINDOW_MS', 60 * MINUTE) }
    }
  },

  // ── Identity and access ──────────────────────────────────────────────────
  /**
   * Refuse every request until the owner exists. `1`/`0` decide; unset means
   * yes for a production server and no everywhere else. The desktop build is
   * never asked to — one person on loopback gains nothing from a lock with no
   * key yet — and dev keeps its open loop.
   */
  requireAccounts: (): boolean => {
    const v = text('RESUME_REQUIRE_ACCOUNTS')
    if (v === '1') return true
    if (v === '0') return false
    return process.env.NODE_ENV === 'production' && !process.env.RESUME_DESKTOP?.trim()
  },
  /** The interface the dev/VPS entry listens on; '' = decided from the auth mode. */
  listenHost: (): string => text('RESUME_HOST'),
  /**
   * Days a session may go unused before it ends; 0 = never. Thirty by default:
   * long enough that nobody who opens the app monthly is signed out, short
   * enough that a session id lifted from an old profile backup is dead.
   */
  sessionIdleDays: (): number => {
    const raw = text('RESUME_SESSION_IDLE_DAYS')
    const n = raw === '' ? NaN : Number(raw)
    return Number.isFinite(n) && n >= 0 ? n : 30
  },
  /** The service credential; '' = none. */
  apiToken: (): string => text('RESUME_API_TOKEN'),
  /** The retired `name:token,…` list, read only to convert it into accounts. */
  legacyApiTokens: (): string => text('RESUME_API_TOKENS'),
  /** `RESUME_SETUP=1` asks for the accounts bootstrap even with a token set. */
  setupRequested: (): boolean => process.env.RESUME_SETUP === '1',
  /** Whether the operator supplied a bootstrap code at all (valid or not). */
  bootstrapCodeSupplied: (): boolean => !!process.env.RESUME_BOOTSTRAP_CODE,
  /** The desktop's local identity (Settings → username, display name, email). */
  localIdentity: () => ({
    username: (process.env.RESUME_USER_USERNAME ?? '').trim(),
    displayName: (process.env.RESUME_USER_DISPLAY_NAME ?? '').trim(),
    email: (process.env.RESUME_USER_EMAIL ?? '').trim(),
  }),
  mcpEnabled: (): boolean => {
    const v = text('RESUME_MCP_ENABLED').toLowerCase()
    return v === '1' || v === 'true'
  },

  // ── Storage and sync ─────────────────────────────────────────────────────
  /** The database file; '' = the repo's data/ folder. */
  dbPath: (): string => text('RESUME_DB_PATH'),
  /** SQLite journal mode, upper-cased; '' = WAL. Validated by the caller. */
  dbJournal: (): string => text('RESUME_DB_JOURNAL').toUpperCase(),
  /** The sync folder; '' = sync off. */
  backupDir: (): string => text('RESUME_BACKUP_DIR'),
  /** The docker-compose file the app drives LibreTranslate/Ollama with; '' = the bundled one. */
  composeFile: (): string => text('RESUME_COMPOSE_FILE'),

  // ── Build and updates ────────────────────────────────────────────────────
  /** A version baked in by the build; '' = read package.json. */
  appVersion: (): string => text('RESUME_APP_VERSION'),
  buildCommit: (): string => text('RESUME_BUILD_COMMIT'),
  /** Declared by the release workflow, never inferred (CLAUDE.md §14). */
  isReleaseChannel: (): boolean => text('RESUME_BUILD_CHANNEL').toLowerCase() === 'release',
  updateRepo: (): string => text('RESUME_UPDATE_REPO') || 'sveinmagnus/resumestudio',
  /** Replacement trusted release keys (a fork); '' = the built-in ones. */
  updatePublicKey: (): string => text('RESUME_UPDATE_PUBLIC_KEY'),
  noUpdate: (): boolean => !!text('RESUME_NO_UPDATE'),
  /** Set by the web-host loader: the package root and the version it started. */
  webhostRoot: (): string => text('RESUME_WEBHOST_ROOT'),
  webhostVersion: (): string => text('RESUME_WEBHOST_VERSION'),

  // ── Operating system ─────────────────────────────────────────────────────
  windowsRoot: (): string => text('SystemRoot') || 'C:\\Windows',
}
