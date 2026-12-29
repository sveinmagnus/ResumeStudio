/**
 * The web-host defaults run at import, change the working directory and write
 * process.env, so each test imports a fresh copy and puts the environment back.
 *
 * The working directory is stood in for: a worker thread cannot change it, so
 * under a thread pool (Stryker's runner) the real `chdir` throws, the module
 * keeps the old directory, and these tests failed before a mutant was tried.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'

const KEYS = [
  'NODE_ENV', 'RESUME_CLIENT_DIR', 'RESUME_DATA_DIR', 'RESUME_DB_PATH', 'RESUME_TRUST_PROXY',
  'RESUME_REQUIRE_ACCOUNTS', 'RESUME_APP_VERSION', 'RESUME_BUILD_CHANNEL', 'RESUME_BUILD_COMMIT', 'RESUME_WEBHOST_ROOT',
]
const BUILD = { __RS_VERSION__: '9.9.9', __RS_CHANNEL__: 'release', __RS_COMMIT__: 'abc1234' }
const g = globalThis as Record<string, unknown>

/** The folder the module under test sits in, as the bundle's own folder is on a host. */
const BUNDLE_DIR = path.dirname(fileURLToPath(new URL('../../../server/webhost/webhostEnv.ts', import.meta.url)))

describe('webhostEnv — defaults a hosted bundle needs, under the environment and .env', () => {
  let saved: Record<string, string | undefined>
  let root: string

  beforeEach(() => {
    vi.resetModules()
    let here = process.cwd()
    vi.spyOn(process, 'chdir').mockImplementation((dir) => { here = dir })
    vi.spyOn(process, 'cwd').mockImplementation(() => here)
    saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]))
    for (const k of KEYS) delete process.env[k]
    Object.assign(g, BUILD)
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-webhost-'))
    process.env.RESUME_WEBHOST_ROOT = root
  })

  afterEach(() => {
    vi.restoreAllMocks()
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k]
      else process.env[k] = saved[k]
    }
    for (const k of Object.keys(BUILD)) delete g[k]
    try { fs.rmSync(root, { recursive: true, force: true }) } catch { /* Windows may hold it */ }
  })

  it('fills in production, a data folder outside the app, a proxy and required accounts', async () => {
    process.env.RESUME_DATA_DIR = path.join(root, 'data')
    await import('../../../server/webhost/webhostEnv')
    expect(fs.realpathSync(process.cwd())).toBe(fs.realpathSync(root))
    expect(process.env.NODE_ENV).toBe('production')
    expect(process.env.RESUME_DB_PATH).toBe(path.join(root, 'data', 'resume.db'))
    expect(fs.existsSync(path.join(root, 'data'))).toBe(true)
    expect(process.env.RESUME_TRUST_PROXY).toBe('1')
    expect(process.env.RESUME_REQUIRE_ACCOUNTS).toBe('1')
    expect(process.env.RESUME_APP_VERSION).toBe('9.9.9')
    expect(process.env.RESUME_BUILD_CHANNEL).toBe('release')
    expect(process.env.RESUME_BUILD_COMMIT).toBe('abc1234')
    expect(process.env.RESUME_CLIENT_DIR?.endsWith('dist')).toBe(true)
  })

  it('serves the client that came with this server, wherever the panel started it', async () => {
    // Each version folder carries its own client; the root's may be another version's.
    process.env.RESUME_DATA_DIR = path.join(root, 'data')
    await import('../../../server/webhost/webhostEnv')
    expect(path.resolve(process.env.RESUME_CLIENT_DIR!)).toBe(path.join(BUNDLE_DIR, 'dist'))
  })

  it('takes its own folder as the root when no loader names one', async () => {
    delete process.env.RESUME_WEBHOST_ROOT
    process.env.RESUME_DATA_DIR = path.join(root, 'data')
    await import('../../../server/webhost/webhostEnv')
    expect(path.resolve(process.cwd())).toBe(BUNDLE_DIR)
  })

  it('keeps the data in the home folder when nothing says where, outside what an upgrade replaces', async () => {
    vi.spyOn(os, 'homedir').mockReturnValue(root)
    await import('../../../server/webhost/webhostEnv')
    expect(process.env.RESUME_DATA_DIR).toBe(path.join(root, 'resume-studio-data'))
    expect(process.env.RESUME_DB_PATH).toBe(path.join(root, 'resume-studio-data', 'resume.db'))
  })

  it('leaves alone what the environment or the .env beside app.js already says', async () => {
    process.env.NODE_ENV = 'development'
    fs.writeFileSync(path.join(root, '.env'), `RESUME_TRUST_PROXY=\nRESUME_DATA_DIR=${path.join(root, 'mine')}\n`)
    await import('../../../server/webhost/webhostEnv')
    expect(process.env.NODE_ENV).toBe('development')
    expect(process.env.RESUME_TRUST_PROXY).toBeUndefined()
    expect(process.env.RESUME_DATA_DIR).toBeUndefined()
    expect(process.env.RESUME_DB_PATH).toBe(path.join(root, 'mine', 'resume.db'))
  })

  it('reads the root the loader names without the spaces a panel may leave round it', async () => {
    process.env.RESUME_WEBHOST_ROOT = `  ${root}  `
    process.env.RESUME_DATA_DIR = path.join(root, 'data')
    await import('../../../server/webhost/webhostEnv')
    expect(process.cwd()).toBe(root)
  })

  it('derives no database path from a data folder that is only spaces', async () => {
    // A blank value is someone clearing the setting, not a folder named " ".
    process.env.RESUME_DATA_DIR = '   '
    await import('../../../server/webhost/webhostEnv')
    expect(process.env.RESUME_DB_PATH).toBeUndefined()
  })

  it('creates every missing folder above an explicit database path', async () => {
    // db.ts makes its default folder but not the parents of a path it is given.
    const db = path.join(root, 'var', 'lib', 'studio', 'resume.db')
    process.env.RESUME_DB_PATH = `  ${db} `
    await import('../../../server/webhost/webhostEnv')
    expect(fs.existsSync(path.join(root, 'var', 'lib', 'studio'))).toBe(true)
    expect(fs.existsSync(db)).toBe(false)
  })

  it('creates nothing when no database path is set at all', async () => {
    process.env.RESUME_DATA_DIR = ''
    const made = vi.spyOn(fs, 'mkdirSync')
    await import('../../../server/webhost/webhostEnv')
    expect(process.env.RESUME_DB_PATH).toBeUndefined()
    expect(made).not.toHaveBeenCalled()
  })
})
