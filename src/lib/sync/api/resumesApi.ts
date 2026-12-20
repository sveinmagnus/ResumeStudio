import type { LocalizedString, RegistryEntry, RegistryKind, ResumeStore } from '../../../../shared/types'
import type {
  LocaleUpdate, RegistryConflict, RegistryDeleteResult, RegistryEntryRecord, RegistryEntryResponse,
  RegistryListResponse, ResumeCreated, ResumeDocument, ResumeListResponse, ResumeMeta, ResumeSaveConflict,
  ResumeSaveResult, ResumeVersionResponse, SectionSortRecord, SectionSortResponse, SnapshotDocument,
  SnapshotListResponse, SnapshotMeta, StorageStats, Visibility,
} from '../../../../shared/contracts'
import { ConflictError, NotFoundError, RegistryConflictError, ServerError, fail, request, safe } from './http'
import type { CreateResumeInput } from './types'

/** The server keeps `extra` as written; only the skill facts the editor reads, well-typed, survive. */
function readRegistryEntry(record: RegistryEntryRecord): RegistryEntry {
  const { classification, category_id } = record.extra
  const extra: RegistryEntry['extra'] = {}
  if (typeof classification === 'string') extra.classification = classification
  if (typeof category_id === 'string' || category_id === null) extra.category_id = category_id
  return { ...record, extra }
}

