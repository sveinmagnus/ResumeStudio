/**
 * Process-wide holder + orchestrator for the auto-updater.
 *
 * Mirrors `server/backupRuntime.ts`: the desktop launcher seeds it at boot with
 * the install dir + a shutdown hook, the auth-gated `/api/update` route drives
 * it (status / check / install), and the system tray reflects its state. The
 * web-host package seeds it too (`server/webhostUpdate.ts`), with its own
 * asset and its own `install` in place of the swap script. Anything else — a
 * source checkout, a container — never seeds it, so it stays inert and the
 * route reports `supported:false`.
 *
 * State machine (also drives the tray title and the in-app banner):
 *   idle → checking → available | uptodate | error
 *   available → downloading → (writes swap script, relaunches) → applying
 *
 * The actual file swap is a detached per-OS script (`buildSwapScript`) that
 * waits for THIS process to exit, replaces the install dir with the staged
 * build, and relaunches — the only way a running process can replace its own
 * locked files cross-platform (esp. node.exe on Windows). See DESKTOP.md.
 */

import fs from 'fs'
import path from 'path'
import { spawn } from 'child_process'
import { resolvePaths } from '../config.js'
import {
  checkForUpdate, stageUpdate, nodeBinaryName, installBlocker, installTarget, ChecksumError, UpdateFailure,
  type UpdateInfo, type StagedUpdate,
} from './updater.js'
import { APP_VERSION, APP_VERSION_LABEL } from '../version.js'

export type UpdateState =
  | 'idle' | 'checking' | 'available' | 'uptodate' | 'downloading' | 'staged' | 'applying' | 'error'

export interface UpdateRuntimeConfig {
  /** The portable build root (folder holding node[.exe] + app/ + shims). */
  installDir: string
  /** The running app version, compared against the latest release. */
  appVersion: string
  log: (msg: string) => void
  /** Begin the launcher's graceful shutdown (so the swap script can take over). */
  requestShutdown: () => void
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
  /**
   * The release asset this install takes. Default: the desktop archive for
   * this platform. The web-host package names its zip.
   */
  assetName?: string
  /**
   * Replaces the desktop's stage-then-swap-script install. Resolves once the
   * new version is in place and the restart is under way; throws to report a
   * failure (a ChecksumError reads as "rejected", anything else as failed).
   */
  install?: (target: UpdateInfo, onProgress: (fraction: number) => void) => Promise<void>
  /** The owner's "install new versions automatically" choice, where offered. */
  autoInstall?: { get: () => boolean; set: (on: boolean) => void }
  /** Going back to the version that ran before this one, where offered. */
  rollback?: { version: () => string | null; run: () => void }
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
}

let cfg: UpdateRuntimeConfig | null = null
let unavailableReason: string | null = null
let state: UpdateState = 'idle'
let info: UpdateInfo | null = null
let staged: StagedUpdate | null = null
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
  if (!cfg?.autoInstall) return false
  cfg.autoInstall.set(on)
  return true
}

/**
 * Go back to the version that ran before this one. False when there is none,
 * or something else is under way; otherwise the restart has begun.
 */
export function runRollback(): boolean {
  if (!cfg?.rollback || BUSY.includes(state)) return false
  if (!cfg.rollback.version()) return false
  setState('applying')
  cfg.rollback.run()
  return true
}

/** True while a check, download or install is running. */
export function isUpdateBusy(): boolean {
  return BUSY.includes(state)
}

let lastWriteAt = 0

/** A request changed something. The automatic install waits for a quiet spell. */
export function noteWriteActivity(now = Date.now()): void {
  lastWriteAt = now
}

export function msSinceWriteActivity(now = Date.now()): number {
  return lastWriteAt === 0 ? Number.POSITIVE_INFINITY : now - lastWriteAt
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
      view.installTitle = `Downloading… ${Math.round(progress * 100)}%`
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
    currentVersion: cfg?.appVersion?.trim() || process.env.RESUME_APP_VERSION?.trim() || APP_VERSION,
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
    autoInstall: cfg?.autoInstall ? { enabled: cfg.autoInstall.get() } : null,
    rollbackVersion: cfg?.rollback?.version() ?? null,
  }
}

const BUSY: UpdateState[] = ['checking', 'downloading', 'applying']

// ── After an update: reuse the tab that is already open ─────────────────────
// The page that clicked Install keeps polling /status through the restart and
// reloads itself onto the new version. Opening a browser on relaunch as well
// would leave the person with two windows of the same app, so the relaunched
// launcher first waits briefly for that tab to check in, and opens a browser
// only when none does (the update came from the tray with no tab open, the
// tab was closed, or the port changed and the old tab cannot reach us).

