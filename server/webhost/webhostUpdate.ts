/**
 * Self-update for the WEB-HOST package (WEBHOSTING.md §8): the owner presses
 * Install in Settings → Version, or ticks "install new versions automatically",
 * and the app fetches the release's web-host zip, verifies it, unpacks the new
 * version beside the running one, backs up the database, switches, and
 * restarts. The layout and the rollback rule are in `webhostLayout.ts`; the
 * check, status and progress are the shared `update/runtime.ts`, seeded here
 * with this package's asset and install step.
 *
 * A server rewriting its own files is the thing this codebase refused for a
 * long time, so the conditions are narrow and each one is checked:
 *
 * - Only the web-host package, started through its loader. A source checkout
 *   and a container never get here (a container is replaced, not patched).
 * - Only where something restarts the app: Passenger (cPanel, Plesk,
 *   DirectAdmin), pm2, or an operator who says so with RESUME_SELF_UPDATE=1.
 *   An update that exits a process nothing restarts would take the site down.
 * - Only into a folder the app can write, probed rather than assumed.
 * - Only a release whose checksum is signed by the key built into this app
 *   (`update/releaseSignature.ts`), from the GitHub host allowlist.
 * - Never the loader itself: `app.js` stays, so a version that will not start
 *   can always be undone by the loader of the one before it.
 *
 * The automatic install is OFF until the owner ticks it. It then checks once a
 * day and installs only after ten minutes with no saves, so it does not land
 * in the middle of somebody's editing.
 */

import fs from 'fs'
import path from 'path'
import { unzipSync } from 'fflate'
import { resolvePaths } from '../platform/config.js'
import { closeDefaultDb } from '../persistence/db.js'
import { openDatabase } from '../persistence/sqlite.js'
import { WEBHOST_ASSET, type UpdateInfo } from '../update/releases.js'
import { downloadVerified, UpdateFailure } from '../update/verify.js'
import { isVersionName } from '../update/versionName.js'
import { msSinceWriteActivity } from '../update/activity.js'
import {
  initUpdateRuntime, setUnavailableReason, reportUpdateError, runCheck, runInstall,
  isUpdateBusy, type UpdateInstaller, type UpdateStatusView,
} from '../update/runtime.js'
import { APP_VERSION } from '../version.js'
import {
  confirmState, installState, installedVersions, readState, rollbackState,
  staleVersions, versionDir, writeState, VERSIONS_DIR, SERVER_FILE,
} from './webhostLayout.js'
import { runtimeConfig } from '../platform/runtimeConfig.js'

export { WEBHOST_ASSET }
/** The folder the zip wraps everything in. KEEP IN SYNC with build-webhost.mjs. */
export const PACKAGE_DIR = 'resume-studio'

/** Unpacked size a package may not exceed — a few times today's ~15 MB. */
export const MAX_UNPACKED_BYTES = 300 * 1024 * 1024
/** Database copies kept from before an update. */
export const KEEP_DB_BACKUPS = 3
/** How long after a start the server confirms its trial (webhostLayout). */
export const CONFIRM_AFTER_MS = 5_000

export const AUTO_CHECK_EVERY_MS = 24 * 60 * 60_000
export const AUTO_TICK_MS = 30 * 60_000
export const AUTO_FIRST_TICK_MS = 2 * 60_000
export const AUTO_QUIET_MS = 10 * 60_000

// ── Where this may run ──────────────────────────────────────────────────────

export type Supervisor = 'passenger' | 'pm2' | 'declared'

/**
 * What will start the app again once an update exits it. Passenger's Node
 * loader defines a `PhusionPassenger` global and sets `IN_PASSENGER`; pm2 sets
 * `pm_id`. Anything else has to be declared, because guessing wrong takes the
 * site down until somebody notices.
 */
