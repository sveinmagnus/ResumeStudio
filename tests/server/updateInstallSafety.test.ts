import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe, it, expect, afterEach, vi } from 'vitest'
import {
  initUpdateRuntime, runCheck, runInstall, getUpdateStatus, setTrayRefresher, __resetUpdateRuntimeForTests,
  type UpdateInstaller,
} from '../../server/update/runtime'
import { buildSwapScript, installNeedsElevation } from '../../server/desktop/installer'
import { downloadAsset } from '../../server/update/verify'
import { assetNameFor } from '../../server/update/releases'

/*
 * The Windows "install update" path that looked like a crash: the app exits,
 * then a hidden script asks for administrator rights, and Windows shows that
 * prompt only as a flashing taskbar shield. These pin the pieces that make the
 * path visible (the status says a prompt is coming), traceable (the script
 * logs each step) and survivable (a disk error fails the install, not the app).
 */

const tmpDirs: string[] = []
function tmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-install-safety-'))
  tmpDirs.push(d)
  return d
}
afterEach(() => {
  __resetUpdateRuntimeForTests()
  vi.unstubAllGlobals()
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true })
})

const asset = assetNameFor()
const url = `https://github.com/sveinmagnus/resumestudio/releases/download/v9.9.9/${asset}`
function stubRelease(): void {
  vi.stubGlobal('fetch', (async () => new Response(JSON.stringify({
    tag_name: 'v9.9.9',
    assets: [
      { name: asset, browser_download_url: url },
      { name: `${asset}.sha256`, browser_download_url: `${url}.sha256` },
      { name: `${asset}.sha256.sig`, browser_download_url: `${url}.sha256.sig` },
    ],
  }), { status: 200 })) as unknown as typeof fetch)
}

describe('installNeedsElevation', () => {
  it('is never true off Windows: the POSIX swap does not elevate', () => {
    expect(installNeedsElevation('/definitely/not/writable', 'linux')).toBe(false)
    expect(installNeedsElevation('/definitely/not/writable', 'darwin')).toBe(false)
  })

  it('is false for a folder this account can write, and leaves no probe behind', () => {
    const dir = tmp()
    fs.mkdirSync(path.join(dir, 'app', 'dist'), { recursive: true })
    expect(installNeedsElevation(dir, 'win32')).toBe(false)
    const leftovers = [dir, path.join(dir, 'app'), path.join(dir, 'app', 'dist')]
      .flatMap((d) => fs.readdirSync(d).filter((n) => n.startsWith('.rs-write-probe-')))
    expect(leftovers).toEqual([])
  })

  it('is true when a folder refuses a new file', () => {
    // A FILE where the app folder should be makes every write inside it fail,
    // the same answer a protected Program Files folder gives.
    const dir = tmp()
    fs.mkdirSync(path.join(dir, 'app'))
    const blocked = path.join(dir, 'app', 'dist')
    fs.writeFileSync(blocked, '')
    fs.chmodSync(blocked, 0o444)
    const stat = fs.statSync(blocked)
    expect(stat.isFile()).toBe(true)
    // existsSync is true for the file, so the probe tries `dist/.rs-write-probe…`.
    expect(installNeedsElevation(dir, 'win32')).toBe(true)
  })
})

describe('the Windows swap script records what it did', () => {
  const input = {
    installDir: 'C:\\Program Files\\ResumeStudio',
    stagedDir: 'C:\\Users\\a\\AppData\\Roaming\\ResumeStudio\\updates\\2.0.0\\extracted',
    stagingVersionDir: 'C:\\Users\\a\\AppData\\Roaming\\ResumeStudio\\updates\\2.0.0',
    pid: 1,
    platform: 'win32' as const,
    manifest: { path: 'C:\\Users\\a\\AppData\\Roaming\\ResumeStudio\\updates\\2.0.0\\update-manifest.txt', sha256: 'b'.repeat(64) },
  }

  it('writes to the log OUTSIDE staging, which the script deletes', () => {
    const logPath = "C:\\Users\\a\\AppData\\Roaming\\ResumeStudio\\update-apply.log"
    const s = buildSwapScript({ ...input, logPath })
    expect(s.contents).toContain(`$logFile = '${logPath}'`)
    expect(logPath.startsWith(input.stagingVersionDir)).toBe(false)
  })

  it('logs the steps a stuck update hides: start, the elevation decision and answer, the relaunch', () => {
    const s = buildSwapScript({ ...input, logPath: 'C:\\x\\update-apply.log' })
    for (const step of [
      "Write-Log ('coordinator: started",
      "folder(s) need administrator rights')",
      "Write-Log 'coordinator: asking Windows for administrator rights'",
      "Write-Log ('coordinator: administrator rights not granted",

      "Write-Log ('coordinator: relaunching",
    ]) expect(s.contents).toContain(step)
    // The relaunch is logged BEFORE it happens: a relaunch that fails must
    // still leave the line saying it was tried.
    expect(s.contents.indexOf("Write-Log ('coordinator: relaunching"))
      .toBeLessThan(s.contents.indexOf("Start-Process -FilePath 'wscript.exe'"))
  })

  it('never lets logging stop the update', () => {
    const s = buildSwapScript({ ...input })
    const worker = s.extra!.find((f) => f.path.endsWith('apply-update-worker.ps1'))!.contents
    for (const text of [s.contents, worker]) {
      expect(text).toContain("$logFile = ''")
      expect(text).toContain('  if (-not $logFile) { return }')
      expect(text).toMatch(/Add-Content[^\n]*-ErrorAction Stop \} catch \{ \}/)
    }
    expect(worker).toContain("Write-Log ('worker: copy finished'")
  })
})

