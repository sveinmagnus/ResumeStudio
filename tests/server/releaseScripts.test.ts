import { describe, it, expect } from 'vitest'
import { spawnSync } from 'child_process'
import { createHash } from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { assetNameFor, checksumNameFor } from '../../server/update/releases'
import { signatureNameFor } from '../../server/update/releaseSignature'

/**
 * The scripts the release workflow leans on. None of them can be exercised by
 * the workflow itself until a tag is pushed, so their failure modes are pinned
 * here: a check that cannot fail is the one that lets a release out without
 * its Intel Mac archive.
 */

const root = path.join(__dirname, '..', '..')
const run = (script: string, args: string[], cwd = root) =>
  spawnSync(process.execPath, [path.join(root, 'scripts', script), ...args], { cwd, encoding: 'utf8' })

describe('check-release-assets.mjs', () => {
  const expected = run('check-release-assets.mjs', ['--print']).stdout.trim().split(/\r?\n/)

  it('expects every platform the updater asks for, with its sidecar and signature', () => {
    const platforms: [NodeJS.Platform, string][] = [['win32', 'x64'], ['darwin', 'arm64'], ['darwin', 'x64'], ['linux', 'x64']]
    for (const [platform, arch] of platforms) {
      const name = assetNameFor(platform, arch)
      expect(expected).toContain(name)
      expect(expected).toContain(checksumNameFor(name))
      expect(expected).toContain(signatureNameFor(checksumNameFor(name)))
    }
    expect(expected).toContain('resume-studio-webhost.zip.sha256.sig')
    expect(expected).toContain('ResumeStudio-macos-x64.zip')
    expect(expected).toHaveLength(19)
  })

  it('fails a release missing one updater archive, and names it', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-assets-'))
    const list = path.join(dir, 'names.txt')
    fs.writeFileSync(list, expected.filter((n) => n !== 'resume-studio-macos-x64.tar.gz').join('\n'))
    const res = run('check-release-assets.mjs', ['--names', list])
    expect(res.status).not.toBe(0)
    expect(res.stderr).toContain('resume-studio-macos-x64.tar.gz')
    fs.writeFileSync(list, expected.join('\n'))
    expect(run('check-release-assets.mjs', ['--names', list]).status).toBe(0)
  })

  it('fails a folder whose archive no longer matches its checksum', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-assets-dir-'))
    for (const name of expected) fs.writeFileSync(path.join(dir, name), 'x')
    for (const name of expected.filter((n) => n.endsWith('.sha256'))) {
      const archive = name.slice(0, -'.sha256'.length)
      fs.writeFileSync(path.join(dir, name), `${createHash('sha256').update('original').digest('hex')}  ${archive}\n`)
    }
    const res = run('check-release-assets.mjs', ['--dir', dir])
    expect(res.status).not.toBe(0)
    expect(res.stderr).toMatch(/does not match its \.sha256/)
  })

  it('fails a folder whose checksums hold but whose signatures are not ours', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-assets-sig-'))
    for (const name of expected) fs.writeFileSync(path.join(dir, name), 'payload')
    for (const name of expected.filter((n) => n.endsWith('.sha256'))) {
      const archive = name.slice(0, -'.sha256'.length)
      fs.writeFileSync(path.join(dir, name), `${createHash('sha256').update('payload').digest('hex')}  ${archive}\n`)
      fs.writeFileSync(path.join(dir, `${name}.sig`), `${Buffer.alloc(64).toString('base64')}\n`)
    }
    const res = run('check-release-assets.mjs', ['--dir', dir])
    expect(res.status).not.toBe(0)
    expect(res.stderr).toMatch(/not a valid signature/)
  })
})

describe('release-notes.mjs', () => {
  const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8')
  const current = /^## (\d+\.\d+\.\d+) /m.exec(changelog)?.[1] ?? ''

  it("writes the newest version's section", () => {
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rs-notes-')), 'notes.md')
    const res = run('release-notes.mjs', [current, out])
    expect(res.status).toBe(0)
    const text = fs.readFileSync(out, 'utf8')
    expect(text.length).toBeGreaterThan(20)
    expect(text).not.toMatch(/^## /m)
  })

  it('fails a version the changelog has no section for, instead of publishing a pointer', () => {
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rs-notes-')), 'notes.md')
    const res = run('release-notes.mjs', ['99.0.0', out])
    expect(res.status).not.toBe(0)
    expect(res.stderr).toContain('no "## 99.0.0')
    expect(fs.existsSync(out)).toBe(false)
  })
})

describe('check-env-names.mjs', () => {
  // The real tree is checked by CI's own step (npm run check:env); this pins
  // that the check can fail, on a two-file tree, and says where the read is.
  function tree(serverSource: string, envExample: string): string {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-env-'))
    fs.mkdirSync(path.join(tmp, 'scripts'))
    fs.mkdirSync(path.join(tmp, 'server'))
    fs.copyFileSync(path.join(root, 'scripts', 'check-env-names.mjs'), path.join(tmp, 'scripts', 'check-env-names.mjs'))
    fs.writeFileSync(path.join(tmp, 'server', 'knob.ts'), serverSource)
    fs.writeFileSync(path.join(tmp, '.env.example'), envExample)
    // typescript resolves from the repo, as in CI.
    fs.symlinkSync(path.join(root, 'node_modules'), path.join(tmp, 'node_modules'), 'junction')
    return tmp
  }
  const check = (tmp: string) =>
    spawnSync(process.execPath, [path.join(tmp, 'scripts', 'check-env-names.mjs')], { cwd: tmp, encoding: 'utf8' })

  it('names an undocumented variable and the file that reads it', () => {
    const res = check(tree("export const x = (): string => process.env.RESUME_NEW_KNOB ?? ''\n", '# nothing\n'))
    expect(res.status).not.toBe(0)
    expect(res.stderr).toContain('RESUME_NEW_KNOB')
    expect(res.stderr).toContain('server/knob.ts')
  })

  it('reads through injected env objects and literal names, never comments', () => {
    const src = [
      '// RESUME_ONLY_IN_A_COMMENT is not a read',
      "export const a = (env: NodeJS.ProcessEnv): string => env.SMTP_HOST ?? ''",
      "export const b = (): string => text('RESUME_BY_LITERAL')",
      "declare function text(k: string): string",
    ].join('\n')
    const res = check(tree(src, '# SMTP_HOST=\n'))
    expect(res.status).not.toBe(0)
    expect(res.stderr).toContain('RESUME_BY_LITERAL')
    expect(res.stderr).not.toContain('SMTP_HOST')
    expect(res.stderr).not.toContain('RESUME_ONLY_IN_A_COMMENT')
  })
})
