import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  initUpdateRuntime, runCheck, runInstall, getUpdateStatus, trayView,
  setTrayRefresher, handleCheckClick, handleInstallClick, __resetUpdateRuntimeForTests,
  noteClientSeen, waitForClient, reportUpdateError, setAutoInstall, runRollback, isUpdateBusy,
  type UpdateInstaller, type UpdateRuntimeConfig,
} from '../../server/update/runtime'
import { buildSwapScript, createDesktopInstaller } from '../../server/desktop/installer'
import { assetNameFor } from '../../server/update/releases'

const base = {
  installDir: '/opt/Resume Studio',
  stagedDir: '/opt/Resume Studio/data/updates/2.0.0/extracted',
  stagingVersionDir: '/opt/Resume Studio/data/updates/2.0.0',
  pid: 4321,
}

describe('buildSwapScript (Windows)', () => {
  const manifest = { path: '/opt/Resume Studio/data/updates/2.0.0/update-manifest.txt', sha256: 'a'.repeat(64) }
  const s = buildSwapScript({ ...base, manifest, platform: 'win32' })
  /** The worker: the copy loop the visible (possibly elevated) window runs. */
  const w = s.extra!.find((f) => f.path.endsWith('apply-update-worker.ps1'))!.contents

  it('starts a HIDDEN coordinator through wscript, never powershell straight from node', () => {
    // Spawned detached from node, powershell.exe gets no console and exits at
    // once without running the script: 1.2.14-1.3.0 shut the app down for an
    // update that never began. wscript (a GUI program) starts it hidden with a
    // console of its own. Both by name, never by file association (the
    // "text editor" bug).
    expect(s.path.endsWith('apply-update.ps1')).toBe(true)
    expect(s.spawn.cmd).toBe('wscript.exe')
    const vbs = s.extra?.[0]
    expect(vbs?.path.endsWith('apply-update.vbs')).toBe(true)
    expect(s.spawn.args).toEqual([vbs!.path])
    expect(vbs!.contents).toContain(`powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""${s.path}""`)
    // 0 = hidden window, False = do not wait: wscript exits, PowerShell runs on.
    expect(vbs!.contents).toMatch(/, 0, False\r\n$/)
  })

  it('writes the started marker before anything else can fail', () => {
    const marker = s.contents.indexOf("Set-Content -LiteralPath (Join-Path $stage 'coordinator-started') -Value $PID")
    expect(marker).toBeGreaterThan(-1)
    expect(marker).toBeLessThan(s.contents.indexOf("Write-Log ('coordinator: started"))
    expect(marker).toBeLessThan(s.contents.indexOf('Get-Process -Name node'))
  })

  it('doubles a quote in the script path inside the VBScript string', () => {
    const q = buildSwapScript({ ...base, manifest, stagingVersionDir: 'C:\\a"b', platform: 'win32' })
    expect(q.extra![0].contents).toContain('C:\\a""b')
  })

  it('shows the person ONE window: the coordinator decides, then opens the worker elevated or not', () => {
    // A protected install used to show a plain console, then a second,
    // elevated one. Elevation needs a new process, so the step before it is
    // hidden and the worker — elevated only when needed — is the one window.
    const decide = s.contents.indexOf('$blocked = @($dirs | Where-Object { -not (Test-CanWrite $_) })')
    const open = s.contents.indexOf('  if (-not (Start-Worker $list $true $false)) { [void](Start-Worker $list $false $true) }')
    expect(decide).toBeGreaterThan(-1)
    expect(open).toBeGreaterThan(decide)
    expect(s.contents).toContain('  [void](Start-Worker $list $false $false)')
    // A declined prompt still runs the copy, in that same single window, flagged.
    expect(s.contents).toContain(`.Replace('@@DECLINED@@', [string]$declined)`)
    // The app comes back from the UNELEVATED coordinator, never as administrator.
    expect(s.contents).toContain(`Start-Process -FilePath 'wscript.exe'`)
    expect(w).not.toContain('wscript.exe')
  })

  it('waits on processes running the INSTALLED node.exe, never a bare PID', () => {
    // The launcher's freed PID can be reassigned within the shutdown handoff,
    // and `Wait-Process -Id <pid> -Timeout 60` then waited a full minute on the
    // stranger (a real update spent ~70s on a ~10s swap). The true condition is
    // that nothing still executes the installed node.exe.
    expect(s.contents).not.toContain('Wait-Process')
    expect(s.contents).toContain(`Join-Path $dst 'node.exe'`)
    expect(s.contents).toContain('Get-Process -Name node')
    expect(s.contents).toContain('$_.Path -eq $nodeDst')
    expect(s.contents).not.toContain('tasklist')
    expect(s.contents).not.toContain('robocopy')
    expect(w).toContain('Copy-Verified $rel $from $target')
    // Ascii progress bar
    expect(w).toContain("'#' * $fill")
    // Paths embedded as single-quoted PS literals.
    expect(s.contents).toContain(`$dst = '/opt/Resume Studio'`)
  })

  it('renames a locked destination aside instead of burning the retry budget', () => {
    // A locked file can still be renamed on Windows; without this, node.exe
    // once failed all 40 retries and was SKIPPED — new app on the old binary.
    expect(w).toContain(`Move-Item -LiteralPath $target -Destination ($target + '.updater-old')`)
    // Leftovers are swept on the next run (and best-effort at the end).
    expect(s.contents).toContain(`-Filter '*.updater-old'`)
  })

  it('treats access DENIED as a rights problem, not a lock: no retries, one elevation prompt', () => {
    // An install under Program Files lets the user overwrite files they own
    // but not CREATE one in the Administrators-owned folder, so every file new
    // in a release (ResumeStudio.ico, the new .vbs shims) used to burn 20s of
    // "retrying a lock" and then land in the warning.
    expect(w).toContain('$denied = $ex -is [System.UnauthorizedAccessException]')
    expect(w).toContain('$script:needAdmin += $rel')
    expect(w).toContain('if (-not $denied) { Start-Sleep -Milliseconds 500 }')
    // The worker runs elevated, once, its code on the command line…
    expect(s.contents).toContain(`Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait`)
    expect(s.contents).toContain(`'-EncodedCommand'`)
    expect(s.contents).not.toContain('$PSCommandPath')
    // …running the SAME copy loop either way (rename-aside included)…
    expect(w).toContain('$todo = @(Get-Content -LiteralPath (Join-Path $stage $Worker)')
    expect(w).toContain('Copy-UpdateFiles $todo')
    // …granting the ORIGINAL account (by SID — the elevated process may be a
    // different admin) Modify, so later updates don't prompt again.
    expect(s.contents).toContain('[Security.Principal.WindowsIdentity]::GetCurrent().User.Value')
    expect(w).toContain(`icacls.exe $dst /grant ('*' + $GrantSid + ':(OI)(CI)M')`)
    // A declined prompt is verified by comparison, so those files still warn.
    expect(s.contents).toContain('$a.LastWriteTimeUtc -ne $b.LastWriteTimeUtc) { $script:failed += $rel }')
  })

  it('probes write access BEFORE copying, so a protected install asks once up front', () => {
    // Asking only when a copy failed meant the prompt arrived partway through;
    // asking on EVERY update would prompt an install the account can already
    // write to (outside Program Files, or after the first grant), and lock out
    // a standard user with no admin password. The probe decides.
    // The probe runs in the coordinator, before any worker copies a file.
    expect(s.contents).toContain('$blocked = @($dirs | Where-Object { -not (Test-CanWrite $_) })')
    // A declined up-front prompt is not asked again by the backstop.
    expect(w).toContain('if ($Declined) { $script:failed += $script:needAdmin } else {')
    expect(s.contents).toContain('if (Start-Worker $need $true $false) { Confirm-Landed $needed }')
    // A folder not created yet is judged where it would be made.
    expect(s.contents).toContain('while ($dir -and -not (Test-Path -LiteralPath $dir)) { $dir = Split-Path -Parent $dir }')
  })

  it('reports files it could not update instead of finishing silently', () => {
    expect(w).toContain('$script:failed += $rel')
    expect(w).toContain('could not be updated')
  })

  it('relaunches WINDOWLESS via wscript.exe + the no-window .vbs shim, trying the current name then the legacy one', () => {
    // wscript invoked by name (not by file association — the "text editor"
    // bug class), running the .vbs shim that starts node.exe hidden. A
    // tray-initiated update must not leave the app behind a console window.
    // Both shim names are load-bearing: the current one going forward, the
    // legacy one because builds ≤1.2.1 shipped only that file.
    expect(s.contents).toContain(`Join-Path $dst 'ResumeStudio-Windows.vbs'`)
    expect(s.contents).toContain(`Join-Path $dst 'Resume Studio (no window).vbs'`)
    expect(s.contents).toContain(`Start-Process -FilePath 'wscript.exe' -ArgumentList ('"' + $vbs + '"')`)
  })

  it('falls back to the console .cmd via cmd /c when the .vbs is missing', () => {
    expect(s.contents).toContain('if (Test-Path -LiteralPath $vbs)')
    expect(s.contents).toContain('$env:ComSpec')
    expect(s.contents).toContain('Resume Studio.cmd')
  })
})

