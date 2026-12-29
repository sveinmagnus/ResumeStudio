import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { EventEmitter } from 'events'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createHash } from 'crypto'
import type { SpawnOptions } from 'child_process'
import type { UpdateInfo } from '../../../server/update/releases'
import { trustTestKey, signSidecar } from '../../helpers/releaseKeys'

/** Every spawn but `tar` is recorded here and never run: no test may start an updater. */
interface Spawned { cmd: string; args: string[]; options: SpawnOptions }
const spawned: Spawned[] = []
let onSpawn: (child: EventEmitter) => void = () => {}
let fakeTar = false

vi.mock('child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('child_process')>()
  return {
    ...actual,
    spawn: (cmd: string, args: string[], options: SpawnOptions) => {
      if (cmd === 'tar' && !fakeTar) return actual.spawn(cmd, args, options)
      spawned.push({ cmd, args, options })
      const child = Object.assign(new EventEmitter(), { unref: () => {} })
      onSpawn(child)
      return child
    },
  }
})

const { spawnSync } = await import('child_process')
const {
  buildSwapScript, createDesktopInstaller, extractArchive, installNeedsElevation, looksLikeValidBuild,
  stageUpdate, stagedBuildVersion, stagedVersionProblem, writeStagedManifest, RELAUNCH_ENV, STARTED_MARKER, SWAP_LOG_NAME,
} = await import('../../../server/desktop/installer')

const sha = (b: string | Buffer) => createHash('sha256').update(b).digest('hex')
const tmpDirs: string[] = []
function tmpRoot(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-installer-'))
  tmpDirs.push(d)
  return d
}

const realPlatform = process.platform
function pretendPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true })
}

beforeEach(() => {
  spawned.length = 0
  onSpawn = () => {}
  fakeTar = false
  trustTestKey()
  // The installed app finds System32's bsdtar; a run started from Git Bash
  // would find GNU tar first, which reads `-C C:\…` as a remote path.
  if (realPlatform === 'win32') {
    const sys32 = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
    vi.stubEnv('PATH', `${sys32}${path.delimiter}${process.env.PATH ?? ''}`)
  }
})
afterEach(() => {
  pretendPlatform(realPlatform)
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true })
})

/** The files of a minimal build for `platform` that says it is `version`. */
function buildFiles(platform: NodeJS.Platform, version = '2.0.0'): Record<string, string> {
  return platform === 'win32'
    ? { 'app/launcher.cjs': '//', 'node.exe': 'MZ', 'Resume Studio.cmd': `set "RESUME_APP_VERSION=${version}"\r\n` }
    : { 'app/launcher.cjs': '//', node: '#!', 'resume-studio.sh': `export RESUME_APP_VERSION="${version}"\n` }
}

function writeTree(root: string, files: Record<string, string>): string {
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    fs.writeFileSync(path.join(root, rel), body)
  }
  return root
}

const under = (dir: string, files: Record<string, string>) =>
  Object.fromEntries(Object.entries(files).map(([rel, body]) => [`${dir}/${rel}`, body]))

/** A correctly signed release whose archive holds exactly `files`. */
function release(files: Record<string, string>) {
  const dir = tmpRoot()
  writeTree(path.join(dir, 'tree'), files)
  const r = spawnSync('tar', ['-czf', 'pkg.tar.gz', '-C', 'tree', '.'], { cwd: dir })
  if (r.status !== 0) throw new Error(`tar failed: ${String(r.stderr)}`)
  const archive = fs.readFileSync(path.join(dir, 'pkg.tar.gz'))
  const assetUrl = 'https://github.com/x/y/releases/download/v2.0.0/pkg.tar.gz'
  const sidecar = `${sha(archive)}  pkg.tar.gz\n`
  const routes = new Map<string, Uint8Array<ArrayBuffer> | string>([
    [assetUrl, new Uint8Array(archive)], [`${assetUrl}.sha256`, sidecar], [`${assetUrl}.sha256.sig`, signSidecar(sidecar)],
  ])
  const fetchImpl = ((url: string) => {
    const body = routes.get(String(url))
    return Promise.resolve(body === undefined ? new Response('', { status: 404 }) : new Response(body))
  }) as unknown as typeof fetch
  const info: UpdateInfo = {
    currentVersion: '1.9.9', latestVersion: '2.0.0', updateAvailable: true,
    assetUrl, assetName: 'pkg.tar.gz', checksumUrl: `${assetUrl}.sha256`, signatureUrl: `${assetUrl}.sha256.sig`,
    notes: '', htmlUrl: 'https://github.com/x/y', fallback: null,
  }
  return { info, fetchImpl }
}