describe('the status says a prompt is coming', () => {
  function installer(over: Partial<UpdateInstaller> = {}): UpdateInstaller {
    return { assetName: asset, install: () => Promise.resolve(), ...over }
  }

  it('reports needsElevation once an update is available, from the installer probe', async () => {
    const probe = vi.fn(() => true)
    initUpdateRuntime({ appVersion: '0.0.1', log: () => {}, installer: installer({ needsElevation: probe }) })
    expect(getUpdateStatus().needsElevation).toBe(false)
    stubRelease()
    await runCheck(false)
    expect(getUpdateStatus().needsElevation).toBe(true)
    // Polled every 15 s by every open tab: probed at most once a minute.
    getUpdateStatus(); getUpdateStatus()
    expect(probe).toHaveBeenCalledTimes(1)
  })

  it('is false where the build cannot know, and when the probe itself throws', async () => {
    initUpdateRuntime({ appVersion: '0.0.1', log: () => {}, installer: installer() })
    stubRelease()
    await runCheck(false)
    expect(getUpdateStatus().needsElevation).toBe(false)
    __resetUpdateRuntimeForTests()
    initUpdateRuntime({ appVersion: '0.0.1', log: () => {}, installer: installer({ needsElevation: () => { throw new Error('x') } }) })
    await runCheck(false)
    expect(getUpdateStatus().needsElevation).toBe(false)
  })

  it('names the coming prompt in the app log when the install starts', async () => {
    const lines: string[] = []
    initUpdateRuntime({ appVersion: '0.0.1', log: (m) => lines.push(m), installer: installer({ needsElevation: () => true }) })
    stubRelease()
    await runCheck(false)
    await runInstall()
    expect(lines.some((l) => /administrator rights/.test(l))).toBe(true)
  })
})

describe('download progress reaches the tray once per percent', () => {
  it('refreshes the tray at most 101 times however many chunks arrive', async () => {
    let refreshes = 0
    initUpdateRuntime({
      appVersion: '0.0.1', log: () => {},
      installer: {
        assetName: asset,
        install: (_t, onProgress) => {
          // 20 000 chunks: what a ~40 MB download in 2 KB reads looks like.
          for (let i = 1; i <= 20_000; i++) onProgress(i / 20_000)
          return Promise.resolve()
        },
      },
    })
    stubRelease()
    await runCheck(false)
    setTrayRefresher(() => { refreshes++ })
    await runInstall()
    // ≤101 progress refreshes plus the handful of state changes around them.
    expect(refreshes).toBeLessThanOrEqual(101 + 5)
    expect(refreshes).toBeGreaterThan(50)
  })
})

describe('downloadAsset — a disk error fails the download, never the app', () => {
  it('rejects when the file cannot be written instead of throwing an uncaught error', async () => {
    const dir = tmp()
    // A directory where the file should go: the write stream errors (EISDIR),
    // which with no listener used to be an uncaught exception.
    const dest = path.join(dir, 'archive.tar.gz')
    fs.mkdirSync(dest)
    const body = new Uint8Array(64 * 1024)
    const f = (async () => new Response(body, { status: 200, headers: { 'content-length': String(body.length) } })) as unknown as typeof fetch
    await expect(downloadAsset(url, dest, undefined, f)).rejects.toThrow(/Could not save the download/)
  })
})

describe('the app stays up until the updater proves it is running', () => {
  it('resolves as soon as the started marker appears', async () => {
    const { waitForMarker } = await import('../../server/desktop/installer')
    const dir = tmp()
    const marker = path.join(dir, 'coordinator-started')
    setTimeout(() => fs.writeFileSync(marker, '1'), 50)
    await expect(waitForMarker(marker, 2_000, 10)).resolves.toBeUndefined()
  })

  it('gives up with a readable failure when the updater never starts, so the app does not shut down', async () => {
    const { waitForMarker } = await import('../../server/desktop/installer')
    const { UpdateFailure } = await import('../../server/update/verify')
    const marker = path.join(tmp(), 'coordinator-started')
    const p = waitForMarker(marker, 60, 10)
    await expect(p).rejects.toBeInstanceOf(UpdateFailure)
    await expect(p).rejects.toThrow(/could not start/)
  })

  it('has the POSIX script write the marker first too', () => {
    const s = buildSwapScript({ installDir: '/opt/rs', stagedDir: '/d/updates/2/x', stagingVersionDir: '/d/updates/2', pid: 1, platform: 'linux' })
    expect(s.contents.split('\n')[1]).toBe(": > '/d/updates/2/coordinator-started'")
  })
})

describe('the install dir reaches the script without a trailing separator', () => {
  // icacls received `C:\Program Files\ResumeStudio" /grant …` from a trailing
  // backslash and failed, so the one-time grant never happened.
  for (const given of ['C:\\Program Files\\ResumeStudio\\', 'C:\\Program Files\\ResumeStudio\\.', 'C:\\Program Files\\ResumeStudio']) {
    it(`normalises ${JSON.stringify(given)}`, () => {
      const s = buildSwapScript({ installDir: given, stagedDir: 'C:\\d\\u\\1\\x', stagingVersionDir: 'C:\\d\\u\\1', pid: 1, platform: 'win32', manifest: { path: 'C:\\d\\u\\1\\m.txt', sha256: 'c'.repeat(64) } })
      expect(s.contents).toContain("$dst = 'C:\\Program Files\\ResumeStudio'\r\n")
    })
  }
})
