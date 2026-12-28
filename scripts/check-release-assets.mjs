/**
 * Which platforms of a release are ready to publish, and whether each is whole.
 *
 *   node scripts/check-release-assets.mjs --dir <folder>
 *       verify every platform the folder holds: all its files there, checksum and
 *       signature valid. A platform with no file at all has not been built, which
 *       is reported and allowed; one with only some of its files fails.
 *   ... --upload <folder> <attached-names-file>
 *       the files to attach to a release that already holds those names: every
 *       file of each platform it does not hold whole. Signatures come last.
 *   ... --names <attached-names-file> <folder>
 *       every platform in the folder is attached whole
 *   ... --missing-note <attached-names-file>
 *       Markdown naming the platforms the release lacks; nothing when none
 *   ... --print
 *       every name a full release holds
 *
 * A release ships the platforms that built and takes the rest when a re-run
 * finishes them (release.yml). The unit is the PLATFORM: an archive without its
 * signed checksum is what told every Intel Mac to install an update it could not
 * (1.3.3), while a platform missing altogether is simply not offered the update.
 *
 * The updater archive names are a copy of server/update/releases.ts →
 * assetNameFor (a build script cannot import TypeScript);
 * tests/server/releaseScripts.test.ts fails if the two drift.
 */

import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { createHash, createPublicKey, verify } from 'crypto'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const fail = (msg) => { console.error(`[check-release-assets] ERROR: ${msg}`); process.exit(1) }

/**
 * One entry per platform the release builds: the human download (docs/download.md
 * links these names, so they never change) and what an installed copy asks for.
 */
export const PLATFORMS = [
  { label: 'Windows', download: 'ResumeStudio-windows-x64.zip', archive: 'resume-studio-windows-x64.tar.gz' },
  { label: 'macOS (Apple Silicon)', download: 'ResumeStudio-macos.zip', archive: 'resume-studio-macos-arm64.tar.gz' },
  { label: 'macOS (Intel)', download: 'ResumeStudio-macos-x64.zip', archive: 'resume-studio-macos-x64.tar.gz' },
  { label: 'Linux', download: 'ResumeStudio-linux-x64.tar.gz', archive: 'resume-studio-linux-x64.tar.gz' },
  { label: 'the web-host package', download: null, archive: 'resume-studio-webhost.zip' },
]

/**
 * A platform's files in upload order, the update archive LAST. Its name is what
 * tells an installed copy there is a build for it, so until it arrives the app
 * reads "no build for this computer yet" and stays on what it has. Sent first,
 * every copy that checked while the checksum and signature were still on their
 * way reported an unsigned update (as did a release whose upload was cut short).
 */
export function filesOf(p) {
  return [...(p.download ? [p.download] : []), `${p.archive}.sha256`, `${p.archive}.sha256.sig`, p.archive]
}

export function expectedAssets() {
  return PLATFORMS.flatMap(filesOf)
}

function trustedKeys() {
  const source = fs.readFileSync(path.join(root, 'server', 'update', 'releaseSignature.ts'), 'utf8')
  const block = /RELEASE_PUBLIC_KEYS[^=]*=\s*\[([\s\S]*?)\]/.exec(source)?.[1] ?? ''
  const keys = [...block.matchAll(/'([A-Za-z0-9+/=]+)'/g)].map((m) =>
    createPublicKey({ key: Buffer.from(m[1], 'base64'), format: 'der', type: 'spki' }))
  if (keys.length === 0) fail('no public keys found in server/update/releaseSignature.ts.')
  return keys
}

const isWhole = (p, names) => filesOf(p).every((n) => names.has(n))

function readNames(file) {
  return new Set(fs.readFileSync(file, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean))
}

/** The platforms a folder holds; fails on one that is only partly there, or on none. */
function builtIn(dir) {
  const names = new Set(fs.readdirSync(dir))
  const built = PLATFORMS.filter((p) => filesOf(p).some((n) => names.has(n)))
  for (const p of built) {
    const missing = filesOf(p).filter((n) => !names.has(n))
    if (missing.length) fail(`${p.label} is incomplete, missing from ${dir}: ${missing.join(', ')}`)
  }
  if (!built.length) fail(`no platform was built: ${dir} holds no release asset.`)
  return built
}

function checkDir(dir) {
  const built = builtIn(dir)
  const keys = trustedKeys()
  for (const { archive } of built) {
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
  console.log(`[check-release-assets] OK: ${built.map((p) => p.label).join(', ')}; checksums and signatures valid`)
  const absent = PLATFORMS.filter((p) => !built.includes(p))
  // GitHub shows a ::warning:: line on the run's summary page.
  if (absent.length) console.log(`::warning::Not built, so not in this release yet: ${absent.map((p) => p.label).join(', ')}. Use "Re-run failed jobs" to add them.`)
}

/** A platform attached whole is never sent again: installs may be downloading it. */
function printUpload(dir, namesFile) {
  const attached = readNames(namesFile)
  for (const n of builtIn(dir).filter((p) => !isWhole(p, attached)).flatMap(filesOf)) console.log(n)
}

function checkNames(namesFile, dir) {
  const attached = readNames(namesFile)
  const missing = builtIn(dir).flatMap(filesOf).filter((n) => !attached.has(n))
  if (missing.length) fail(`the release is missing: ${missing.join(', ')}`)
  console.log('[check-release-assets] OK: every built platform is attached whole')
}

function printMissingNote(namesFile) {
  const attached = readNames(namesFile)
  const absent = PLATFORMS.filter((p) => !isWhole(p, attached))
  if (!absent.length) return
  console.log(`\n### Not available yet\n\nStill to come for this version: ${absent.map((p) => p.label).join(', ')}. The files are added here when their build finishes; until then, use the previous release.`)
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const [flag, one, two] = process.argv.slice(2)
  if (flag === '--print') console.log(expectedAssets().join('\n'))
  else if (flag === '--dir' && one) checkDir(one)
  else if (flag === '--upload' && one && two) printUpload(one, two)
  else if (flag === '--names' && one && two) checkNames(one, two)
  else if (flag === '--missing-note' && one) printMissingNote(one)
  else fail('usage: --dir <folder> | --upload <folder> <names> | --names <names> <folder> | --missing-note <names> | --print')
}