describe('the names an older installed version and a newer one must agree on', () => {
  it('keeps the relaunch variable and the swap log name', () => {
    // The OLD version's swap script sets the variable and writes the log; the
    // NEW version's launcher reads both.
    expect(RELAUNCH_ENV).toBe('RESUME_UPDATE_RELAUNCH')
    expect(SWAP_LOG_NAME).toBe('update-apply.log')
  })
})

describe('installNeedsElevation', () => {
  /** A FILE where a folder should be refuses every new file inside it. */
  const blockedAt = (rel: string) => writeTree(tmpRoot(), { [rel]: '' })

  it.each(['app', 'app/dist'])('is true when %s refuses a new file', (rel) => {
    expect(installNeedsElevation(blockedAt(rel), 'win32')).toBe(true)
  })

  it('is false off Windows even when the folder refuses a new file', () => {
    expect(installNeedsElevation(blockedAt('app/dist'), 'linux')).toBe(false)
  })

  it('ignores a folder that is not there yet', () => {
    expect(installNeedsElevation(tmpRoot(), 'win32')).toBe(false)
  })

  it('is what the installer reports about its own install folder', () => {
    pretendPlatform('win32')
    const over = { requestShutdown: () => {}, log: () => {} }
    expect(createDesktopInstaller({ ...over, installDir: blockedAt('app/dist') }).needsElevation?.()).toBe(true)
    expect(createDesktopInstaller({ ...over, installDir: tmpRoot() }).needsElevation?.()).toBe(false)
  })
})

describe('looksLikeValidBuild', () => {
  it.each(['win32', 'linux', 'darwin'] as const)('needs both the launcher and the node program on %s', (platform) => {
    const node = platform === 'win32' ? 'node.exe' : 'node'
    expect(looksLikeValidBuild(writeTree(tmpRoot(), { 'app/launcher.cjs': '//', [node]: '' }), platform)).toBe(true)
    expect(looksLikeValidBuild(writeTree(tmpRoot(), { 'app/launcher.cjs': '//' }), platform)).toBe(false)
    expect(looksLikeValidBuild(writeTree(tmpRoot(), { 'app/other.js': '//', [node]: '' }), platform)).toBe(false)
  })

  it('does not take another system’s build for its own', () => {
    expect(looksLikeValidBuild(writeTree(tmpRoot(), buildFiles('linux')), 'win32')).toBe(false)
    expect(looksLikeValidBuild(writeTree(tmpRoot(), buildFiles('win32')), 'linux')).toBe(false)
  })
})

describe('the version a staged build must have', () => {
  it('reads every digit of a version, and a suffix', () => {
    const dir = writeTree(tmpRoot(), buildFiles('linux', '10.21.345-rc.1'))
    expect(stagedBuildVersion(dir, 'linux')).toBe('10.21.345-rc.1')
  })

  it('takes only a LEADING v off the advertised version', () => {
    expect(stagedVersionProblem('2.0.0-dev', '2.0.0-dev', '1.9.9')).toBeNull()
    expect(stagedVersionProblem('2.0.0-dev', 'v2.0.0-dev', '1.9.9')).toBeNull()
  })

  it('compares versions as numbers', () => {
    expect(stagedVersionProblem('1.10.0', '1.10.0', '1.9.9')).toBeNull()
    expect(stagedVersionProblem('1.9.9', '1.9.9', '1.10.0')).toMatch(/not newer/)
  })
})

