import type { ResumeStore } from '../../../../shared/types'
import type { ResumeMeta, SnapshotMeta, LocaleUpdate, RestoreSummary, Visibility, Role } from '../../../../shared/contracts'
export type { ResumeMeta, SnapshotMeta, LocaleUpdate, RestoreSummary, Visibility, Role }

// ─── Shared types ─────────────────────────────────────────────────────────────

/** How the server decides who may in. Mirrors `server/auth/auth.ts → AuthMode`. */
/** `setup`: no accounts yet and none of the API answers until the owner is created. */
export type AuthMode = 'open' | 'token' | 'accounts' | 'setup'

/** GET /api/auth/status — everything the sign-in screen may know before signing in. */
export interface AuthStatus {
  mode: AuthMode
  auth_required: boolean
  /** A first account can be created with the one-time code from the server log. */
  bootstrap_available: boolean
  /**
   * Whether this server can send a reset email. Absent on a server that does
   * not report it, which reads as "no" — so "Forgot password?" stays hidden
   * rather than offering a link that will never arrive.
   */
  mail_configured?: boolean
}

/** GET /api/auth/me — the identity the client could not previously ask for. */
export interface MeInfo {
  user_id: string | null
  name: string | null
  role: Role
  /** A shared service credential: authenticates, but is nobody. No profile. */
  service: boolean
  mode: AuthMode
}

/** GET /api/users/me — the signed-in person's own account. */
export interface AccountProfile {
  id: string
  username: string
  display_name: string
  email: string | null
  /** Only a verified address can receive a password reset. */
  email_verified: boolean
  role: Role
  recovery_codes_left: number
  mail_configured: boolean
}

/** One row of the owner's user list (GET /api/users). */
export interface TeamUser {
  id: string
  username: string
  display_name: string
  email: string | null
  email_verified_at: string | null
  role: Role
  created_at: string
  last_login_at: string | null
  disabled_at: string | null
}

/** The account a bootstrap/invite redemption created. */
export interface AccountSummary {
  id: string
  username: string
  display_name: string
  role: Role
}

/** POST /api/auth/bootstrap — the one-time first-run result. */
export interface BootstrapResult {
  user: AccountSummary
  /** Existing resumes that had no owner and now belong to this account. */
  claimed_resumes: number
  /** Shown ONCE. There is no second chance to read these. */
  recovery_codes: string[]
  /** Legacy named tokens turned into accounts; each needs a reset link. */
  converted_tokens: string[]
}

/** POST /api/users/accept — the invitee's new account, already signed in. */
export interface AcceptResult {
  user: AccountSummary
  recovery_codes: string[]
}

/** GET /api/users/invite/:token — what an invitation is for, unspent. */
export interface InviteInfo {
  role: Role
  email: string | null
}

/** Fields a profile edit may change. `email: ''` clears the address. */
export interface ProfileUpdate {
  display_name?: string
  username?: string
  email?: string
  /** Required by the server for a username or email change. */
  current_password?: string
}

/**
 * May this viewer change this resume?
 *
 * The client's copy of `server/auth/access.ts → canWrite`, and it must stay a copy
 * of that rule rather than an approximation: the server answers a refused write
 * with 404 (so a member cannot enumerate ids), which the persistence layer
 * would otherwise show as "this resume was deleted" on somebody else's CV.
 *
 * Unknown either way (`meta.owner_id` absent, or no identity) reads as
 * writable, which is what every pre-accounts server and the desktop build are.
 */
export function canWriteResume(meta: Pick<ResumeMeta, 'owner_id'>, me: MeInfo | null): boolean {
  if (!me || me.role === 'owner') return true
  if (meta.owner_id === undefined) return true
  return meta.owner_id !== null && meta.owner_id === me.user_id
}

export interface CreateResumeInput {
  name: string
  data?: ResumeStore
  primary_locale?: string
  secondary_locale?: string | null
}

/** Sync-folder status. The folder holds one file per resume. */
export type BackupStatus =
  | { configured: false }
  | {
      configured: true
      /** The configured sync folder (e.g. a Google Drive path). */
      dir: string
      /**
       * Whether anything is polling to push edits out and watching to pull
       * other machines' in. Only the desktop launcher runs those; everywhere
       * else the manual routes work and nothing else does, so a UI that assumes
       * a background service promises one that isn't there.
       *
       * Absent (a server that predates the flag) reads as false — the honest
       * direction, since the copy it selects claims nothing.
       */
      continuous: boolean
      /** Whether the folder holds any resume files yet. */
      exists: boolean
      /** ISO timestamp of the folder's most recent write, or null if empty. */
      lastBackupAt: string | null
      /** True when every resume this machine holds is current in the folder. */
      upToDate: boolean
      /** Resumes currently in this machine's DB. */
      resumeCount: number
      /** Resumes across the folder's files, or null when the folder is empty. */
      backupResumeCount: number | null
      /** Resume files found in the folder. */
      fileCount: number
      /**
       * Name of the pre-split combined backup file, when the folder still has
       * one. It is retired automatically on the next write.
       */
      legacyFile: string | null
      /** Files that couldn't be read (mid-sync writes) — informational. */
      unreadable: string[]
    }

/** `llm` reuses the app's configured AI model — see server/ai/translate.ts. */
export type TranslateProvider = 'off' | 'libretranslate' | 'deepl' | 'google' | 'azure' | 'llm'

/**
 * Whether an LLM is configured, where it runs, and what it's rated for.
 * `local` is what the UI's privacy line is built on and `highEnd` is what the
 * advanced assists are gated on, so both are only ever true when the server
 * said so.
 */
export interface AssistStatus {
  configured: boolean
  provider: string
  model: string
  local: boolean
  /** The operator declared this model strong enough for the advanced assists. */
  highEnd: boolean
}

