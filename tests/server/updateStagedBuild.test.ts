import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawnSync } from 'child_process'
import { createHash } from 'crypto'
import {
  buildSwapScript, stageUpdate, stagedBuildVersion, stagedVersionProblem, writeStagedManifest,
} from '../../server/desktop/installer'
import { elevatedHostsCommand } from '../../server/platform/localHost'
import type { UpdateInfo } from '../../server/update/releases'
import { trustTestKey, signSidecar } from '../helpers/releaseKeys'

const sha = (b: string | Buffer) => createHash('sha256').update(b).digest('hex')
const tmpDirs: string[] = []
function tmpRoot(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-staged-'))
  tmpDirs.push(d)
  return d
}
afterEach(() => {
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true })
  vi.unstubAllEnvs()
})

/**
 * S2. The release signature covers the checksum sidecar and the asset NAME,
 * not which version is inside the archive: someone who can publish a release
 * but cannot sign could attach an old signed build to a new tag and roll every
 * desktop install back to a version with a known hole.
 */
describe('the staged build must be the advertised version, and newer', () => {
  it.each([
    ['2.0.0', '2.0.0', '1.9.9', null],
    ['2.0.0', 'v2.0.0', '1.9.9', null],
    [null, '2.0.0', '1.9.9', /does not say which version/],
    ['1.8.0', '2.0.0', '1.9.9', /not the 2\.0\.0 the release advertised/],
    ['1.9.9', '1.9.9', '1.9.9', /not newer/],
    ['1.5.0', '1.5.0', '1.9.9', /not newer/],
  ])('staged %s, advertised %s, running %s', (staged, advertised, running, problem) => {
    const got = stagedVersionProblem(staged, advertised, running)
    if (problem === null) expect(got).toBeNull()
    else expect(got).toMatch(problem)
  })

  it('reads the version each OS build bakes into its launcher shim', () => {
    const dir = tmpRoot()
    fs.writeFileSync(path.join(dir, 'Resume Studio.cmd'), '@echo off\r\nset "RESUME_APP_VERSION=2.1.0"\r\n')
    fs.writeFileSync(path.join(dir, 'resume-studio.sh'), '#!/bin/sh\nexport RESUME_APP_VERSION="2.1.1"\n')
    expect(stagedBuildVersion(dir, 'win32')).toBe('2.1.0')
    expect(stagedBuildVersion(dir, 'linux')).toBe('2.1.1')
    expect(stagedBuildVersion(dir, 'darwin')).toBe('2.1.1')
    expect(stagedBuildVersion(tmpRoot(), 'linux')).toBeNull()
  })
})

/** A real signed .tar.gz of a minimal build tree, served from memory. */
function release(platform: NodeJS.Platform, bakedVersion: string) {
  const dir = tmpRoot()
  const tree = path.join(dir, 'tree')
  fs.mkdirSync(path.join(tree, 'app', 'dist'), { recursive: true })
  fs.writeFileSync(path.join(tree, 'app', 'launcher.cjs'), '// launcher')
  fs.writeFileSync(path.join(tree, 'app', 'dist', 'index.html'), '<!doctype html>')
  if (platform === 'win32') {
    fs.writeFileSync(path.join(tree, 'node.exe'), 'MZ')
    fs.writeFileSync(path.join(tree, 'Resume Studio.cmd'), `@echo off\r\nset "RESUME_APP_VERSION=${bakedVersion}"\r\n`)
  } else {
    fs.writeFileSync(path.join(tree, 'node'), '#!')
    fs.writeFileSync(path.join(tree, 'resume-studio.sh'), `#!/bin/sh\nexport RESUME_APP_VERSION="${bakedVersion}"\n`)
  }
  // Relative paths only: GNU tar reads a drive letter as a remote host.
  const r = spawnSync('tar', ['-czf', 'pkg.tar.gz', '-C', 'tree', '.'], { cwd: dir })
  if (r.status !== 0) throw new Error(`tar failed: ${String(r.stderr)}`)
  const archive = fs.readFileSync(path.join(dir, 'pkg.tar.gz'))
  const assetUrl = 'https://github.com/x/y/releases/download/v2.0.0/pkg.tar.gz'
  const sidecar = `${sha(archive)}  pkg.tar.gz\n`
  const routes: Record<string, ArrayBuffer | string> = {
    [assetUrl]: archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength) as ArrayBuffer, [`${assetUrl}.sha256`]: sidecar, [`${assetUrl}.sha256.sig`]: signSidecar(sidecar),
  }
  const fetchImpl = (async (url: string) => {
    const body = routes[String(url)]
    return body === undefined ? new Response('', { status: 404 }) : new Response(body)
  }) as unknown as typeof fetch
  const info: UpdateInfo = {
    currentVersion: '1.9.9', latestVersion: '2.0.0', updateAvailable: true,
    assetUrl, assetName: 'pkg.tar.gz', checksumUrl: `${assetUrl}.sha256`, signatureUrl: `${assetUrl}.sha256.sig`,
    notes: '', htmlUrl: 'https://github.com/x/y', fallback: null,
  }
  return { info, fetchImpl }
}

