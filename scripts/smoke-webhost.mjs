/**
 * Start the built web-host package (release-webhost/resume-studio/app.js) the
 * way a host would — from another working directory, with nothing configured —
 * and check that it serves the client, answers the API, and starts LOCKED
 * (`setup` mode) rather than open to whoever finds the URL.
 *
 * Then, on a copy of the package, the self-update's safety net: a version put
 * in place on trial that crashes at every start is abandoned by the loader for
 * the version before it, and the restored server says so and can update itself
 * once something is declared to restart it.
 *
 *   node scripts/smoke-webhost.mjs [path/to/app.js]
 *
 * Exits non-zero with the server's output on any failure. Run by CI after
 * `npm run build:webhost`.
 */

import { spawn } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'
import { freePort, getText, waitForHealth } from './smokeServer.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const appJs = path.resolve(process.argv[2] ?? path.join(root, 'release-webhost', 'resume-studio', 'app.js'))
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-webhost-smoke-'))
const port = await freePort()
const base = `http://127.0.0.1:${port}`

let output = ''
let child = null

function start(app, extraEnv = {}) {
  const env = { ...process.env, PORT: String(port), RESUME_DATA_DIR: path.join(scratch, 'data'), ...extraEnv }
  for (const k of ['NODE_ENV', 'RESUME_DB_PATH', 'RESUME_CLIENT_DIR', 'RESUME_API_TOKEN', 'RESUME_BOOTSTRAP_CODE',
    'RESUME_WEBHOST_ROOT', 'RESUME_WEBHOST_VERSION', 'RESUME_NO_UPDATE', 'RESUME_IN_CONTAINER', 'pm_id', 'IN_PASSENGER']) {
    if (!(k in extraEnv)) delete env[k]
  }
  if (!('RESUME_REQUIRE_ACCOUNTS' in extraEnv)) delete env.RESUME_REQUIRE_ACCOUNTS
  const c = spawn(process.execPath, [app], { cwd: scratch, env, stdio: ['ignore', 'pipe', 'pipe'] })
  c.stdout.on('data', (d) => { output += d })
  c.stderr.on('data', (d) => { output += d })
  c.exited = new Promise((resolve) => c.on('exit', (code) => resolve(code)))
  child = c
  return c
}

async function stop(c) {
  if (c.exitCode === null) { c.kill(); await c.exited }
}

function fail(msg) {
  console.error(`[smoke-webhost] FAIL: ${msg}\n--- server output ---\n${output}`)
  child?.kill()
  process.exit(1)
}

const get = (p) => getText(base, p)

/** True once the server answers; a failure names what the last attempt saw. */
async function waitUp(c) {
  const health = await waitForHealth(base, { exited: () => c.exitCode !== null })
  if (!health.up) output += `\n[smoke-webhost] health: ${health.attempts} attempts in ${health.seconds} s; the last: ${health.last}\n`
  return health.up
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))

try {
  // ── 1. The package as uploaded ────────────────────────────────────────────
  let c = start(appJs)
  if (!(await waitUp(c))) fail('the server never answered /api/health')

  const page = await get('/')
  if (page.status !== 200 || !/<div id="root">/.test(page.text)) fail('GET / did not serve the client')

  const status = JSON.parse((await get('/api/auth/status')).text)
  if (status.mode !== 'setup' || !status.bootstrap_available) {
    fail(`expected a locked instance waiting for its owner, got ${JSON.stringify(status)}`)
  }
  if ((await get('/api/resumes')).status !== 401) fail('the API answered before an owner exists')
  if (!fs.existsSync(path.join(scratch, 'data', 'resume.db'))) fail('the database was not created in RESUME_DATA_DIR')
  await stop(c)
  console.log(`[smoke-webhost] OK — served the client, locked until the owner exists (${appJs})`)

  // ── 2. A broken update is rolled back by the loader ───────────────────────
  const pkg = path.join(scratch, 'pkg')
  fs.cpSync(path.dirname(appJs), pkg, { recursive: true })
  const stateFile = path.join(pkg, 'current.json')
  const shipped = readJson(stateFile).version
  const broken = '99.0.0'
  fs.mkdirSync(path.join(pkg, 'versions', broken), { recursive: true })
  fs.writeFileSync(path.join(pkg, 'versions', broken, 'server.js'), "throw new Error('smoke: this version cannot start')\n")
  fs.writeFileSync(stateFile, JSON.stringify({ version: broken, previous: shipped, trial: { starts: 0, since: null }, failed: null }))

  const pkgApp = path.join(pkg, 'app.js')
  for (let attempt = 1; attempt <= 3; attempt++) {
    c = start(pkgApp)
    const code = await c.exited
    if (code === 0) fail(`start ${attempt} of the broken version exited cleanly`)
    if (readJson(stateFile).trial?.starts !== attempt) fail(`start ${attempt} was not counted: ${fs.readFileSync(stateFile, 'utf8')}`)
  }

  // Open (no accounts required) so the update status can be read without signing in,
  // and declared supervised so the restored server offers updates.
  c = start(pkgApp, { RESUME_REQUIRE_ACCOUNTS: '0', RESUME_SELF_UPDATE: '1' })
  if (!(await waitUp(c))) fail('the loader did not restore the previous version after the broken one failed')
  const after = readJson(stateFile)
  if (after.version !== shipped || after.failed?.version !== broken) {
    fail(`expected ${shipped} restored with ${broken} recorded as failed, got ${JSON.stringify(after)}`)
  }
  const upd = JSON.parse((await get('/api/update/status')).text)
  if (!upd.supported || upd.state !== 'error' || !String(upd.error).includes(broken)) {
    fail(`the restored server did not report the failed update: ${JSON.stringify(upd)}`)
  }
  if (!upd.autoInstall || upd.autoInstall.enabled !== false) fail(`automatic installs must start off: ${JSON.stringify(upd.autoInstall)}`)
  await stop(c)

  // Without anything declared to restart it, it reports why it cannot update.
  c = start(pkgApp, { RESUME_REQUIRE_ACCOUNTS: '0' })
  if (!(await waitUp(c))) fail('the restored version did not start a second time')
  const unsupervised = JSON.parse((await get('/api/update/status')).text)
  if (unsupervised.supported || !/start the app again/.test(unsupervised.unavailableReason ?? '')) {
    fail(`an unsupervised server must not offer to install: ${JSON.stringify(unsupervised)}`)
  }
  await stop(c)
  console.log(`[smoke-webhost] OK — a version that would not start was undone, back on ${shipped}`)
} catch (err) {
  fail(err.message)
} finally {
  child?.kill()
  // The database is still closing; a leftover temp folder is harmless.
  setTimeout(() => { try { fs.rmSync(scratch, { recursive: true, force: true }) } catch { /* in use */ } }, 300)
}