describe('writeStagedManifest', () => {
  it('lists files only: a link is left out, so the swap refuses it as unlisted', () => {
    const root = writeTree(tmpRoot(), { 'a.txt': 'one' })
    fs.symlinkSync(tmpRoot(), path.join(root, 'link'), 'junction')
    const out = path.join(tmpRoot(), 'm.txt')
    writeStagedManifest(root, out)
    expect(fs.readFileSync(out, 'utf8').trim()).toBe(`${sha('one')}\ta.txt`)
  })
})

describe('extractArchive', () => {
  it('rejects bytes that are not an archive', async () => {
    const dir = writeTree(tmpRoot(), { 'bad.tar.gz': 'not a tarball' })
    await expect(extractArchive(path.join(dir, 'bad.tar.gz'), path.join(dir, 'out'))).rejects.toThrow(/tar exited with code [1-9]/)
  })

  it('rejects when tar cannot be run, and makes a destination several folders deep', async () => {
    fakeTar = true
    onSpawn = (child) => { queueMicrotask(() => child.emit('error', new Error('ENOENT'))) }
    const dir = tmpRoot()
    const dest = path.join(dir, 'a', 'b')
    await expect(extractArchive(path.join(dir, 'x.tar.gz'), dest)).rejects.toThrow(/Could not run tar: ENOENT/)
    expect(fs.existsSync(dest)).toBe(true)
    // A bare file name with the folder as cwd: GNU tar reads `C:\…` after -f as
    // a remote host. Output is discarded, so a talkative tar cannot fill a pipe.
    expect(spawned).toEqual([{ cmd: 'tar', args: ['-xzf', 'x.tar.gz', '-C', dest], options: { cwd: dir, stdio: 'ignore' } }])
  })
})

describe('stageUpdate', () => {
  it.each([
    ['no download', { assetUrl: null }, /No download for this platform \(pkg\.tar\.gz\)/],
    ['no checksum', { checksumUrl: null }, /no checksum for pkg\.tar\.gz/],
    ['no signature', { signatureUrl: null }, /no signature for pkg\.tar\.gz/],
  ])('refuses a release with %s before it fetches or clears anything', async (_what, over, message) => {
    const { info } = release(buildFiles('linux'))
    const root = writeTree(tmpRoot(), { '1.9.0/kept.txt': 'x' })
    const fetchImpl = vi.fn()
    await expect(stageUpdate({ ...info, ...over }, root, undefined, 'linux', fetchImpl as unknown as typeof fetch)).rejects.toThrow(message)
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(fs.existsSync(path.join(root, '1.9.0', 'kept.txt'))).toBe(true)
  })

  it('stages into a folder that does not exist yet, frees the archive, and lists no files off Windows', async () => {
    const { info, fetchImpl } = release(buildFiles('linux'))
    const root = path.join(tmpRoot(), 'data', 'updates')
    const staged = await stageUpdate(info, root, undefined, 'linux', fetchImpl)
    expect(staged).toEqual({ dir: path.join(root, '2.0.0', 'extracted'), version: '2.0.0' })
    expect(fs.readdirSync(path.join(root, '2.0.0'))).toEqual(['extracted'])
  })

  it('refuses a signed archive that is not a build, and leaves nothing staged', async () => {
    const { info, fetchImpl } = release({ 'resume-studio.sh': 'export RESUME_APP_VERSION="2.0.0"\n', node: '#!' })
    const root = tmpRoot()
    await expect(stageUpdate(info, root, undefined, 'linux', fetchImpl)).rejects.toThrow(/failed its integrity check/)
    expect(fs.readdirSync(root)).toEqual([])
  })

  it('unwraps a build packed inside one folder, whatever files lie beside it', async () => {
    const { info, fetchImpl } = release({ ...under('ResumeStudio', buildFiles('linux')), 'README.txt': 'hi' })
    const staged = await stageUpdate(info, tmpRoot(), undefined, 'linux', fetchImpl)
    expect(path.basename(staged.dir)).toBe('ResumeStudio')
    expect(looksLikeValidBuild(staged.dir, 'linux')).toBe(true)
  })

  it('does not choose between two folders', async () => {
    const { info, fetchImpl } = release({ ...under('one', buildFiles('linux')), ...under('two', buildFiles('linux')) })
    await expect(stageUpdate(info, tmpRoot(), undefined, 'linux', fetchImpl)).rejects.toThrow(/failed its integrity check/)
  })
})