describe('stageUpdate refuses a validly signed build of the wrong version', () => {
  beforeEach(() => {
    trustTestKey()
    // The installed app finds System32's bsdtar; a test started from Git Bash
    // would find GNU tar first, which reads the absolute `-C C:\…` as a
    // remote path. Run as the app does.
    if (process.platform === 'win32') {
      const sys32 = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
      vi.stubEnv('PATH', `${sys32}${path.delimiter}${process.env.PATH ?? ''}`)
    }
  })

  it('stages a build that is the advertised, newer version', async () => {
    const { info, fetchImpl } = release('linux', '2.0.0')
    const staged = await stageUpdate(info, tmpRoot(), undefined, 'linux', fetchImpl)
    expect(staged.version).toBe('2.0.0')
    expect(fs.existsSync(path.join(staged.dir, 'app', 'launcher.cjs'))).toBe(true)
  }, 60_000)

  it('refuses an old signed build republished under a newer tag, and leaves nothing staged', async () => {
    const { info, fetchImpl } = release('linux', '1.4.0')
    const root = tmpRoot()
    await expect(stageUpdate(info, root, undefined, 'linux', fetchImpl)).rejects.toThrow(/version 1\.4\.0, not the 2\.0\.0/)
    expect(fs.existsSync(path.join(root, '2.0.0'))).toBe(false)
  }, 60_000)

  it('on Windows, records the verified file list the swap checks every file against', async () => {
    const { info, fetchImpl } = release('win32', '2.0.0')
    const staged = await stageUpdate(info, tmpRoot(), undefined, 'win32', fetchImpl)
    expect(staged.manifest).toBeDefined()
    const text = fs.readFileSync(staged.manifest!.path, 'utf8')
    expect(sha(text)).toBe(staged.manifest!.sha256)
    const lines = text.trim().split('\n').map((l) => l.split('\t'))
    expect(lines.map(([, rel]) => rel).sort()).toEqual(['Resume Studio.cmd', 'app\\dist\\index.html', 'app\\launcher.cjs', 'node.exe'])
    expect(lines.find(([, rel]) => rel === 'node.exe')![0]).toBe(sha('MZ'))
    // Outside the tree it lists, so the swap never copies it into the install.
    expect(staged.manifest!.path.startsWith(staged.dir + path.sep)).toBe(false)
  }, 60_000)
})

