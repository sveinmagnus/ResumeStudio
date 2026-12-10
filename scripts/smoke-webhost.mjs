/**
 * Start the built web-host package (release-webhost/resume-studio/app.js) the
 * way a host would — from another working directory, with nothing configured —
 * and check that it serves the client, answers the API, and starts LOCKED
 * (`setup` mode) rather than open to whoever finds the URL.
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

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const appJs = path.resolve(process.argv[2] ?? path.join(root, 'release-webhost', 'resume-studio', 'app.js'))
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-webhost-smoke-'))
const port = 3900 + Math.floor(Math.random() * 90)
const base = `http://127.0.0.1:${port}`

let output = ''
const env = { ...process.env, PORT: String(port), RESUME_DATA_DIR: path.join(scratch, 'data') }
for (const k of ['NODE_ENV', 'RESUME_DB_PATH', 'RESUME_CLIENT_DIR', 'RESUME_REQUIRE_ACCOUNTS', 'RESUME_API_TOKEN', 'RESUME_BOOTSTRAP_CODE']) delete env[k]
const child = spawn(process.execPath, [appJs], { cwd: scratch, env, stdio: ['ignore', 'pipe', 'pipe'] })
child.stdout.on('data', (d) => { output += d })
child.stderr.on('data', (d) => { output += d })

function fail(msg) {
  console.error(`[smoke-webhost] FAIL: ${msg}\n--- server output ---\n${output}`)
  child.kill()
  process.exit(1)
}

async function get(p) {
  const res = await fetch(base + p)
  return { status: res.status, text: await res.text() }
}

try {
  let up = false
  for (let i = 0; i < 60 && !up; i++) {
    try { up = (await get('/api/health')).status === 200 } catch { await new Promise((r) => setTimeout(r, 250)) }
  }
  if (!up) fail('the server never answered /api/health')

  const page = await get('/')
  if (page.status !== 200 || !/<div id="root">/.test(page.text)) fail('GET / did not serve the client')

  const status = JSON.parse((await get('/api/auth/status')).text)
  if (status.mode !== 'setup' || !status.bootstrap_available) {
    fail(`expected a locked instance waiting for its owner, got ${JSON.stringify(status)}`)
  }
  if ((await get('/api/resumes')).status !== 401) fail('the API answered before an owner exists')
  if (!fs.existsSync(path.join(scratch, 'data', 'resume.db'))) fail('the database was not created in RESUME_DATA_DIR')

  console.log(`[smoke-webhost] OK — served the client, locked until the owner exists (${appJs})`)
} catch (err) {
  fail(err.message)
} finally {
  child.kill()
  // The database is still closing; a leftover temp folder is harmless.
  setTimeout(() => { try { fs.rmSync(scratch, { recursive: true, force: true }) } catch { /* in use */ } }, 300)
}
