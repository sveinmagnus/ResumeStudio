/**
 * Process-wide holder + orchestrator for updates: the check, the state machine,
 * the status the Version tab and the banner read, and the tray's view of it.
 *
 * What it does NOT know is how a build replaces itself. That is an
 * `UpdateInstaller`, handed in at seeding time:
 *   - the desktop launcher's (`desktop/installer.ts`): stage, swap script, relaunch;
 *   - the web-host package's (`webhostUpdate.ts`): unpack beside the running
 *     version, copy the database, switch, restart — plus the automatic-install
 *     choice and going back.
 * Anything else — a source checkout, a container — never seeds it, so it stays
 * inert and the route reports `supported:false` (with `setUnavailableReason`
 * saying why, where a build could have).
 *
 * State machine (also drives the tray title and the in-app banner):
 *   idle → checking → available | uptodate | error
 *   available → downloading → (installer runs, restart begins) → applying
 *
 * State is PER PROCESS. A host that runs several processes of one app
 * (Passenger under load) can show two tabs different progress; the install
 * itself is serialised by the web-host installer's lock file, and every
 * process restarts onto the new version, so this is cosmetic.
 */

import {
  checkForUpdate, installBlocker, installTarget, type UpdateInfo,
} from './releases.js'
import { ChecksumError, UpdateFailure } from './verify.js'
import { APP_VERSION, APP_VERSION_LABEL } from '../version.js'
import { runtimeConfig } from '../platform/runtimeConfig.js'
import { downloadingLabel } from '../../shared/updateProgress.js'

export type UpdateState =
  | 'idle' | 'checking' | 'available' | 'uptodate' | 'downloading' | 'staged' | 'applying' | 'error'

/** How one kind of build puts a new version in place. */
export interface UpdateInstaller {
  /** The release asset this build installs from. */
  assetName: string
  /**
   * Put `target` in place and begin the restart. Resolves once that is under
   * way; throws to report a failure, having changed nothing. A ChecksumError
   * reads as "rejected", an UpdateFailure shows its message, anything else is
   * reported generically (its text may hold a server path).
   */
  install: (target: UpdateInfo, onProgress: (fraction: number) => void) => Promise<void>
  /**
   * Whether installing will stop to ask the operating system for administrator
   * rights, where a build can know. The UI says so up front, because that
   * prompt can arrive after the app has already exited.
   */
  needsElevation?: () => boolean
  /** The owner's "install new versions automatically" choice, where offered. */
  autoInstall?: { get: () => boolean; set: (on: boolean) => void }
  /** Going back to the version that ran before this one, where offered. */
  rollback?: { version: () => string | null; run: () => void }
}

export interface UpdateRuntimeConfig {
  /** The running app version, compared against the latest release. */
  appVersion: string
  log: (msg: string) => void
  installer: UpdateInstaller
  /**
   * Show a native info popup (e.g. a manual check's "up to date" result — the
   * tray has no browser to show feedback in). Optional + best-effort.
   */
  notify?: (title: string, message: string) => void
  /**
   * Show an interactive Install/Cancel dialog when an update is found; resolves
   * true if the user chose Install. Optional + best-effort (false if no GUI).
   */
  confirmInstall?: (title: string, message: string) => Promise<boolean>
}

/**
 * What the tray needs to render the update controls: a disabled version header
 * plus two separate items — "Check for updates" (always available) and "Install
 * update" (enabled only when an update is ready).
 */
export interface UpdateTrayView {
  versionLabel: string
  checkTitle: string
  checkEnabled: boolean
  installTitle: string
  installEnabled: boolean
}

/** The JSON the `/api/update/status` route returns. */
export interface UpdateStatusView {
  supported: boolean
  state: UpdateState
  /** The bare semver, compared against the latest release. */
  currentVersion: string
  /** The same thing formatted for a human: `v0.10.2` from the release build,
   *  `Dev-<commit>` from anything else. The client renders it verbatim. */
  versionLabel: string
  latestVersion: string | null
  updateAvailable: boolean
  /** True only when a per-platform asset exists to install in place. An update
   *  can be available (newer version) yet not downloadable (no matching asset on
   *  the release) — then the UI points the user at the release page instead. */
  downloadable: boolean
  /** The version Install puts in place. Usually `latestVersion`; an OLDER one
   *  when the latest has no build here yet but a release in between does, so
   *  the UI offers that in one click beside the manual download of the latest. */
  installVersion: string | null
  progress: number
  lastCheckedAt: string | null
  notes: string
  htmlUrl: string | null
  error: string | null
  /** Why this build cannot install updates itself, when it is one that could. */
  unavailableReason: string | null
  /** The automatic-install choice, where this build offers one; else null. */
  autoInstall: { enabled: boolean } | null
  /** The version "go back" restores, where this build offers that; else null. */
  rollbackVersion: string | null
  /** True when installing will ask for administrator rights (desktop, protected folder). */
  needsElevation: boolean
}