export function detectSupervisor(
  env: NodeJS.ProcessEnv = process.env,
  g: Record<string, unknown> = globalThis as unknown as Record<string, unknown>,
): Supervisor | null {
  if (g.PhusionPassenger != null || env.IN_PASSENGER === '1' || env.PASSENGER_APP_ENV) return 'passenger'
  if (env.pm_id != null && env.pm_id !== '') return 'pm2'
  if (env.RESUME_SELF_UPDATE === '1') return 'declared'
  return null
}

export function detectContainer(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.RESUME_IN_CONTAINER === '1') return true
  return fs.existsSync('/.dockerenv') || fs.existsSync('/run/.containerenv')
}

/** Can this process create files in the package root and its versions folder? */
export function probeWritable(root: string): boolean {
  for (const dir of [root, path.join(root, VERSIONS_DIR)]) {
    const probe = path.join(dir, `.write-probe-${process.pid}`)
    try {
      fs.writeFileSync(probe, '')
      fs.rmSync(probe, { force: true })
    } catch {
      return false
    }
  }
  return true
}

export interface WebhostEnvironment {
  root: string | null
  running: string | null
  noUpdate: boolean
  inContainer: boolean
  supervisor: Supervisor | null
  writable: boolean
}

/** Why this install cannot update itself, or null when it can. One reason, the first that applies. */
export function selfUpdateBlocker(e: WebhostEnvironment): string | null {
  if (e.noUpdate) return 'Updates are turned off on this server (RESUME_NO_UPDATE).'
  if (!e.root || !e.running) {
    return 'This server was not started through its app.js, so it cannot switch versions. Upload new versions by hand.'
  }
  if (e.inContainer) return 'This server runs in a container: deploy the new image instead.'
  if (!e.supervisor) {
    return 'Nothing here would start the app again after an update. Hosting panels (Passenger) and pm2 do; '
      + 'on your own server, set RESUME_SELF_UPDATE=1 once a service manager restarts the app when it exits.'
  }
  if (!e.writable) return 'The app cannot write to its own folder, so it cannot install a new version there.'
  return null
}

// ── Install ─────────────────────────────────────────────────────────────────

/** A path inside the package that is safe to write under a version folder. */
export function safeRelativePath(rel: string): boolean {
  if (!rel || rel.length > 400 || rel.includes('\\') || rel.includes('\u0000')) return false
  if (rel.startsWith('/') || /^[A-Za-z]:/.test(rel)) return false
  return rel.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..')
}

/**
 * The files of version `version` inside a downloaded package, keyed by their
 * path under the version folder. Throws when the package is not a complete
 * build of exactly that version.
 */
export function extractVersion(zip: Uint8Array, version: string): Map<string, Uint8Array> {
  const prefix = `${PACKAGE_DIR}/${VERSIONS_DIR}/${version}/`
  let total = 0
  const raw = unzipSync(zip, {
    filter: (f) => {
      if (!f.name.startsWith(prefix)) return false
      total += f.originalSize
      if (total > MAX_UNPACKED_BYTES) throw new UpdateFailure('The downloaded package is larger than any real build.')
      return true
    },
  })
  const files = new Map<string, Uint8Array>()
  for (const [name, data] of Object.entries(raw)) {
    const rel = name.slice(prefix.length)
    if (rel === '' || rel.endsWith('/')) continue
    if (!safeRelativePath(rel)) throw new UpdateFailure('The downloaded package holds a file outside its own folder.')
    files.set(rel, data)
  }
  if (!files.has(SERVER_FILE) || !files.has('dist/index.html')) {
    throw new UpdateFailure(`The downloaded package is not a complete build of version ${version}.`)
  }
  return files
}

