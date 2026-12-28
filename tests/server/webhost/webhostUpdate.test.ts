import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createHash } from 'crypto'
import { zipSync, strToU8 } from 'fflate'
import {
  autoShouldCheck, autoShouldInstall, backupDatabase, createWebhostInstaller, detectSupervisor, extractVersion,
  installWebhostUpdate, readPrefs, requestRestart, safeRelativePath, selfUpdateBlocker, writePrefs,
  AUTO_CHECK_EVERY_MS, AUTO_QUIET_MS, KEEP_DB_BACKUPS, WEBHOST_ASSET, type WebhostEnvironment,
} from '../../../server/webhost/webhostUpdate'
import { readState, writeState, installedVersions } from '../../../server/webhost/webhostLayout'
import { openDatabase } from '../../../server/persistence/sqlite'
import { ChecksumError, UpdateFailure } from '../../../server/update/verify'
import type { UpdateInfo } from '../../../server/update/releases'
import type { UpdateStatusView } from '../../../server/update/runtime'
import { trustTestKey, signSidecar, signWithUntrustedKey } from '../../helpers/releaseKeys'

const dirs: string[] = []
function tmp(prefix: string): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  dirs.push(d)
  return d
}
afterEach(() => {
  vi.unstubAllEnvs()
  while (dirs.length) fs.rmSync(dirs.pop() as string, { recursive: true, force: true })
})

// ── Where it may run ────────────────────────────────────────────────────────

describe('detectSupervisor', () => {
  it('recognises Passenger by its global or its environment, and pm2 by pm_id', () => {
    expect(detectSupervisor({}, { PhusionPassenger: {} })).toBe('passenger')
    expect(detectSupervisor({ IN_PASSENGER: '1' }, {})).toBe('passenger')
    expect(detectSupervisor({ pm_id: '0' }, {})).toBe('pm2')
  })
  it('takes anything else only when declared', () => {
    expect(detectSupervisor({}, {})).toBeNull()
    expect(detectSupervisor({ INVOCATION_ID: 'abc' }, {})).toBeNull()
    expect(detectSupervisor({ RESUME_SELF_UPDATE: '1' }, {})).toBe('declared')
  })
})

describe('selfUpdateBlocker', () => {
  const ok: WebhostEnvironment = {
    root: '/srv/rs', running: '1.3.0', noUpdate: false, inContainer: false, supervisor: 'passenger', writable: true,
  }
  it('allows a loader-started, supervised, writable package', () => {
    expect(selfUpdateBlocker(ok)).toBeNull()
  })
  it.each([
    [{ noUpdate: true }, /RESUME_NO_UPDATE/],
    [{ root: null }, /app\.js/],
    [{ running: null }, /app\.js/],
    [{ inContainer: true }, /container/],
    [{ supervisor: null }, /start the app again/],
    [{ writable: false }, /cannot write/],
  ] as const)('refuses %o', (over, reason) => {
    expect(selfUpdateBlocker({ ...ok, ...over })).toMatch(reason)
  })
})

// ── The package ─────────────────────────────────────────────────────────────

describe('safeRelativePath', () => {
  it.each(['server.js', 'dist/index.html', 'dist/assets/a-1.js'])('accepts %s', (p) => {
    expect(safeRelativePath(p)).toBe(true)
  })
  it.each(['', '../x', 'a/../../b', '/etc/passwd', 'C:/x', 'a\\b', 'a//b', './a', 'a\u0000b'])('refuses %s', (p) => {
    expect(safeRelativePath(p)).toBe(false)
  })
})

function makeZip(version: string, extra: Record<string, string> = {}, omit: string[] = []): Uint8Array {
  const files: Record<string, Uint8Array> = {}
  const add = (rel: string, body: string) => { files[`resume-studio/${rel}`] = strToU8(body) }
  add('app.js', '// loader')
  add('current.json', JSON.stringify({ version }))
  for (const [rel, body] of Object.entries({
    [`versions/${version}/server.js`]: '// server',
    [`versions/${version}/dist/index.html`]: '<div id="root"></div>',
    [`versions/${version}/dist/assets/app.js`]: 'x',
  })) if (!omit.includes(rel)) add(rel, body)
  for (const [rel, body] of Object.entries(extra)) files[rel] = strToU8(body)
  return zipSync(files)
}

