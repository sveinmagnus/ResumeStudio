/**
 * The web-host package's on-disk layout and the rules for which version runs.
 *
 *   resume-studio/
 *     app.js                    ← the LOADER (server/webhostLoader.ts): tiny, and
 *                                 never replaced by a self-update
 *     current.json              ← which version runs, and the rollback state
 *     versions/<version>/
 *       server.js               ← the whole server, bundled
 *       dist/                   ← the built client
 *     tmp/restart.txt           ← touched to ask Passenger for a restart
 *
 * A self-update unpacks a new `versions/<v>/` beside the running one and then
 * rewrites `current.json` in one atomic rename, so a request never meets half
 * of one version and half of another. The new version starts on TRIAL: the
 * loader counts its starts, and the server confirms itself once it has opened
 * the database and served for a few seconds. A version that keeps failing to
 * confirm is abandoned and the previous one restored — the case WordPress
 * leaves to a white screen.
 *
 * The loader is never replaced by an update, so this file is a CONTRACT
 * between the loader shipped in an older package and the installer of a newer
 * one: change the state format only additively.
 *
 * Imports node built-ins only, because it is bundled into the loader too.
 */

import fs from 'fs'
import path from 'path'

export const STATE_FILE = 'current.json'
export const VERSIONS_DIR = 'versions'
export const SERVER_FILE = 'server.js'

/** Starts a trial version may make without confirming before it is abandoned. */
export const MAX_TRIAL_STARTS = 3
/** How long after its first start a trial version may take to confirm. */
export const TRIAL_WINDOW_MS = 5 * 60_000

export interface TrialState {
  /** Starts so far, counted by the loader before each one. */
  starts: number
  /** ISO time of the first start; null until the version has been started once. */
  since: string | null
}

export interface FailedState {
  version: string
  /** The version put back in its place. */
  restored: string
  at: string
}

export interface WebhostState {
  version: string
  /** What ran before `version` — the rollback target. */
  previous: string | null
  /** Set while `version` has not yet proved it starts. */
  trial: TrialState | null
  /** The last version that was abandoned because it would not start. */
  failed: FailedState | null
}

/**
 * The charset a version folder may use. The version becomes a path segment, so
 * this is what keeps a crafted state file (or release tag) inside `versions/`.
 */
export function isVersionName(v: unknown): v is string {
  return typeof v === 'string' && v.length <= 64 && /^[0-9A-Za-z][0-9A-Za-z.+-]*$/.test(v) && !v.includes('..')
}

/** Numeric ordering of `x.y.z`, a suffix ignored; mirrors updater.compareVersions. */
export function compareVersionNames(a: string, b: string): number {
  const parse = (v: string) => v.split(/[-+]/)[0].split('.').map((p) => parseInt(p, 10) || 0)
  const pa = parse(a)
  const pb = parse(b)
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d < 0 ? -1 : 1
  }
  return 0
}

/** Read a state file's text. Anything malformed reads as no state at all. */
export function parseState(text: string): WebhostState | null {
  let raw: unknown
  try { raw = JSON.parse(text) } catch { return null }
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  if (!isVersionName(o.version)) return null
  const trialRaw = o.trial as Record<string, unknown> | null | undefined
  const failedRaw = o.failed as Record<string, unknown> | null | undefined
  return {
    version: o.version,
    previous: isVersionName(o.previous) ? o.previous : null,
    trial: trialRaw && typeof trialRaw === 'object'
      ? {
          starts: typeof trialRaw.starts === 'number' && trialRaw.starts >= 0 ? Math.floor(trialRaw.starts) : 0,
          since: typeof trialRaw.since === 'string' && !Number.isNaN(Date.parse(trialRaw.since)) ? trialRaw.since : null,
        }
      : null,
    failed: failedRaw && typeof failedRaw === 'object'
      && isVersionName(failedRaw.version) && isVersionName(failedRaw.restored) && typeof failedRaw.at === 'string'
      ? { version: failedRaw.version, restored: failedRaw.restored, at: failedRaw.at }
      : null,
  }
}

export interface BootDecision {
  version: string
  /** The state to write before starting, or null when nothing changed. */
  next: WebhostState | null
  /** Set when this start abandons a trial version for the previous one. */
  rolledBack: FailedState | null
}

/**
 * Which version to start, given the state file and the versions on disk.
 *
 * - No usable state, or a state naming a version that is not there: the newest
 *   installed version (a manual upload always brings its own).
 * - A trial version: counted, and abandoned for `previous` once it has used
 *   its starts or its time without confirming — but only when `previous` is
 *   actually there to go back to; otherwise the trial is all there is.
 */
