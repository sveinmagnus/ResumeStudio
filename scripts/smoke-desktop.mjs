/**
 * Start the assembled desktop bundle (release/) with its own Node binary, the
 * way the launcher shims do, and check that it comes up: the launcher bundle
 * loads, the database opens in the data folder, the client is served, the API
 * answers in open mode, and the startup lines reach the log file. On macOS and
 * Linux it also stops the app with SIGTERM and checks the clean-shutdown path.
 *
 *   node scripts/smoke-desktop.mjs [path/to/release]
 *
 * Run by CI and by every release build after `npm run build:desktop`. It is the
 * only check that exercises launcher.cjs itself: a server import esbuild cannot
 * bundle for CJS, or a vendored dependency that went missing, otherwise first
 * shows up when someone double-clicks a published build.
 *
 * No browser, no update checks, no Start-menu entry: RESUME_NO_BROWSER and
 * RESUME_NO_UPDATE are set, and RESUME_INSTALL_DIR is left unset so the run
 * registers nothing with the OS.
 */

import { execFileSync, spawn } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'
import { freePort, getText, waitForHealth } from './smokeServer.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const release = path.resolve(process.argv[2] ?? path.join(root, 'release'))
const isWin = process.platform === 'win32'
const nodeBin = path.join(release, isWin ? 'node.exe' : 'node')
const launcher = path.join(release, 'app', 'launcher.cjs')
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-desktop-smoke-'))
const dataDir = path.join(scratch, 'data')
const logFile = path.join(dataDir, 'resume-studio.log')
const port = await freePort()
const base = `http://127.0.0.1:${port}`

let output = ''
let child = null

/** What holds the port, for a failure that names the launcher as listening yet never answering. */
function portHolders() {
  try {
    return isWin
      ? execFileSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8' })
        .split(/\r?\n/).filter((l) => l.includes(`:${port} `)).join('\n') || '(nothing listed)'
      : execFileSync('sh', ['-c', `(ss -ltnp 2>/dev/null || netstat -an) | grep ':${port} ' || true`], { encoding: 'utf8' }) || '(nothing listed)'
  } catch (err) {
    return `(could not list: ${err instanceof Error ? err.message : String(err)})`
  }
}

function fail(msg) {
  const log = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '(no log file)'
  console.error(`[smoke-desktop] FAIL: ${msg}\n--- port ${port} ---\n${portHolders()}\n--- process output ---\n${output}\n--- ${logFile} ---\n${log}`)
  child?.kill()
  process.exit(1)
}

const get = (p) => getText(base, p)

for (const f of [nodeBin, launcher, path.join(release, 'app', 'dist', 'index.html'),
  path.join(release, 'THIRD-PARTY-NOTICES.txt'), path.join(release, 'LICENSE')]) {
  if (!fs.existsSync(f)) fail(`${path.relative(release, f)} is missing from the bundle`)
}

const env = {
  ...process.env,
  RESUME_DATA_DIR: dataDir,
  RESUME_CLIENT_DIR: path.join(release, 'app', 'dist'),
  RESUME_LOCAL_PORT: String(port),
  RESUME_NO_BROWSER: '1',
  RESUME_NO_UPDATE: '1',
}
for (const k of ['RESUME_DB_PATH', 'RESUME_INSTALL_DIR', 'RESUME_BACKUP_DIR', 'RESUME_API_TOKEN',
  'RESUME_REQUIRE_ACCOUNTS', 'NODE_ENV', 'PORT', 'RESUME_BACKGROUND']) {
  delete env[k]
}

try {
  child = spawn(nodeBin, [launcher], { cwd: scratch, env, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.on('data', (d) => { output += d })
  child.stderr.on('data', (d) => { output += d })
  const exited = new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal })))

  const health = await waitForHealth(base, { exited: () => child.exitCode !== null })
  if (child.exitCode !== null) fail(`the launcher exited with code ${child.exitCode} before answering`)
  if (!health.up) {
    fail(`the launcher never answered /api/health in ${health.seconds} s (${health.attempts} attempts; the last: ${health.last})`)
  }

  const page = await get('/')
  if (page.status !== 200 || !/<div id="root">/.test(page.text)) fail('GET / did not serve the client')
  const status = JSON.parse((await get('/api/auth/status')).text)
  if (status.mode !== 'open') fail(`the desktop build must start open, got ${JSON.stringify(status)}`)
  if ((await get('/api/resumes')).status !== 200) fail('GET /api/resumes did not answer')
  if (!fs.existsSync(path.join(dataDir, 'resume.db'))) fail('the database was not created in RESUME_DATA_DIR')

  const log = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : ''
  if (!log.includes('Resume Studio is running')) fail('the startup lines did not reach the log file')
  console.log(`[smoke-desktop] OK — ${path.basename(launcher)} started on ${process.platform}, served the client, opened the database`)

  if (!isWin) {
    child.kill('SIGTERM')
    const { code } = await Promise.race([exited, new Promise((r) => setTimeout(() => r({ code: 'timeout' }), 8000))])
    if (code !== 0) fail(`SIGTERM did not stop the app cleanly (exit ${code})`)
    if (!fs.readFileSync(logFile, 'utf8').includes('Stopped cleanly.')) fail('the clean-shutdown line is missing from the log')
    console.log('[smoke-desktop] OK — SIGTERM shut it down cleanly')
  }
} catch (err) {
  fail(err instanceof Error ? err.message : String(err))
} finally {
  child?.kill()
  setTimeout(() => { try { fs.rmSync(scratch, { recursive: true, force: true }) } catch { /* in use */ } }, 500)
}