describe('createDesktopInstaller().install', () => {
  /** Install a release on `platform`, with the data folder in a temp dir. */
  function start(platform: NodeJS.Platform, version = '2.0.0') {
    const dataDir = tmpRoot()
    vi.stubEnv('RESUME_DATA_DIR', dataDir)
    const { info, fetchImpl } = release(buildFiles(platform, version))
    vi.stubGlobal('fetch', fetchImpl)
    pretendPlatform(platform)
    const requestShutdown = vi.fn()
    const installDir = path.join(dataDir, 'install')
    const installer = createDesktopInstaller({ installDir, requestShutdown, log: () => {} })
    const verDir = path.join(dataDir, 'updates', '2.0.0')
    return { dataDir, verDir, installDir, requestShutdown, run: () => installer.install(info, () => {}) }
  }

  it.each(['win32', 'linux'] as const)('on %s, writes the swap, starts it detached, and shuts down only once it runs', async (platform) => {
    const t = start(platform)
    let shutdownsBeforeMarker = -1
    onSpawn = () => {
      setTimeout(() => {
        shutdownsBeforeMarker = t.requestShutdown.mock.calls.length
        fs.writeFileSync(path.join(t.verDir, STARTED_MARKER), '1')
      }, 150)
    }
    await t.run()
    expect(shutdownsBeforeMarker).toBe(0)
    expect(t.requestShutdown).toHaveBeenCalledTimes(1)
    expect(spawned).toHaveLength(1)
    const [{ cmd, args, options }] = spawned
    expect(cmd).toBe(platform === 'win32' ? 'wscript.exe' : 'sh')
    expect(args).toEqual([path.join(t.verDir, platform === 'win32' ? 'apply-update.vbs' : 'apply-update.sh')])
    // Detached and with no pipes, or the swap would die with the app it replaces.
    expect(options).toMatchObject({ detached: true, stdio: 'ignore', windowsHide: true })
    expect(options.env).toMatchObject({ [RELAUNCH_ENV]: '1', RESUME_DATA_DIR: t.dataDir })
    expect(fs.existsSync(args[0])).toBe(true)
  })

  it('writes Windows files whose encoding their readers recognise, with the log outside staging', async () => {
    const t = start('win32')
    onSpawn = () => { fs.writeFileSync(path.join(t.verDir, STARTED_MARKER), '1') }
    await t.run()
    const coordinator = fs.readFileSync(path.join(t.verDir, 'apply-update.ps1'))
    const worker = fs.readFileSync(path.join(t.verDir, 'apply-update-worker.ps1'))
    const launcher = fs.readFileSync(path.join(t.verDir, 'apply-update.vbs'))
    expect(coordinator.subarray(0, 3).toString('hex')).toBe('efbbbf')
    expect(launcher.subarray(0, 2).toString('hex')).toBe('fffe')
    expect(launcher.toString('utf16le')).toContain(path.join(t.verDir, 'apply-update.ps1'))
    const text = coordinator.toString('utf8')
    expect(psValue(text, 'logFile')).toBe(path.join(t.dataDir, SWAP_LOG_NAME))
    expect(psValue(text, 'dst')).toBe(t.installDir)
    expect(psValue(text, 'src')).toBe(path.join(t.verDir, 'extracted'))
    // The bytes on disk are the ones the bootstrap was given the digest of.
    expect(psValue(text, 'boot')).toContain(`-ne'${sha(worker)}'){exit 3}`)
  })

  it('keeps the app running when the updater never starts, even if its launcher cannot be run', async () => {
    const t = start('win32')
    const started = new Promise<void>((resolve) => {
      onSpawn = (child) => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] })
        queueMicrotask(() => { child.emit('error', new Error('ENOENT')); resolve() })
      }
    })
    const outcome = t.run().then(() => 'installed', (err: Error) => err.message)
    await started
    await vi.advanceTimersByTimeAsync(20_000)
    expect(await outcome).toMatch(/could not start, so Resume Studio kept running/)
    expect(t.requestShutdown).not.toHaveBeenCalled()
  })

  it('starts nothing when the download is not the advertised version', async () => {
    const t = start('linux', '1.4.0')
    await expect(t.run()).rejects.toThrow(/version 1\.4\.0/)
    expect(spawned).toEqual([])
    expect(t.requestShutdown).not.toHaveBeenCalled()
  })
})

