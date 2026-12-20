import { downloadBlob } from '../../core/download'
import type { RestoreSummary } from '../../../../shared/contracts'
import { ServerError, UnauthorizedError, fail, headersFor, request, safe, send, serverMessage } from './http'
import type { BackupStatus, DesktopIntegration, DockerActionResult, FolderListing, HostnameActionResult, HostnameStatus, SettingsStatus, SettingsUpdate, TranslateTestResult, UpdateCheck, UpdateStatus } from './types'

const UPDATE_UNSUPPORTED: UpdateStatus = {
  supported: false, state: 'idle', currentVersion: '0.0.0', versionLabel: '', latestVersion: null,
  updateAvailable: false, downloadable: false, installVersion: null, progress: 0, lastCheckedAt: null,
  notes: '', htmlUrl: null, error: null, unavailableReason: null, autoInstall: null, rollbackVersion: null,
}

/** The instance itself: backups and sync, settings, and updates. Part of `api` (../api.ts); call it through there. */
export const adminApi = {
  // ── Store backup / sync (desktop build) ──────────────────────────────────

  /**
   * Where/whether the synced store-backup is configured, and whether it's
   * current. Never throws — returns `{ configured: false }` on any error so a
   * web/VPS deployment (no sync folder) simply hides the feature.
   */
  async backupStatus(): Promise<BackupStatus> {
    return safe(async () => {
      const res = await request('GET', '/api/backup/status')
      if (!res.ok) return { configured: false }
      return await res.json() as BackupStatus
    }, { configured: false })
  },

  /** Publish every resume to the sync folder now. Throws ServerError on failure. */
  async backupNow(): Promise<{ bytes: number; resumeCount: number; removed: number }> {
    const res = await request('POST', '/api/backup/now')
    if (!res.ok) {
      await fail(res, 'Backup failed')
    }
    return await res.json() as { bytes: number; resumeCount: number; removed: number }
  },

  /**
   * Merge the synced backup into this machine's DB. 'merge' (default) is
   * newest-wins per resume and never deletes; 'replace' also drops local
   * resumes absent from the backup. Throws ServerError on failure.
   */
  async restoreBackup(mode: 'merge' | 'replace' = 'merge'): Promise<RestoreSummary> {
    const res = await request('POST', '/api/backup/restore', { mode })
    if (!res.ok) {
      await fail(res, 'Restore failed')
    }
    return await res.json() as RestoreSummary
  },

  // ── Manual backup (every build) — the same per-resume files, in one zip ───

  /**
   * Download every resume as one zip: one file per person plus `resume-studio-registry.json`,
   * byte-identical in layout to the sync folder. Streams straight to the
   * browser's downloads; throws ServerError on failure.
   */
  async exportBackupZip(): Promise<void> {
    const res = await request('GET', '/api/backup/export')
    if (!res.ok) {
      await fail(res, 'Export failed')
    }
    // Prefer the server's filename (it carries the date) over reinventing one.
    const disposition = res.headers.get('Content-Disposition') ?? ''
    const match = /filename="([^"]+)"/.exec(disposition)
    downloadBlob(await res.blob(), match?.[1] ?? 'resume-studio-backup.zip')
  },

  /**
   * Merge a backup FILE into this machine — a zip from `exportBackupZip`, a
   * single per-resume sync file, or a legacy combined backup.
   *
   * Identity is preserved: the server merges by resume id (newest `saved_at`
   * wins), so re-importing updates the resumes named in the file instead of
   * creating copies of them. That is the whole reason this exists rather than
   * routing our own backups through `createResume`.
   */
  async importBackupFile(file: File): Promise<RestoreSummary & { unreadable?: string[] }> {
    const isZip = /\.zip$/i.test(file.name)
    const res = await fetch('/api/backup/import', {
      method: 'POST',
      // Raw fetch rather than `request` — the body is the FILE, not JSON — so
      // the CSRF echo has to be asked for explicitly here.
      headers: headersFor('POST', true, isZip ? 'application/zip' : 'application/json'),
      credentials: 'same-origin',
      body: file,
    })
    if (res.status === 401) throw new UnauthorizedError()
    if (!res.ok) {
      await fail(res, 'Import failed')
    }
    return await res.json() as RestoreSummary & { unreadable?: string[] }
  },

  // ── Settings (desktop build) ─────────────────────────────────────────────

  /** Current settings + whether they're editable here (`managed`). */
  async getSettings(): Promise<SettingsStatus> {
    const res = await request('GET', '/api/settings')
    if (!res.ok) throw new ServerError(res.status, `Could not load settings: ${res.statusText}`)
    return await res.json() as SettingsStatus
  },

  /**
   * List a folder's subdirectories for the backup-folder picker (desktop only).
   * Pass no path (or '') for the user's home directory. Throws on failure so the
   * picker can show the reason (e.g. an unreadable folder).
   */
  async browseFolders(path?: string): Promise<FolderListing> {
    const res = await request('POST', '/api/settings/folders', { path: path ?? '' })
    if (!res.ok) {
      if (res.status === 401) throw new UnauthorizedError()
      await fail(res, 'Could not list that folder')
    }
    return await res.json() as FolderListing
  },

  /** Persist a settings change; returns the refreshed status. */
  async saveSettings(update: SettingsUpdate): Promise<SettingsStatus> {
    const res = await request('PUT', '/api/settings', update)
    if (!res.ok) {
      await fail(res, 'Could not save settings')
    }
    return await res.json() as SettingsStatus
  },

  /**
   * Test a translation config by drafting one short phrase. Pass the pending
   * form values (provider + any typed keys/url/region); anything omitted falls
   * back to the saved config server-side, so a masked (un-retyped) key still
   * works. Never throws.
   */
  async testTranslate(input?: SettingsUpdate): Promise<TranslateTestResult> {
    return safe(async () => {
      const res = await request('POST', '/api/settings/translate/test', input ?? {})
      if (!res.ok) return { reachable: false, message: `Test failed (${res.status})` }
      return await res.json() as TranslateTestResult
    }, { reachable: false, message: 'Test request failed.' })
  },

  /** Start/stop/status the managed Docker LibreTranslate. Never throws. */
  async translateDocker(action: 'start' | 'stop' | 'status'): Promise<DockerActionResult> {
    return safe(async () => {
      const res = await request('POST', '/api/settings/docker', { action })
      if (!res.ok) {
        return { available: false, message: await serverMessage(res, `Docker ${action} failed (${res.status})`) }
      }
      return await res.json() as DockerActionResult
    }, { available: false, message: `Docker ${action} request failed.` })
  },

  /**
   * Inspect a candidate local name (`.local` / `.localhost`). Never throws — an
   * error reads as "not installed", which shows the Set-up button rather than a
   * broken panel.
   */
  /** The desktop build's menu entry and launch at sign-in. Null when unreachable. */
  async desktopIntegration(): Promise<DesktopIntegration | null> {
    return safe(async () => {
      const res = await request('GET', '/api/settings/desktop')
      if (!res.ok) return null
      return await res.json() as DesktopIntegration
    }, null)
  },

  /** Turn either entry on or off; the answer is the status read back from the OS. */
  async setDesktopIntegration(
    patch: { menuEntry?: boolean; launchAtLogin?: boolean },
  ): Promise<DesktopIntegration & { error: string | null }> {
    const res = await request('PUT', '/api/settings/desktop', patch)
    const json = await res.json() as (DesktopIntegration & { error?: string | null })
    if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`)
    return { ...json, error: json.error ?? null }
  },

  async hostnameStatus(hostname: string): Promise<HostnameStatus | null> {
    return safe(async () => {
      const res = await request('POST', '/api/settings/hostname', { action: 'status', hostname })
      if (!res.ok) return null
      return await res.json() as HostnameStatus
    }, null)
  },

  /**
   * Add or remove the hosts-file entry for a `.local` name. The server asks the
   * OS for elevation, so this can take as long as the user takes to answer the
   * prompt — and reports honestly when they decline. Never throws.
   */
  async hostnameSetup(action: 'install' | 'uninstall', hostname: string): Promise<HostnameActionResult | null> {
    return safe(async () => {
      const res = await request('POST', '/api/settings/hostname', { action, hostname })
      if (!res.ok) return null
      return await res.json() as HostnameActionResult
    }, null)
  },

  // ── Auto-update (desktop build) ──────────────────────────────────────────

  /**
   * Current update status. Never throws — returns an `unsupported` snapshot on
   * any error, so web/VPS builds (and an unreachable server) simply hide the UI.
   */
  /**
   * One ask of the update status that, unlike `updateStatus`, tells "no answer"
   * apart from an answer: the tab watching an update through its restart needs
   * to know the server is down, not that updates are unsupported.
   */
  async updateProbe(): Promise<
    { kind: 'status'; status: UpdateStatus } | { kind: 'down' } | { kind: 'unauthorized' }
  > {
    try {
      const res = await send('GET', '/api/update/status')
      if (res.status === 401) return { kind: 'unauthorized' }
      if (!res.ok) return { kind: 'down' }
      return { kind: 'status', status: await res.json() as UpdateStatus }
    } catch {
      return { kind: 'down' }
    }
  },

  async updateStatus(): Promise<UpdateStatus> {
    return safe(async () => {
      const res = await request('GET', '/api/update/status')
      if (!res.ok) return UPDATE_UNSUPPORTED
      return await res.json() as UpdateStatus
    }, UPDATE_UNSUPPORTED)
  },

  /**
   * The plain-text diagnostics report (server/platform/diagnostics.ts): version,
   * folders, the last sync and update errors, the end of the log. Owner-only.
   */
  async diagnostics(): Promise<string> {
    const res = await request('GET', '/api/diagnostics')
    if (!res.ok) {
      await fail(res, 'Could not collect diagnostics')
    }
    return res.text()
  },

  /**
   * Ask whether a newer release exists, without staging or downloading it.
   * Owner-only. Throws on failure so the caller can say why it couldn't ask.
   */
  async checkForUpdateOnly(): Promise<UpdateCheck> {
    const res = await request('POST', '/api/update/check-only')
    if (!res.ok) {
      await fail(res, 'Update check failed')
    }
    return await res.json() as UpdateCheck
  },

  /** Force a GitHub check now; returns the refreshed status. Throws on failure. */
  async checkForUpdate(): Promise<UpdateStatus> {
    const res = await request('POST', '/api/update/check')
    if (!res.ok) {
      await fail(res, 'Update check failed')
    }
    return await res.json() as UpdateStatus
  },

  /**
   * Begin downloading + installing the available update. Resolves on the 202
   * accept; the app then swaps files and restarts. Throws ServerError on 409
   * (nothing to install) / 403 (a build that does not install updates).
   */
  async installUpdate(): Promise<void> {
    const res = await request('POST', '/api/update/install')
    if (!res.ok) {
      await fail(res, 'Could not start the update')
    }
  },

  /** Turn automatic installs on or off (web-host package). Returns the new status. */
  async setAutoUpdate(enabled: boolean): Promise<UpdateStatus> {
    const res = await request('PUT', '/api/update/auto', { enabled })
    if (!res.ok) await fail(res, 'Could not change automatic updates')
    return await res.json() as UpdateStatus
  },

  /** Go back to the version that ran before this one. Resolves on the 202; the app restarts. */
  async rollbackUpdate(): Promise<void> {
    const res = await request('POST', '/api/update/rollback')
    if (!res.ok) await fail(res, 'Could not go back to the earlier version')
  },
}