/** Set on the swap script's environment; read once by the relaunched launcher. */
export const RELAUNCH_ENV = 'RESUME_UPDATE_RELAUNCH'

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
    info = await checkForUpdate(cfg.appVersion, undefined, cfg.assetName)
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
 * Download + stage the available update, then hand off to the detached swap
 * script and begin shutdown. Returns once staging is kicked off; progress is
 * observable via the status route / tray. No-op unless an update is available.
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
  if (cfg.install) {
    try {
      await cfg.install(target, (f) => { progress = f })
      setState('applying')
      cfg.log(`  update     : v${target.latestVersion} installed — restarting`)
    } catch (err) {
      errorMsg = err instanceof ChecksumError
        ? 'Update rejected: the download did not match its signed checksum. Nothing was installed.'
        : err instanceof UpdateFailure
          ? `Update failed: ${err.message} Nothing was changed.`
          : 'Update failed. Nothing was changed; the server log has the details.'
      setState('error')
      cfg.log(`  update     : install failed — ${(err as Error).message}`)
    }
    return
  }
  try {
    const stagingRoot = path.join(resolvePaths().dataDir, 'updates')
    staged = await stageUpdate(target, stagingRoot, (f) => {
      progress = f
      // Keeps the download percentage live in the tray title.
      trayRefresher?.(trayView())
    })
    setState('staged')
    cfg.log(`  update     : staged v${staged.version} — applying & restarting`)
    applyStaged(staged)
  } catch (err) {
    // A rejected download is not a flaky network — don't blur the two. Nothing
    // was installed either way.
    errorMsg = err instanceof ChecksumError
      ? 'Update rejected: the download did not match its published checksum. Nothing was installed.'
      : 'Update download failed.'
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

/** Write the swap script, spawn it detached, then ask the launcher to shut down. */
function applyStaged(s: StagedUpdate): void {
  if (!cfg) return
  const script = buildSwapScript({
    installDir: cfg.installDir,
    stagedDir: s.dir,
    stagingVersionDir: path.dirname(s.dir),
    pid: process.pid,
  })
  fs.writeFileSync(script.path, script.contents)
  if (process.platform !== 'win32') {
    try { fs.chmodSync(script.path, 0o755) } catch { /* best-effort */ }
  }
  const child = spawn(script.spawn.cmd, script.spawn.args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    // Inherited down the chain (coordinator → shim → node), so the relaunched
    // launcher knows a browser tab may already be waiting for it.
    env: { ...process.env, [RELAUNCH_ENV]: '1' },
  })
  child.unref()
  setState('applying')
  // Give the detached process a beat to start watching our PID, then shut down.
  setTimeout(() => cfg?.requestShutdown(), 400)
}

// ── Swap script (pure builder, unit-tested) ──────────────────────────────────

export interface SwapScriptInput {
  installDir: string
  stagedDir: string
  /** The per-version staging dir to delete after a successful swap. */
  stagingVersionDir: string
  pid: number
  platform?: NodeJS.Platform
}

export interface SwapScript {
  path: string
  contents: string
  spawn: { cmd: string; args: string[] }
}

/**
 * Build the per-OS script that (1) waits for `pid` to exit so files unlock,
 * (2) replaces `installDir` with `stagedDir`, (3) relaunches the app, and
 * (4) cleans up staging + itself. Pure: returns the path/contents/spawn argv;
 * the caller writes + spawns it.
 */
