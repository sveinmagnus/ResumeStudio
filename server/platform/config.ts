/**
 * Runtime path resolution for the desktop / self-deployed build.
 *
 * The web/VPS build never needed this — it ran from a checkout with `data/`
 * next to the server. A double-clickable desktop build can be launched from
 * anywhere (a Start-menu shortcut, a random folder), so its data must live in a
 * stable, per-user OS location that survives reinstalling/moving the app. This
 * module is the single source of truth for *where things go*.
 *
 * `resolvePaths` is the ONE answer to "where is the database" for every entry
 * point: the launcher, the server's corrupt-database message, the default
 * database in db.ts, settings.ts and the web-host updater all ask it. There used
 * to be a second resolver in db.ts, and with RESUME_DB_PATH unset the two
 * disagreed (the checkout's data/ against the OS app-data folder), so the
 * server's "this database is damaged" message could name a file that did not
 * exist.
 *
 * Everything here is a pure function of (env, platform, homedir) so it can be
 * unit-tested without touching the real filesystem.
 *
 * The rule, which differs by entry point because the builds do:
 *   RESUME_DB_PATH     the exact database file. Wins everywhere.
 *   RESUME_DATA_DIR    the folder for settings.json and the desktop log.
 *                      Desktop (RESUME_DESKTOP set): also the database's folder.
 *                      Web-host: webhostEnv.ts derives RESUME_DB_PATH from it.
 *                      Server from a checkout: NOT the database's folder — that
 *                      stays <checkout>/data, so a deployment that set
 *                      RESUME_DATA_DIR for settings never finds its database moved.
 *   RESUME_BACKUP_DIR  the sync folder (one JSON file per resume).
 */

import path from 'path'
import os from 'os'
import { fileURLToPath } from 'url'

// esbuild emits "" for import.meta.url in the CJS bundles, where the checkout
// default is never used (both bundles set RESUME_DB_PATH), so cwd stands in.
const moduleDir = import.meta.url ? path.dirname(fileURLToPath(import.meta.url)) : process.cwd()

/** The checkout's data/ folder: the database's home for `npm start` / `npm run dev`. */
export const CHECKOUT_DATA_DIR = path.join(moduleDir, '..', '..', 'data')

export interface RuntimePaths {
  /** Directory holding the live DB + log file. Always created on boot. */
  dataDir: string
  /** Absolute path to the SQLite file (or `:memory:`). */
  dbPath: string
  /**
   * True when no variable chose the database, so it sits in the checkout's
   * data/ folder — the one case where the server creates that folder itself
   * and tightens it to 0700.
   */
  dbIsCheckoutDefault: boolean
  /**
   * Directory the periodic JSON store-backup is written to, or null when sync
   * isn't configured. Typically a cloud-synced folder so the file rides to
   * other machines. NOT where the live DB lives — see the module doc / §8.
   */
  backupDir: string | null
  /** Plain-text startup/diagnostic log (there's no terminal for a GUI launch). */
  logFile: string
}

/** Trim + treat empty string as "unset". */
function clean(v: string | undefined): string | undefined {
  const t = v?.trim()
  return t ? t : undefined
}

/**
 * The per-user, OS-appropriate base directory for this app's private data.
 * Mirrors the platform conventions Electron's `app.getPath('userData')` would
 * later give us, so a future Electron migration lands on the same folder.
 *
 *   Windows  %APPDATA%\ResumeStudio              (roaming profile)
 *   macOS    ~/Library/Application Support/ResumeStudio
 *   Linux    $XDG_DATA_HOME/resume-studio  or  ~/.local/share/resume-studio
 */
export function defaultDataDir(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = os.homedir(),
): string {
  if (platform === 'win32') {
    const base = clean(env.APPDATA) ?? path.join(home, 'AppData', 'Roaming')
    return path.join(base, 'ResumeStudio')
  }
  if (platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'ResumeStudio')
  }
  // Linux / other POSIX — follow the XDG base-dir spec.
  const base = clean(env.XDG_DATA_HOME) ?? path.join(home, '.local', 'share')
  return path.join(base, 'resume-studio')
}

/**
 * Resolve every runtime path from env (+ optional platform/home overrides for
 * tests). Pure: creates nothing. The launcher is responsible for mkdir.
 */
export function resolvePaths(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = os.homedir(),
): RuntimePaths {
  const dataDir = clean(env.RESUME_DATA_DIR) ?? defaultDataDir(platform, env, home)
  const explicitDb = clean(env.RESUME_DB_PATH)
  const desktop = !!clean(env.RESUME_DESKTOP)
  const dbPath = explicitDb
    ?? (desktop ? path.join(dataDir, 'resume.db') : path.join(CHECKOUT_DATA_DIR, 'resume.db'))
  const backupDir = clean(env.RESUME_BACKUP_DIR) ?? null
  const logFile = path.join(dataDir, 'resume-studio.log')
  return { dataDir, dbPath, dbIsCheckoutDefault: !explicitDb && !desktop, backupDir, logFile }
}