// ── The generated scripts. Read, never run. ─────────────────────────────────

const isPsQuote = (c: string | undefined) => c !== undefined && (c === "'" || (c.charCodeAt(0) >= 0x2018 && c.charCodeAt(0) <= 0x201b))

/** Read the single-quoted literal at `from` as PowerShell does: any of its five quote characters ends it unless doubled. */
function psLiteralAt(text: string, from: number): string {
  if (!isPsQuote(text[from])) throw new Error('no literal here')
  let out = ''
  for (let i = from + 1; i < text.length; i++) {
    if (isPsQuote(text[i])) {
      if (!isPsQuote(text[i + 1])) return out
      i++
    }
    out += text[i]
  }
  throw new Error('unterminated literal')
}

/** The value of `$name = '…'` in a script. */
function psValue(text: string, name: string): string {
  const head = `$${name} = `
  const at = text.indexOf(head)
  if (at < 0) throw new Error(`$${name} is never set`)
  return psLiteralAt(text, at + head.length)
}

/** The first part that does not occur after the one before it, or null when all do. */
function firstOutOfOrder(text: string, parts: string[]): string | null {
  let at = 0
  for (const part of parts) {
    const found = text.indexOf(part, at)
    if (found < 0) return part
    at = found + part.length
  }
  return null
}

const winInput = {
  installDir: 'C:\\Program Files\\ResumeStudio',
  stagedDir: 'C:\\Users\\a\\RS\\updates\\2.0.0\\extracted',
  stagingVersionDir: 'C:\\Users\\a\\RS\\updates\\2.0.0',
  pid: 1, platform: 'win32' as const, logPath: 'C:\\Users\\a\\RS\\update-apply.log',
  manifest: { path: 'C:\\Users\\a\\RS\\updates\\2.0.0\\update-manifest.txt', sha256: 'd'.repeat(64) },
}
function windowsScripts(over: Partial<typeof winInput> = {}) {
  const s = buildSwapScript({ ...winInput, ...over })
  const extra = (end: string) => s.extra!.find((f) => f.path.endsWith(end))!
  return { coordinator: s.contents, worker: extra('apply-update-worker.ps1'), launcher: extra('apply-update.vbs'), boot: psValue(s.contents, 'boot') }
}