describe('buildSwapScript (POSIX)', () => {
  const s = buildSwapScript({ ...base, platform: 'linux' })

  it('writes a .sh spawned via sh', () => {
    expect(s.path.endsWith('apply-update.sh')).toBe(true)
    expect(s.spawn).toEqual({ cmd: 'sh', args: [s.path] })
  })

  it('waits BOUNDED on an identity-checked PID, copies, relaunches, cleans staging', () => {
    // `while kill -0 pid` was unbounded AND blind to PID reuse — a freed PID
    // taken by a long-lived process would stall the update forever. The wait
    // must confirm the PID still names a node process and give up after a cap.
    expect(s.contents).not.toContain('kill -0')
    expect(s.contents).toContain('ps -p 4321 -o comm=')
    expect(s.contents).toContain('grep -q node')
    expect(s.contents).toContain('[ "$n" -lt 60 ]')
    expect(s.contents).toContain('cp -R')
    // Linux launcher name
    expect(s.contents).toContain('resume-studio.sh')
    expect(s.contents).toContain('nohup')
    expect(s.contents).toContain('rm -rf')
  })

  it('uses the .command launcher on macOS', () => {
    const mac = buildSwapScript({ ...base, platform: 'darwin' })
    expect(mac.contents).toContain('Resume Studio.command')
  })

  it('single-quote-escapes paths to survive spaces', () => {
    // The install dir has a space; it must be single-quoted in the script.
    expect(s.contents).toContain(`'/opt/Resume Studio'`)
  })
})

