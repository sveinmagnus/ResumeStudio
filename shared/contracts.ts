/**
 * The shapes the HTTP API sends, declared once for both ends. The server
 * builds them (`server/persistence/db.ts`) and the browser reads them (`src/lib/sync/api.ts`);
 * two declarations had already drifted — the client's `ResumeMeta` lacked
 * `agents` and had `owner_id`/`visibility` optional while the server always
 * sends them.
 */

import type { Patch } from './agentPatches'
import type { RegistryEntry, ResumeStore } from './types'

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

// ─── Resumes, snapshots and the shared registry ───────────────────────────────

/*
 * `Data` is the resume document. The server holds it as opaque JSON (it checks
 * the shape, `shared/documentShape.ts`, but never types it), so its routes
 * check the envelope with `Record<string, unknown>`; the browser reads a
 * `ResumeStore`.
 */

/** GET /api/resumes. */
export interface ResumeListResponse { resumes: ResumeMeta[] }

/** POST /api/resumes (201). */
export interface ResumeCreated { resume: ResumeMeta }

/** GET /api/resumes/:id. `section_sort` is null until a sort was ever saved. */
export interface ResumeDocument<Data = ResumeStore> {
  data: Data
  meta: ResumeMeta
  section_sort: SectionSortRecord | null
}

/** GET /api/resumes/:id/version — the cheap poll an open editor makes. */
export interface ResumeVersionResponse { version: number }

/** PUT /api/resumes/:id. */
export interface ResumeSaveResult { saved_at: string; version: number }

/** PUT /api/resumes/:id on 409: the live server state to merge against. */
export interface ResumeSaveConflict<Data = ResumeStore> {
  current: { data: Data; meta: ResumeMeta }
}

/** PUT /api/resumes/:id/sort — the whole stored record after the change. */
export interface SectionSortResponse { section_sort: SectionSortRecord }

/** GET /api/resumes/:id/snapshots. */
export interface SnapshotListResponse { snapshots: SnapshotMeta[] }

/** GET /api/resumes/:id/snapshots/:sid. Snapshots are stored as written, never migrated. */
export interface SnapshotDocument<Data = ResumeStore> { data: Data }

/** Per-resume payload weight, so storage limits are decided on measurements. */
export interface ResumeStorageStats {
  id: string
  name: string
  /** UTF-8 size of the live `data` JSON — what every auto-save PUT and localStorage pending record carries. */
  bytes: number
  /** Share of `bytes` held by embedded base64 images. */
  image_bytes: number
  snapshot_count: number
  /** Total bytes across this resume's (image-free) snapshots. */
  snapshot_bytes: number
}

/** GET /api/resumes/storage. */
export interface StorageStats {
  /** Size of the SQLite database (page_count × page_size). */
  db_bytes: number
  resumes: ResumeStorageStats[]
}

/**
 * A canonical registry entry as the server stores and sends it. `extra` is
 * kept as written, unvalidated, so the browser narrows it to
 * `RegistryEntry['extra']` when it reads one.
 */
export type RegistryEntryRecord = Omit<RegistryEntry, 'extra'> & { extra: Record<string, unknown> }

/** GET /api/registry. */
export interface RegistryListResponse { entries: RegistryEntryRecord[] }

/** GET/POST/PUT /api/registry(/:id). */
export interface RegistryEntryResponse { entry: RegistryEntryRecord }

/** PUT /api/registry/:id on 409: the entry as it is now. */
export interface RegistryConflict { current: RegistryEntryRecord }

/** DELETE /api/registry/:id. */
export interface RegistryDeleteResult { deleted: boolean }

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
  /** An applied addition a person has checked on its own, before the rest of its changeset. */
  reviewed?: boolean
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

/**
 * POST /api/users/recover and POST /api/users/me/recovery-codes. Shown ONCE:
 * the codes are stored hashed and this is the only readable copy.
 */
export interface RecoveryCodesResult { recovery_codes: string[] }

/** GET /api/users — owner only. */
export interface UserListResponse { users: TeamUser[] }

/** POST /api/users/invite. `url` is absolute when the server knows its own address, a path otherwise. */
export interface InviteLinkResult { url: string; token: string }

/** POST /api/users/:id/reset-link. `url` is absolute or a path, as for an invitation. */
export interface ResetLinkResult { url: string }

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
      /** Resume files found in the folder; null for a member, who is not told about other people's files. */
      fileCount: number | null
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

/** POST /api/backup/now. `fileCount` is one more than `resumeCount`: the registry file. */
export interface BackupNowResult {
  bytes: number
  resumeCount: number
  removed: number
  fileCount: number
  saved_at: string
}

/** POST /api/backup/restore — the sync folder merged into this machine. */
export interface BackupRestoreResult extends RestoreSummary {
  mode: 'merge' | 'replace'
}

