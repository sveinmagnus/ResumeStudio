/**
 * Assemble the WEB-HOST package: one folder (and a .zip of it) that can be
 * uploaded to a commercial host's Node.js hosting and started with no
 * `npm install` on the server.
 *
 *   release-webhost/resume-studio/
 *     app.js             ← the LOADER (server/webhost/webhostLoader.ts), CommonJS so a
 *                          Passenger "Application startup file" can load it.
 *                          Picks the version to run; a self-update never replaces it
 *     current.json       ← which version runs (server/webhost/webhostLayout.ts)
 *     versions/<version>/
 *       server.js        ← the whole server, bundled by esbuild
 *       dist/            ← the built React client
 *     package.json       ← name, version, engines (Node 24+), `npm start`
 *     .env.example       ← the settings a hosted instance usually needs
 *     WEBHOSTING.md      ← host requirements and panel settings
 *     README.txt, LICENSE, THIRD-PARTY-LICENSES.md, PRIVACY.md
 *   release-dist/resume-studio-webhost.zip (+ .sha256)
 *
 * Platform-independent: unlike the desktop build there is no Node binary in
 * it — the host provides Node — so it can be built on any OS. The Dockerfile
 * runs this same script and copies the folder into its image.
 *
 * Run `npm run build:webhost` (builds the client first, then this script).
 */

import esbuild from 'esbuild'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { execFileSync } from 'child_process'
import { createHash } from 'crypto'
import { zipSync } from 'fflate'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outRoot = path.join(root, 'release-webhost')
const out = path.join(outRoot, 'resume-studio')
const distSrc = path.join(root, 'dist')
const log = (m) => console.log(`[build-webhost] ${m}`)

// Version and channel follow build-desktop.mjs exactly: an explicit
// RESUME_APP_VERSION (the release tag in CI) wins over package.json, and only
// a build that DECLARES the release channel may report itself as one.
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const VERSION = process.env.RESUME_APP_VERSION?.trim() || pkg.version || '0.0.0'
const CHANNEL = process.env.RESUME_BUILD_CHANNEL?.trim().toLowerCase() === 'release' ? 'release' : 'dev'
const COMMIT = (() => {
  const baked = process.env.RESUME_BUILD_COMMIT?.trim() || process.env.GITHUB_SHA?.trim()
  if (baked) return baked.slice(0, 7)
  try {
    return execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], {
      cwd: root, encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return ''
  }
})()
log(`version    : ${VERSION} (${CHANNEL}${COMMIT ? `, ${COMMIT}` : ''})`)

if (!fs.existsSync(path.join(distSrc, 'index.html'))) {
  console.error('[build-webhost] ERROR: dist/ is missing — run `npm run build:webhost`, which builds the client first.')
  process.exit(1)
}

// The version becomes a folder name. A checked COPY of server/update/versionName.ts
// → isVersionName (a build script cannot import TypeScript);
// tests/server/versionName.test.ts fails if the two drift.
if (!/^[0-9A-Za-z][0-9A-Za-z.+-]*$/.test(VERSION) || VERSION.includes('..') || VERSION.length > 64) {
  console.error(`[build-webhost] ERROR: "${VERSION}" cannot name a version folder.`)
  process.exit(1)
}

fs.rmSync(outRoot, { recursive: true, force: true })
fs.mkdirSync(out, { recursive: true })
const versionOut = path.join(out, 'versions', VERSION)
fs.mkdirSync(versionOut, { recursive: true })