describe('the Windows swap: paths', () => {
  const curly = String.fromCharCode(0x2019)
  it.each([
    ['an apostrophe', "O'Brien"],
    ['a typographic apostrophe, which PowerShell also reads as a quote', `O${curly}Brien`],
    ['letters outside ASCII', 'Bjørn'],
  ])('carries %s through every script', (_what, person) => {
    const home = `C:\\Users\\${person}\\RS`
    const stage = `${home}\\updates\\2.0.0`
    const manifest = { path: `${stage}\\update-manifest.txt`, sha256: 'e'.repeat(64) }
    const s = windowsScripts({ installDir: `${home}\\app`, stagedDir: `${stage}\\x`, stagingVersionDir: stage, logPath: `${home}\\l.log`, manifest })
    for (const text of [s.coordinator, s.worker.contents]) {
      expect(psValue(text, 'src')).toBe(`${stage}\\x`)
      expect(psValue(text, 'dst')).toBe(`${home}\\app`)
      expect(psValue(text, 'stage')).toBe(stage)
      expect(psValue(text, 'logFile')).toBe(`${home}\\l.log`)
    }
    expect(psValue(s.worker.contents, 'manifestPath')).toBe(manifest.path)
    const read = '$b=[IO.File]::ReadAllBytes('
    expect(s.boot.startsWith(read)).toBe(true)
    expect(psLiteralAt(s.boot, read.length)).toBe(s.worker.path)
  })

  it('marks the files Windows would otherwise read in the ANSI code page', () => {
    const s = windowsScripts()
    expect(s.coordinator.charCodeAt(0)).toBe(0xfeff)
    expect(s.launcher.contents.charCodeAt(0)).toBe(0xfeff)
    expect(s.launcher.encoding).toBe('utf16le')
    // The bootstrap decodes the worker as UTF-8 itself.
    expect(s.worker.contents.startsWith('$')).toBe(true)
  })

  it.each([
    ['C:\\Apps\\RS\\\\', 'C:\\Apps\\RS'],
    ['C:\\Apps\\RS\\.\\', 'C:\\Apps\\RS'],
    ['C:\\Users\\a\\.apps\\RS', 'C:\\Users\\a\\.apps\\RS'],
  ])('installs into %s as %s', (given, want) => {
    expect(psValue(windowsScripts({ installDir: given }).coordinator, 'dst')).toBe(want)
  })

  it.each([
    ['text after the digest', `${'a'.repeat(64)}'; evil; '`],
    ['text before the digest', `'; evil; '${'a'.repeat(64)}`],
  ])('refuses a file-list digest with %s', (_what, sha256) => {
    expect(() => windowsScripts({ manifest: { path: 'C:\\m.txt', sha256 } })).toThrow(/SHA-256/)
  })
})