describe('runCheck → manual-check popup (announce)', () => {
  afterEach(() => { __resetUpdateRuntimeForTests(); vi.unstubAllGlobals() })

  function wire(notify: (t: string, m: string) => void) {
    initUpdateRuntime({
      appVersion: '0.0.1', log: () => {},
      notify,
      installer: createDesktopInstaller({ installDir: '/tmp/rs', requestShutdown: () => {}, log: () => {} }),
    })
    // Same version → up to date.
    vi.stubGlobal('fetch', (async () => new Response(
      JSON.stringify({ tag_name: 'v0.0.1', assets: [] }), { status: 200 },
    )) as unknown as typeof fetch)
  }

  it('pops a result on a manual check but stays silent on a background check', async () => {
    const notify = vi.fn()
    wire(notify)

    // Daily/background → no popup
    await runCheck(false)
    expect(notify).not.toHaveBeenCalled()

    // Manual tray click → popup
    await runCheck(true)
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify.mock.calls[0][1]).toMatch(/latest version/i)
  })

  it('announces an error result when the check fails', async () => {
    const notify = vi.fn()
    initUpdateRuntime({
      appVersion: '0.0.1', log: () => {},
      notify,
      installer: createDesktopInstaller({ installDir: '/tmp/rs', requestShutdown: () => {}, log: () => {} }),
    })
    vi.stubGlobal('fetch', (async () => new Response('nope', { status: 500 })) as unknown as typeof fetch)

    await runCheck(true)
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify.mock.calls[0][1]).toMatch(/could not check/i)
  })
})

describe('runCheck → Install/Cancel offer when an update is found', () => {
  afterEach(() => { __resetUpdateRuntimeForTests(); vi.unstubAllGlobals() })

  /**
   * Wire a release the updater considers installable. `withChecksum: false`
   * models a release that publishes no `.sha256` sidecar — the updater refuses
   * to install those (fail-closed), so no Install offer should be made.
   */
  function wireUpdate(
    confirmInstall: (t: string, m: string) => Promise<boolean>,
    notify = vi.fn(),
    withChecksum = true,
  ) {
    initUpdateRuntime({
      appVersion: '0.0.1', log: () => {},
      notify, confirmInstall,
      installer: createDesktopInstaller({ installDir: '/tmp/rs', requestShutdown: () => {}, log: () => {} }),
    })
    const asset = assetNameFor()
    const url = `https://github.com/sveinmagnus/resumestudio/releases/download/v9.9.9/${asset}`
    const assets = [{ name: asset, browser_download_url: url }]
    if (withChecksum) {
      assets.push({ name: `${asset}.sha256`, browser_download_url: `${url}.sha256` })
      assets.push({ name: `${asset}.sha256.sig`, browser_download_url: `${url}.sha256.sig` })
    }
    vi.stubGlobal('fetch', (async () => new Response(JSON.stringify({
      tag_name: 'v9.9.9',
      assets,
    }), { status: 200 })) as unknown as typeof fetch)
    return notify
  }

  it('prompts "New version X available" and does not install on Cancel', async () => {
    // User clicks Cancel
    const confirm = vi.fn(async (_title: string, _message: string) => false)
    wireUpdate(confirm)
    await runCheck(true)
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(confirm.mock.calls[0][1]).toMatch(/new version 9\.9\.9 available/i)
  })

  it('de-dups the daily (background) offer per version, but a manual check always prompts', async () => {
    const confirm = vi.fn(async (_title: string, _message: string) => false)
    wireUpdate(confirm)
    // Background → offers once
    await runCheck(false)
    // Same version again → no re-offer
    await runCheck(false)
    expect(confirm).toHaveBeenCalledTimes(1)
    // Manual → always offers
    await runCheck(true)
    expect(confirm).toHaveBeenCalledTimes(2)
  })

  it('does not offer to install a release that publishes no checksum', async () => {
    // Fail-closed: an unverifiable release must never render an Install prompt
    // (stageUpdate would refuse it anyway). The user is told to fetch it by hand.
    const confirm = vi.fn(async () => true)
    const notify = wireUpdate(confirm, vi.fn(), false)
    await runCheck(true)
    expect(confirm).not.toHaveBeenCalled()
    expect(notify.mock.calls[0][1]).toMatch(/no published checksum/i)
    expect(getUpdateStatus()).toMatchObject({ downloadable: false, buildMissing: false })
  })
})

