import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  integrationPaths, windowsShortcutSpec, linuxDesktopEntry, macLaunchAgentPlist, macShortcutBundle,
  desktopExecArg, initDesktopIntegration, desktopIntegrationStatus, setDesktopIntegration,
  reconcileDesktopIntegration, __resetDesktopIntegrationForTests, BACKGROUND_ENV, WINDOWS_SHORTCUT_SCRIPT,
} from '../../server/desktop/integration'

describe('integrationPaths', () => {
  it('uses the Start menu and its Startup folder on Windows', () => {
    const env = { APPDATA: 'C:\\Users\\a\\AppData\\Roaming' }
    expect(integrationPaths('menu', 'win32', env, 'C:\\Users\\a'))
      .toBe('C:\\Users\\a\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Resume Studio.lnk')
    expect(integrationPaths('login', 'win32', env, 'C:\\Users\\a'))
      .toBe('C:\\Users\\a\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\Resume Studio.lnk')
  })

  it('uses ~/Applications and a LaunchAgent on macOS', () => {
    expect(integrationPaths('menu', 'darwin', {}, '/Users/a')).toBe('/Users/a/Applications/Resume Studio.app')
    expect(integrationPaths('login', 'darwin', {}, '/Users/a'))
      .toBe('/Users/a/Library/LaunchAgents/no.cartavio.resumestudio.plist')
  })

  it('follows the XDG directories on Linux', () => {
    expect(integrationPaths('menu', 'linux', {}, '/home/a')).toBe('/home/a/.local/share/applications/resume-studio.desktop')
    expect(integrationPaths('login', 'linux', { XDG_CONFIG_HOME: '/cfg' }, '/home/a')).toBe('/cfg/autostart/resume-studio.desktop')
  })
})

describe('the entries themselves', () => {
  it('a Windows shortcut targets wscript.exe by name, and only the sign-in one asks for background', () => {
    const menu = windowsShortcutSpec('D:\\Apps\\Resume Studio\\', false)
    expect(menu.target).toBe('C:\\Windows\\System32\\wscript.exe')
    expect(menu.args).toBe('"D:\\Apps\\Resume Studio\\ResumeStudio-Windows.vbs"')
    expect(menu.icon).toBe('D:\\Apps\\Resume Studio\\ResumeStudio.ico')
    expect(windowsShortcutSpec('D:\\Apps\\Resume Studio', true).args).toMatch(/ \/background$/)
  })

  it('the PowerShell reads every path from the environment, never from interpolated text', () => {
    expect(WINDOWS_SHORTCUT_SCRIPT).not.toMatch(/[A-Z]:\\/)
    for (const v of ['RS_LNK', 'RS_TARGET', 'RS_ARGS', 'RS_DIR', 'RS_ICON']) {
      expect(WINDOWS_SHORTCUT_SCRIPT).toContain(`$env:${v}`)
    }
  })

  it('a Linux autostart entry starts quietly; the menu entry does not', () => {
    expect(linuxDesktopEntry('/opt/rs', true)).toContain(`Exec=env ${BACKGROUND_ENV}=1 "/opt/rs/resume-studio.sh"`)
    const menu = linuxDesktopEntry('/opt/rs', false)
    expect(menu).toContain('Exec="/opt/rs/resume-studio.sh"')
    expect(menu).not.toContain(BACKGROUND_ENV)
  })

  it('escapes an awkward folder name for the Exec line', () => {
    expect(desktopExecArg('/home/a/my "cv" $x 100%')).toBe('"/home/a/my \\\\"cv\\\\" \\\\$x 100%%"')
  })

  it('a LaunchAgent runs the launcher at load in the background, with the path XML-escaped', () => {
    const plist = macLaunchAgentPlist('/Users/a/R&D/Resume Studio')
    expect(plist).toContain('<string>/Users/a/R&amp;D/Resume Studio/resume-studio.sh</string>')
    expect(plist).toContain(`<key>${BACKGROUND_ENV}</key><string>1</string>`)
    expect(plist).toContain('<key>RunAtLoad</key><true/>')
  })

  it('the ~/Applications wrapper single-quotes the launcher path', () => {
    const { stub, plist } = macShortcutBundle("/Users/a/Bob's apps", '1.2.3')
    expect(stub).toContain(`exec '/Users/a/Bob'\\''s apps/resume-studio.sh'`)
    expect(plist).toContain('no.cartavio.resumestudio.shortcut')
  })
})