export function buildSwapScript(input: SwapScriptInput): SwapScript {
  const platform = input.platform ?? process.platform
  const { installDir, stagedDir, stagingVersionDir, pid } = input
  const scriptDir = stagingVersionDir

  if (platform === 'win32') {
    // A PowerShell script, one VISIBLE window. A hidden coordinator waits for
    // the app to close, decides whether the copy needs administrator rights,
    // and opens exactly one window for the copy — elevated or not — so a
    // protected install no longer shows a plain console AND an elevated one.
    // The window shows an ascii progress bar and closes when done; the
    // RELAUNCH is windowless and unelevated — wscript.exe runs the no-window
    // .vbs shim from the coordinator, so the updated app neither sits behind a
    // console nor runs as administrator.
    const scriptPath = path.join(scriptDir, 'apply-update.ps1')
    // A single-quoted PowerShell literal, where '' is the escape for one quote.
    const psLit = (s: string) => `'${s.replace(/'/g, "''")}'`
    const contents = [
      // Two roles in one file. Started by the app it is the hidden COORDINATOR;
      // re-run with -Worker it is the one VISIBLE window. A param block must be
      // the script's first statement.
      `param([string]$Worker = '', [switch]$Admin, [string]$GrantSid = '', [switch]$Declined)`,
      `$ErrorActionPreference = 'SilentlyContinue'`,
      `$src = ${psLit(stagedDir)}`,
      `$dst = ${psLit(installDir)}`,
      `$stage = ${psLit(stagingVersionDir)}`,
      `$script:failed = @()`,
      `$script:needAdmin = @()`,
      // The one copy loop.
      `function Copy-UpdateFiles([string[]]$rels) {`,
      `  $total = [Math]::Max($rels.Count, 1)`,
      `  $i = 0`,
      `  foreach ($rel in $rels) {`,
      `    $i++`,
      `    $from = Join-Path $src $rel`,
      `    $target = Join-Path $dst $rel`,
      `    $tdir = Split-Path -Parent $target`,
      `    if (-not (Test-Path -LiteralPath $tdir)) { New-Item -ItemType Directory -Path $tdir -Force | Out-Null }`,
      `    $ok = $false`,
      `    $denied = -not (Test-Path -LiteralPath $tdir)`,
      `    for ($t = 0; $t -lt 40 -and -not $denied; $t++) {`,
      `      try { Copy-Item -LiteralPath $from -Destination $target -Force -ErrorAction Stop; $ok = $true; break }`,
      `      catch {`,
      // Access DENIED is not a lock and no amount of waiting fixes it: an
      // install under Program Files lets the user overwrite the files they
      // own but not CREATE one in a folder owned by Administrators. The
      // up-front probe normally catches that; this is the backstop for a
      // folder that passed the probe and still refused.
      `        $denied = $_.Exception -is [System.UnauthorizedAccessException]`,
      // A locked destination can still be RENAMED (Windows keeps the mapping on
      // the file, not the name) — move it aside and land the copy immediately.
      // This is what saves node.exe when a scanner or straggler holds it: the
      // plain retry loop once burned its whole budget on that file and then
      // skipped it, leaving the old binary under a new app.
      `        if ($t -eq 0 -and (Test-Path -LiteralPath $target)) {`,
      `          try { Move-Item -LiteralPath $target -Destination ($target + '.updater-old') -Force -ErrorAction Stop; $denied = $false; continue }`,
      `          catch { $denied = $denied -and ($_.Exception -is [System.UnauthorizedAccessException]) }`,
      `        }`,
      `        if (-not $denied) { Start-Sleep -Milliseconds 500 }`,
      `      }`,
      `    }`,
      `    if ($denied) { $script:needAdmin += $rel } elseif (-not $ok) { $script:failed += $rel }`,
      `    $fill = [int](40 * $i / $total)`,
      `    $bar = ('#' * $fill) + ('-' * (40 - $fill))`,
      `    Write-Host ([char]13 + ('  [' + $bar + '] ' + [int](100 * $i / $total) + '%  ' + $i + '/' + $total + ' files')) -NoNewline`,
      `  }`,
      `  Write-Host ''`,
      `}`,
      // Can the CURRENT account create files here? A folder that does not exist
      // yet is judged by its nearest existing ancestor, where it would be made.
      `function Test-CanWrite([string]$dir) {`,
      `  while ($dir -and -not (Test-Path -LiteralPath $dir)) { $dir = Split-Path -Parent $dir }`,
      `  if (-not $dir) { return $false }`,
      `  $probe = Join-Path $dir ('.rs-write-probe-' + [guid]::NewGuid().ToString('N'))`,
      `  try { [IO.File]::WriteAllText($probe, ''); Remove-Item -LiteralPath $probe -Force; return $true } catch { return $false }`,
      `}`,
      // Open THE visible window: this script as a worker over the files in
      // $list, elevated when $admin. Elevation can only ever happen in a new
      // process — Windows gives an elevated process its own console — which is
      // why the step before it runs hidden: the person sees one window either
      // way. The SID is passed because the elevated process may run as a
      // DIFFERENT (admin) account than the person who owns the install. False
      // when the elevation prompt was declined.
      `function Start-Worker([string]$list, [bool]$admin, [bool]$declined) {`,
      `  $argv = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $PSCommandPath + '"'), '-Worker', ('"' + $list + '"'))`,
      `  if ($admin) {`,
      `    $argv += @('-Admin', '-GrantSid', [Security.Principal.WindowsIdentity]::GetCurrent().User.Value)`,
      `    try { Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -ErrorAction Stop -ArgumentList $argv; return $true } catch { return $false }`,
      `  }`,
      `  if ($declined) { $argv += '-Declined' }`,
      `  Start-Process -FilePath 'powershell.exe' -Wait -ArgumentList $argv`,
      `  return $true`,
      `}`,
      // Verify by comparison, not by the child's exit code: Copy-Item keeps the
      // source's timestamp, so length + mtime equal means the copy landed.
      `function Confirm-Landed([string[]]$rels) {`,
      `  foreach ($rel in $rels) {`,
      `    $a = Get-Item -LiteralPath (Join-Path $src $rel)`,
      `    $b = Get-Item -LiteralPath (Join-Path $dst $rel)`,
      `    if (-not $b -or $a.Length -ne $b.Length -or $a.LastWriteTimeUtc -ne $b.LastWriteTimeUtc) { $script:failed += $rel }`,
      `  }`,
      `}`,
      // ── The worker: the one window the person sees — copy, report, close.
      `if ($Worker) {`,
      `  $Host.UI.RawUI.WindowTitle = 'Cartavio Resume Studio Updater' + $(if ($Admin) { ' (administrator)' } else { '' })`,
      `  Write-Host ''`,
      `  Write-Host '  Cartavio Resume Studio - installing update'`,
      `  Write-Host '  ==========================================='`,
      `  Write-Host ''`,
      `  if ($Admin) {`,
      `    Write-Host '  The install folder is protected, so this update runs with administrator rights.'`,
      `    Write-Host '  Your account is then allowed to update this folder, so later updates will not ask.'`,
      `    Write-Host ''`,
      `  }`,
      `  if ($Declined) { Write-Host '  Administrator rights were not granted; updating what this account can write.'; Write-Host '' }`,
      `  Write-Host '  Copying files...'`,
      `  Copy-UpdateFiles @(Get-Content -LiteralPath $Worker -Encoding UTF8 | Where-Object { $_ })`,
      `  if ($Admin) {`,
      `    if ($GrantSid) { & icacls.exe $dst /grant ('*' + $GrantSid + ':(OI)(CI)M') /Q | Out-Null }`,
      `    $script:failed += $script:needAdmin`,
      `  } elseif ($script:needAdmin.Count -gt 0) {`,
      // A folder that passed the probe and still refused: the one case that
      // needs a second, elevated window. Rare, and better than a partial install.
      `    $need = Join-Path $stage 'needs-admin.txt'`,
      `    $script:needAdmin | Set-Content -LiteralPath $need -Encoding UTF8`,
      `    if (-not $Declined -and (Start-Worker $need $true $false)) { Confirm-Landed $script:needAdmin } else { $script:failed += $script:needAdmin }`,
      `  }`,
      `  Get-ChildItem -LiteralPath $dst -Recurse -Filter '*.updater-old' -File -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue`,
      // A file that never copied is a PARTIAL install — say so instead of
      // closing over it. The window stays up long enough to be read.
      `  if ($script:failed.Count -gt 0) {`,
      `    Write-Host ''`,
      `    Write-Host ('  WARNING: ' + $script:failed.Count + ' file(s) could not be updated:')`,
      `    $script:failed | ForEach-Object { Write-Host ('    ' + $_) }`,
      `    Start-Sleep -Seconds 8`,
      `  }`,
      `  Write-Host ''`,
      `  Write-Host '  Update installed. Restarting Resume Studio...'`,
      `  Start-Sleep -Milliseconds 800`,
      `  exit 0`,
      `}`,
      // ── The coordinator: HIDDEN. Waits, decides on elevation before any
      // window opens, starts the one worker window, then relaunches the app.
      // Wait on the actual lock, not a bare PID: the launcher's freed PID can be
      // handed to an unrelated process within the shutdown handoff, and the old
      // `Wait-Process -Id <pid> -Timeout 60` then sat a full minute on that
      // stranger. What the copy really needs is that nothing is still executing
      // the installed node.exe — so watch for exactly that, bounded at 30s.
      `$nodeDst = Join-Path $dst 'node.exe'`,
      `for ($w = 0; $w -lt 60; $w++) {`,
      `  $live = @(Get-Process -Name node -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $nodeDst })`,
      `  if ($live.Count -eq 0) { break }`,
      `  Start-Sleep -Milliseconds 500`,
      `}`,
      `Start-Sleep -Milliseconds 400`,
      // Renamed-aside leftovers from a previous update (see above) die here.
      `Get-ChildItem -LiteralPath $dst -Recurse -Filter '*.updater-old' -File -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue`,
      `$rels = @(Get-ChildItem -LiteralPath $src -Recurse -File | ForEach-Object { $_.FullName.Substring($src.Length).TrimStart([char]92) })`,
      `$list = Join-Path $stage 'update-files.txt'`,
      `$rels | Set-Content -LiteralPath $list -Encoding UTF8`,
      // Probe BEFORE copying, so a protected install opens its one elevated
      // window at the start instead of failing partway — and an install the
      // account can already write to (outside Program Files, or after the
      // first grant) never asks.
      `$dirs = @($rels | ForEach-Object { Split-Path -Parent (Join-Path $dst $_) } | Sort-Object -Unique)`,
      `$blocked = @($dirs | Where-Object { -not (Test-CanWrite $_) })`,
      `if ($blocked.Count -gt 0) {`,
      `  if (-not (Start-Worker $list $true $false)) { [void](Start-Worker $list $false $true) }`,
      `} else {`,
      `  [void](Start-Worker $list $false $false)`,
      `}`,
      // Relaunch from HERE, the unelevated coordinator — never from an
      // elevated worker, or the app would come back running as administrator.
      // WINDOWLESS: wscript.exe (invoked by name — never by file association)
      // runs the no-window .vbs shim, which starts node.exe hidden. The shim
      // ships in every release (build-desktop.mjs), so it exists right after
      // the copy. The chain tries the current name, then the legacy one
      // (builds ≤1.2.1 shipped only that), then the .cmd as belt-and-braces.
      `$vbs = Join-Path $dst 'ResumeStudio-Windows.vbs'`,
      `if (-not (Test-Path -LiteralPath $vbs)) { $vbs = Join-Path $dst 'Resume Studio (no window).vbs' }`,
      `if (Test-Path -LiteralPath $vbs) {`,
      `  Start-Process -FilePath 'wscript.exe' -ArgumentList ('"' + $vbs + '"') -WorkingDirectory $dst`,
      `} else {`,
      `  Start-Process -FilePath $env:ComSpec -ArgumentList '/c', ('"' + (Join-Path $dst 'Resume Studio.cmd') + '"') -WorkingDirectory $dst`,
      `}`,
      `Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue`,
      '',
    ].join('\r\n')
    return {
      path: scriptPath,
      contents,
      // The coordinator starts with NO window at all; the worker it starts is
      // the only window the person sees. powershell.exe is invoked by name, so
      // there is no file-association detour.
      spawn: {
        cmd: 'powershell.exe',
        args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', scriptPath],
      },
    }
  }

  // macOS / Linux
  const scriptPath = path.join(scriptDir, 'apply-update.sh')
  const launcherName = platform === 'darwin' ? 'Resume Studio.command' : 'resume-studio.sh'
  const launcher = path.join(installDir, launcherName)
  const nodeBin = path.join(installDir, nodeBinaryName(platform))
  const sh = (p: string) => `'${p.replace(/'/g, `'\\''`)}'` // single-quote-safe
  const contents = [
    '#!/bin/sh',
    // Bounded, identity-checked wait. A bare `kill -0` loop had two failure
    // modes: a freed PID reused by a long-lived process made it wait forever,
    // and there was no cap at all. Stop when the PID is gone, no longer names a
    // node process, or 60s pass.
    'n=0',
    `while [ "$n" -lt 60 ] && ps -p ${pid} -o comm= 2>/dev/null | grep -q node; do`,
    '  sleep 1',
    '  n=$((n+1))',
    'done',
    // Overlay the staged build onto the install dir (data lives elsewhere).
    `cp -R ${sh(stagedDir)}/. ${sh(installDir)}/`,
    `chmod +x ${sh(nodeBin)} 2>/dev/null || true`,
    `chmod +x ${sh(launcher)} 2>/dev/null || true`,
    `nohup ${sh(launcher)} >/dev/null 2>&1 &`,
    `rm -rf ${sh(stagingVersionDir)}`,
    '',
  ].join('\n')
  return {
    path: scriptPath,
    contents,
    spawn: { cmd: 'sh', args: [scriptPath] },
  }
}

/** Test seam: reset module state between unit tests. */
export function __resetUpdateRuntimeForTests(): void {
  cfg = null
  state = 'idle'
  info = null
  staged = null
  progress = 0
  lastCheckedAt = null
  errorMsg = null
  trayRefresher = null
  autoOfferedVersion = null
  clientSeenAt = 0
  unavailableReason = null
  lastWriteAt = 0
}
