/**
 * Desktop launcher — the entry point the portable build runs.
 *
 * Unlike `server/index.ts` (the VPS entry: bind a fixed port, assume a
 * checkout), this is built for a double-click on a personal machine:
 *
 *   1. Resolve a stable per-user data dir (survives moving/reinstalling the app)
 *      and create it.                                          → config.ts
 *   2. Tee the log to a file — the launcher's own lines and every console.* call
 *      in the server (no terminal in a GUI launch).
 *   3. Load persisted user settings and apply them onto the env the rest of the
 *      server reads (translate URL/key, sync folder).          → settings.ts
 *   4. Point the DB + static client at the resolved locations via env.
 *   5. Boot-merge any newer store backup from the sync folder (so opening the
 *      app on machine B pulls machine A's latest edits).       → backup + db
 *   6. Start Express on a free loopback port and open the browser at it.
 *   7. Keep the sync-folder backup current while running.      → backupRuntime
 *   8. Optionally bring up the managed Docker LibreTranslate.  → translateDocker
 *   9. On Ctrl-C / window close / signal: flush a final backup, checkpoint and
 *      close the DB cleanly, then exit.
 *
 * Everything is plain ESM with no `import.meta`/`__dirname` so it bundles to a
 * single CJS file with esbuild *and* runs under tsx in dev unchanged. Locations
 * come from env (set by the portable launcher shim) with dev-friendly fallbacks.
 */

import fs from 'fs'
import path from 'path'
import { format } from 'util'
import { createApp } from '../app.js'
import {
  getDefaultDb, closeDefaultDb, isCorruptDbError, describeCorruptDb, SYSTEM_VIEWER,
} from '../persistence/db.js'
import { resolvePaths } from '../platform/config.js'
import { loadOrInitSettings } from '../platform/settings.js'
import { scanBackupDir } from '../sync/backupFiles.js'
import { applyTombstoneRules } from '../sync/backupWatcher.js'
import { initBackupRuntime, reconfigureBackup, flushBackup, stopBackup } from '../sync/backupRuntime.js'
import { startTranslate } from '../ai/translateDocker.js'
import { findFreePort } from './freePort.js'
import { resolvesToLoopback } from '../platform/localHost.js'
import { openBrowser } from './openBrowser.js'
import {
  initDesktopIntegration, reconcileDesktopIntegration, BACKGROUND_ENV,
} from './integration.js'
import { startTray, type TrayHandle } from './tray.js'
import { notify, confirmInstall, START_FAILURE_LABELS, startFailureMessage } from './notify.js'
import { releasesPageUrl } from '../update/releases.js'
import { APP_VERSION } from '../version.js'
import {
  initUpdateRuntime, setTrayRefresher, runCheck, trayView,
  handleCheckClick, handleInstallClick, waitForClient,
} from '../update/runtime.js'
import { createDesktopInstaller, RELAUNCH_ENV, SWAP_LOG_NAME } from './installer.js'
import { recordProblem, setDiagnosticsLogFile } from '../platform/diagnostics.js'

// Loopback only — a personal CV store must never be reachable from the LAN.
const HOST = '127.0.0.1'

/**
 * Port preference, in order: 80 first so a configured name is reachable with no
 * `:port` suffix at all, then 1923 as the documented fallback for the many
 * machines where 80 is already spoken for (IIS, another local server, an OS
 * reservation). `PORT` or the in-app `local_port` setting overrides both, and is
 * then the ONLY candidate — an explicit choice that silently lands somewhere
 * else is worse than a startup that says the port is taken.
 */
const DEFAULT_PORT_LADDER = [80, 1923]

/**
 * How long a relaunch after an update waits for the already-open tab to check
 * in before opening a browser itself. The waiting tab polls every 1.5 s, so
 * this leaves room for a background tab whose timers the browser slows down.
 */
const RELAUNCH_TAB_WAIT_MS = 15_000

function portCandidates(): { ports: number[]; span: number } {
  const explicit = process.env.RESUME_LOCAL_PORT?.trim() || process.env.PORT?.trim()
  const n = explicit ? parseInt(explicit, 10) : 0
  // span 0 for an explicit port: don't creep to n+1 behind the user's back.
  // If it's taken we still start (on an OS-assigned port) and say so, rather
  // than refusing to open at all.
  return Number.isFinite(n) && n > 0 ? { ports: [n], span: 0 } : { ports: DEFAULT_PORT_LADDER, span: 20 }
}