describe('extractVersion', () => {
  it('takes exactly the named version folder', () => {
    const files = extractVersion(makeZip('1.4.0'), '1.4.0')
    expect([...files.keys()].sort()).toEqual(['dist/assets/app.js', 'dist/index.html', 'server.js'])
  })
  it('refuses a package that is not that version, or is incomplete', () => {
    expect(() => extractVersion(makeZip('1.4.0'), '1.5.0')).toThrow(UpdateFailure)
    expect(() => extractVersion(makeZip('1.4.0', {}, ['versions/1.4.0/server.js']), '1.4.0')).toThrow(/not a complete build/)
  })
  it('refuses an entry that climbs out of the version folder', () => {
    const zip = makeZip('1.4.0', { 'resume-studio/versions/1.4.0/../../../evil.js': 'x' })
    expect(() => extractVersion(zip, '1.4.0')).toThrow(/outside its own folder/)
  })
})

// ── Install, end to end ─────────────────────────────────────────────────────

const base = 'https://github.com/sveinmagnus/resumestudio/releases/download/v1.4.0'
const assetUrl = `${base}/${WEBHOST_ASSET}`
const sumUrl = `${assetUrl}.sha256`
const sigUrl = `${sumUrl}.sig`

function target(over: Partial<UpdateInfo> = {}): UpdateInfo {
  return {
    currentVersion: '1.3.0', latestVersion: '1.4.0', updateAvailable: true, assetUrl,
    assetName: WEBHOST_ASSET, checksumUrl: sumUrl, signatureUrl: sigUrl,
    notes: '', htmlUrl: 'https://github.com/x/y', fallback: null, ...over,
  }
}

/** A release served the way GitHub would: asset, sidecar and its signature. */
function release(zip: Uint8Array, sign: (s: string) => string = signSidecar): typeof fetch {
  const sidecar = `${createHash('sha256').update(zip).digest('hex')}  ${WEBHOST_ASSET}\n`
  const routes: Record<string, Uint8Array | string> = { [assetUrl]: zip, [sumUrl]: sidecar, [sigUrl]: sign(sidecar) }
  return (async (url: string) => {
    const body = routes[String(url)]
    if (body === undefined) return new Response('', { status: 404 })
    return new Response(body as unknown as BodyInit, { headers: typeof body === 'string' ? {} : { 'content-length': String(body.byteLength) } })
  }) as unknown as typeof fetch
}

function setup() {
  const root = tmp('rs-webhost-pkg-')
  const dataDir = tmp('rs-webhost-data-')
  fs.mkdirSync(path.join(root, 'versions', '1.3.0', 'dist'), { recursive: true })
  fs.writeFileSync(path.join(root, 'versions', '1.3.0', 'server.js'), '// running')
  writeState(root, { version: '1.3.0', previous: null, trial: null, failed: null })
  const dbPath = path.join(dataDir, 'resume.db')
  const db = openDatabase(dbPath)
  db.exec('CREATE TABLE t (x TEXT); INSERT INTO t VALUES (\'kept\')')
  db.close()
  return { root, dataDir, dbPath }
}