describe('writeStagedManifest', () => {
  it('lists every file with its digest and returns the digest of the list itself', () => {
    const root = tmpRoot()
    fs.mkdirSync(path.join(root, 'a', 'b'), { recursive: true })
    fs.writeFileSync(path.join(root, 'top.txt'), 'one')
    fs.writeFileSync(path.join(root, 'a', 'b', 'deep.txt'), 'two')
    const out = path.join(tmpRoot(), 'm.txt')
    const digest = writeStagedManifest(root, out)
    const text = fs.readFileSync(out, 'utf8')
    expect(digest).toBe(sha(text))
    expect(text.split('\n').filter(Boolean).sort()).toEqual([`${sha('one')}\ttop.txt`, `${sha('two')}\ta\\b\\deep.txt`].sort())
  })
})

/**
 * S8. The swap may run elevated, and staging lives in the person's data
 * folder, which anything running as them can rewrite between staging and the
 * click on the elevation prompt.
 */
describe('the elevated Windows worker reads nothing from disk unchecked', () => {
  const manifest = { path: 'C:\\Users\\a\\AppData\\Roaming\\ResumeStudio\\updates\\2.0.0\\update-manifest.txt', sha256: 'd'.repeat(64) }
  const input = {
    installDir: 'C:\\Program Files\\ResumeStudio',
    stagedDir: 'C:\\Users\\a\\AppData\\Roaming\\ResumeStudio\\updates\\2.0.0\\extracted',
    stagingVersionDir: 'C:\\Users\\a\\AppData\\Roaming\\ResumeStudio\\updates\\2.0.0',
    pid: 1, platform: 'win32' as const, manifest,
  }
  const s = buildSwapScript(input)
  const worker = s.extra!.find((f) => f.path.endsWith('apply-update-worker.ps1'))!
  /** The bootstrap as PowerShell receives it (the script holds it as a '' -escaped literal). */
  const boot = /^\$boot = '(.*)'\r?$/m.exec(s.contents)![1].replace(/''/g, "'")

  it('hands the worker its code inline, pinned to the digest of the worker script', () => {
    expect(boot).toContain(`ReadAllBytes('${worker.path}')`)
    expect(boot).toContain(`-ne'${sha(worker.contents)}'){exit 3}`)
    expect(boot).toContain('.([ScriptBlock]::Create([Text.Encoding]::UTF8.GetString($b)))')
    expect(s.contents).toContain(`'-EncodedCommand'`)
    expect(s.contents).not.toContain('$PSCommandPath')
  })

  it('keeps the elevated command line short whatever the account, with a long data path', () => {
    const long = 'C:\\Users\\a-rather-long-account-name\\AppData\\Roaming\\ResumeStudio\\updates\\12.34.56'
    const l = buildSwapScript({ ...input, stagingVersionDir: long, stagedDir: `${long}\\extracted` })
    const b = /^\$boot = '(.*)'\r?$/m.exec(l.contents)![1].replace(/''/g, "'")
    const code = b.replace('@@LIST@@', 'needs-admin.txt').replace('@@ADMIN@@', 'True')
      .replace('@@SID@@', 'S-1-5-21-1234567890-1234567890-1234567890-1001').replace('@@DECLINED@@', 'False')
    expect(Buffer.from(code, 'utf16le').toString('base64').length).toBeLessThan(2000)
  })

  it('checks the file list against its digest, and each file against the list, before writing it', () => {
    expect(worker.contents).toContain(`$manifestHash = '${manifest.sha256}'`)
    expect(worker.contents).toContain('if (-not $mbytes -or (Get-Sha $mbytes) -ne $manifestHash) {')
    expect(worker.contents).toContain('$bytes = [IO.File]::ReadAllBytes($from)')
    expect(worker.contents).toContain('if ((Get-Sha $bytes) -ne $want)')
    expect(worker.contents).toContain('[IO.File]::WriteAllBytes($target, $bytes)')
    expect(worker.contents).not.toContain('Copy-Item')
  })

  it('refuses to build a Windows swap without the verified list', () => {
    expect(() => buildSwapScript({ ...input, manifest: undefined })).toThrow(/verified file list/)
    expect(() => buildSwapScript({ ...input, manifest: { path: 'x', sha256: 'not-hex' } })).toThrow()
  })
})