export const ASSIST_OFF: AssistStatus = { configured: false, provider: '', model: '', local: false, highEnd: false }
export type LlmProvider =
  | 'off' | 'ollama' | 'openai' | 'compat' | 'anthropic' | 'gemini' | 'mistral'

/** Editable settings as returned to the client (API keys masked to booleans). */
export interface SettingsView {
  translate_provider: TranslateProvider
  libretranslate_url: string
  libretranslate_api_key_set: boolean
  translate_docker: boolean
  deepl_api_key_set: boolean
  google_api_key_set: boolean
  azure_api_key_set: boolean
  azure_region: string
  /** App locale codes installed in the Docker LibreTranslate (LT_LOAD_ONLY). */
  translate_languages: string[]
  /** Name this machine reaches the app at instead of 127.0.0.1 (empty = the IP). */
  local_hostname: string
  /** Preferred port; 0 = the automatic 80-then-1923 ladder. */
  local_port: number
  backup_dir: string
  backup_interval_ms: number
  llm_provider: LlmProvider
  llm_ollama_url: string
  llm_docker: boolean
  llm_openai_api_key_set: boolean
  llm_compat_url: string
  llm_compat_api_key_set: boolean
  llm_anthropic_api_key_set: boolean
  llm_gemini_api_key_set: boolean
  llm_mistral_api_key_set: boolean
  llm_model: string
  llm_high_end: boolean
}

/** One subdirectory in the folder-picker listing. */
export interface FolderEntry { name: string; path: string }

/** POST /api/settings/folders response — a folder + its immediate subfolders. */
export interface FolderListing {
  path: string
  parent: string | null
  home: string
  sep: string
  entries: FolderEntry[]
}

/** GET /api/settings response. `managed` is false on env-driven (VPS) builds. */
export interface SettingsStatus {
  managed: boolean
  settings: SettingsView
  translate: { configured: boolean }
  llm: { configured: boolean }
}

/** Partial settings update (only sent keys change; api keys omitted = unchanged). */
export interface SettingsUpdate {
  translate_provider?: TranslateProvider
  libretranslate_url?: string
  libretranslate_api_key?: string
  translate_docker?: boolean
  deepl_api_key?: string
  google_api_key?: string
  azure_api_key?: string
  azure_region?: string
  translate_languages?: string[]
  local_hostname?: string
  local_port?: number
  backup_dir?: string
  backup_interval_ms?: number
  llm_provider?: LlmProvider
  llm_ollama_url?: string
  llm_docker?: boolean
  llm_openai_api_key?: string
  llm_compat_url?: string
  llm_compat_api_key?: string
  llm_anthropic_api_key?: string
  llm_gemini_api_key?: string
  llm_mistral_api_key?: string
  llm_model?: string
  llm_high_end?: boolean
}

export interface TranslateTestResult { reachable: boolean; languages?: number; message: string }
export interface DockerActionResult { ok?: boolean; available: boolean; reachable?: boolean; message: string }

/** What the server knows about one candidate local name for this machine. */
export interface HostnameStatus {
  hostname: string
  /** Path of the system hosts file, shown so the user can edit it themselves. */
  file: string
  /** Resolves with no setup at all (any `.localhost` name). */
  automatic: boolean
  installed: boolean
  /** The entry sits in this app's own block, so we can offer to remove it. */
  managed: boolean
  writable: boolean
  manualCommand: string
  note: string | null
}

export interface HostnameActionResult { ok: boolean; message: string; status: HostnameStatus }

export type UpdateState =
  | 'idle' | 'checking' | 'available' | 'uptodate' | 'downloading' | 'staged' | 'applying' | 'error'

/** Mirrors server/desktop/integration.ts → IntegrationStatus. */
export interface DesktopIntegration {
  supported: boolean
  platform: string
  menuEntry: boolean
  launchAtLogin: boolean
  menuPath: string | null
  loginPath: string | null
}

export interface UpdateStatus {
  supported: boolean
  state: UpdateState
  currentVersion: string
  /** The version as a HUMAN reads it, formatted by the server and rendered
   *  verbatim: `v0.10.2` for a released build, `Dev-<commit>` for anything
   *  else. Display sites must not re-prefix it — only a release build has a
   *  version number to put a `v` in front of. `currentVersion` stays the bare
   *  semver the updater compares. */
  versionLabel: string
  latestVersion: string | null
  updateAvailable: boolean
  /** True only when a per-platform build exists to install in place. An update
   *  can be available but not downloadable (no matching asset) — then the UI
   *  links to the release page instead of offering Install. */
  downloadable: boolean
  /** The version Install puts in place: `latestVersion`, or an older release
   *  that has a build here when the latest does not have one yet. */
  installVersion: string | null
  /** Download progress 0..1 while state === 'downloading'. */
  progress: number
  lastCheckedAt: string | null
  notes: string
  htmlUrl: string | null
  error: string | null
  /** Why a build that could update itself cannot here; null when it can or never could. */
  unavailableReason?: string | null
  /** The "install new versions automatically" choice, where offered (web-host package). */
  autoInstall?: { enabled: boolean } | null
  /** The version "go back" restores, where offered; null otherwise. */
  rollbackVersion?: string | null
  /** Installing will ask Windows for administrator rights (a protected install folder). */
  needsElevation?: boolean
}

/**
 * The version comparison alone, with nothing staged or downloaded. Available on
 * every build, which is the point: installing is desktop-only, so on a hosted
 * instance this is the only way to learn a release exists.
 */
export interface UpdateCheck {
  current: string
  latest: string
  update_available: boolean
  /** Release notes, already truncated by the server. */
  notes: string
  /** Whether this build can apply it itself. False on every hosted instance. */
  installable: boolean
}
