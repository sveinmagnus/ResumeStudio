/**
 * The desktop build's place in the operating system: an entry in the app menu
 * (Start menu, ~/Applications, the freedesktop menu) and, when asked, a launch
 * at sign-in.
 *
 * The build is a portable folder with no installer, so the APP adds these. The
 * OS is the record of what exists — a shortcut the person deleted by hand is
 * off, with no setting to disagree with it. The one thing kept on disk is
 * `desktop-integration.json` in the data folder: that the menu entry was
 * already offered (so deleting it sticks), and the folder the entries point at
 * (so moving the app folder repairs them on the next launch instead of leaving
 * shortcuts to nowhere).
 *
 * Launch at sign-in starts QUIETLY: the entry sets RESUME_BACKGROUND, and the
 * launcher then skips opening a browser. A browser tab at every login is a
 * window to close, not a convenience; the tray and the menu entry open it.
 *
 * Nothing a person typed reaches a command line: the Windows shortcut is made
 * by PowerShell reading its paths from the environment, and the other two
 * platforms are plain files written here.
 */

import fs from 'fs'
import path from 'path'
import os from 'os'
import { execFile } from 'child_process'

export type IntegrationKind = 'menu' | 'login'

export interface IntegrationStatus {
  supported: boolean
  platform: NodeJS.Platform
  menuEntry: boolean
  launchAtLogin: boolean
  /** Where each entry lives, for the Settings text. */
  menuPath: string | null
  loginPath: string | null
}

/** The env var a sign-in launch carries; the launcher reads and drops it. */
export const BACKGROUND_ENV = 'RESUME_BACKGROUND'

/** Bundle id of the ~/Applications wrapper — distinct from the real bundle's. */
const MAC_SHORTCUT_ID = 'no.cartavio.resumestudio.shortcut'
const MAC_LOGIN_LABEL = 'no.cartavio.resumestudio'

// ── Paths ────────────────────────────────────────────────────────────────────

export function integrationPaths(
  kind: IntegrationKind,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = os.homedir(),
): string {
  if (platform === 'win32') {
    const p = path.win32
    const appData = env.APPDATA?.trim() || p.join(home, 'AppData', 'Roaming')
    const programs = p.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs')
    return kind === 'menu'
      ? p.join(programs, 'Resume Studio.lnk')
      : p.join(programs, 'Startup', 'Resume Studio.lnk')
  }
  const p = path.posix
  if (platform === 'darwin') {
    return kind === 'menu'
      ? p.join(home, 'Applications', 'Resume Studio.app')
      : p.join(home, 'Library', 'LaunchAgents', `${MAC_LOGIN_LABEL}.plist`)
  }
  if (kind === 'menu') {
    const data = env.XDG_DATA_HOME?.trim() || p.join(home, '.local', 'share')
    return p.join(data, 'applications', 'resume-studio.desktop')
  }
  const config = env.XDG_CONFIG_HOME?.trim() || p.join(home, '.config')
  return p.join(config, 'autostart', 'resume-studio.desktop')
}

// ── Pure builders ────────────────────────────────────────────────────────────

/** What a Windows shortcut holds. Targets wscript.exe by name — never a file association. */
export function windowsShortcutSpec(installDir: string, background: boolean, systemRoot = 'C:\\Windows') {
  const dir = installDir.replace(/[\\/]+$/, '')
  return {
    target: path.win32.join(systemRoot, 'System32', 'wscript.exe'),
    args: `"${path.win32.join(dir, 'ResumeStudio-Windows.vbs')}"${background ? ' /background' : ''}`,
    workingDir: dir,
    icon: path.win32.join(dir, 'ResumeStudio.ico'),
  }
}

/** PowerShell that saves a .lnk from RS_* environment variables (no interpolated text). */
export const WINDOWS_SHORTCUT_SCRIPT = [
  '$ErrorActionPreference = "Stop"',
  '$s = New-Object -ComObject WScript.Shell',
  '$l = $s.CreateShortcut($env:RS_LNK)',
  '$l.TargetPath = $env:RS_TARGET',
  '$l.Arguments = $env:RS_ARGS',
  '$l.WorkingDirectory = $env:RS_DIR',
  '$l.IconLocation = $env:RS_ICON',
  '$l.Description = "Resume Studio"',
  '$l.Save()',
].join('; ')

function xmlEscape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** A single-quoted POSIX shell word. */
function shQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`
}

/**
 * One argument of a freedesktop `Exec=` line: double-quoted with the four
 * reserved characters backslashed, then string-escaped for the key file (a
 * backslash doubles again) and `%` doubled so it is not read as a field code.
 */
export function desktopExecArg(arg: string): string {
  const quoted = `"${arg.replace(/(["`$\\])/g, '\\$1')}"`
  return quoted.replace(/\\/g, '\\\\').replace(/%/g, '%%')
}

