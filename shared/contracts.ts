/**
 * The shapes the HTTP API sends, declared once for both ends. The server
 * builds them (`server/persistence/db.ts`) and the browser reads them (`src/lib/sync/api.ts`);
 * two declarations had already drifted — the client's `ResumeMeta` lacked
 * `agents` and had `owner_id`/`visibility` optional while the server always
 * sends them.
 */

import type { Patch } from './agentPatches'

/** Who else may read a resume. See `server/auth/access.ts`. */
export type Visibility = 'private' | 'instance'

/** An account's role on this instance. */
export type Role = 'owner' | 'member'

/** Who produced a snapshot: a person's save, or an agent's applied change. */
export type SnapshotSource = 'human' | 'agent'

export interface ResumeMeta {
  id: string
  name: string
  primary_locale: string
  secondary_locale: string | null
  saved_at: string
  created_at: string
  /** Optimistic-concurrency token. Starts at 1, bumps by 1 on every save. */
  version: number
  /** Who last saved (save attribution). Null = anonymous token / never saved. */
  saved_by: string | null
  /**
   * The account that created it. Null for a service credential, the desktop
   * build, and rows that predate accounts — all of which read as owner-only
   * (`server/auth/access.ts`).
   */
  owner_id: string | null
  /** Who else may read it. See `server/auth/access.ts`. */
  visibility: Visibility
  /**
   * Whether external AI agents (MCP) may touch this resume at all. Set by its
   * owner; an agent can neither see nor change it. A blocked resume answers an
   * agent exactly as a nonexistent one does.
   */
  agents: 'allowed' | 'blocked'
  /**
   * The person's email as the CV's header states it (`data.resume.email`),
   * surfaced into the LIST so the client can derive each resume's readable
   * URL (`lib/core/resumeSlug.ts`) and check it for collisions without fetching
   * every full document. Read via json_extract, never stored twice — a copy
   * would drift the first time the header was edited. Null when the header
   * has none. No new read surface: anyone who can see the row can read the
   * document it is extracted from.
   */
  email: string | null
}

export interface SnapshotMeta {
  id: number
  saved_at: string
  size: number
  /** Who made this save (save attribution). */
  saved_by: string | null
  /** 'agent' for a save an external agent made; pruned under its own cap. */
  source: SnapshotSource
  /**
   * Present (true) on a state something replaced wholesale — a sync merge, the
   * other side of a conflict, a History restore. Kept under a cap of its own.
   */
  kept?: true
}

/**
 * A resume's editor sort modes (section key → sort mode), with when they last
 * changed. Display preference, not content: kept beside the document rather
 * than in it, so changing one bumps neither `version` nor `saved_at` and can
 * never cause a save conflict. `at` is what lets the sync folder carry a sort
 * change on its own, newest-wins, independently of the content.
 */
export interface SectionSortRecord {
  modes: Record<string, string>
  at: string
}

/** A resume's language pair, as PUT /api/resumes/:id/locales takes it. */
export interface LocaleUpdate {
  primary_locale: string
  secondary_locale: string | null
}

export interface RestoreSummary {
  inserted: number
  updated: number
  skipped: number
  deleted: number
  /** Shared-registry entries added/updated by the same merge. */
  registry?: { added: number; updated: number }
}

/** `llm` reuses the app's configured AI model — see server/ai/translate.ts. */
export type TranslateProvider = 'off' | 'libretranslate' | 'deepl' | 'google' | 'azure' | 'llm'

export type LlmProvider =
  | 'off' | 'ollama' | 'openai' | 'compat' | 'anthropic' | 'gemini' | 'mistral'

export type MailTransport = 'off' | 'sendmail' | 'smtp'

export type SmtpSecurity = 'none' | 'starttls' | 'tls'

/**
 * Editable settings as GET /api/settings returns them — API keys and the SMTP
 * password are never echoed back, only whether each one is set.
 */
export interface SettingsView {
  user_username: string
  user_display_name: string
  user_email: string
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
  mcp_enabled: boolean
  mail_transport: MailTransport
  mail_from: string
  sendmail_path: string
  smtp_host: string
  smtp_port: number
  smtp_security: SmtpSecurity
  smtp_user: string
  smtp_pass_set: boolean
  app_base_url: string
}

/** One subdirectory in the folder-picker listing. */
export interface FolderEntry { name: string; path: string }

/** POST /api/settings/folders response — a folder + its immediate subfolders. */
export interface FolderListing {
  /** The resolved absolute path being listed. */
  path: string
  /** The parent directory, or null at a filesystem/drive root. */
  parent: string | null
  /** The user's home directory (a "Home" shortcut for the UI). */
  home: string
  /** The platform path separator, so the UI can render paths natively. */
  sep: string
  /** Immediate subdirectories, sorted case-insensitively. */
  entries: FolderEntry[]
}

/** Agent changesets as the inbox reads them — see `server/agents/agentStore.ts`. */
export type EntryState = 'pending' | 'applied' | 'rejected' | 'stale' | 'reverted'
export type ChangesetStatus = 'pending' | 'applied' | 'partial' | 'rejected' | 'reverted' | 'withdrawn'

export interface ChangesetEntry {
  op: string
  label: string
  why: string
  cls: 'add' | 'replace'
  patches: Patch[]
  state: EntryState
}

/** One agent call's worth of resolved ops: an inbox item, or the record of an applied change. */
export interface Changeset {
  id: string
  resume_id: string
  token_id: string
  token_name: string
  summary: string
  status: ChangesetStatus
  entries: ChangesetEntry[]
  created_at: string
  resolved_at: string | null
  resolved_by: string | null
  /** Applied additions only: null until a person has looked at them. */
  reviewed_at: string | null
}

// ─── Accounts, settings, sync and updates ─────────────────────────────────────

/** How the server decides who may in (`server/auth/auth.ts → authMode`). */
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

/** Sync-folder status. The folder holds one file per resume. */
export type BackupStatus =
  | { configured: false }
  | {
      configured: true
      /** The configured sync folder (e.g. a Google Drive path); '' for a member, who is not told where it is. */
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

/** GET /api/settings response. `managed` is false on env-driven (VPS) builds. */
export interface SettingsStatus {
  managed: boolean
  /**
   * The keys this caller may write: null where the app owns every setting (the desktop build),
   * the owner-editable subset for a hosted owner, empty for anyone else.
   */
  editable_keys: readonly string[] | null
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

/** GET /api/settings/desktop-integration (`server/desktop/integration.ts`). */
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
