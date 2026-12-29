/**
 * @vitest-environment jsdom
 *
 * The instance-administration client: the calls tests/lib/sync/api.test.ts
 * leaves alone — the desktop entries, the update probe a restarting tab relies
 * on, diagnostics and the update controls — and the exact request each sends.
 * A wrong method or body here is a setting that silently never changes; a
 * wrong 401 reading is a tab that thinks the server is down when the session
 * has only ended.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { api, ServerError, UnauthorizedError } from '../../../../src/lib/sync/api'

function res(status: number, body: unknown = {}, text = ''): Response {
  return {
    ok: status >= 200 && status < 300, status, statusText: `HTTP ${status}`,
    json: async () => body, text: async () => text,
    headers: new Headers(),
  } as unknown as Response
}

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { vi.unstubAllGlobals() })

const sent = (n = 0) => {
  const [url, init] = fetchMock.mock.calls[n] as [string, RequestInit]
  return { url, method: init.method, body: init.body === undefined ? undefined : JSON.parse(String(init.body)) as unknown }
}

describe('desktop integration', () => {
  it('reads the menu entry and sign-in launch, and null when the server will not say', async () => {
    fetchMock.mockResolvedValueOnce(res(200, { menuEntry: true, launchAtLogin: false }))
    expect(await api.desktopIntegration()).toEqual({ menuEntry: true, launchAtLogin: false })
    expect(sent()).toMatchObject({ url: '/api/settings/desktop', method: 'GET' })
    fetchMock.mockResolvedValueOnce(res(404))
    expect(await api.desktopIntegration()).toBeNull()
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    expect(await api.desktopIntegration()).toBeNull()
  })

  it('sends only the change, and reads a missing error as none', async () => {
    fetchMock.mockResolvedValueOnce(res(200, { menuEntry: false, launchAtLogin: true }))
    expect(await api.setDesktopIntegration({ launchAtLogin: true })).toEqual({ menuEntry: false, launchAtLogin: true, error: null })
    expect(sent()).toEqual({ url: '/api/settings/desktop', method: 'PUT', body: { launchAtLogin: true } })
  })

  it('throws the server\'s reason, or the status when it gives none', async () => {
    fetchMock.mockResolvedValueOnce(res(500, { error: 'Shortcut folder is read-only' }))
    await expect(api.setDesktopIntegration({ menuEntry: true })).rejects.toThrow('Shortcut folder is read-only')
    fetchMock.mockResolvedValueOnce(res(503, {}))
    await expect(api.setDesktopIntegration({ menuEntry: true })).rejects.toThrow('Request failed (503)')
  })
})

describe('updateProbe — what a tab watching a restart is told', () => {
  it('tells an answer, a signed-out session and a server that is not there apart', async () => {
    fetchMock.mockResolvedValueOnce(res(200, { state: 'idle' }))
    expect(await api.updateProbe()).toEqual({ kind: 'status', status: { state: 'idle' } })
    fetchMock.mockResolvedValueOnce(res(401))
    expect(await api.updateProbe()).toEqual({ kind: 'unauthorized' })
    fetchMock.mockResolvedValueOnce(res(502))
    expect(await api.updateProbe()).toEqual({ kind: 'down' })
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    expect(await api.updateProbe()).toEqual({ kind: 'down' })
    expect(sent()).toMatchObject({ url: '/api/update/status', method: 'GET' })
  })
})

describe('diagnostics and the update controls', () => {
  it('returns the diagnostics report as text, and throws when the server refuses', async () => {
    fetchMock.mockResolvedValueOnce(res(200, {}, 'version 1.3.6\n'))
    expect(await api.diagnostics()).toBe('version 1.3.6\n')
    expect(sent()).toMatchObject({ url: '/api/diagnostics', method: 'GET' })
    fetchMock.mockResolvedValueOnce(res(403, { error: 'Owner only' }))
    await expect(api.diagnostics()).rejects.toThrow(ServerError)
  })

  it('asks whether an update exists without installing it', async () => {
    fetchMock.mockResolvedValueOnce(res(200, { latestVersion: '1.3.7', updateAvailable: true }))
    expect(await api.checkForUpdateOnly()).toEqual({ latestVersion: '1.3.7', updateAvailable: true })
    expect(sent()).toMatchObject({ url: '/api/update/check-only', method: 'POST' })
    fetchMock.mockResolvedValueOnce(res(502, { error: 'GitHub unreachable' }))
    await expect(api.checkForUpdateOnly()).rejects.toThrow(ServerError)
  })

  it('turns automatic installs on and off with the flag in the body', async () => {
    fetchMock.mockResolvedValue(res(200, { autoInstall: false }))
    expect(await api.setAutoUpdate(false)).toEqual({ autoInstall: false })
    expect(sent()).toEqual({ url: '/api/update/auto', method: 'PUT', body: { enabled: false } })
    fetchMock.mockResolvedValueOnce(res(409, { error: 'Not a web-host install' }))
    await expect(api.setAutoUpdate(true)).rejects.toThrow(ServerError)
  })

  it('rolls back, and throws when there is nothing to roll back to', async () => {
    fetchMock.mockResolvedValueOnce(res(202))
    await expect(api.rollbackUpdate()).resolves.toBeUndefined()
    expect(sent()).toMatchObject({ url: '/api/update/rollback', method: 'POST' })
    fetchMock.mockResolvedValueOnce(res(409, { error: 'No earlier version' }))
    await expect(api.rollbackUpdate()).rejects.toThrow(ServerError)
  })
})

describe('backups and settings — the requests themselves', () => {
  it('reads the sync status, and "not configured" on any failure', async () => {
    fetchMock.mockResolvedValueOnce(res(200, { configured: true, dir: 'D:/Sync' }))
    expect(await api.backupStatus()).toEqual({ configured: true, dir: 'D:/Sync' })
    fetchMock.mockResolvedValueOnce(res(500, { configured: true }))
    expect(await api.backupStatus()).toEqual({ configured: false })
  })

  it('names the restore mode in the body', async () => {
    fetchMock.mockResolvedValue(res(200, { restored: 1 }))
    await api.restoreBackup('replace')
    expect(sent()).toEqual({ url: '/api/backup/restore', method: 'POST', body: { mode: 'replace' } })
  })

  it('names the folder to list, and tells a lost session apart from an unreadable folder', async () => {
    fetchMock.mockResolvedValueOnce(res(200, { path: 'C:/', dirs: [] }))
    await api.browseFolders('C:/')
    expect(sent()).toEqual({ url: '/api/settings/folders', method: 'POST', body: { path: 'C:/' } })
    fetchMock.mockResolvedValueOnce(res(401))
    await expect(api.browseFolders('C:/')).rejects.toThrow(UnauthorizedError)
    fetchMock.mockResolvedValueOnce(res(400, { error: 'Not readable' }))
    await expect(api.browseFolders('C:/')).rejects.toThrow(ServerError)
  })

  it('throws when settings cannot be loaded', async () => {
    fetchMock.mockResolvedValueOnce(res(403))
    await expect(api.getSettings()).rejects.toThrow(/Could not load settings/)
  })

  it('sends the Docker action and reports the server\'s message when it fails', async () => {
    fetchMock.mockResolvedValueOnce(res(200, { available: true, running: true }))
    expect(await api.translateDocker('start')).toEqual({ available: true, running: true })
    expect(sent()).toEqual({ url: '/api/settings/docker', method: 'POST', body: { action: 'start' } })
    fetchMock.mockResolvedValueOnce(res(500, { error: 'Docker is not installed' }))
    expect(await api.translateDocker('stop')).toEqual({ available: false, message: 'Docker is not installed' })
  })
})

describe('a refusal without a reason', () => {
  it.each<[string, () => Promise<unknown>]>([
    ['Backup failed', () => api.backupNow()],
    ['Restore failed', () => api.restoreBackup()],
    ['Export failed', () => api.exportBackupZip()],
    ['Import failed', () => api.importBackupFile(new File(['{}'], 'backup.json'))],
    ['Could not list that folder', () => api.browseFolders('C:/')],
    ['Could not save settings', () => api.saveSettings({})],
    ['Could not collect diagnostics', () => api.diagnostics()],
    ['Update check failed', () => api.checkForUpdateOnly()],
    ['Update check failed', () => api.checkForUpdate()],
    ['Could not start the update', () => api.installUpdate()],
    ['Could not change automatic updates', () => api.setAutoUpdate(true)],
    ['Could not go back to the earlier version', () => api.rollbackUpdate()],
  ])('%s, with the status it got', async (message, call) => {
    fetchMock.mockResolvedValueOnce(res(500))
    const err = await call().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ServerError)
    expect(err).toMatchObject({ status: 500, message: `${message} (500)` })
  })
})

describe('the requests that carry or fetch a backup file', () => {
  it('asks for the export with a GET', async () => {
    fetchMock.mockResolvedValueOnce(res(500))
    await api.exportBackupZip().catch(() => undefined)
    expect(sent()).toMatchObject({ url: '/api/backup/export', method: 'GET' })
  })

  it('sends the session with an import, which builds its own request', async () => {
    fetchMock.mockResolvedValueOnce(res(200, {}))
    await api.importBackupFile(new File(['{}'], 'backup.json'))
    expect((fetchMock.mock.calls[0] as [string, RequestInit])[1].credentials).toBe('same-origin')
  })
})

describe('hostnameSetup', () => {
  it('returns what the server did, and null when it refuses', async () => {
    fetchMock.mockResolvedValueOnce(res(200, { ok: true }))
    expect(await api.hostnameSetup('install', 'cv.local')).toEqual({ ok: true })
    fetchMock.mockResolvedValueOnce(res(500, { ok: true }))
    expect(await api.hostnameSetup('install', 'cv.local')).toBeNull()
  })
})