let cfg: UpdateRuntimeConfig | null = null
let unavailableReason: string | null = null
let state: UpdateState = 'idle'
let info: UpdateInfo | null = null
let progress = 0
let lastCheckedAt: string | null = null
let errorMsg: string | null = null
let trayRefresher: ((view: UpdateTrayView) => void) | null = null

/** Seed the runtime from the launcher. Enables the feature. */
export function initUpdateRuntime(config: UpdateRuntimeConfig): void {
  cfg = config
  unavailableReason = null
}

/**
 * Record why a build that could update itself cannot here (a container, a
 * folder it may not write…). The status shows it in place of an Install button.
 */
export function setUnavailableReason(reason: string | null): void {
  unavailableReason = reason
}

/** Surface a failure that happened outside a check or install (a rolled-back start). */
export function reportUpdateError(message: string): void {
  errorMsg = message
  setState('error')
}

/** Turn the automatic install on or off. False where this build offers none. */
export function setAutoInstall(on: boolean): boolean {
  if (!cfg?.installer.autoInstall) return false
  cfg.installer.autoInstall.set(on)
  return true
}

/**
 * Go back to the version that ran before this one. False when there is none,
 * or something else is under way; otherwise the restart has begun.
 */
export function runRollback(): boolean {
  const rollback = cfg?.installer.rollback
  if (!rollback || BUSY.includes(state)) return false
  if (!rollback.version()) return false
  setState('applying')
  rollback.run()
  return true
}

/** True while a check, download or install is running. */
export function isUpdateBusy(): boolean {
  return BUSY.includes(state)
}

/** Whether the desktop launcher wired the updater (false on the VPS build). */
export function isUpdateSupported(): boolean {
  return cfg !== null
}

/** Register the tray's update-item updater; called once the tray is ready. */
export function setTrayRefresher(fn: ((view: UpdateTrayView) => void) | null): void {
  trayRefresher = fn
  if (fn) fn(trayView())
}

function setState(next: UpdateState): void {
  state = next
  trayRefresher?.(trayView())
}

/**
 * Map the current state to the two tray items + version header. "Check for
 * updates" is always enabled (except mid-operation); "Install update" is enabled
 * only when an installable update is ready. Both items always exist in the menu.
 */
export function trayView(): UpdateTrayView {
  const view: UpdateTrayView = {
    versionLabel: `Cartavio Resume Studio ${APP_VERSION_LABEL}`,
    checkTitle: 'Check for updates',
    checkEnabled: true,
    installTitle: 'Install update',
    installEnabled: false,
  }
  switch (state) {
    case 'checking':
      view.checkTitle = 'Checking for updates…'
      view.checkEnabled = false
      break
    case 'downloading':
      view.checkEnabled = false
      view.installTitle = downloadingLabel(progress)
      break
    case 'applying':
      view.checkEnabled = false
      view.installTitle = 'Installing — restarting…'
      break
    case 'available':
    case 'staged': {
      const target = info && installTarget(info)
      if (target) {
        // Names the version it installs, which is an older one than the latest
        // when only that one has a build for this platform.
        view.installTitle = `Install update (v${target.latestVersion})`
        view.installEnabled = true
      } else if (info) {
        // Newer version exists but we can't install it (no asset for this
        // platform, or nothing to verify it against) — offer a manual download.
        view.installTitle = `Update v${info.latestVersion} (download manually)`
        view.installEnabled = false
      }
      break
    }
    // uptodate / error / idle → defaults (Check enabled, Install disabled)
  }
  return view
}