export function decideBoot(state: WebhostState | null, installed: string[], now: number): BootDecision {
  if (installed.length === 0) throw new Error('No version of Resume Studio is installed in versions/.')
  const newest = [...installed].sort(compareVersionNames).at(-1) as string

  if (!state || !installed.includes(state.version)) {
    return {
      version: newest,
      next: { version: newest, previous: null, trial: null, failed: state?.failed ?? null },
      rolledBack: null,
    }
  }
  if (!state.trial) return { version: state.version, next: null, rolledBack: null }

  const starts = state.trial.starts + 1
  const since = state.trial.since ?? new Date(now).toISOString()
  const canGoBack = state.previous != null && state.previous !== state.version && installed.includes(state.previous)
  const exhausted = starts > MAX_TRIAL_STARTS || now - Date.parse(since) > TRIAL_WINDOW_MS
  if (canGoBack && exhausted) {
    const failed: FailedState = { version: state.version, restored: state.previous as string, at: new Date(now).toISOString() }
    return {
      version: failed.restored,
      next: { version: failed.restored, previous: null, trial: null, failed },
      rolledBack: failed,
    }
  }
  return { version: state.version, next: { ...state, trial: { starts, since } }, rolledBack: null }
}

/** The state once `running` has proved it starts; null when there is nothing to record. */
export function confirmState(state: WebhostState | null, running: string): WebhostState | null {
  if (!state || !state.trial || state.version !== running) return null
  return { ...state, trial: null }
}

/** The state that puts `next` in place on trial, keeping `running` to go back to. */
export function installState(state: WebhostState | null, running: string, next: string): WebhostState {
  return { version: next, previous: running, trial: { starts: 0, since: null }, failed: state?.failed ?? null }
}

/**
 * The state that goes back to the previous version by hand. Not on trial: it
 * already ran here. The version it leaves is kept as `previous`, so the step
 * can be undone the same way.
 */
export function rollbackState(state: WebhostState | null, running: string): WebhostState | null {
  if (!state || !state.previous || state.previous === running) return null
  return { version: state.previous, previous: running, trial: null, failed: state.failed }
}

/** Version folders nothing points at any more: all but the current and previous. */
export function staleVersions(state: WebhostState | null, installed: string[]): string[] {
  if (!state) return []
  const keep = new Set([state.version, state.previous].filter(Boolean))
  return installed.filter((v) => !keep.has(v))
}

// ── I/O ─────────────────────────────────────────────────────────────────────

export function versionDir(root: string, version: string): string {
  return path.join(root, VERSIONS_DIR, version)
}

/** Version folders that hold a server to start. */
export function installedVersions(root: string): string[] {
  let entries: fs.Dirent[]
  try { entries = fs.readdirSync(path.join(root, VERSIONS_DIR), { withFileTypes: true }) } catch { return [] }
  return entries
    .filter((e) => e.isDirectory() && isVersionName(e.name) && fs.existsSync(path.join(root, VERSIONS_DIR, e.name, SERVER_FILE)))
    .map((e) => e.name)
}

export function readState(root: string): WebhostState | null {
  try { return parseState(fs.readFileSync(path.join(root, STATE_FILE), 'utf8')) } catch { return null }
}

/** Write the state file atomically: a rename never leaves half a file behind. */
export function writeState(root: string, state: WebhostState): void {
  const file = path.join(root, STATE_FILE)
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`)
  fs.renameSync(tmp, file)
}

/**
 * The loader's whole job: choose the version, record the choice, start it.
 * `load` requires the server file. Returns the version started.
 */
export function bootWebhost(root: string, load: (file: string) => void, now = Date.now()): string {
  const decision = decideBoot(readState(root), installedVersions(root), now)
  if (decision.next) {
    try { writeState(root, decision.next) } catch (err) {
      // A read-only folder still runs; it just cannot count trial starts.
      console.warn(`[loader] could not record the version state: ${(err as Error).message}`)
    }
  }
  if (decision.rolledBack) {
    console.error(
      `[loader] Version ${decision.rolledBack.version} did not start, so ${decision.rolledBack.restored} was restored.`,
    )
  }
  // Read by the server: the package root for `.env` and the self-updater, and
  // the version it is, to confirm its trial.
  process.env.RESUME_WEBHOST_ROOT = root
  process.env.RESUME_WEBHOST_VERSION = decision.version
  load(path.join(versionDir(root, decision.version), SERVER_FILE))
  return decision.version
}
