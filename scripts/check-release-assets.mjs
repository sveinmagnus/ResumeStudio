/**
 * The release's asset set, checked before anything is made public.
 *
 *   node scripts/check-release-assets.mjs --dir <folder>   every file present, every
 *                                                         checksum and signature valid
 *   node scripts/check-release-assets.mjs --names <file>   a list of names (one per line,
 *                                                         e.g. from `gh release view`)
 *                                                         holds every expected asset
 *   node scripts/check-release-assets.mjs --print          the expected names
 *
 * Run by .github/workflows/release.yml twice: on the downloaded build outputs
 * before they are uploaded, and on the draft release's own asset list before it
 * is published. A release missing one updater archive is worse than no
 * release: the installs on that platform are told to update and cannot, which
 * is what 1.3.3 did to every Intel Mac.
 *
 * The updater archive names are a copy of server/update/releases.ts →
 * assetNameFor (a build script cannot import TypeScript);
 * tests/server/releaseAssets.test.ts fails if the two drift.
 */

import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { createHash, createPublicKey, verify } from 'crypto'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const fail = (msg) => { console.error(`[check-release-assets] ERROR: ${msg}`); process.exit(1) }

/** The human downloads: docs/download.md links these names, so they never change. */
export const DOWNLOADS = [
  'ResumeStudio-windows-x64.zip',
  'ResumeStudio-macos.zip',
  'ResumeStudio-macos-x64.zip',
  'ResumeStudio-linux-x64.tar.gz',
]

/** What an installed copy asks the updater for, one per platform the release builds. */
export const UPDATER_ARCHIVES = [
  'resume-studio-windows-x64.tar.gz',
  'resume-studio-macos-arm64.tar.gz',
  'resume-studio-macos-x64.tar.gz',
  'resume-studio-linux-x64.tar.gz',
  'resume-studio-webhost.zip',
]

export function expectedAssets() {
  return [
    ...DOWNLOADS,
    ...UPDATER_ARCHIVES.flatMap((a) => [a, `${a}.sha256`, `${a}.sha256.sig`]),
  ]
}

function trustedKeys() {
  const source = fs.readFileSync(path.join(root, 'server', 'update', 'releaseSignature.ts'), 'utf8')
  const block = /RELEASE_PUBLIC_KEYS[^=]*=\s*\[([\s\S]*?)\]/.exec(source)?.[1] ?? ''
  const keys = [...block.matchAll(/'([A-Za-z0-9+/=]+)'/g)].map((m) =>
    createPublicKey({ key: Buffer.from(m[1], 'base64'), format: 'der', type: 'spki' }))
  if (keys.length === 0) fail('no public keys found in server/update/releaseSignature.ts.')
  return keys
}

function missingFrom(names) {
  const have = new Set(names)
  return expectedAssets().filter((n) => !have.has(n))
}

function checkDir(dir) {
  const names = fs.readdirSync(dir)
  const missing = missingFrom(names)
  if (missing.length) fail(`missing from ${dir}: ${missing.join(', ')}`)
  const keys = trustedKeys()
  for (const archive of UPDATER_ARCHIVES) {
    const sidecar = fs.readFileSync(path.join(dir, `${archive}.sha256`))
    const [digest, name] = sidecar.toString('utf8').trim().split(/\s+/)
    if (name !== archive) fail(`${archive}.sha256 names "${name}", not ${archive}.`)
    const actual = createHash('sha256').update(fs.readFileSync(path.join(dir, archive))).digest('hex')
    if (digest !== actual) fail(`${archive} does not match its .sha256 (the file changed after it was hashed).`)
    const sig = Buffer.from(fs.readFileSync(path.join(dir, `${archive}.sha256.sig`), 'utf8').trim(), 'base64')
    if (!keys.some((k) => verify(null, sidecar, k, sig))) {
      fail(`${archive}.sha256.sig is not a valid signature by a key built into the app.`)
    }
  }
  console.log(`[check-release-assets] OK — ${expectedAssets().length} assets, checksums and signatures valid`)
}

function checkNames(file) {
  const names = fs.readFileSync(file, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const missing = missingFrom(names)
  if (missing.length) fail(`the release is missing: ${missing.join(', ')}`)
  console.log(`[check-release-assets] OK — all ${expectedAssets().length} expected assets are attached`)
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const [flag, arg] = process.argv.slice(2)
  if (flag === '--print') console.log(expectedAssets().join('\n'))
  else if (flag === '--dir' && arg) checkDir(arg)
  else if (flag === '--names' && arg) checkNames(arg)
  else fail('usage: check-release-assets.mjs --dir <folder> | --names <file> | --print')
}