/**
 * Says why the app did not start and offers the download page, then exits.
 * The windowless launcher has no console and a failed start has no page or
 * tray, so without this the app simply never appears; in-app updating needs
 * the running app, so a fresh copy is the one way forward the person has.
 */
async function failStart(err: unknown, log?: (msg: string) => void): Promise<void> {
  process.env.RESUME_DESKTOP = '1'
  const paths = resolvePaths()
  const write = log ?? ((msg: string) => {
    // stderr directly: console.error may already be teed into this same log.
    process.stderr.write(`${msg}\n`)
    try { fs.appendFileSync(paths.logFile, `${new Date().toISOString()} ${msg}\n`) } catch { /* no log either */ }
  })
  const reason = err instanceof Error ? err.message : String(err)
  write(`Fatal: Resume Studio failed to start — ${reason}`)
  if (err instanceof Error && err.stack) write(err.stack)
  write(`Download the latest version from ${releasesPageUrl()}`)
  const open = await confirmInstall(
    'Resume Studio could not start',
    startFailureMessage(reason, paths.dataDir, paths.logFile),
    write,
    START_FAILURE_LABELS,
  )
  if (open) openBrowser(releasesPageUrl())
  // Long enough for the browser launch to get away from this process.
  setTimeout(() => process.exit(1), 1500)
}