/** A freedesktop key-file value: no newlines, backslashes escaped. */
function desktopValue(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/[\r\n]/g, ' ')
}

export function linuxDesktopEntry(installDir: string, background: boolean): string {
  const launcher = desktopExecArg(path.posix.join(installDir, 'resume-studio.sh'))
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Resume Studio',
    'Comment=One master resume, targeted CVs',
    `Exec=${background ? `env ${BACKGROUND_ENV}=1 ` : ''}${launcher}`,
    `Icon=${desktopValue(path.posix.join(installDir, 'resume-studio.png'))}`,
    'Terminal=false',
    'Categories=Office;',
    ...(background ? ['X-GNOME-Autostart-enabled=true'] : []),
    '',
  ].join('\n')
}

export function macLaunchAgentPlist(installDir: string): string {
  const launcher = path.posix.join(installDir, 'resume-studio.sh')
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${MAC_LOGIN_LABEL}</string>
  <key>ProgramArguments</key><array>
    <string>/bin/sh</string>
    <string>${xmlEscape(launcher)}</string>
  </array>
  <key>EnvironmentVariables</key><dict>
    <key>${BACKGROUND_ENV}</key><string>1</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>ProcessType</key><string>Interactive</string>
</dict></plist>
`
}

/**
 * The ~/Applications wrapper: a real bundle (Launchpad and Spotlight index
 * bundles, and do not reliably follow a symlink) whose executable hands off to
 * the launcher in the install folder.
 */
export function macShortcutBundle(installDir: string, version: string): { plist: string; stub: string } {
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Resume Studio</string>
  <key>CFBundleIdentifier</key><string>${MAC_SHORTCUT_ID}</string>
  <key>CFBundleVersion</key><string>${xmlEscape(version)}</string>
  <key>CFBundleShortVersionString</key><string>${xmlEscape(version)}</string>
  <key>CFBundleExecutable</key><string>ResumeStudio</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
</dict></plist>
`
  const stub = `#!/bin/sh
# Opens the Resume Studio installed at the path below. Moving that folder
# repairs this shortcut on the app's next launch.
exec ${shQuote(path.posix.join(installDir, 'resume-studio.sh'))}
`
  return { plist, stub }
}

// ── Effects ──────────────────────────────────────────────────────────────────

export interface IntegrationContext {
  installDir: string
  dataDir: string
  version: string
  log: (msg: string) => void
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  home?: string
  /** Test seam for the Windows shortcut writer. */
  runPowerShell?: (script: string, env: NodeJS.ProcessEnv) => Promise<void>
}

let ctx: IntegrationContext | null = null

/** Seeded by the desktop launcher; until then every route reports unsupported. */
export function initDesktopIntegration(c: IntegrationContext): void {
  ctx = c
}

export function __resetDesktopIntegrationForTests(): void {
  ctx = null
}

function plat(c: IntegrationContext) { return c.platform ?? process.platform }
function where(c: IntegrationContext, kind: IntegrationKind): string {
  return integrationPaths(kind, plat(c), c.env ?? process.env, c.home ?? os.homedir())
}

function defaultRunPowerShell(script: string, env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { env, windowsHide: true, timeout: 20_000 },
      (err) => (err ? reject(err) : resolve()))
  })
}

/** Ours to delete: the wrapper we wrote, never a real app someone put there. */
function isOurMacBundle(bundle: string): boolean {
  try {
    return fs.readFileSync(path.join(bundle, 'Contents', 'Info.plist'), 'utf8').includes(MAC_SHORTCUT_ID)
  } catch {
    return false
  }
}

function exists(c: IntegrationContext, kind: IntegrationKind): boolean {
  const p = where(c, kind)
  if (plat(c) === 'darwin' && kind === 'menu') return isOurMacBundle(p)
  return fs.existsSync(p)
}