describe('the hosts-file helper elevates an inline, hash-checked copy', () => {
  const digest = sha('127.0.0.1 cv.local\n')

  it('Windows: inline code that reads, checks and writes the same bytes', () => {
    const { cmd, args } = elevatedHostsCommand('win32', 'C:\\T\\h.txt', 'C:\\Windows\\System32\\drivers\\etc\\hosts', digest)
    expect(cmd).toBe('powershell')
    const outer = args[args.length - 1]
    expect(outer).toContain('-Verb RunAs')
    expect(outer).not.toContain("'-File'")
    const code = Buffer.from(/'-EncodedCommand','([A-Za-z0-9+/=]+)'/.exec(outer)![1], 'base64').toString('utf16le')
    expect(code).toContain(`ReadAllBytes('C:\\T\\h.txt')`)
    expect(code).toContain(`-ne'${digest}'){exit 3}`)
    expect(code).toContain(`WriteAllBytes('C:\\Windows\\System32\\drivers\\etc\\hosts',$b)`)
  })

  it('macOS and Linux: paths and digest travel as arguments, never inside the script', () => {
    const mac = elevatedHostsCommand('darwin', '/tmp/h.txt', '/etc/hosts', digest)
    expect(mac.cmd).toBe('osascript')
    expect(mac.args.slice(-3)).toEqual(['/tmp/h.txt', '/etc/hosts', digest])
    expect(mac.args.slice(0, -3).join(' ')).not.toContain('/tmp/h.txt')
    const linux = elevatedHostsCommand('linux', '/tmp/h.txt', '/etc/hosts', digest)
    expect(linux.cmd).toBe('pkexec')
    expect(linux.args.slice(-3)).toEqual(['/tmp/h.txt', '/etc/hosts', digest])
  })

  it('refuses a digest that is not one', () => {
    expect(() => elevatedHostsCommand('linux', '/tmp/h', '/etc/hosts', "x'; rm -rf /")).toThrow()
  })

  // The privileged half, run here without elevation against a scratch target:
  // the same bytes the prompt would run.
  it.runIf(process.platform === 'win32')('Windows: writes when the staged bytes match, refuses when they changed', () => {
    for (const tampered of [false, true]) {
      const dir = tmpRoot()
      const tmp = path.join(dir, 'staged.txt')
      const target = path.join(dir, 'hosts')
      fs.writeFileSync(target, 'old\n')
      fs.writeFileSync(tmp, '127.0.0.1 cv.local\n')
      const { args } = elevatedHostsCommand('win32', tmp, target, digest)
      if (tampered) fs.writeFileSync(tmp, '6.6.6.6 bank.example\n')
      const code = Buffer.from(/'-EncodedCommand','([A-Za-z0-9+/=]+)'/.exec(args[args.length - 1])![1], 'base64').toString('utf16le')
      const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(code, 'utf16le').toString('base64')])
      expect(r.status, String(r.stderr)).toBe(tampered ? 3 : 0)
      expect(fs.readFileSync(target, 'utf8')).toBe(tampered ? 'old\n' : '127.0.0.1 cv.local\n')
    }
  }, 120_000)

  it.runIf(process.platform === 'linux')('Linux: writes when the staged bytes match, refuses when they changed', () => {
    for (const tampered of [false, true]) {
      const dir = tmpRoot()
      const tmp = path.join(dir, 'staged.txt')
      const target = path.join(dir, 'hosts')
      fs.writeFileSync(target, 'old\n')
      fs.writeFileSync(tmp, '127.0.0.1 cv.local\n')
      const { args } = elevatedHostsCommand('linux', tmp, target, digest)
      if (tampered) fs.writeFileSync(tmp, '6.6.6.6 bank.example\n')
      const r = spawnSync(args[0], args.slice(1))
      expect(r.status === 0).toBe(!tampered)
      expect(fs.readFileSync(target, 'utf8')).toBe(tampered ? 'old\n' : '127.0.0.1 cv.local\n')
    }
  })
})