/** POST /api/backup/import — an uploaded backup, always merged. */
export interface BackupImportResult extends BackupRestoreResult {
  /** Files in the upload that could not be read. */
  unreadable: string[]
}

/** POST /api/settings/translate/test and /api/settings/llm/test. */
export interface TranslateTestResult { reachable: boolean; languages?: number; message: string }

/** POST /api/settings/docker and /api/settings/llm/docker, `start` or `stop`. */
export interface DockerRunResult {
  ok: boolean
  /** Whether Docker itself is available (false → user must install it). */
  available: boolean
  message: string
}

/** The same routes, `status`: whether the managed service answers. */
export interface DockerStatusResult {
  available: boolean
  reachable: boolean
  message: string
  /** LibreTranslate: languages loaded. */
  languages?: number
  /** Ollama: models pulled. */
  models?: number
}

/** What the browser reads from either Docker action: either result above. */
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
  | 'idle' | 'checking' | 'available' | 'uptodate' | 'downloading' | 'applying' | 'error'

/** GET /api/settings/desktop-integration (`server/desktop/integration.ts`). */
export interface DesktopIntegration {
  supported: boolean
  platform: string
  menuEntry: boolean
  launchAtLogin: boolean
  menuPath: string | null
  loginPath: string | null
}

/** PUT /api/settings/desktop — the status read back from the OS, plus why it refused. */
export interface DesktopIntegrationUpdate extends DesktopIntegration {
  error: string | null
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
  /** The latest release holds nothing for this computer (yet): a manual download has nothing to fetch either. */
  buildMissing: boolean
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

// ─── Translation and the AI model ─────────────────────────────────────────────

/** GET /api/translate/status. */
export interface TranslateStatusResponse { configured: boolean }

/** POST /api/translate — a draft, review required. */
export interface TranslateResult { translation: string }

/**
 * GET /api/llm/status. No secrets: `local` and `high_end` are what the privacy
 * line and the advanced assists are built on, so a reader trusts them only
 * when they are literally `true`.
 */
export interface LlmStatusResponse {
  configured: boolean
  /** '' when nothing is configured. */
  provider: LlmProvider | ''
  model: string
  /** True only when the endpoint is on this machine. */
  local: boolean
  /** True when the operator declared this model high-end. */
  high_end: boolean
}

/** POST /api/llm/complete. */
export interface LlmCompleteResult {
  text: string
  /** The model stopped at the token limit, so the text is probably incomplete. */
  truncated: boolean
}

/** POST /api/summarize. */
export interface SummarizeResult { summary: string }

/** One model a provider offers. */
export interface LlmModel {
  /** The id to put in the model field. */
  id: string
  /** Optional human label (Anthropic gives one; sizes for Ollama). */
  label?: string
}

/** GET /api/llm/models and POST /api/settings/llm/models. Empty when the provider cannot be asked. */
export interface LlmModelsResponse { models: LlmModel[] }

// ─── External agents (MCP) ────────────────────────────────────────────────────

/** What an agent token allows. See `server/agents/agentTokens.ts`. */
export type AgentTier = 'read' | 'propose' | 'apply'

/** One agent token as its issuer sees it; the secret itself is shown only once, at issue. */
export interface AgentToken {
  id: string
  name: string
  tier: AgentTier
  resume_ids: string[] | 'own'
  view_id: string | null
  locales: string[] | null
  created_at: string
  expires_at: string
  last_used_at: string | null
  revoked_at: string | null
  via_oauth: boolean
  active: boolean
}

/** GET /api/agents/status. */
export interface AgentStatus {
  enabled: boolean
  endpoint: string
  can_issue: boolean
}

/** GET /api/agents/tokens — the caller's own tokens. */
export interface AgentTokenList { tokens: AgentToken[] }

/** POST /api/agents/tokens (201). */
export interface IssuedAgentToken {
  /** The secret, shown once. */
  token: string
  info: AgentToken
  endpoint: string
}

/** One audited agent call. */
export interface AuditEntry {
  at: string
  token_id: string
  resume_id: string | null
  tool: string
  outcome: 'ok' | 'error' | 'denied'
  ops: number
  detail: string
}

/** GET /api/agents/tokens/:id/audit. */
export interface AuditList { entries: AuditEntry[] }

/** GET /api/agents/resumes/:id/changesets — the inbox and the applied history for one resume. */
export interface ResumeAgentState {
  agents: 'allowed' | 'blocked'
  can_write: boolean
  changesets: Changeset[]
}

/** GET /api/oauth/authorize/info — what the consent page shows. */
export interface ConsentInfo {
  client_name: string
  redirect_host: string
  suggested_tier: AgentTier
  can_issue: boolean
  resumes: Array<{ id: string; name: string; own: boolean }>
}

/** POST /api/oauth/authorize — where to send the browser next. */
export interface ConsentRedirect { redirect: string }
