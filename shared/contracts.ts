/**
 * The shapes the HTTP API sends, declared once for both ends. The server
 * builds them (`server/persistence/db.ts`) and the browser reads them (`src/lib/sync/api.ts`);
 * two declarations had already drifted — the client's `ResumeMeta` lacked
 * `agents` and had `owner_id`/`visibility` optional while the server always
 * sends them.
 */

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