describe('a release with no build for this computer yet', () => {
  afterEach(() => { __resetUpdateRuntimeForTests(); vi.unstubAllGlobals() })

  it('says so to someone who asked, stays quiet on the daily check, and offers nothing', async () => {
    const notify = vi.fn()
    const confirm = vi.fn(async () => true)
    initUpdateRuntime({
      appVersion: '0.0.1', log: () => {}, notify, confirmInstall: confirm,
      installer: createDesktopInstaller({ installDir: '/tmp/rs', requestShutdown: () => {}, log: () => {} }),
    })
    vi.stubGlobal('fetch', (async (url: string) => new Response(JSON.stringify(
      String(url).includes('/releases/latest') ? { tag_name: 'v9.9.9', assets: [] } : [],
    ), { status: 200 })) as unknown as typeof fetch)
    await runCheck(false)
    expect(notify).not.toHaveBeenCalled()
    await runCheck(true)
    expect(notify.mock.calls[0][1]).toMatch(/no build for this computer yet/)
    expect(confirm).not.toHaveBeenCalled()
    expect(getUpdateStatus()).toMatchObject({ updateAvailable: true, downloadable: false, buildMissing: true })
    expect(trayView()).toMatchObject({ installEnabled: false, installTitle: expect.stringMatching(/no build for this computer yet/) as string })
  })
})

// ─── Reported version ────────────────────────────────────────────────────────

describe('getUpdateStatus() — currentVersion', () => {
  afterEach(() => { __resetUpdateRuntimeForTests?.(); vi.unstubAllEnvs() })

  it('reports the app version even when the updater is unconfigured', () => {
    // Regression: this used to fall back to a literal '0.0.0' whenever the
    // updater runtime was not initialised (dev, `npm run desktop`, VPS), so the
    // Settings → Version tab claimed v0.0.0 while the app knew its real
    // version. It must fall back to APP_VERSION instead.
    vi.stubEnv('RESUME_APP_VERSION', '')
    expect(getUpdateStatus().currentVersion).not.toBe('0.0.0')
    expect(getUpdateStatus().currentVersion).toMatch(/^\d+\.\d+\.\d+/)
  })

  it('prefers an explicit RESUME_APP_VERSION (the published build stamps it)', () => {
    vi.stubEnv('RESUME_APP_VERSION', '9.9.9')
    expect(getUpdateStatus().currentVersion).toBe('9.9.9')
  })
})

/*
 * The tray view and the click handlers — the user's ONLY window into the
 * updater, and until now the largest untested block in the module (35 unreached
 * mutants in trayView alone). Everything below drives the real state machine
 * through the public surface: a wired runtime, a stubbed GitHub answer, and the
 * tray refresher as the observer.
 */