/** Write `files` as a fresh `versions/<version>/`, via a hidden folder and one rename. */
export function placeVersion(root: string, version: string, files: Map<string, Uint8Array>): void {
  const incoming = path.join(root, VERSIONS_DIR, `.incoming-${version}`)
  const final = versionDir(root, version)
  fs.rmSync(incoming, { recursive: true, force: true })
  for (const [rel, data] of files) {
    const dest = path.join(incoming, ...rel.split('/'))
    if (!dest.startsWith(incoming + path.sep)) throw new UpdateFailure('The downloaded package holds a file outside its own folder.')
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(dest, data)
  }
  fs.rmSync(final, { recursive: true, force: true })
  fs.renameSync(incoming, final)
}

/**
 * A consistent copy of the database, taken through a second connection with
 * `VACUUM INTO` (safe while the server keeps writing). Keeps the newest few.
 * Returns the copy's path.
 */
export function backupDatabase(dbPath: string, dir: string, version: string, now = Date.now()): string {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const stamp = new Date(now).toISOString().replace(/[:.]/g, '-')
  // The stamp leads, so the names sort oldest-to-newest on their own.
  const file = path.join(dir, `resume-${stamp}-before-${version}.db`)
  const db = openDatabase(dbPath)
  try {
    db.prepare('VACUUM INTO ?').run(file)
  } finally {
    db.close()
  }
  try { fs.chmodSync(file, 0o600) } catch { /* best-effort, as for the database itself */ }
  const copies = fs.readdirSync(dir).filter((f) => /^resume-\d{4}-.+-before-.+\.db$/.test(f)).sort().reverse()
  for (const f of copies.slice(KEEP_DB_BACKUPS)) {
    try { fs.rmSync(path.join(dir, f), { force: true }) } catch { /* best-effort */ }
  }
  return file
}

/** One install at a time, across every process the host runs. Stale after 15 minutes. */
function acquireLock(dir: string): () => void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const lock = path.join(dir, 'install.lock')
  try {
    if (Date.now() - fs.statSync(lock).mtimeMs > 15 * 60_000) fs.rmSync(lock, { force: true })
  } catch { /* no lock */ }
  let fd: number
  try { fd = fs.openSync(lock, 'wx') } catch {
    throw new UpdateFailure('Another update is already being installed.')
  }
  fs.closeSync(fd)
  return () => { try { fs.rmSync(lock, { force: true }) } catch { /* best-effort */ } }
}

export interface InstallOptions {
  root: string
  running: string
  dataDir: string
  dbPath: string
  target: UpdateInfo
  onProgress: (fraction: number) => void
  restart: () => void
  fetchImpl?: typeof fetch
  now?: number
}

/**
 * Put `target` in place and restart onto it. Nothing the running version needs
 * is touched until the last step: the new version is unpacked into its own
 * folder and the database is copied first; only then does the state file name
 * it (on trial). Any failure before that leaves the install as it was.
 */
export async function installWebhostUpdate(o: InstallOptions): Promise<void> {
  const version = o.target.latestVersion
  if (!isVersionName(version)) throw new UpdateFailure('The release has an unusable version name.')
  if (version === o.running) throw new UpdateFailure(`Version ${version} is already running.`)
  const work = path.join(o.dataDir, 'self-update')
  const release = acquireLock(work)
  const zipPath = path.join(work, WEBHOST_ASSET)
  let placed = false
  try {
    fs.rmSync(zipPath, { force: true })
    await downloadVerified(o.target, zipPath, o.onProgress, o.fetchImpl)
    const files = extractVersion(new Uint8Array(fs.readFileSync(zipPath)), version)
    placeVersion(o.root, version, files)
    placed = true
    try {
      backupDatabase(o.dbPath, path.join(o.dataDir, 'backups'), version, o.now)
    } catch (err) {
      log(`database copy failed: ${(err as Error).message}`)
      throw new UpdateFailure('Could not copy the database before updating.')
    }
    writeState(o.root, installState(readState(o.root), o.running, version))
  } catch (err) {
    if (placed) {
      try { fs.rmSync(versionDir(o.root, version), { recursive: true, force: true }) } catch { /* best-effort */ }
    }
    throw err
  } finally {
    try { fs.rmSync(zipPath, { force: true }) } catch { /* best-effort */ }
    release()
  }
  o.restart()
}