describe('turning entries on and off', () => {
  let home: string
  let dataDir: string
  const log = vi.fn()

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-integ-home-'))
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-integ-data-'))
  })
  afterEach(() => {
    __resetDesktopIntegrationForTests()
    fs.rmSync(home, { recursive: true, force: true })
    fs.rmSync(dataDir, { recursive: true, force: true })
  })

  function seed(installDir: string, platform: NodeJS.Platform = 'linux') {
    initDesktopIntegration({ installDir, dataDir, version: '1.0.0', log, platform, env: {}, home })
  }

  it('reports unsupported until the launcher seeds it', () => {
    expect(desktopIntegrationStatus()).toMatchObject({ supported: false, menuEntry: false, launchAtLogin: false })
  })

  it('reads its status back from the files, so a hand-deleted entry is off', async () => {
    seed('/opt/rs')
    await setDesktopIntegration('login', true)
    expect(desktopIntegrationStatus().launchAtLogin).toBe(true)
    fs.rmSync(desktopIntegrationStatus().loginPath as string)
    expect(desktopIntegrationStatus().launchAtLogin).toBe(false)
  })

  it('adds the menu entry on the first launch only — a removal sticks', async () => {
    seed('/opt/rs')
    await reconcileDesktopIntegration()
    expect(desktopIntegrationStatus()).toMatchObject({ menuEntry: true, launchAtLogin: false })
    await setDesktopIntegration('menu', false)
    await reconcileDesktopIntegration()
    expect(desktopIntegrationStatus().menuEntry).toBe(false)
  })

  it('never adds a sign-in launch on its own', async () => {
    seed('/opt/rs')
    await reconcileDesktopIntegration()
    await reconcileDesktopIntegration()
    expect(desktopIntegrationStatus().launchAtLogin).toBe(false)
  })

  it('repoints existing entries when the folder moved, and leaves absent ones absent', async () => {
    seed('/opt/old')
    await reconcileDesktopIntegration()
    await setDesktopIntegration('login', true)
    seed('/opt/new')
    await reconcileDesktopIntegration()
    const s = desktopIntegrationStatus()
    expect(fs.readFileSync(s.menuPath as string, 'utf8')).toContain('/opt/new/resume-studio.sh')
    expect(fs.readFileSync(s.loginPath as string, 'utf8')).toContain('/opt/new/resume-studio.sh')

    await setDesktopIntegration('login', false)
    seed('/opt/newer')
    await reconcileDesktopIntegration()
    expect(desktopIntegrationStatus().launchAtLogin).toBe(false)
  })

  it('on macOS, removes only a bundle it wrote', async () => {
    seed('/Applications/RS', 'darwin')
    const bundle = integrationPaths('menu', 'darwin', {}, home)
    fs.mkdirSync(path.join(bundle, 'Contents'), { recursive: true })
    fs.writeFileSync(path.join(bundle, 'Contents', 'Info.plist'), '<plist>someone else</plist>')
    await expect(setDesktopIntegration('menu', true)).rejects.toThrow(/not a Resume Studio shortcut/)
    await setDesktopIntegration('menu', false)
    expect(fs.existsSync(bundle)).toBe(true)

    fs.rmSync(bundle, { recursive: true })
    await setDesktopIntegration('menu', true)
    expect(desktopIntegrationStatus().menuEntry).toBe(true)
    await setDesktopIntegration('menu', false)
    expect(fs.existsSync(bundle)).toBe(false)
  })

  it('on Windows, hands the paths to PowerShell through the environment', async () => {
    const runPowerShell = vi.fn((_script: string, env: NodeJS.ProcessEnv) => {
      fs.writeFileSync(env.RS_LNK as string, 'lnk')
      return Promise.resolve()
    })
    initDesktopIntegration({
      installDir: 'D:\\RS', dataDir, version: '1.0.0', log, platform: 'win32', env: { APPDATA: home }, home, runPowerShell,
    })
    await setDesktopIntegration('login', true)
    const env = runPowerShell.mock.calls[0][1]
    expect(env.RS_ARGS).toBe('"D:\\RS\\ResumeStudio-Windows.vbs" /background')
    expect(desktopIntegrationStatus().launchAtLogin).toBe(true)
  })

  it('reports a shortcut PowerShell did not actually write as a failure', async () => {
    initDesktopIntegration({
      installDir: 'D:\\RS', dataDir, version: '1.0.0', log, platform: 'win32', env: { APPDATA: home }, home,
      runPowerShell: () => Promise.resolve(),
    })
    await expect(setDesktopIntegration('menu', true)).rejects.toThrow(/not created/)
  })
})
