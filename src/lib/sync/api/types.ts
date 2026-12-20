import type { ResumeStore } from '../../../../shared/types'
import type {
  ResumeMeta, SnapshotMeta, LocaleUpdate, RestoreSummary, Visibility, Role,
  TranslateProvider, LlmProvider, SettingsView, FolderEntry, FolderListing,
  AuthMode, AuthStatus, MeInfo, AccountProfile, TeamUser, AccountSummary, BootstrapResult,
  AcceptResult, InviteInfo, ProfileUpdate, BackupStatus, SettingsStatus,
  SettingsUpdate, TranslateTestResult, DockerActionResult, HostnameStatus, HostnameActionResult,
  UpdateState, DesktopIntegration, UpdateStatus, UpdateCheck,
  DockerRunResult, DockerStatusResult, DesktopIntegrationUpdate, BackupNowResult, BackupRestoreResult,
  BackupImportResult, RecoveryCodesResult, UserListResponse, InviteLinkResult, ResetLinkResult,
  LlmStatusResponse,
} from '../../../../shared/contracts'

// Every response shape lives in shared/contracts.ts; re-exported so callers keep one import path.
export type {
  ResumeMeta, SnapshotMeta, LocaleUpdate, RestoreSummary, Visibility, Role,
  TranslateProvider, LlmProvider, SettingsView, FolderEntry, FolderListing,
  AuthMode, AuthStatus, MeInfo, AccountProfile, TeamUser, AccountSummary, BootstrapResult,
  AcceptResult, InviteInfo, ProfileUpdate, BackupStatus, SettingsStatus,
  SettingsUpdate, TranslateTestResult, DockerActionResult, HostnameStatus, HostnameActionResult,
  UpdateState, DesktopIntegration, UpdateStatus, UpdateCheck,
  DockerRunResult, DockerStatusResult, DesktopIntegrationUpdate, BackupNowResult, BackupRestoreResult,
  BackupImportResult, RecoveryCodesResult, UserListResponse, InviteLinkResult, ResetLinkResult,
  LlmStatusResponse,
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

/**
 * Whether an LLM is configured, where it runs, and what it's rated for — the client's reading
 * of GET /api/llm/status (which sends `high_end`), not the wire shape itself.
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