describe('trayView — every state the user can see', () => {
  afterEach(() => { __resetUpdateRuntimeForTests(); vi.unstubAllGlobals() })

  const wireRelease = (over: { withChecksum?: boolean; tag?: string } = {}) => {
    const decline = () => Promise.resolve(false)
    initUpdateRuntime({
      appVersion: '0.0.1', log: () => {},
      confirmInstall: decline,
      installer: createDesktopInstaller({ installDir: '/tmp/rs', requestShutdown: () => {}, log: () => {} }),
    })
    const asset = assetNameFor()
    const tag = over.tag ?? 'v9.9.9'
    const url = `https://github.com/sveinmagnus/resumestudio/releases/download/${tag}/${asset}`
    const assets = [{ name: asset, browser_download_url: url }]
    if (over.withChecksum !== false) {
      assets.push({ name: `${asset}.sha256`, browser_download_url: `${url}.sha256` })
      assets.push({ name: `${asset}.sha256.sig`, browser_download_url: `${url}.sha256.sig` })
    }
    vi.stubGlobal('fetch', (async () => new Response(
      JSON.stringify({ tag_name: tag, assets }), { status: 200 },
    )) as unknown as typeof fetch)
  }

  it('offers both items at rest: Check enabled, Install disabled', () => {
    initUpdateRuntime({ appVersion: '0.0.1', log: () => {}, installer: createDesktopInstaller({ installDir: '/tmp/rs', requestShutdown: () => {}, log: () => {} }) })
    expect(trayView()).toMatchObject({
      checkTitle: 'Check for updates', checkEnabled: true,
      installTitle: 'Install update', installEnabled: false,
    })
  })

  it('enables Install, NAMING the version, once an installable update is found', async () => {
    wireRelease()
    await runCheck(false)
    expect(trayView()).toMatchObject({
      installTitle: 'Install update (v9.9.9)', installEnabled: true, checkEnabled: true,
    })
  })

  it('keeps Install DISABLED for a release with no checksum, and says why', async () => {
    // Fail-closed: newer version, nothing to verify it against. The title
    // points at the manual path rather than pretending no update exists.
    wireRelease({ withChecksum: false })
    await runCheck(false)
    expect(trayView()).toMatchObject({ installEnabled: false })
    expect(trayView().installTitle).toMatch(/download manually/)
  })

  it('enables Install for an OLDER release when only that one has a build here', async () => {
    initUpdateRuntime({
      appVersion: '0.0.1', log: () => {},
      confirmInstall: () => Promise.resolve(false),
      installer: createDesktopInstaller({ installDir: '/tmp/rs', requestShutdown: () => {}, log: () => {} }),
    })
    const asset = assetNameFor()
    const withBuild = (tag: string) => ({
      tag_name: tag,
      assets: [
        { name: asset, browser_download_url: `https://github.com/x/y/releases/download/${tag}/${asset}` },
        { name: `${asset}.sha256`, browser_download_url: `https://github.com/x/y/releases/download/${tag}/${asset}.sha256` },
        { name: `${asset}.sha256.sig`, browser_download_url: `https://github.com/x/y/releases/download/${tag}/${asset}.sha256.sig` },
      ],
    })
    vi.stubGlobal('fetch', (async (url: string) => new Response(JSON.stringify(
      String(url).includes('/releases/latest')
        ? { tag_name: 'v9.9.9', assets: [] }
        : [{ tag_name: 'v9.9.9', assets: [] }, withBuild('v9.9.8')],
    ), { status: 200 })) as unknown as typeof fetch)
    await runCheck(false)
    expect(trayView()).toMatchObject({ installTitle: 'Install update (v9.9.8)', installEnabled: true })
    expect(getUpdateStatus()).toMatchObject({
      latestVersion: '9.9.9', installVersion: '9.9.8', downloadable: true, updateAvailable: true,
    })
  })

  it('disables Check while a check is in flight, and re-enables after', async () => {
    // The refresher observes every transition, so the mid-flight view is
    // captured without racing the check.
    wireRelease()
    const seen: string[] = []
    setTrayRefresher((v) => { seen.push(`${v.checkTitle}|${v.checkEnabled}`) })
    await runCheck(false)
    expect(seen).toContain('Checking for updates…|false')
    expect(trayView().checkEnabled).toBe(true)
  })

  it('pushes the CURRENT view the moment a refresher registers', () => {
    initUpdateRuntime({ appVersion: '0.0.1', log: () => {}, installer: createDesktopInstaller({ installDir: '/tmp/rs', requestShutdown: () => {}, log: () => {} }) })
    const fn = vi.fn()
    setTrayRefresher(fn)
    expect(fn).toHaveBeenCalledTimes(1)
    expect(fn.mock.calls[0][0].versionLabel).toMatch(/^Cartavio Resume Studio /)
  })

  it('stops pushing once unregistered', async () => {
    wireRelease()
    const fn = vi.fn()
    setTrayRefresher(fn)
    setTrayRefresher(null)
    const before = fn.mock.calls.length
    await runCheck(false)
    expect(fn.mock.calls.length).toBe(before)
  })
})

describe('the click handlers', () => {
  afterEach(() => { __resetUpdateRuntimeForTests(); vi.unstubAllGlobals() })

  it('Install is a no-op with nothing staged or available', () => {
    const requestShutdown = vi.fn()
    initUpdateRuntime({ appVersion: '0.0.1', log: () => {}, installer: createDesktopInstaller({ installDir: '/tmp/rs', requestShutdown: requestShutdown, log: () => {} }) })
    handleInstallClick()
    expect(requestShutdown).not.toHaveBeenCalled()
    expect(getUpdateStatus().state).toBe('idle')
  })

  it('Check runs a MANUAL check — the result pops even when up to date', async () => {
    const notify = vi.fn()
    initUpdateRuntime({
      appVersion: '0.0.1', log: () => {}, notify,
      installer: createDesktopInstaller({ installDir: '/tmp/rs', requestShutdown: () => {}, log: () => {} }),
    })
    vi.stubGlobal('fetch', (async () => new Response(
      JSON.stringify({ tag_name: 'v0.0.1', assets: [] }), { status: 200 },
    )) as unknown as typeof fetch)
    handleCheckClick()
    await vi.waitFor(() => expect(notify).toHaveBeenCalled())
    expect(getUpdateStatus().state).toBe('uptodate')
  })
})