describe('installWebhostUpdate', () => {
  beforeEach(trustTestKey)

  it('puts a verified version in place on trial, copies the database, then restarts', async () => {
    const { root, dataDir, dbPath } = setup()
    const restart = vi.fn()
    await installWebhostUpdate({
      root, running: '1.3.0', dataDir, dbPath, target: target(), onProgress: () => {}, restart,
      fetchImpl: release(makeZip('1.4.0')),
    })
    expect(installedVersions(root).sort()).toEqual(['1.3.0', '1.4.0'])
    expect(fs.readFileSync(path.join(root, 'versions', '1.4.0', 'dist', 'index.html'), 'utf8')).toContain('root')
    expect(readState(root)).toEqual({ version: '1.4.0', previous: '1.3.0', trial: { starts: 0, since: null }, failed: null })
    // The loader is not touched by an update.
    expect(fs.existsSync(path.join(root, 'app.js'))).toBe(false)
    const backups = fs.readdirSync(path.join(dataDir, 'backups'))
    expect(backups).toHaveLength(1)
    const copy = openDatabase(path.join(dataDir, 'backups', backups[0]))
    expect(copy.prepare('SELECT x FROM t').get()).toEqual({ x: 'kept' })
    copy.close()
    expect(restart).toHaveBeenCalledOnce()
    expect(fs.existsSync(path.join(dataDir, 'self-update', WEBHOST_ASSET))).toBe(false)
  })

  it('installs nothing when the signature is from an untrusted key', async () => {
    const { root, dataDir, dbPath } = setup()
    const restart = vi.fn()
    await expect(installWebhostUpdate({
      root, running: '1.3.0', dataDir, dbPath, target: target(), onProgress: () => {}, restart,
      fetchImpl: release(makeZip('1.4.0'), signWithUntrustedKey),
    })).rejects.toThrow(ChecksumError)
    expect(installedVersions(root)).toEqual(['1.3.0'])
    expect(readState(root)?.version).toBe('1.3.0')
    expect(restart).not.toHaveBeenCalled()
  })

  it('installs nothing from a release without a signature at all', async () => {
    const { root, dataDir, dbPath } = setup()
    await expect(installWebhostUpdate({
      root, running: '1.3.0', dataDir, dbPath, target: target({ signatureUrl: null }), onProgress: () => {},
      restart: () => {}, fetchImpl: release(makeZip('1.4.0')),
    })).rejects.toThrow(ChecksumError)
    expect(installedVersions(root)).toEqual(['1.3.0'])
  })

  it('leaves the install as it was when the database cannot be copied', async () => {
    const { root, dataDir } = setup()
    const restart = vi.fn()
    await expect(installWebhostUpdate({
      root, running: '1.3.0', dataDir, dbPath: path.join(dataDir, 'missing', 'nope.db'), target: target(),
      onProgress: () => {}, restart, fetchImpl: release(makeZip('1.4.0')),
    })).rejects.toThrow(/copy the database/)
    expect(installedVersions(root)).toEqual(['1.3.0'])
    expect(readState(root)?.version).toBe('1.3.0')
    expect(restart).not.toHaveBeenCalled()
  })

  it('refuses the running version and an unusable version name', async () => {
    const { root, dataDir, dbPath } = setup()
    const o = { root, running: '1.3.0', dataDir, dbPath, onProgress: () => {}, restart: () => {} }
    await expect(installWebhostUpdate({ ...o, target: target({ latestVersion: '1.3.0' }) })).rejects.toThrow(/already running/)
    await expect(installWebhostUpdate({ ...o, target: target({ latestVersion: '../x' }) })).rejects.toThrow(/unusable/)
  })

  it('runs one install at a time', async () => {
    const { root, dataDir, dbPath } = setup()
    fs.mkdirSync(path.join(dataDir, 'self-update'), { recursive: true })
    fs.writeFileSync(path.join(dataDir, 'self-update', 'install.lock'), '')
    await expect(installWebhostUpdate({
      root, running: '1.3.0', dataDir, dbPath, target: target(), onProgress: () => {}, restart: () => {},
      fetchImpl: release(makeZip('1.4.0')),
    })).rejects.toThrow(/already being installed/)
  })
})

describe('backupDatabase', () => {
  it(`keeps the newest ${KEEP_DB_BACKUPS} copies`, () => {
    const { dataDir, dbPath } = setup()
    const dir = path.join(dataDir, 'backups')
    let newest = ''
    for (let i = 0; i < KEEP_DB_BACKUPS + 2; i++) {
      newest = backupDatabase(dbPath, dir, `1.${i}.0`, Date.parse('2026-12-01T00:00:00Z') + i * 1000)
    }
    expect(fs.readdirSync(dir)).toHaveLength(KEEP_DB_BACKUPS)
    expect(fs.existsSync(newest)).toBe(true)
  })
})