/**
 * Ask whatever runs the app for a fresh process. Passenger restarts on the next
 * request once `tmp/restart.txt` is touched, every process it runs; the exit
 * covers the one answering now. Elsewhere the exit is the request, and code 75
 * (EX_TEMPFAIL) so a service set to restart only on failure still does.
 */
export function requestRestart(
  root: string,
  supervisor: Supervisor | null,
  exit: (code: number) => void = (code) => process.exit(code),
): void {
  if (supervisor === 'passenger') {
    try {
      fs.mkdirSync(path.join(root, 'tmp'), { recursive: true })
      fs.writeFileSync(path.join(root, 'tmp', 'restart.txt'), new Date().toISOString())
    } catch { /* the exit still restarts this process */ }
  }
  setTimeout(() => {
    try { closeDefaultDb() } catch { /* exiting anyway */ }
    exit(supervisor === 'passenger' ? 0 : 75)
  }, 1_500)
}

// ── The owner's automatic-install choice ────────────────────────────────────

export interface AutoPrefs {
  auto: boolean
  /** When the automatic check last asked GitHub (ms). */
  lastCheckAt: number | null
  /** That check found an update it has not installed yet. */
  pending: boolean
}

const DEFAULT_PREFS: AutoPrefs = { auto: false, lastCheckAt: null, pending: false }

function prefsFile(dataDir: string): string {
  return path.join(dataDir, 'self-update', 'settings.json')
}

export function readPrefs(dataDir: string): AutoPrefs {
  try {
    const o = JSON.parse(fs.readFileSync(prefsFile(dataDir), 'utf8')) as Record<string, unknown>
    return {
      auto: o.auto === true,
      lastCheckAt: typeof o.lastCheckAt === 'number' && Number.isFinite(o.lastCheckAt) ? o.lastCheckAt : null,
      pending: o.pending === true,
    }
  } catch {
    return { ...DEFAULT_PREFS }
  }
}