async function create(c: IntegrationContext, kind: IntegrationKind): Promise<void> {
  const p = where(c, kind)
  const platform = plat(c)
  const background = kind === 'login'
  if (platform === 'win32') {
    const env = c.env ?? process.env
    const spec = windowsShortcutSpec(c.installDir, background, env.SystemRoot?.trim() || 'C:\\Windows')
    fs.mkdirSync(path.win32.dirname(p), { recursive: true })
    await (c.runPowerShell ?? defaultRunPowerShell)(WINDOWS_SHORTCUT_SCRIPT, {
      ...env, RS_LNK: p, RS_TARGET: spec.target, RS_ARGS: spec.args, RS_DIR: spec.workingDir, RS_ICON: spec.icon,
    })
    if (!fs.existsSync(p)) throw new Error('the shortcut was not created')
    return
  }
  if (platform === 'darwin') {
    if (kind === 'login') {
      fs.mkdirSync(path.dirname(p), { recursive: true })
      fs.writeFileSync(p, macLaunchAgentPlist(c.installDir))
      return
    }
    if (fs.existsSync(p) && !isOurMacBundle(p)) {
      throw new Error(`${p} already exists and is not a Resume Studio shortcut`)
    }
    const { plist, stub } = macShortcutBundle(c.installDir, c.version)
    const contents = path.join(p, 'Contents')
    fs.mkdirSync(path.join(contents, 'MacOS'), { recursive: true })
    fs.mkdirSync(path.join(contents, 'Resources'), { recursive: true })
    fs.writeFileSync(path.join(contents, 'Info.plist'), plist)
    const stubPath = path.join(contents, 'MacOS', 'ResumeStudio')
    fs.writeFileSync(stubPath, stub)
    fs.chmodSync(stubPath, 0o755)
    const icon = path.join(c.installDir, 'Resume Studio.app', 'Contents', 'Resources', 'AppIcon.icns')
    if (fs.existsSync(icon)) fs.copyFileSync(icon, path.join(contents, 'Resources', 'AppIcon.icns'))
    return
  }
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, linuxDesktopEntry(c.installDir, background))
}

function remove(c: IntegrationContext, kind: IntegrationKind): void {
  const p = where(c, kind)
  if (plat(c) === 'darwin' && kind === 'menu') {
    if (isOurMacBundle(p)) fs.rmSync(p, { recursive: true, force: true })
    return
  }
  fs.rmSync(p, { force: true })
}

export function desktopIntegrationStatus(): IntegrationStatus {
  if (!ctx) {
    return {
      supported: false, platform: process.platform,
      menuEntry: false, launchAtLogin: false, menuPath: null, loginPath: null,
    }
  }
  return {
    supported: true,
    platform: plat(ctx),
    menuEntry: exists(ctx, 'menu'),
    launchAtLogin: exists(ctx, 'login'),
    menuPath: where(ctx, 'menu'),
    loginPath: where(ctx, 'login'),
  }
}

/** Turn one entry on or off. Throws with a readable message when the OS refuses. */
export async function setDesktopIntegration(kind: IntegrationKind, on: boolean): Promise<void> {
  if (!ctx) throw new Error('Desktop integration is only available in the desktop build.')
  if (on) await create(ctx, kind)
  else remove(ctx, kind)
  // Recorded either way: turning the menu entry OFF is also an answer to the
  // first-launch offer, and must not be undone by the next launch.
  writeState(ctx, { installDir: ctx.installDir, menuOffered: true })
}

// ── First launch and moved folders ──────────────────────────────────────────

interface IntegrationState { installDir: string; menuOffered: boolean }

const STATE_FILE = 'desktop-integration.json'

function readState(c: IntegrationContext): IntegrationState | null {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(c.dataDir, STATE_FILE), 'utf8')) as Partial<IntegrationState>
    return {
      installDir: typeof raw.installDir === 'string' ? raw.installDir : '',
      menuOffered: raw.menuOffered === true,
    }
  } catch {
    return null
  }
}

function writeState(c: IntegrationContext, s: IntegrationState): void {
  try {
    fs.writeFileSync(path.join(c.dataDir, STATE_FILE), JSON.stringify(s, null, 2))
  } catch (err) {
    c.log(`desktop integration: could not record state (${(err as Error).message})`)
  }
}

/**
 * Run once at boot, best-effort. The first launch adds the menu entry; a launch
 * from a different folder than last time rewrites whichever entries exist so
 * they point here. Never adds a sign-in launch on its own.
 */
export async function reconcileDesktopIntegration(): Promise<void> {
  const c = ctx
  if (!c) return
  const state = readState(c)
  try {
    if (!state?.menuOffered) {
      await create(c, 'menu')
      c.log(`  menu entry : added (${where(c, 'menu')})`)
    } else if (path.resolve(state.installDir) !== path.resolve(c.installDir)) {
      for (const kind of ['menu', 'login'] as const) {
        if (exists(c, kind)) await create(c, kind)
      }
      c.log('  menu entry : repointed at this folder')
    }
  } catch (err) {
    c.log(`desktop integration: ${(err as Error).message}`)
  }
  writeState(c, { installDir: c.installDir, menuOffered: true })
}