// ── 1. Bundle the server, and the loader in front of it ─────────────────────
log(`bundling server → versions/${VERSION}/server.js …`)
await esbuild.build({
  entryPoints: [path.join(root, 'server', 'webhost', 'webhost.ts')],
  outfile: path.join(versionOut, 'server.js'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  legalComments: 'none',
  logLevel: 'warning',
  // Same reason as the desktop bundle: app.ts / db.ts guard the "" case.
  logOverride: { 'empty-import-meta': 'silent' },
  define: {
    __RS_VERSION__: JSON.stringify(VERSION),
    __RS_CHANNEL__: JSON.stringify(CHANNEL),
    __RS_COMMIT__: JSON.stringify(COMMIT),
  },
})

log('bundling loader → app.js …')
await esbuild.build({
  entryPoints: [path.join(root, 'server', 'webhost', 'webhostLoader.ts')],
  outfile: path.join(out, 'app.js'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  legalComments: 'none',
  logLevel: 'warning',
})
// A manual upload over an existing install brings this file with it, so the
// version uploaded is the version that runs.
fs.writeFileSync(path.join(out, 'current.json'),
  `${JSON.stringify({ version: VERSION, previous: null, trial: null, failed: null }, null, 2)}\n`)

// ── 2. The client ───────────────────────────────────────────────────────────
log(`copying client → versions/${VERSION}/dist/ …`)
fs.cpSync(distSrc, path.join(versionOut, 'dist'), { recursive: true })

// ── 2b. public/ — deliberately empty. Passenger serves an app's public/ folder
//        itself, and Plesk asks for a document root inside the app folder. Had
//        either pointed at dist/, the web server would hand out index.html
//        without the app's security headers (CSP and the rest); an empty
//        folder sends every request through the app. ───────────────────────
fs.mkdirSync(path.join(out, 'public'))
fs.writeFileSync(path.join(out, 'public', 'README.txt'),
  'Intentionally empty. Use this folder as the document root if your host asks for one\n'
  + '(Plesk does): the app itself serves the site, with its security headers.\n')

// ── 3. package.json — what a Node panel reads for the start command and the
//       Node version. No dependencies: everything is inside app.js. ─────────
fs.writeFileSync(path.join(out, 'package.json'), `${JSON.stringify({
  name: 'resume-studio',
  version: VERSION,
  private: true,
  description: 'Resume Studio — web-host package. See WEBHOSTING.md.',
  main: 'app.js',
  scripts: { start: 'node app.js' },
  engines: { node: '>=24' },
  license: pkg.license,
}, null, 2)}\n`)

// ── 4. Configuration template ───────────────────────────────────────────────
fs.writeFileSync(path.join(out, '.env.example'),
`# Resume Studio — settings for a hosted instance.
#
# Either set these in your host's control panel (the Node.js app's
# "Environment variables"), or copy this file to .env beside app.js.
# The control panel wins over .env. See WEBHOSTING.md for each one.

# The first account. Choose a long random value (at least 20 letters or
# digits), open the site, create the owner account with it, then remove it.
RESUME_BOOTSTRAP_CODE=

# The site's public address. Invitation and password-reset links use it.
RESUME_APP_BASE_URL=https://cv.example.com

# Where the database (resume.db) and in-app settings live. Default: the
# folder resume-studio-data in the hosting account's home folder — outside
# this folder, so uploading a new version cannot touch it. Never inside
# public_html.
# RESUME_DATA_DIR=/home/youruser/resume-studio-data

# Hosts put a proxy in front of the app, so this defaults to 1. Set it empty
# only if the app is reached directly with no proxy at all.
# RESUME_TRUST_PROXY=1

# Settings → Version installs new versions itself on hosts that restart the
# app (Passenger, pm2). On your own server, set this once a service manager
# restarts the app when it exits (WEBHOSTING.md section 8):
# RESUME_SELF_UPDATE=1
# Turn installing from the app off (checking still works):
# RESUME_NO_UPDATE=1

# Optional outbound mail (self-service password reset). Off by default.
# MAIL_TRANSPORT=smtp
# MAIL_FROM=cv@example.com
# SMTP_HOST=smtp.example.com
# SMTP_PORT=587
# SMTP_SECURITY=starttls
# SMTP_USER=
# SMTP_PASS=
`)

// ── 5. Documents ────────────────────────────────────────────────────────────
for (const doc of ['WEBHOSTING.md', 'LICENSE', 'THIRD-PARTY-LICENSES.md', 'PRIVACY.md']) {
  const src = path.join(root, doc)
  if (!fs.existsSync(src)) {
    console.error(`[build-webhost] ERROR: ${doc} is missing — it must ship with the package.`)
    process.exit(1)
  }
  fs.copyFileSync(src, path.join(out, doc))
}
fs.writeFileSync(path.join(out, 'README.txt'),
`Resume Studio ${VERSION} — web-host package
${'='.repeat(40)}

This folder is a complete Resume Studio server. Upload it to a host that runs
Node.js 24 or newer, point the host's Node.js app at app.js, and start it.
No "npm install" is needed: app.js starts the server in versions/${VERSION}/,
which has everything inside it. Settings → Version can install later versions.

Read WEBHOSTING.md first. In short:

  1. Node.js 24+, a persistent writable home folder, and ONE app instance.
  2. Application startup file: app.js
  3. Set RESUME_BOOTSTRAP_CODE (a long random value) and RESUME_APP_BASE_URL.
  4. Turn on HTTPS for the domain.
  5. Open the site and create the owner account with the code.
`)

// ── 6. The upload-ready zip + checksum ──────────────────────────────────────
function collect(dir, prefix, files) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name)
    const rel = `${prefix}/${entry.name}`
    if (entry.isDirectory()) collect(abs, rel, files)
    else files[rel] = new Uint8Array(fs.readFileSync(abs))
  }
  return files
}
const zipName = 'resume-studio-webhost.zip'
const distDir = path.join(root, 'release-dist')
fs.mkdirSync(distDir, { recursive: true })
const zipPath = path.join(distDir, zipName)
fs.writeFileSync(zipPath, zipSync(collect(out, 'resume-studio', {}), { level: 9 }))
const digest = createHash('sha256').update(fs.readFileSync(zipPath)).digest('hex')
fs.writeFileSync(`${zipPath}.sha256`, `${digest}  ${zipName}\n`)
log(`package    → release-dist/${zipName} (${(fs.statSync(zipPath).size / 1024 / 1024).toFixed(1)} MB)`)
log(`folder     → release-webhost/resume-studio/`)