describe('runInstall — the checksum rejection, end to end', () => {
  // stageUpdate resolves its staging root from RESUME_DATA_DIR. Left unstubbed,
  // this test wrote a real `updates/9.9.9/` into the developer's actual
  // %APPDATA%\ResumeStudio — one was found on a live machine.
  let scratch: string
  beforeEach(() => {
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-update-test-'))
    vi.stubEnv('RESUME_DATA_DIR', scratch)
  })
  afterEach(() => {
    __resetUpdateRuntimeForTests()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    fs.rmSync(scratch, { recursive: true, force: true })
  })

  it('rejects a download whose checksum does not verify, and installs NOTHING', async () => {
    /*
     * The universal fetch stub answers every URL with the release JSON — so the
     * archive downloads "successfully" and then fails verification, which is
     * exactly what a tampered or corrupted asset looks like. The promise under
     * test: the failure is loud, names the checksum, and the state machine
     * lands in `error` without ever reaching the swap script (nothing spawned,
     * no shutdown requested).
     */
    const requestShutdown = vi.fn()
    initUpdateRuntime({
      appVersion: '0.0.1', log: () => {},
      confirmInstall: () => Promise.resolve(false),
      installer: createDesktopInstaller({ installDir: '/tmp/rs', requestShutdown: requestShutdown, log: () => {} }),
    })
    const asset = assetNameFor()
    const url = `https://github.com/sveinmagnus/resumestudio/releases/download/v9.9.9/${asset}`
    vi.stubGlobal('fetch', (async () => new Response(JSON.stringify({
      tag_name: 'v9.9.9',
      assets: [
        { name: asset, browser_download_url: url },
        { name: `${asset}.sha256`, browser_download_url: `${url}.sha256` },
        { name: `${asset}.sha256.sig`, browser_download_url: `${url}.sha256.sig` },
      ],
    }), { status: 200 })) as unknown as typeof fetch)

    await runCheck(false)
    expect(getUpdateStatus()).toMatchObject({ state: 'available', downloadable: true, latestVersion: '9.9.9' })

    await runInstall()
    const status = getUpdateStatus()
    expect(status.state).toBe('error')
    expect(status.error).toMatch(/checksum|failed/i)
    expect(requestShutdown).not.toHaveBeenCalled()
    // And the tray reflects it: back to a plain disabled Install.
    expect(trayView().installEnabled).toBe(false)
  })
})

describe('waitForClient — the relaunch reuses an open tab', () => {
  afterEach(() => { __resetUpdateRuntimeForTests() })

  it('resolves true as soon as a page checks in', async () => {
    const since = Date.now()
    const waiting = waitForClient(since, 2_000, 10)
    setTimeout(() => noteClientSeen(), 30)
    await expect(waiting).resolves.toBe(true)
  })

  it('resolves false when no page checks in before the deadline', async () => {
    await expect(waitForClient(Date.now(), 60, 10)).resolves.toBe(false)
  })

  it('does not count a check-in from before the wait began', async () => {
    noteClientSeen()
    const since = Date.now() + 1
    await expect(waitForClient(since, 60, 10)).resolves.toBe(false)
  })
})

/*
 * The state machine driven through an installer the test controls, so a
 * download can be held open and what reached the installer can be read back.
 */