describe('requestRestart', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('asks Passenger through tmp/restart.txt, then exits cleanly', () => {
    const root = tmp('rs-webhost-restart-')
    const exit = vi.fn()
    requestRestart(root, 'passenger', exit)
    expect(fs.existsSync(path.join(root, 'tmp', 'restart.txt'))).toBe(true)
    vi.advanceTimersByTime(2_000)
    expect(exit).toHaveBeenCalledWith(0)
  })

  it('exits with 75 elsewhere, so a restart-on-failure service still restarts', () => {
    const root = tmp('rs-webhost-restart-')
    const exit = vi.fn()
    requestRestart(root, 'declared', exit)
    expect(fs.existsSync(path.join(root, 'tmp'))).toBe(false)
    vi.advanceTimersByTime(2_000)
    expect(exit).toHaveBeenCalledWith(75)
  })
})

describe('going back from the web-host package', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('refuses out loud when no earlier version is recorded, and neither rewrites the state nor restarts', () => {
    // A silent return left the update runtime "applying" with no restart coming.
    const root = tmp('rs-webhost-back-')
    const state = { version: '1.1.0', previous: null, trial: null, failed: null }
    writeState(root, state)
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
    const { rollback } = createWebhostInstaller({ root, running: '1.1.0', dataDir: root, dbPath: path.join(root, 'r.db'), supervisor: 'declared' })
    expect(rollback?.version()).toBeNull()
    expect(() => rollback?.run()).toThrow('no earlier version is recorded')
    vi.advanceTimersByTime(5_000)
    expect(exit).not.toHaveBeenCalled()
    expect(readState(root)).toEqual(state)
    exit.mockRestore()
  })
})

// ── Automatic installs ──────────────────────────────────────────────────────

describe('automatic install prefs', () => {
  it('default to off, and round-trip', () => {
    const dataDir = tmp('rs-webhost-prefs-')
    expect(readPrefs(dataDir)).toEqual({ auto: false, lastCheckAt: null, pending: false })
    writePrefs(dataDir, { auto: true, lastCheckAt: 5, pending: true })
    expect(readPrefs(dataDir)).toEqual({ auto: true, lastCheckAt: 5, pending: true })
  })
})

describe('autoShouldCheck', () => {
  const now = 10 * AUTO_CHECK_EVERY_MS
  it('never runs while off or busy', () => {
    expect(autoShouldCheck({ auto: false, lastCheckAt: null, pending: false }, now, Infinity, false)).toBe(false)
    expect(autoShouldCheck({ auto: true, lastCheckAt: null, pending: false }, now, Infinity, true)).toBe(false)
  })
  it('checks once a day', () => {
    expect(autoShouldCheck({ auto: true, lastCheckAt: null, pending: false }, now, 0, false)).toBe(true)
    expect(autoShouldCheck({ auto: true, lastCheckAt: now - 1000, pending: false }, now, Infinity, false)).toBe(false)
    expect(autoShouldCheck({ auto: true, lastCheckAt: now - AUTO_CHECK_EVERY_MS, pending: false }, now, 0, false)).toBe(true)
  })
  it('comes back sooner for a found update once things are quiet', () => {
    const p = { auto: true, lastCheckAt: now - 1000, pending: true }
    expect(autoShouldCheck(p, now, AUTO_QUIET_MS - 1, false)).toBe(false)
    expect(autoShouldCheck(p, now, AUTO_QUIET_MS, false)).toBe(true)
  })
})

describe('autoShouldInstall', () => {
  const status = (over: Partial<UpdateStatusView> = {}) =>
    ({ state: 'available', downloadable: true, installVersion: '1.4.0', ...over }) as UpdateStatusView
  it('installs something installable after a quiet spell', () => {
    expect(autoShouldInstall(status(), AUTO_QUIET_MS, null)).toBe(true)
    expect(autoShouldInstall(status(), AUTO_QUIET_MS - 1, null)).toBe(false)
  })
  it('leaves a version that already failed to start here to the owner', () => {
    expect(autoShouldInstall(status(), Infinity, '1.4.0')).toBe(false)
    expect(autoShouldInstall(status({ installVersion: '1.4.1' }), Infinity, '1.4.0')).toBe(true)
  })
  it('does nothing without an installable update', () => {
    expect(autoShouldInstall(status({ downloadable: false }), Infinity, null)).toBe(false)
    expect(autoShouldInstall(status({ state: 'uptodate' }), Infinity, null)).toBe(false)
  })
})