/** Snapshot for the status route. */
export function getUpdateStatus(): UpdateStatusView {
  return {
    supported: isUpdateSupported(),
    state,
    // APP_VERSION is the app's own answer to "what am I running?" (env →
    // package.json → 0.0.0). Falling back to a literal '0.0.0' here meant any
    // build that doesn't configure the updater — dev, `npm run desktop`, VPS —
    // reported 0.0.0 despite knowing its real version. Invisible while this
    // only showed inside the update panel; the Version tab shows it always.
    //
    // `||`, not `??`: a set-but-EMPTY RESUME_APP_VERSION is "unset" as far as
    // we're concerned, and `??` would happily report an empty version string.
    currentVersion: cfg?.appVersion?.trim() || runtimeConfig.appVersion() || APP_VERSION,
    // Formatted server-side so every display site agrees, and so a dev server
    // can never present itself as the released build (see server/version.ts).
    versionLabel: APP_VERSION_LABEL,
    latestVersion: info?.latestVersion ?? null,
    updateAvailable: info?.updateAvailable ?? false,
    // "Can we install it for you?" — an asset we couldn't verify is not
    // downloadable as far as the UI is concerned (runInstall would refuse it).
    downloadable: !!info && !!installTarget(info),
    installVersion: (info && installTarget(info)?.latestVersion) ?? null,
    progress,
    lastCheckedAt,
    notes: info?.notes ?? '',
    htmlUrl: info?.htmlUrl ?? null,
    error: state === 'error' ? errorMsg : null,
    unavailableReason: cfg ? null : unavailableReason,
    autoInstall: cfg?.installer.autoInstall ? { enabled: cfg.installer.autoInstall.get() } : null,
    rollbackVersion: cfg?.installer.rollback?.version() ?? null,
    needsElevation: !!info?.updateAvailable && elevationExpected(),
  }
}

let elevation: { at: number; value: boolean } | null = null

/** The installer's elevation probe, at most once a minute: the status is polled. */
function elevationExpected(): boolean {
  const probe = cfg?.installer.needsElevation
  if (!probe) return false
  const now = Date.now()
  if (!elevation || now - elevation.at > 60_000) {
    let value = false
    try { value = probe() } catch { /* unknown reads as no prompt */ }
    elevation = { at: now, value }
  }
  return elevation.value
}

const BUSY: UpdateState[] = ['checking', 'downloading', 'applying']

// ── After an update: reuse the tab that is already open ─────────────────────
// The page that clicked Install keeps polling /status through the restart and
// reloads itself onto the new version. Opening a browser on relaunch as well
// would leave the person with two windows of the same app, so the relaunched
// launcher first waits briefly for that tab to check in, and opens a browser
// only when none does (the update came from the tray with no tab open, the
// tab was closed, or the port changed and the old tab cannot reach us). The
// relaunch marker itself is the desktop installer's (RELAUNCH_ENV).

let clientSeenAt = 0

/** A page asked for the update status — proof a tab is open on this server. */
export function noteClientSeen(): void {
  clientSeenAt = Date.now()
}

/**
 * Resolve true as soon as a page has checked in at or after `since`, false
 * once `timeoutMs` passes without one.
 */
export function waitForClient(since: number, timeoutMs: number, pollMs = 250): Promise<boolean> {
  return new Promise((resolve) => {
    const deadline = Date.now() + timeoutMs
    const tick = () => {
      if (clientSeenAt >= since) { resolve(true); return }
      if (Date.now() >= deadline) { resolve(false); return }
      setTimeout(tick, pollMs).unref()
    }
    tick()
  })
}

/**
 * Check GitHub for a newer release. Safe to call repeatedly; no-op while busy.
 * Pass `announce` for a MANUAL check (tray click) to pop a native result popup —
 * the daily background check leaves it false so it stays silent.
 */
export async function runCheck(announce = false): Promise<UpdateStatusView> {
  if (!cfg) return getUpdateStatus()
  if (BUSY.includes(state)) return getUpdateStatus()
  setState('checking')
  errorMsg = null
  try {
    info = await checkForUpdate(cfg.appVersion, undefined, cfg.installer.assetName)
    lastCheckedAt = new Date().toISOString()
    setState(info.updateAvailable ? 'available' : 'uptodate')
    cfg.log(info.updateAvailable
      ? `  update     : v${info.latestVersion} available (current v${cfg.appVersion})`
      : `  update     : up to date (v${cfg.appVersion})`)
  } catch (err) {
    errorMsg = 'Could not check for updates.'
    setState('error')
    cfg.log(`  update     : check failed — ${(err as Error).message}`)
  }
  // When an update is found, offer to install it (manual check OR daily check).
  // Otherwise, a MANUAL check pops an info result ("up to date" / "error").
  if (state === 'available') void offerInstall(announce)
  else if (announce) announceResult()
  return getUpdateStatus()
}

const POPUP_TITLE = 'Cartavio Resume Studio'