async function main(): Promise<void> {
  // First, because resolvePaths places the database by it: the desktop keeps
  // it in the per-user data folder, a server in its checkout.
  process.env.RESUME_DESKTOP = '1'
  const paths = resolvePaths()
  fs.mkdirSync(paths.dataDir, { recursive: true })

  // ── Logging: tee to console + a rolling-ish log file ─────────────────────
  // Reset the log if it has grown large so it can't fill the disk over years.
  try {
    if (fs.existsSync(paths.logFile) && fs.statSync(paths.logFile).size > 1_000_000) {
      fs.rmSync(paths.logFile)
    }
  } catch { /* non-fatal */ }
  const logStream = fs.createWriteStream(paths.logFile, { flags: 'a' })
  const toConsole = console.log.bind(console)
  const log = (msg: string): void => {
    const line = `${new Date().toISOString()} ${msg}`
    toConsole(line)
    try { logStream.write(line + '\n') } catch { /* ignore */ }
  }
  setDiagnosticsLogFile(paths.logFile)

  // The rest of the server reports through console.*, which a windowless launch
  // shows to nobody: a failed request, a resume skipped in the sync dump, a
  // translate backend that stopped answering all vanished. Tee them into the
  // log too, each line marked with its level.
  for (const level of ['log', 'info', 'warn', 'error'] as const) {
    const original = console[level].bind(console)
    console[level] = (...args: unknown[]): void => {
      original(...args)
      const tag = level === 'log' || level === 'info' ? '' : `[${level}] `
      try { logStream.write(`${new Date().toISOString()} ${tag}${format(...args)}\n`) } catch { /* ignore */ }
    }
  }

  // An error nothing caught used to end the app with its message on a console
  // nobody sees (a GUI launch has none), so it left no trace in the log. Write
  // it synchronously, since the stream will not get to flush.
  const logNow = (msg: string): void => {
    try { fs.appendFileSync(paths.logFile, `${new Date().toISOString()} ${msg}\n`) } catch { /* no log either */ }
  }
  process.on('uncaughtException', (err) => {
    logNow(`FATAL: ${err.stack ?? err.message}`)
    process.exit(1)
  })
  process.on('unhandledRejection', (reason) => {
    logNow(`unhandled rejection: ${reason instanceof Error ? (reason.stack ?? reason.message) : String(reason)}`)
  })

  // What the last update's swap script did, recorded while the app was down.
  try {
    const swapLog = path.join(paths.dataDir, SWAP_LOG_NAME)
    if (fs.existsSync(swapLog)) {
      const lines = fs.readFileSync(swapLog, 'utf8').split(/\r?\n/).filter(Boolean).slice(-50)
      for (const line of lines) logStream.write(`${(line.charCodeAt(0) === 0xfeff ? line.slice(1) : line)}  [updater]\n`)
      fs.rmSync(swapLog, { force: true })
    }
  } catch { /* non-fatal */ }

  // ── Wire the rest of the server at the resolved locations ────────────────
  // RESUME_DESKTOP (set above) also turns on the in-app settings surface;
  // RESUME_DATA_DIR and RESUME_DB_PATH pin what was resolved, so nothing later
  // can resolve differently.
  process.env.RESUME_DATA_DIR = paths.dataDir
  process.env.RESUME_DB_PATH = paths.dbPath
  // Make the version visible to child processes (and the status route fallback).
  if (!process.env.RESUME_APP_VERSION?.trim()) process.env.RESUME_APP_VERSION = APP_VERSION
  // The portable shim sets RESUME_CLIENT_DIR to an absolute dist path. If it's
  // unset (dev run, or a shim that didn't export it) fall back to whichever of
  // these exists relative to the working directory: `dist` (repo checkout) or
  // `app/dist` (portable folder launched from its root).
  if (!process.env.RESUME_CLIENT_DIR?.trim()) {
    const candidates = [
      path.join(process.cwd(), 'dist'),
      path.join(process.cwd(), 'app', 'dist'),
    ]
    process.env.RESUME_CLIENT_DIR = candidates.find((c) => fs.existsSync(c)) ?? candidates[0]
  }
  // docker-compose file for the managed-translate feature. The shim sets this in
  // the portable build; dev falls back to the repo's compose file if present.
  if (!process.env.RESUME_COMPOSE_FILE?.trim()) {
    const devCompose = path.join(process.cwd(), 'docker-compose.yml')
    if (fs.existsSync(devCompose)) process.env.RESUME_COMPOSE_FILE = devCompose
  }

  // ── Settings: load (seed from env on first run) + apply onto process.env ──
  // Must precede reading the effective backup dir / createApp, since applyToEnv
  // sets LIBRETRANSLATE_URL, RESUME_BACKUP_DIR, RESUME_BACKUP_INTERVAL_MS.
  const settings = loadOrInitSettings()
  const backupDir = process.env.RESUME_BACKUP_DIR?.trim() || null
  const intervalMs = settings.backup_interval_ms
  const translateMode = settings.translate_docker
    ? 'managed Docker LibreTranslate'
    : (process.env.LIBRETRANSLATE_URL?.trim() ? process.env.LIBRETRANSLATE_URL.trim() : '(off)')

  log('────────────────────────────────────────────────')
  log('Resume Studio (desktop) starting')
  log(`  version    : ${APP_VERSION}`)
  log(`  data dir   : ${paths.dataDir}`)
  log(`  database   : ${paths.dbPath}`)
  log(`  client dir : ${process.env.RESUME_CLIENT_DIR}`)
  log(`  backup dir : ${backupDir ?? '(not configured)'}`)
  log(`  translate  : ${translateMode}`)

  // Build the singleton DB now (reads RESUME_DB_PATH we just set) so the boot
  // restore, the routes, and the scheduler all share one handle.
  /**
   * Open the database, and explain the one failure the user can actually act
   * on instead of dying with a stack trace.
   *
   * A damaged file makes `node:sqlite` throw "file is not a database" / "disk
   * image is malformed" right here, before anything is on screen. The generic
   * handler at the bottom of this file prints that and exits — which is fine
   * from the .cmd launcher, and INVISIBLE from the windowless .vbs one, where
   * the app simply never appears and the user has no idea why.
   *
   * So: name the file, say the data is not overwritten, point at the sync
   * folder, and pop a native dialog so the windowless path is not silent. We
   * deliberately do NOT rename or recreate the database — the damaged file may
   * still be recoverable, and destroying it to get a clean boot would trade a
   * confusing start for permanent data loss.
   */
  let db
  try {
    db = getDefaultDb()
  } catch (err) {
    if (!isCorruptDbError(err)) throw err
    for (const line of describeCorruptDb(paths.dbPath, err, backupDir)) log(line)
    notify(
      'Resume Studio could not start',
      `The database at ${paths.dbPath} is damaged. It has been left untouched — see the log for how to recover.`,
      log,
    )
    logStream.end(() => process.exit(1))
    // Keep the process alive briefly so the log flush and the popup survive.
    await new Promise((resolve) => setTimeout(resolve, 3000))
    return
  }

  // ── Boot restore: pull newer edits from the sync folder ──────────────────
  // Non-destructive merge (newest-wins per resume) — safe to run every launch.
  if (backupDir) {
    try {
      const scan = scanBackupDir(backupDir)
      if (scan.resumes.length) {
        // Erasures first, so a tombstone from another machine isn't undone by a
        // stale file for the same resume still sitting in the folder.
        const { keep, pending } = applyTombstoneRules(scan.resumes, scan.tombstones)
        const summary = db.restoreResumes(SYSTEM_VIEWER, keep)
        // Merge the shared registry too so synced resumes' canonical links resolve.
        const reg = db.mergeRegistry(scan.registry)
        const localSavedAt = new Map(db.dumpResumes(SYSTEM_VIEWER).map((e) => [e.id, e.saved_at]))
        let erased = 0
        for (const t of pending) {
          const savedAt = localSavedAt.get(t.id)
          if (savedAt !== undefined && savedAt <= t.deleted_at && db.deleteResume(SYSTEM_VIEWER, t.id)) erased++
        }
        log(
          `  sync-in    : +${summary.inserted} new, ${summary.updated} updated, ` +
          `${erased} erased, ${summary.skipped} already current; ` +
          `registry +${reg.added}/${reg.updated}`,
        )
      } else {
        log('  sync-in    : no resume files yet (first run on this sync folder)')
      }
    } catch (err) {
      // A bad/foreign file must not block startup — just skip the merge.
      log(`  sync-in    : skipped — ${(err as Error).message}`)
      recordProblem('sync', `merge at startup skipped: ${(err as Error).message}`)
    }
  }

  // ── HTTP server ──────────────────────────────────────────────────────────
  const app = createApp()
  const { ports, span } = portCandidates()
  const port = await findFreePort(ports, HOST, span)
  const ipUrl = `http://${HOST}${port === 80 ? '' : `:${port}`}`

  // ── The address we hand the user ─────────────────────────────────────────
  // A configured name is only used once we've confirmed it reaches THIS machine
  // (`.localhost` by definition; a `.local` name has to actually resolve to
  // loopback). A name whose hosts entry was never installed — or was removed by
  // a system cleanup — would otherwise open a browser tab that cannot connect,
  // with the app running perfectly behind it.
  const configuredName = settings.local_hostname.trim()
  const nameWorks = configuredName ? await resolvesToLoopback(configuredName) : false
  const url = nameWorks
    ? `http://${configuredName}${port === 80 ? '' : `:${port}`}`
    : ipUrl
  if (configuredName && !nameWorks) {
    log(`  address    : ${configuredName} does not resolve to this computer — using ${ipUrl}`)
  }

  // Read once and dropped, so nothing this process starts inherits it.
  const afterUpdate = !!process.env[RELAUNCH_ENV]?.trim()
  delete process.env[RELAUNCH_ENV]
  // A launch at sign-in runs in the tray only (see integration.ts).
  const background = !!process.env[BACKGROUND_ENV]?.trim()
  delete process.env[BACKGROUND_ENV]

  const server = app.listen(port, HOST, () => {
    log(`  server     : ${ipUrl}`)
    if (url !== ipUrl) log(`  address    : ${url}`)
    log('────────────────────────────────────────────────')
    log(background
      ? `Resume Studio is running at ${url} (started at sign-in; open it from the tray).`
      : `Resume Studio is running. Opening ${url} …`)
    log('Close this window (or press Ctrl-C) to stop the app.')
    // RESUME_NO_BROWSER lets a headless run (CI, a server, a smoke test) start
    // the app without trying to launch a GUI browser.
    if (process.env.RESUME_NO_BROWSER?.trim() || background) return
    if (!afterUpdate) { openBrowser(url); return }
    void waitForClient(Date.now(), RELAUNCH_TAB_WAIT_MS).then((seen) => {
      if (seen) log('Updated. The open browser tab reloads itself, so no new window.')
      else openBrowser(url)
    })
  })
  server.once('error', (err) => { void failStart(err, log) })

  // ── Periodic backup to the sync folder while running ─────────────────────
  // Owned by backupRuntime so the in-app Settings screen can reconfigure it
  // live when the user changes the folder.
  initBackupRuntime(log)
  reconfigureBackup(backupDir, intervalMs)

  // ── Optionally bring up the managed Docker LibreTranslate ────────────────
  // Best-effort + non-blocking: the editor must start whether or not Docker is
  // present. First run pulls a large image + models, so this can take minutes.
  if (settings.translate_docker) {
    log('  translate  : starting Docker LibreTranslate (first run downloads models — this can take minutes) …')
    void startTranslate().then((r) => log(`  translate  : ${r.message}`))
  }

  // ── Graceful shutdown ────────────────────────────────────────────────────
  let trayHandle: TrayHandle | null = null
  let shuttingDown = false
  const shutdown = (signal: string): void => {
    if (shuttingDown) return
    shuttingDown = true
    log(`Shutting down (${signal}) …`)
    // This ORDER is load-bearing. `kill()` only removes the tray icon, it does
    // not exit node. The final sync-folder write has to happen while the DB is
    // still open, and `closeDefaultDb` checkpoints the WAL so the .db left
    // behind is self-contained.
    trayHandle?.kill()
    flushBackup()
    stopBackup()
    closeDefaultDb()
    server.close(() => {
      log('Stopped cleanly.')
      logStream.end(() => process.exit(0))
    })
    // Hard cap: if something hangs, don't leave a zombie process behind.
    setTimeout(() => process.exit(0), 3000).unref()
  }

  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))
  // On Windows a closed console window arrives as SIGHUP/SIGBREAK on some shells.
  process.on('SIGHUP', () => shutdown('SIGHUP'))

  // ── Auto-updater (best-effort, desktop-only) ─────────────────────────────
  // Seed the updater runtime with where this build lives + a shutdown hook the
  // swap script needs. RESUME_NO_UPDATE disables the whole feature (headless/CI
  // / packaged-by-a-store deployments that shouldn't self-update).
  const updatesEnabled = !process.env.RESUME_NO_UPDATE?.trim()
  if (updatesEnabled) {
    // The portable build root = the folder holding node[.exe] + app/ + shims.
    // The shim exports RESUME_INSTALL_DIR; otherwise derive it from the client
    // dir (which is <installDir>/app/dist).
    const installDir = process.env.RESUME_INSTALL_DIR?.trim()
      || path.dirname(path.dirname(process.env.RESUME_CLIENT_DIR as string))
    initUpdateRuntime({
      appVersion: APP_VERSION,
      log,
      installer: createDesktopInstaller({ installDir, requestShutdown: () => shutdown('update'), log }),
      // Native popup so a manual tray "Check for updates" always gives feedback
      // (the tray has no browser to show an "up to date" message in).
      notify: (title, message) => notify(title, message, log),
      // Interactive Install/Cancel dialog when an update is found.
      confirmInstall: (title, message) => confirmInstall(title, message, log),
    })
    log(`  updates    : enabled (install dir: ${installDir})`)
  }

  // ── Menu entry + launch at sign-in ───────────────────────────────────────
  // Only for a packaged build: the shims export RESUME_INSTALL_DIR, and a run
  // from a source checkout must not leave a Start-menu entry pointing into it.
  const packagedDir = process.env.RESUME_INSTALL_DIR?.trim()
  if (packagedDir) {
    initDesktopIntegration({ installDir: packagedDir, dataDir: paths.dataDir, version: APP_VERSION, log })
    void reconcileDesktopIntegration()
  }

  // ── System-tray icon (version • Open • Check/Install • Quit) ──────────────
  // Non-blocking + best-effort: a tray failure never stops the server, and the
  // launcher window / Ctrl-C remains a working way to quit. With the tray, the
  // no-window (.vbs) launcher is fully usable — Quit lives in the tray.
  void startTray({
    onOpen: () => openBrowser(url),
    onQuit: () => shutdown('tray'),
    onCheck: () => handleCheckClick(),
    onInstall: () => handleInstallClick(),
    initialView: trayView(),
    log,
  }).then((h) => {
    trayHandle = h
    // Let the updater push its state (Check ↔ Install ↔ Downloading…) into the
    // tray menu item as it changes.
    if (h && updatesEnabled) setTrayRefresher((view) => h.setUpdate(view))
  })

  // ── Periodic update check (daily) + one shortly after boot ───────────────
  if (updatesEnabled) {
    setTimeout(() => { void runCheck() }, 10_000).unref()
    setInterval(() => { void runCheck() }, 24 * 60 * 60 * 1000).unref()
  }
}

main().catch((err) => { void failStart(err) })