describe('the Windows swap: both scripts are whole', () => {
  const s = windowsScripts()
  /** The code alone, with every string emptied. */
  const bare = (text: string) => text.replace(/'(?:[^']|'')*'|"[^"]*"/g, '""')
  const scripts = [['coordinator', s.coordinator], ['worker', s.worker.contents]] as const

  it.each(scripts)('%s: every block closes', (_name, text) => {
    for (const [open, close] of ['{}', '()']) {
      let depth = 0
      let lowest = 0
      for (const c of bare(text)) {
        if (c === open) depth++
        if (c === close) lowest = Math.min(lowest, --depth)
      }
      expect({ open, depth, lowest }).toEqual({ open, depth: 0, lowest: 0 })
    }
  })

  // Errors are silenced in both scripts, so a name that was never set reads as
  // empty and the step quietly does the wrong thing.
  it.each(scripts)('%s: every variable is set before it is read', (name, text) => {
    const known = new Set(['_', 'null', 'true', 'false', 'pid', 'host', 'lastexitcode', 'erroractionpreference', 'env:comspec'])
    if (name === 'worker') {
      const given = [...bare(s.boot).matchAll(/\$(\w+)=/g)].map((m) => m[1].toLowerCase())
      expect(given).toEqual(expect.arrayContaining(['worker', 'admin', 'grantsid', 'declined']))
      given.filter((v) => v !== 'b').forEach((v) => known.add(v))
    }
    const unset: string[] = []
    for (const m of bare(text).matchAll(/(foreach \(|\[[\w[\]]+\]|function [\w-]+\()?\$([\w]+(?::\w+)?)(\s*=)?/g)) {
      const v = m[2].toLowerCase()
      if (m[1] || m[3]) known.add(v)
      else if (!known.has(v)) unset.push(v)
    }
    expect(unset).toEqual([])
  })

  it.each(scripts)('%s: each statement stands on its own line', (_name, text) => {
    expect(text.split('\r\n').length).toBeGreaterThan(50)
    expect(text.endsWith('\r\n')).toBe(true)
  })
})

describe('the Windows worker: nothing is written that was not verified', () => {
  const w = windowsScripts().worker.contents

  it('stops when the file list is not the one that was verified, before it reads a line of it', () => {
    expect(firstOutOfOrder(w, [
      'try { $mbytes = [IO.File]::ReadAllBytes($manifestPath) } catch { }',
      'if (-not $mbytes -or (Get-Sha $mbytes) -ne $manifestHash) {',
      '\r\n  exit 2\r\n}',
      '[Text.Encoding]::UTF8.GetString($mbytes) -split "`n"',
      '-split "`t", 2',
      '$manifest[$parts[1]] = $parts[0]',
    ])).toBeNull()
  })

  it('checks every file before it copies the first, so a changed build leaves the old install whole', () => {
    expect(firstOutOfOrder(w, [
      '$todo = @(Get-Content -LiteralPath (Join-Path $stage $Worker)',
      '$changed = @($todo | Where-Object { $w = $manifest[$_]; $h = $null;',
      '-not $w -or $h -ne $w })',
      'if ($changed.Count -gt 0) {',
      '\r\n  exit 2\r\n}',
      '\r\nCopy-UpdateFiles $todo\r\n',
    ])).toBeNull()
  })

  it('refuses an unlisted file and one that does not hash to its entry, and writes the bytes it hashed', () => {
    expect(firstOutOfOrder(w, [
      'function Get-Sha([byte[]]$bytes) {',
      '[Security.Cryptography.SHA256]::Create()',
      'return (-join ($sha.ComputeHash($bytes)',
      'function Copy-Verified([string]$rel, [string]$from, [string]$target) {',
      '$want = $manifest[$rel]',
      'if (-not $want) { throw [Security.SecurityException]',
      '$bytes = [IO.File]::ReadAllBytes($from)',
      'if ((Get-Sha $bytes) -ne $want) { throw [Security.SecurityException]',
      '[IO.File]::WriteAllBytes($target, $bytes)',
      // The coordinator tells a landed file by its length and this timestamp.
      '[IO.File]::SetLastWriteTimeUtc($target, [IO.File]::GetLastWriteTimeUtc($from))',
    ])).toBeNull()
  })

  it('starts each file afresh, makes its folder, and never retries one that failed its check', () => {
    expect(firstOutOfOrder(w, [
      'foreach ($rel in $rels) {',
      'if (-not (Test-Path -LiteralPath $tdir)) { New-Item -ItemType Directory -Path $tdir -Force',
      '$ok = $false',
      '$bad = $false',
      '$denied = -not (Test-Path -LiteralPath $tdir)',
      'for ($t = 0; $t -lt 40 -and -not $denied; $t++) {',
      'try { Copy-Verified $rel $from $target; $ok = $true; break }',
      '$ex = Get-Inner $_.Exception',
      'if ($ex -is [Security.SecurityException]) { $bad = $true; break }',
      'if ($t -eq 0 -and (Test-Path -LiteralPath $target)) {',
      'catch { $denied = $denied -and ((Get-Inner $_.Exception) -is [System.UnauthorizedAccessException]) }',
      'if ($bad) { $script:tampered += $rel } elseif ($denied) { $script:needAdmin += $rel } elseif (-not $ok) { $script:failed += $rel }',
    ])).toBeNull()
    // Without the unwrapping, a refused .NET write never looks like a rights problem.
    expect(firstOutOfOrder(w, ['function Get-Inner($ex) {', '-and $ex.InnerException) { return $ex.InnerException }', '\r\n  return $ex\r\n'])).toBeNull()
  })

  it('reports as not updated what failed its check and what an administrator still could not write', () => {
    expect(firstOutOfOrder(w, [
      'if ($script:tampered.Count -gt 0) {',
      '$script:failed += $script:tampered',
      'if ($Admin) {',
      'if ($GrantSid) {',
      '$script:failed += $script:needAdmin',
      '} elseif ($script:needAdmin.Count -gt 0) {',
      'if ($script:failed.Count -gt 0) {',
      '$script:failed | ForEach-Object { Write-Host',
    ])).toBeNull()
  })

  it('leaves the files it needs rights for where the coordinator looks for them', () => {
    expect(w).toContain(`$script:needAdmin | Set-Content -LiteralPath (Join-Path $stage 'needs-admin.txt') -Encoding UTF8`)
    expect(psValue(windowsScripts().coordinator, 'need')).toBe('needs-admin.txt')
  })
})

describe('the Windows coordinator: the order of a swap', () => {
  const c = windowsScripts().coordinator

  it('waits for the app to let go, bounded, before it lists and hands over the files', () => {
    expect(firstOutOfOrder(c, [
      'for ($w = 0; $w -lt 60; $w++) {',
      '$live = @(Get-Process -Name node',
      'if ($live.Count -eq 0) { break }',
      'Start-Sleep -Milliseconds 500',
      '$rels = @(Get-ChildItem -LiteralPath $src -Recurse -File | ForEach-Object { $_.FullName.Substring($src.Length).TrimStart([char]92) })',
      `$list = 'update-files.txt'`,
      '$rels | Set-Content -LiteralPath (Join-Path $stage $list) -Encoding UTF8',
      '$dirs = @($rels | ForEach-Object { Split-Path -Parent (Join-Path $dst $_) }',
      '$blocked = @(',
      'if ($blocked.Count -gt 0) {',
      '(Start-Worker $list $true $false)',
      '\r\n} else {\r\n',
      '[void](Start-Worker $list $false $false)',
      'if (Test-Path -LiteralPath (Join-Path $stage $need)) {',
      '$needed = @(Get-Content -LiteralPath (Join-Path $stage $need) -Encoding UTF8',
    ])).toBeNull()
  })

  it('judges a folder by whether this account can create a file in it', () => {
    expect(firstOutOfOrder(c, [
      'function Test-CanWrite([string]$dir) {',
      'if (-not $dir) { return $false }',
      `try { [IO.File]::WriteAllText($probe, ''); Remove-Item -LiteralPath $probe -Force; return $true } catch { return $false }`,
    ])).toBeNull()
  })

  it('asks for administrator rights only when told to, and otherwise runs the worker plainly', () => {
    expect(firstOutOfOrder(c, [
      'function Start-Worker([string]$list, [bool]$admin, [bool]$declined) {',
      '\r\n  if ($admin) {\r\n',
      '-Verb RunAs -Wait',
      '\r\n  }\r\n',
      `$p = Start-Process -FilePath 'powershell.exe' -Wait -PassThru -ArgumentList $argv`,
    ])).toBeNull()
    expect(c.match(/-Verb RunAs/g)).toHaveLength(1)
  })

  it('relaunches by one route only, and deletes staging last', () => {
    expect(firstOutOfOrder(c, [
      '\r\nif (Test-Path -LiteralPath $vbs) {\r\n',
      `Start-Process -FilePath 'wscript.exe'`,
      '\r\n} else {\r\n',
      'Start-Process -FilePath $env:ComSpec',
      '\r\n}\r\nRemove-Item -LiteralPath $stage -Recurse -Force',
    ])).toBeNull()
  })
})

describe('the macOS and Linux swap', () => {
  it.each([['linux', 'resume-studio.sh'], ['darwin', 'Resume Studio.command']] as const)('on %s, is exactly these steps, each path quoted', (platform, launcher) => {
    const s = buildSwapScript({
      installDir: "/opt/O'Brien/rs", stagedDir: "/d/it's/2.0.0/extracted", stagingVersionDir: "/d/it's/2.0.0", pid: 4321, platform,
    })
    // path.join spells the two program paths with the host's separator.
    const lines = s.contents.replace(/\\(?!'')/g, '/').split('\n')
    const install = `/opt/O'\\''Brien/rs`
    expect(lines).toEqual([
      '#!/bin/sh',
      `: > '/d/it'\\''s/2.0.0/coordinator-started'`,
      'n=0',
      'while [ "$n" -lt 60 ] && ps -p 4321 -o comm= 2>/dev/null | grep -q node; do',
      '  sleep 1',
      '  n=$((n+1))',
      'done',
      `cp -R '/d/it'\\''s/2.0.0/extracted'/. '${install}'/`,
      `chmod +x '${install}/node' 2>/dev/null || true`,
      `chmod +x '${install}/${launcher}' 2>/dev/null || true`,
      `nohup '${install}/${launcher}' >/dev/null 2>&1 &`,
      `rm -rf '/d/it'\\''s/2.0.0'`,
      '',
    ])
  })
})