/** Info popup for a manual check that found no update (best-effort). */
function announceResult(): void {
  if (!cfg?.notify) return
  if (state === 'uptodate') {
    cfg.notify(POPUP_TITLE, `You're already on the latest version (v${cfg.appVersion}).`)
  } else if (state === 'error') {
    cfg.notify(POPUP_TITLE, 'Could not check for updates. Please check your internet connection and try again.')
  }
}

/** Version we've already auto-prompted for this session (de-dup the daily check). */
let autoOfferedVersion: string | null = null

/**
 * An update was found. Offer an Install/Cancel dialog; install on confirm.
 * `manual` (a tray "Check for updates" click) always prompts; the background
 * daily check prompts at most once per version per session. On Cancel the
 * update stays available (the tray Install item remains enabled).
 */
async function offerInstall(manual: boolean): Promise<void> {
  if (!cfg || !info) return
  const blocked = installBlocker(info)
  const target = installTarget(info)
  if (!target) {
    // Newer version exists but we won't auto-install it — say why, and point at
    // the release page rather than leaving a dead Install button.
    cfg.notify?.(POPUP_TITLE, `Version ${info.latestVersion} is available, but ${blocked}. Download it from the release page.`)
    return
  }
  if (!manual) {
    // Keyed on the pair, so the latest gaining its build re-offers.
    const key = `${info.latestVersion}>${target.latestVersion}`
    if (autoOfferedVersion === key) return
    autoOfferedVersion = key
  }
  const message = target === info
    ? `New version ${info.latestVersion} available`
    : `Version ${info.latestVersion} is available, but ${blocked}. Version ${target.latestVersion} can be installed now`
  if (cfg.confirmInstall) {
    const ok = await cfg.confirmInstall(POPUP_TITLE, message)
    if (ok) void runInstall()
  } else {
    cfg.notify?.(POPUP_TITLE, `${message}. Use the tray menu's Install update option to install it.`)
  }
}

/**
 * Install the available update through the build's installer, which ends by
 * beginning a restart. Progress is observable via the status route / tray.
 * No-op unless an update is available.
 */
export async function runInstall(): Promise<void> {
  if (!cfg || !info || !info.updateAvailable) return
  if (BUSY.includes(state)) return
  const target = installTarget(info)
  if (!target) {
    const blocked = installBlocker(info)
    // Nothing installable/verifiable — surface it rather than no-op'ing
    // silently (the UI offers the release page link).
    errorMsg = `Cannot install automatically: ${blocked}. Open the release page to update manually.`
    setState('error')
    cfg.log(`  update     : not installable — ${blocked}`)
    return
  }
  progress = 0
  setState('downloading')
  if (elevationExpected()) cfg.log('  update     : the install folder is protected — Windows will ask for administrator rights')
  let shownPercent = -1
  try {
    await cfg.installer.install(target, (f) => {
      progress = f
      // Keeps the download percentage live in the tray title — once per whole
      // percent. Every network chunk is a progress call, and refreshing on each
      // sent the tray helper three menu updates per chunk, tens of thousands
      // over one download.
      const percent = Math.floor(f * 100)
      if (percent === shownPercent) return
      shownPercent = percent
      trayRefresher?.(trayView())
    })
    setState('applying')
    cfg.log(`  update     : v${target.latestVersion} in place — restarting`)
  } catch (err) {
    // A rejected download is not a flaky network — don't blur the two. Nothing
    // was installed either way.
    errorMsg = err instanceof ChecksumError
      ? 'Update rejected: the download did not match its signed checksum. Nothing was installed.'
      : err instanceof UpdateFailure
        ? `Update failed: ${err.message} Nothing was changed.`
        : 'Update failed. Nothing was changed; the log has the details.'
    setState('error')
    cfg.log(`  update     : install failed — ${(err as Error).message}`)
  }
}

/** Tray "Check for updates" click → a MANUAL check (announce=true). */
export function handleCheckClick(): void {
  if (!BUSY.includes(state)) void runCheck(true)
}

/** Tray "Install update" click → install if one is ready (else a no-op). */
export function handleInstallClick(): void {
  if (state === 'available' || state === 'staged') void runInstall()
}

/** Test seam: reset module state between unit tests. */
export function __resetUpdateRuntimeForTests(): void {
  cfg = null
  state = 'idle'
  info = null
  progress = 0
  lastCheckedAt = null
  errorMsg = null
  trayRefresher = null
  autoOfferedVersion = null
  clientSeenAt = 0
  unavailableReason = null
  elevation = null
}