/** Resumes, their snapshot history, and the instance-wide shared registries. Part of `api` (../api.ts); call it through there. */
export const resumesApi = {
  // ── Resume collection ────────────────────────────────────────────────────

  /** List every resume's metadata, newest-saved first. */
  async listResumes(): Promise<ResumeMeta[]> {
    const res = await request('GET', '/api/resumes')
    if (!res.ok) throw new ServerError(res.status, `Could not list resumes: ${res.statusText}`)
    const json = await res.json() as ResumeListResponse
    return json.resumes
  },

  /** Create a new resume. Returns its metadata (incl. server-generated id). */
  async createResume(input: CreateResumeInput): Promise<ResumeMeta> {
    const res = await request('POST', '/api/resumes', input)
    if (!res.ok) throw new ServerError(res.status, `Could not create resume: ${res.statusText}`)
    const json = await res.json() as ResumeCreated
    return json.resume
  },

  /**
   * Load one resume's full data + metadata. Returns null if the id doesn't
   * exist (server 404). Throws UnauthorizedError if the token is missing/wrong.
   */
  async loadResume(id: string): Promise<ResumeDocument | null> {
    const res = await request('GET', `/api/resumes/${encodeURIComponent(id)}`)
    if (res.status === 404) return null
    if (!res.ok) throw new ServerError(res.status, `Load failed: ${res.statusText}`)
    return await res.json() as ResumeDocument
  },

  /**
   * The server's current version of one resume — the cheap question an open
   * editor polls. Null on a 404 (deleted, or no longer readable).
   */
  async getResumeVersion(id: string): Promise<number | null> {
    const res = await request('GET', `/api/resumes/${encodeURIComponent(id)}/version`)
    if (res.status === 404) return null
    if (!res.ok) throw new ServerError(res.status, `Version check failed: ${res.statusText}`)
    const json = await res.json() as ResumeVersionResponse
    return json.version
  },

  /**
   * Store ONE section's editor sort mode with the resume ('custom' clears it).
   * Returns the whole stored record. Not content: no version bump, no conflict.
   */
  async saveSectionSort(id: string, section: string, mode: string): Promise<SectionSortRecord> {
    const res = await request('PUT', `/api/resumes/${encodeURIComponent(id)}/sort`, { section, mode })
    if (res.status === 404) throw new NotFoundError('Resume not found')
    if (!res.ok) throw new ServerError(res.status, `Sort save failed: ${res.statusText}`)
    const json = await res.json() as SectionSortResponse
    return json.section_sort
  },

  /**
   * Persist resume data (and optionally locales) to a specific resume id.
   * Returns the new server `version` (and `saved_at`).
   *
   * Pass `baseVersion` to enable optimistic concurrency: if the server's
   * version has moved on, the save is refused and this throws `ConflictError`
   * with the live server state. Omit it to force-write (e.g. after the user
   * resolves a conflict "keep mine").
   *
   * Pass an `AbortSignal` to cancel an in-flight save when a newer one fires —
   * the resulting AbortError can be detected with `isAbortError()`.
   *
   * Throws NotFoundError (404), ConflictError (409), UnauthorizedError (401),
   * or ServerError otherwise.
   */
  async saveResume(
    id: string,
    data: ResumeStore,
    locales?: LocaleUpdate,
    baseVersion?: number,
    signal?: AbortSignal,
  ): Promise<ResumeSaveResult> {
    const body: Record<string, unknown> = { data }
    if (locales) {
      body.primary_locale = locales.primary_locale
      body.secondary_locale = locales.secondary_locale
    }
    if (baseVersion !== undefined) body.base_version = baseVersion

    const res = await request('PUT', `/api/resumes/${encodeURIComponent(id)}`, body, signal)
    if (res.status === 404) throw new NotFoundError('Resume not found')
    if (res.status === 409) {
      const json = await res.json() as ResumeSaveConflict
      throw new ConflictError(json.current)
    }
    if (res.status === 413) {
      throw new ServerError(413, 'This resume is too large to save. Remove or shrink an image, then edit again.')
    }
    if (!res.ok) throw new ServerError(res.status, `Save failed: ${res.statusText}`)
    const json = await res.json() as ResumeSaveResult
    return { saved_at: json.saved_at, version: json.version }
  },

  /** Rename a resume. Throws NotFoundError if the id is unknown. */
  async patchResume(id: string, patch: { name: string }): Promise<void> {
    const res = await request('PATCH', `/api/resumes/${encodeURIComponent(id)}`, patch)
    if (res.status === 404) throw new NotFoundError('Resume not found')
    if (!res.ok) throw new ServerError(res.status, `Rename failed: ${res.statusText}`)
  },

  /** Hard-delete a resume. Snapshots cascade. */
  async deleteResume(id: string): Promise<void> {
    const res = await request('DELETE', `/api/resumes/${encodeURIComponent(id)}`)
    if (res.status === 404) throw new NotFoundError('Resume not found')
    if (!res.ok) throw new ServerError(res.status, `Delete failed: ${res.statusText}`)
  },

  /**
   * Hand a resume to another account, or to nobody (`null`).
   *
   * Owner-only. Refused as 404 rather than 403, like every other single-row
   * route, so the response set never tells a member which ids exist.
   */
  async setResumeOwner(id: string, ownerId: string | null): Promise<void> {
    const res = await request(
      'POST', `/api/resumes/${encodeURIComponent(id)}/owner`, { owner_id: ownerId },
    )
    if (res.status === 404) throw new NotFoundError('Resume not found')
    if (!res.ok) await fail(res, 'Could not change the owner')
  },

  /**
   * Share a resume with the rest of the instance, or take it back.
   *
   * `instance` grants READ to every member; it never grants write, which is
   * what makes sharing safe to switch on. Only the resume's owner (or an owner
   * -role account) may call this.
   */
  async setResumeVisibility(id: string, visibility: Visibility): Promise<void> {
    const res = await request(
      'POST', `/api/resumes/${encodeURIComponent(id)}/visibility`, { visibility },
    )
    if (res.status === 404) throw new NotFoundError('Resume not found')
    if (!res.ok) await fail(res, 'Could not change who can see this resume')
  },

  /**
   * Per-resume payload weights + DB size (the A4 storage readout). Best-effort
   * decoration for the picker: returns null on any failure rather than
   * throwing, so a stats hiccup never blocks listing resumes.
   */
  async storageStats(): Promise<StorageStats | null> {
    return safe(async () => {
      const res = await request('GET', '/api/resumes/storage')
      if (!res.ok) return null
      return await res.json() as StorageStats
    }, null)
  },

  // ── Snapshot history (per resume) ────────────────────────────────────────

  /** List saved snapshots for a resume (newest first, metadata only). */
  async listSnapshots(resumeId: string): Promise<SnapshotMeta[]> {
    const res = await request('GET', `/api/resumes/${encodeURIComponent(resumeId)}/snapshots`)
    if (!res.ok) throw new ServerError(res.status, `Could not list snapshots: ${res.statusText}`)
    const json = await res.json() as SnapshotListResponse
    return json.snapshots
  },

  /** Fetch one snapshot's full resume data. */
  async getSnapshot(resumeId: string, snapshotId: number): Promise<ResumeStore> {
    const res = await request(
      'GET',
      `/api/resumes/${encodeURIComponent(resumeId)}/snapshots/${snapshotId}`,
    )
    if (!res.ok) throw new ServerError(res.status, `Could not load snapshot: ${res.statusText}`)
    const json = await res.json() as SnapshotDocument
    return json.data
  },

  /**
   * Ask the server to keep the current state in History before a restore
   * replaces it. Best-effort: false on any failure, and the restore goes ahead.
   */
  async keepCurrentState(resumeId: string): Promise<boolean> {
    return safe(async () => {
      const res = await request('POST', `/api/resumes/${encodeURIComponent(resumeId)}/snapshots/keep`)
      return res.ok
    }, false)
  },

  // ── Instance registry (cross-resume shared registries) ────────────────────

  /** List the instance-level canonical registry entries, optionally one kind. */
  async listRegistry(kind?: RegistryKind): Promise<RegistryEntry[]> {
    const q = kind ? `?kind=${encodeURIComponent(kind)}` : ''
    const res = await request('GET', `/api/registry${q}`)
    if (!res.ok) throw new ServerError(res.status, `Could not list registry: ${res.statusText}`)
    const json = await res.json() as RegistryListResponse
    return json.entries.map(readRegistryEntry)
  },

  /** Create a canonical registry entry. Returns the created entry (version 1). */
  async createRegistryEntry(input: { kind: RegistryKind; name: LocalizedString; extra?: RegistryEntry['extra'] }): Promise<RegistryEntry> {
    const res = await request('POST', '/api/registry', input)
    if (!res.ok) throw new ServerError(res.status, `Could not create registry entry: ${res.statusText}`)
    const json = await res.json() as RegistryEntryResponse
    return readRegistryEntry(json.entry)
  },

  /**
   * Update a canonical entry (rename / re-classify). Pass `base_version` for
   * optimistic concurrency — a stale token throws ConflictError with the current
   * entry, mirroring the resume save contract.
   */
  async updateRegistryEntry(
    id: string,
    input: { name: LocalizedString; extra?: RegistryEntry['extra']; base_version?: number },
  ): Promise<RegistryEntry> {
    const res = await request('PUT', `/api/registry/${encodeURIComponent(id)}`, input)
    if (res.status === 409) {
      const json = await res.json().catch(() => ({})) as Partial<RegistryConflict>
      throw new RegistryConflictError(json.current ? readRegistryEntry(json.current) : null)
    }
    if (!res.ok) throw new ServerError(res.status, `Could not update registry entry: ${res.statusText}`)
    const json = await res.json() as RegistryEntryResponse
    return readRegistryEntry(json.entry)
  },

  /** Delete a canonical entry. Returns whether a row was removed. */
  async deleteRegistryEntry(id: string): Promise<boolean> {
    const res = await request('DELETE', `/api/registry/${encodeURIComponent(id)}`)
    if (!res.ok) throw new ServerError(res.status, `Could not delete registry entry: ${res.statusText}`)
    const json = await res.json() as RegistryDeleteResult
    return json.deleted
  },

}