describe('the update state machine', () => {
  afterEach(() => { __resetUpdateRuntimeForTests(); vi.unstubAllGlobals(); vi.useRealTimers() })

  type Asset = { name: string; browser_download_url: string }
  const assetsFor = (tag: string, suffixes = ['', '.sha256', '.sha256.sig']): Asset[] => suffixes.map((s) => ({
    name: `${assetNameFor()}${s}`,
    browser_download_url: `https://github.com/x/y/releases/download/${tag}/${assetNameFor()}${s}`,
  }))
  const release = (tag: string, assets: Asset[] = assetsFor(tag), over: object = {}) => ({ tag_name: tag, assets, ...over })

  /** GitHub's two answers: the latest release, and the list the fallback is picked from. */
  function stubGithub(latest: object, list: object[] = []) {
    const fetchMock = vi.fn(async (url: string) => new Response(
      JSON.stringify(String(url).includes('/releases/latest') ? latest : list), { status: 200 },
    ))
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  function wire(installer: Partial<UpdateInstaller> = {}, over: Partial<UpdateRuntimeConfig> = {}) {
    const install = vi.fn<UpdateInstaller['install']>(() => Promise.resolve())
    initUpdateRuntime({
      appVersion: '1.0.0', log: () => {},
      installer: { assetName: assetNameFor(), install, ...installer },
      ...over,
    })
    return install
  }

  /** An installer that stays in its download until the test ends it. */
  function heldInstall() {
    let finish = () => {}
    let progress: (fraction: number) => void = () => {}
    const install = vi.fn<UpdateInstaller['install']>((_target, onProgress) => {
      progress = onProgress
      return new Promise<void>((resolve) => { finish = resolve })
    })
    return { install, finish: () => finish(), progress: (f: number) => progress(f) }
  }

  describe('a build that never wired the updater', () => {
    it('answers every action with a refusal, and never asks GitHub', async () => {
      const fetchMock = stubGithub(release('v9.9.9'))
      expect(setAutoInstall(true)).toBe(false)
      expect(runRollback()).toBe(false)
      await expect(runInstall()).resolves.toBeUndefined()
      expect(await runCheck(true)).toMatchObject({ supported: false, state: 'idle' })
      expect(fetchMock).not.toHaveBeenCalled()
    })
  })

  describe('what the status says', () => {
    it('claims no update before the first check', () => {
      wire()
      expect(getUpdateStatus()).toMatchObject({
        state: 'idle', updateAvailable: false, latestVersion: null, notes: '', htmlUrl: null, lastCheckedAt: null,
      })
    })

    it('carries the notes and the release page once an update is found', async () => {
      const page = 'https://github.com/x/y/releases/tag/v9.9.9'
      stubGithub(release('v9.9.9', undefined, { body: 'What changed', html_url: page }))
      wire()
      expect(await runCheck()).toMatchObject({ notes: 'What changed', htmlUrl: page })
    })

    it('falls back to the version the app knows when the configured one is blank', () => {
      wire({}, { appVersion: '  ' })
      expect(getUpdateStatus().currentVersion).toMatch(/^\d+\.\d+\.\d+/)
    })

    it('shows a failure reported from outside a check, and drops it once something new is under way', () => {
      wire({ rollback: { version: () => '0.9.0', run: () => {} } })
      reportUpdateError('Version 1.1.0 did not start, so 1.0.0 was restored.')
      expect(getUpdateStatus()).toMatchObject({
        state: 'error', error: 'Version 1.1.0 did not start, so 1.0.0 was restored.',
      })
      expect(runRollback()).toBe(true)
      expect(getUpdateStatus()).toMatchObject({ state: 'applying', error: null })
    })

    it('a rollback that cannot start says so and leaves the updater usable', async () => {
      // "applying" with no restart coming would refuse every later action.
      const run = vi.fn(() => { throw new Error('ENOSPC: no space left on device') })
      stubGithub(release('v9.9.9'))
      wire({ rollback: { version: () => '0.9.0', run } })
      expect(runRollback()).toBe(false)
      expect(getUpdateStatus()).toMatchObject({ state: 'error', error: 'Could not go back to the earlier version.' })
      expect(isUpdateBusy()).toBe(false)
      expect(await runCheck(true)).toMatchObject({ state: 'available', error: null })
    })

    it('asks again about administrator rights once a minute has passed, since the folder can change', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      let blocked = true
      stubGithub(release('v9.9.9'))
      wire({ needsElevation: () => blocked })
      await runCheck()
      expect(getUpdateStatus().needsElevation).toBe(true)
      blocked = false
      vi.setSystemTime(Date.now() + 59_000)
      expect(getUpdateStatus().needsElevation).toBe(true)
      vi.setSystemTime(Date.now() + 2_000)
      expect(getUpdateStatus().needsElevation).toBe(false)
    })
  })

  describe('one thing at a time', () => {
    it('a second check while one is running asks GitHub nothing', async () => {
      let answer: (r: Response) => void = () => {}
      const fetchMock = vi.fn(() => new Promise<Response>((resolve) => { answer = resolve }))
      vi.stubGlobal('fetch', fetchMock)
      wire()
      const first = runCheck()
      expect(isUpdateBusy()).toBe(true)
      expect((await runCheck()).state).toBe('checking')
      expect(fetchMock).toHaveBeenCalledTimes(1)
      answer(new Response(JSON.stringify(release('v1.0.0')), { status: 200 }))
      expect((await first).state).toBe('uptodate')
      expect(isUpdateBusy()).toBe(false)
    })

    it('a download in progress refuses a second install, a check and going back', async () => {
      const held = heldInstall()
      const rollback = vi.fn()
      const fetchMock = stubGithub(release('v9.9.9'))
      wire({ install: held.install, rollback: { version: () => '0.9.0', run: rollback } })
      await runCheck()
      const installing = runInstall()
      const asked = fetchMock.mock.calls.length

      await runInstall()
      await runCheck()
      expect(runRollback()).toBe(false)

      expect(held.install).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledTimes(asked)
      expect(rollback).not.toHaveBeenCalled()
      expect(getUpdateStatus().state).toBe('downloading')
      held.finish()
      await installing
    })
  })

  describe('the tray while an install runs', () => {
    it('locks both items and shows the download from its first percent, then the restart', async () => {
      const held = heldInstall()
      stubGithub(release('v9.9.9'))
      wire({ install: held.install })
      await runCheck()
      const titles: string[] = []
      setTrayRefresher((v) => { titles.push(v.installTitle) })
      const installing = runInstall()
      expect(trayView()).toMatchObject({ checkEnabled: false, installEnabled: false })

      held.progress(0.01)
      expect(titles.at(-1)).toMatch(/ 1%$/)
      held.progress(0.42)
      expect(titles.at(-1)).toMatch(/ 42%$/)

      held.finish()
      await installing
      expect(trayView()).toMatchObject({ checkEnabled: false, installEnabled: false })
      expect(trayView().installTitle).toMatch(/restarting/)
    })

    it('installs on a build with no tray at all', async () => {
      stubGithub(release('v9.9.9'))
      wire({ install: (_target, onProgress) => { onProgress(0.5); return Promise.resolve() } })
      await runCheck()
      await runInstall()
      expect(getUpdateStatus()).toMatchObject({ state: 'applying', error: null, progress: 0.5 })
    })
  })

  describe('what may be installed', () => {
    it.each([
      ['a checksum', ['', '.sha256.sig'], /no published checksum/],
      ['a signature', ['', '.sha256'], /not signed/],
      ['a build for this computer', [], /no build for this platform/],
    ])('refuses a release without %s, whoever asks, and hands the installer nothing', async (_what, suffixes, why) => {
      // The route and the tray refuse these too; this is the last check before
      // the installer, for a caller that did not ask either of them.
      stubGithub(release('v9.9.9', assetsFor('v9.9.9', suffixes)))
      const install = wire()
      await runCheck()
      await runInstall()
      expect(install).not.toHaveBeenCalled()
      const status = getUpdateStatus()
      expect(status.state).toBe('error')
      expect(status.error).toMatch(why)
      expect(status.error).toMatch(/release page/)
    })

    it('installs nothing before a check, nor when already up to date', async () => {
      stubGithub(release('v1.0.0'))
      const install = wire()
      await runInstall()
      expect(getUpdateStatus().state).toBe('idle')
      await runCheck()
      await runInstall()
      expect(install).not.toHaveBeenCalled()
      expect(getUpdateStatus()).toMatchObject({ state: 'uptodate', error: null })
    })

    it('never installs an OLDER release that was published as the latest', async () => {
      stubGithub(release('v0.9.0'))
      const install = wire()
      await runCheck()
      await runInstall()
      handleInstallClick()
      expect(install).not.toHaveBeenCalled()
      expect(getUpdateStatus()).toMatchObject({ state: 'uptodate', updateAvailable: false, installVersion: null })
    })

    it('promises no administrator prompt when the folder does not need one', async () => {
      const lines: string[] = []
      stubGithub(release('v9.9.9'))
      wire({ needsElevation: () => false }, { log: (m) => lines.push(m) })
      await runCheck()
      await runInstall()
      expect(lines.join('\n')).toContain('v9.9.9 in place')
      expect(lines.join('\n')).not.toMatch(/administrator/)
    })
  })

  describe('the offer when an update is found', () => {
    it('installs when the person says yes', async () => {
      stubGithub(release('v9.9.9'))
      const install = wire({}, { confirmInstall: () => Promise.resolve(true) })
      await runCheck(true)
      await vi.waitFor(() => expect(getUpdateStatus().state).toBe('applying'))
      expect(install.mock.calls[0][0]).toMatchObject({ latestVersion: '9.9.9' })
    })

    it('names both versions when only an older one can be installed here', async () => {
      stubGithub(release('v9.9.9', []), [release('v9.9.9', []), release('v9.9.8')])
      const confirmInstall = vi.fn((_title: string, _message: string) => Promise.resolve(false))
      wire({}, { confirmInstall })
      await runCheck(true)
      const message = confirmInstall.mock.calls[0][1]
      expect(message).toContain('Version 9.9.9 is available, but there is no build')
      expect(message).toContain('Version 9.9.8 can be installed now')
    })

    it('points at the tray menu where no dialog can be shown', async () => {
      stubGithub(release('v9.9.9'))
      const notify = vi.fn()
      const install = wire({}, { notify })
      await runCheck()
      expect(notify).toHaveBeenCalledTimes(1)
      expect(notify.mock.calls[0][1]).toMatch(/9\.9\.9 available.*tray menu/)
      expect(install).not.toHaveBeenCalled()
    })

    it('stays silent when nobody asked for the check to be announced', async () => {
      stubGithub(release('v1.0.0'))
      const notify = vi.fn()
      wire({}, { notify })
      await runCheck()
      expect(notify).not.toHaveBeenCalled()
    })

    it('an announced check needs no way to announce it: a build without popups still answers', async () => {
      // The offer is not awaited, so a throw in it is an unhandled rejection,
      // which ends a Node process.
      const unhandled = vi.fn()
      process.on('unhandledRejection', unhandled)
      try {
        wire()
        stubGithub(release('v1.0.0'))
        expect((await runCheck(true)).state).toBe('uptodate')
        stubGithub(release('v9.9.9', []))
        expect((await runCheck(true)).state).toBe('available')
        await new Promise((resolve) => { setImmediate(resolve) })
        expect(unhandled).not.toHaveBeenCalled()
      } finally {
        process.off('unhandledRejection', unhandled)
      }
    })
  })

  describe('the tray Install item', () => {
    it('installs the update that was found', async () => {
      stubGithub(release('v9.9.9'))
      const install = wire()
      await runCheck()
      handleInstallClick()
      expect(install).toHaveBeenCalledTimes(1)
      await vi.waitFor(() => expect(getUpdateStatus().state).toBe('applying'))
    })

    it('does nothing after a failed install, when the item is disabled', async () => {
      stubGithub(release('v9.9.9'))
      const install = vi.fn<UpdateInstaller['install']>(() => Promise.reject(new Error('disk full')))
      wire({ install })
      await runCheck()
      await runInstall()
      expect(trayView().installEnabled).toBe(false)
      handleInstallClick()
      expect(install).toHaveBeenCalledTimes(1)
      expect(getUpdateStatus().state).toBe('error')
    })
  })

  it('counts a page that checked in at the very moment the wait began', async () => {
    vi.useFakeTimers()
    noteClientSeen()
    const waiting = waitForClient(Date.now(), 1_000)
    await vi.advanceTimersByTimeAsync(1_500)
    await expect(waiting).resolves.toBe(true)
  })
})