export function writePrefs(dataDir: string, prefs: AutoPrefs): void {
  const file = prefsFile(dataDir)
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(prefs)}\n`, { mode: 0o600 })
  fs.renameSync(tmp, file)
}

/**
 * Whether the automatic run should ask GitHub now: once a day, or sooner when
 * the last check found an update it was still waiting to install and the
 * waiting is over (the process may have restarted since and forgotten it).
 */
export function autoShouldCheck(p: AutoPrefs, now: number, sinceWriteMs: number, busy: boolean): boolean {
  if (!p.auto || busy) return false
  if (p.lastCheckAt == null || now - p.lastCheckAt >= AUTO_CHECK_EVERY_MS) return true
  return p.pending && sinceWriteMs >= AUTO_QUIET_MS
}

/**
 * Whether a finished check should install now: something installable, a quiet
 * spell, and never a version that already failed to start here — that one
 * waits for the owner.
 */
export function autoShouldInstall(s: UpdateStatusView, sinceWriteMs: number, failedVersion: string | null): boolean {
  if (s.state !== 'available' || !s.downloadable || !s.installVersion) return false
  if (failedVersion && s.installVersion === failedVersion) return false
  return sinceWriteMs >= AUTO_QUIET_MS
}

// ── Wiring ──────────────────────────────────────────────────────────────────

function log(msg: string): void {
  console.log(`[update] ${msg.trim()}`)
}

/** Confirm this version's trial once it has run for a while, then tidy old versions. */
function scheduleConfirm(root: string, running: string): void {
  setTimeout(() => {
    try {
      const next = confirmState(readState(root), running)
      if (next) {
        writeState(root, next)
        log(`version ${running} started and is confirmed`)
      }
      for (const v of staleVersions(readState(root), installedVersions(root))) {
        if (v === running) continue
        fs.rmSync(versionDir(root, v), { recursive: true, force: true })
      }
    } catch (err) {
      log(`could not confirm version ${running}: ${(err as Error).message}`)
    }
  }, CONFIRM_AFTER_MS).unref()
}

function startAutoTimer(dataDir: string, root: string): void {
  const tick = async (): Promise<void> => {
    const now = Date.now()
    const prefs = readPrefs(dataDir)
    const quiet = msSinceWriteActivity(now)
    if (!autoShouldCheck(prefs, now, quiet, isUpdateBusy())) return
    const status = await runCheck()
    if (status.state === 'error') return
    const pending = status.updateAvailable && status.downloadable
    writePrefs(dataDir, { ...readPrefs(dataDir), lastCheckAt: now, pending })
    const failed = readState(root)?.failed?.version ?? null
    if (autoShouldInstall(status, msSinceWriteActivity(), failed)) {
      log(`installing v${status.installVersion} automatically`)
      await runInstall()
    }
  }
  const run = () => { void tick().catch((err: unknown) => log(`automatic update failed: ${(err as Error).message}`)) }
  setTimeout(run, AUTO_FIRST_TICK_MS).unref()
  setInterval(run, AUTO_TICK_MS).unref()
}

export interface WebhostInstallerOptions {
  root: string
  running: string
  dataDir: string
  dbPath: string
  supervisor: Supervisor | null
}

/** The web-host package's installer, with the automatic-install choice and going back. */
export function createWebhostInstaller(o: WebhostInstallerOptions): UpdateInstaller {
  const { root, running, dataDir, dbPath } = o
  const restart = () => requestRestart(root, o.supervisor)
  return {
    assetName: WEBHOST_ASSET,
    install: (target, onProgress) => installWebhostUpdate({
      root, running, dataDir, dbPath, target, onProgress, restart,
    }),
    autoInstall: {
      get: () => readPrefs(dataDir).auto,
      set: (on) => writePrefs(dataDir, { ...readPrefs(dataDir), auto: on }),
    },
    rollback: {
      version: () => {
        const state = readState(root)
        const prev = state?.previous
        return prev && prev !== running && installedVersions(root).includes(prev) ? prev : null
      },
      run: () => {
        const next = rollbackState(readState(root), running)
        if (!next) throw new Error('no earlier version is recorded')
        writeState(root, next)
        log(`going back to version ${next.version}`)
        restart()
      },
    },
  }
}

/**
 * Seed the update runtime for this package, if it may update itself here.
 * Called by the web-host entry once the server is up.
 */
export function initWebhostUpdates(): void {
  const root = runtimeConfig.webhostRoot() || null
  const running = runtimeConfig.webhostVersion() || null
  // A trial is confirmed whether or not this install may update itself: a
  // version put in place by hand must not be rolled back for lack of it.
  if (root && running) scheduleConfirm(root, running)

  const supervisor = detectSupervisor()
  const blocker = selfUpdateBlocker({
    root, running, supervisor,
    noUpdate: runtimeConfig.noUpdate(),
    inContainer: detectContainer(),
    writable: root ? probeWritable(root) : false,
  })
  if (blocker || !root || !running) {
    setUnavailableReason(blocker)
    return
  }

  const { dataDir, dbPath } = resolvePaths()
  initUpdateRuntime({
    appVersion: APP_VERSION,
    log,
    installer: createWebhostInstaller({ root, running, dataDir, dbPath, supervisor }),
  })

  const failed = readState(root)?.failed
  if (failed && failed.restored === running && Date.now() - Date.parse(failed.at) < 7 * 24 * 60 * 60_000) {
    reportUpdateError(
      `Version ${failed.version} was installed but did not start, so ${failed.restored} was restored. `
      + 'A copy of the database from before that update is in the backups folder inside the data folder.',
    )
  }
  startAutoTimer(dataDir, root)
}
