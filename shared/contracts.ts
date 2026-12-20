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
  /** Who last saved (named-token attribution, F10). Null = anonymous token / never saved. */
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
  /** Who made this save (named-token attribution, F10). */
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
