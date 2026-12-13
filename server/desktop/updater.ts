/**
 * Auto-updater core for the desktop build.
 *
 * Pure-ish logic + a few I/O helpers (network + filesystem + `tar`), kept
 * dependency-light and unit-testable: the version comparison and asset naming
 * are pure, and the network/extract helpers take explicit paths + an injectable
 * `fetch` so tests never touch GitHub or spawn `tar`.
 *
 * Flow (orchestrated by `updateRuntime.ts`):
 *   checkForUpdate() ─▶ downloadAsset() ─▶ extractArchive() ─▶ stage sanity-check
 * then the runtime writes a per-OS swap script and relaunches (see updateRuntime).
 *
 * SECURITY: this fetches over the network and later swaps app files, so every
 * URL we touch is constrained to GitHub hosts (`isAllowedHost`) — both the
 * release API call and the asset download (including each redirect hop). The
 * release/asset URLs themselves originate from GitHub's own API response.
 *
 * Downloads are verified against a `<asset>.sha256` sidecar published in the
 * same release, and staging FAILS CLOSED if it is missing or mismatched. The
 * sidecar must also carry a valid release signature (`releaseSignature.ts`).
 * What the checksum alone buys, and why the signature is there too:
 *   ✓ corruption / truncation / a tampered CDN blob (the asset is served from
 *     objects.githubusercontent.com; the digest comes from the release metadata
 *     via api.github.com — different origins, so tampering with only the blob
 *     is caught).
 *   ✗ a compromised repo or release: an attacker who can replace the asset can
 *     replace the sidecar too. The Ed25519 signature over the sidecar closes
 *     that: it comes from a key GitHub holds only as a CI secret, and the
 *     public half is built into this app.
 * Fail-closed is safe despite older releases lacking sidecars: a build that
 * verifies only ever updates to a release NEWER than itself, and every release
 * from v0.9.0 on ships them.
 */

import fs from 'fs'
import path from 'path'
import { spawn } from 'child_process'
import { createHash } from 'crypto'
import { signatureNameFor, verifySidecarSignature } from './releaseSignature.js'

/** owner/repo to check. Overridable for forks / testing. */
export function updateRepo(): string {
  return process.env.RESUME_UPDATE_REPO?.trim() || 'sveinmagnus/resumestudio'
}

/**
 * The page a person downloads a release from by hand: always on github.com,
 * so it works when the app, its update check and the API are all unavailable.
 */
export function releasesPageUrl(): string {
  return `https://github.com/${updateRepo()}/releases/latest`
}

// ── Version comparison (pure) ────────────────────────────────────────────────

/**
 * Parse a semver-ish string into numeric components, tolerating a leading `v`
 * and a `-prerelease`/`+build` suffix (which we ignore for ordering). Missing
 * components read as 0, so "1.2" == "1.2.0".
 */
export function parseVersion(v: string): [number, number, number] {
  const core = String(v).trim().replace(/^v/i, '').split(/[-+]/)[0]
  const parts = core.split('.').map((p) => {
    const n = parseInt(p, 10)
    return Number.isFinite(n) ? n : 0
  })
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0]
}

/** -1 if a<b, 0 if equal, 1 if a>b. Pre-release suffixes are ignored. */
export function compareVersions(a: string, b: string): -1 | 0 | 1 {
  const pa = parseVersion(a)
  const pb = parseVersion(b)
  for (let i = 0; i < 3; i++) {
    if (pa[i] < pb[i]) return -1
    if (pa[i] > pb[i]) return 1
  }
  return 0
}

// ── Asset naming (pure) ──────────────────────────────────────────────────────

/**
 * The release-asset filename for a given platform/arch, matching what
 * `scripts/build-desktop.mjs` emits and `.github/workflows/release.yml`
 * uploads. KEEP IN SYNC with the (intentionally duplicated) helper in the build
 * script — build scripts can't import this TS module.
 */
export function assetNameFor(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): string {
  const os = platform === 'win32' ? 'windows' : platform === 'darwin' ? 'macos' : 'linux'
  return `resume-studio-${os}-${arch}.tar.gz`
}

/**
 * The checksum sidecar published alongside an asset, emitted by
 * `scripts/build-desktop.mjs` (§7c). KEEP IN SYNC with that script.
 */
export function checksumNameFor(assetName: string): string {
  return `${assetName}.sha256`
}

// ── Host allowlist (SSRF guard) ──────────────────────────────────────────────

const ALLOWED_HOST_SUFFIXES = ['github.com', 'githubusercontent.com']

/** True only for GitHub hosts (exact or subdomain). Used on every URL we fetch. */
export function isAllowedHost(rawUrl: string): boolean {
  let host: string
  try {
    const u = new URL(rawUrl)
    if (u.protocol !== 'https:') return false
    host = u.hostname.toLowerCase()
  } catch {
    return false
  }
  return ALLOWED_HOST_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`))
}

// ── Types ────────────────────────────────────────────────────────────────────

export interface UpdateInfo {
  currentVersion: string
  latestVersion: string
  updateAvailable: boolean
  /** Asset download URL for THIS platform, or null if the release lacks one. */
  assetUrl: string | null
  assetName: string
  /** URL of the `<asset>.sha256` sidecar, or null if the release lacks one. */
  checksumUrl: string | null
  /** URL of the sidecar's signature (`<asset>.sha256.sig`), or null. */
  signatureUrl: string | null
  /** Release notes (the GitHub release body), truncated for display. */
  notes: string
  /** The release page on github.com (for the "Release notes" link). */
  htmlUrl: string
  /**
   * The newest release that IS installable here, when the latest is not — a
   * release is published before every platform's build finishes, and a build
   * can fail on one runner alone. Newer than the running version, older than
   * the latest; null when the latest is installable or nothing in between is.
   */
  fallback: InstallableRelease | null
}

/** One release this machine can install in place: a build and its digest. */
export interface InstallableRelease {
  version: string
  assetUrl: string
  checksumUrl: string
  signatureUrl: string
  notes: string
  htmlUrl: string
}

type FetchLike = typeof fetch

/**
 * Why this release can't be auto-installed, or null when it can. One predicate
 * so the tray, the status route and the install path agree on what's offerable
 * — an update we'd refuse to stage must never render an Install button.
 */
export function installBlocker(info: UpdateInfo): string | null {
  if (!info.assetUrl) return `there is no build for this platform (${info.assetName})`
  if (!info.checksumUrl) return `${info.assetName} has no published checksum, so it cannot be verified`
  if (!info.signatureUrl) return `${info.assetName} is not signed, so it cannot be verified`
  return null
}

/**
 * What one click installs: the latest release when it is installable, else the
 * fallback, as an UpdateInfo `stageUpdate` takes as is. Null when neither is.
 */
export function installTarget(info: UpdateInfo): UpdateInfo | null {
  if (!info.updateAvailable) return null
  if (!installBlocker(info)) return info
  const f = info.fallback
  if (!f) return null
  return {
    ...info,
    latestVersion: f.version,
    assetUrl: f.assetUrl,
    checksumUrl: f.checksumUrl,
    signatureUrl: f.signatureUrl,
    notes: f.notes,
    htmlUrl: f.htmlUrl,
    fallback: null,
  }
}

// ── Check GitHub for the latest release ──────────────────────────────────────

interface GithubAsset { name?: unknown; browser_download_url?: unknown }
interface GithubRelease {
  tag_name?: unknown
  body?: unknown
  html_url?: unknown
  assets?: unknown
  draft?: unknown
  prerelease?: unknown
}

const GITHUB_HEADERS = {
  Accept: 'application/vnd.github+json',
  'User-Agent': 'ResumeStudio',
  'X-GitHub-Api-Version': '2022-11-28',
}

interface ParsedRelease {
  version: string
  assetUrl: string | null
  checksumUrl: string | null
  signatureUrl: string | null
  notes: string
  htmlUrl: string
}

/** A GitHub release reduced to what the updater reads, every URL host-checked. */
function parseRelease(rel: GithubRelease, wantName: string): ParsedRelease {
  const tag = typeof rel.tag_name === 'string' ? rel.tag_name : ''
  if (!tag) throw new Error('Release has no tag')
  const version = tag.replace(/^v/i, '')
  // SECURITY: the version becomes a path segment AND is embedded in the
  // generated swap script. Reject anything outside a strict version charset so a
  // crafted tag can't inject path traversal or break out of the script's quoting
  // (defense-in-depth — the release repo is the trust boundary, but cheap).
  if (!/^[A-Za-z0-9][A-Za-z0-9.+-]*$/.test(version)) {
    throw new Error('Release tag is not a valid version')
  }

  const assets = Array.isArray(rel.assets) ? (rel.assets as GithubAsset[]) : []
  const urlOf = (name: string): string | null => {
    const match = assets.find((a) => typeof a.name === 'string' && a.name === name)
    const raw = match && typeof match.browser_download_url === 'string'
      ? match.browser_download_url
      : null
    return raw && isAllowedHost(raw) ? raw : null
  }
  return {
    version,
    assetUrl: urlOf(wantName),
    checksumUrl: urlOf(checksumNameFor(wantName)),
    signatureUrl: urlOf(signatureNameFor(checksumNameFor(wantName))),
    notes: (typeof rel.body === 'string' ? rel.body : '').slice(0, 2000),
    htmlUrl: typeof rel.html_url === 'string' && isAllowedHost(rel.html_url)
      ? rel.html_url
      : `https://github.com/${updateRepo()}/releases`,
  }
}

/**
 * The newest published release strictly between `current` and `latest` that
 * carries this platform's build and its checksum. Best-effort: a failed or
 * malformed listing means no fallback, never a failed check — the latest
 * release was already found, and that answer stands on its own.
 */
async function findFallback(
  current: string, latest: string, fetchImpl: FetchLike, assetName: string,
): Promise<InstallableRelease | null> {
  const listUrl = `https://api.github.com/repos/${updateRepo()}/releases?per_page=20`
  if (!isAllowedHost(listUrl)) return null
  try {
    const res = await fetchImpl(listUrl, { headers: GITHUB_HEADERS })
    if (!res.ok) return null
    const list = (await res.json()) as unknown
    if (!Array.isArray(list)) return null
    let best: InstallableRelease | null = null
    for (const raw of list as GithubRelease[]) {
      if (!raw || typeof raw !== 'object' || raw.draft === true || raw.prerelease === true) continue
      let r: ParsedRelease
      try { r = parseRelease(raw, assetName) } catch { continue }
      if (!r.assetUrl || !r.checksumUrl || !r.signatureUrl) continue
      if (compareVersions(r.version, current) <= 0 || compareVersions(r.version, latest) >= 0) continue
      if (best && compareVersions(r.version, best.version) <= 0) continue
      best = {
        version: r.version, assetUrl: r.assetUrl, checksumUrl: r.checksumUrl,
        signatureUrl: r.signatureUrl, notes: r.notes, htmlUrl: r.htmlUrl,
      }
    }
    return best
  } catch {
    return null
  }
}

/**
 * Query GitHub's `releases/latest` and compare to `currentVersion`. Never
 * follows a non-GitHub host. Throws on network / non-200 / malformed responses;
 * the runtime catches and surfaces a generic "check failed".
 *
 * `assetName` is the build this install takes: the desktop's per-platform
 * archive by default, the web-host package on a hosted instance.
 */
export async function checkForUpdate(
  currentVersion: string,
  fetchImpl: FetchLike = fetch,
  assetName: string = assetNameFor(),
): Promise<UpdateInfo> {
  const apiUrl = `https://api.github.com/repos/${updateRepo()}/releases/latest`
  if (!isAllowedHost(apiUrl)) throw new Error('Update host not allowed')

  const res = await fetchImpl(apiUrl, { headers: GITHUB_HEADERS })
  if (!res.ok) throw new Error(`GitHub returned ${res.status}`)
  const latest = parseRelease((await res.json()) as GithubRelease, assetName)

  const info: UpdateInfo = {
    currentVersion,
    latestVersion: latest.version,
    updateAvailable: compareVersions(latest.version, currentVersion) > 0,
    assetUrl: latest.assetUrl,
    assetName,
    checksumUrl: latest.checksumUrl,
    signatureUrl: latest.signatureUrl,
    notes: latest.notes,
    htmlUrl: latest.htmlUrl,
    fallback: null,
  }
  if (info.updateAvailable && installBlocker(info)) {
    info.fallback = await findFallback(currentVersion, latest.version, fetchImpl, assetName)
  }
  return info
}

// ── Checksum verification ────────────────────────────────────────────────────

/**
 * Thrown when a download can't be verified against its published digest —
 * either the sidecar is unusable or the bytes don't match. Distinct from a
 * generic failure so the UI can say "rejected", not "download failed": one is a
 * flaky network, the other is a file we refused to run.
 */
export class ChecksumError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ChecksumError'
  }
}

/**
 * An install failure whose message is written for the person reading the
 * Version tab. Any other error's message may carry a server path or an
 * upstream body, so the status shows those generically and only logs them.
 */
export class UpdateFailure extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UpdateFailure'
  }
}

/**
 * Pull the digest for `assetName` out of a sha256sum(1)-format file
 * ("<hex>  <name>", `*` binary marker and `#` comments tolerated). A file
 * carrying a lone bare digest is accepted too — some tools emit that. Returns
 * lowercase hex, or null when there's no entry for this asset.
 */
export function parseChecksum(text: string, assetName: string): string | null {
  const want = path.basename(assetName.trim())
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const m = /^([a-fA-F0-9]{64})(?:[ \t]+\*?(.+))?$/.exec(line)
    if (!m) continue
    const name = m[2]?.trim()
    if (!name || path.basename(name) === want) return m[1].toLowerCase()
  }
  return null
}

/** Stream a file through SHA-256, returning lowercase hex. */
export function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = fs.createReadStream(filePath)
    stream.on('error', reject)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

// ── Download (manual redirect following, host-checked each hop) ───────────────

/**
 * Fetch `url`, following redirects MANUALLY so the host allowlist is re-checked
 * on every hop (the SSRF guard — `fetch`'s automatic redirect would hand us the
 * final response with no say in where it went). Shared by the asset and
 * checksum fetches; both start at a GitHub API URL and typically land on the
 * githubusercontent CDN.
 */
async function fetchFollowing(
  url: string,
  accept: string,
  fetchImpl: FetchLike,
): Promise<Response> {
  let current = url
  for (let hop = 0; hop < 6; hop++) {
    if (!isAllowedHost(current)) throw new Error('Download host not allowed')
    const r = await fetchImpl(current, {
      redirect: 'manual',
      headers: { 'User-Agent': 'ResumeStudio', Accept: accept },
    })
    if (r.status >= 300 && r.status < 400) {
      const loc = r.headers.get('location')
      if (!loc) throw new Error('Redirect without a location')
      current = new URL(loc, current).toString()
      continue
    }
    return r
  }
  throw new Error('Too many redirects')
}

/**
 * Download the checksum sidecar and return the expected digest for `assetName`.
 * Throws when the file can't be fetched or carries no entry for the asset —
 * callers treat that as "cannot verify", which is fatal (fail closed).
 */
export async function fetchChecksum(
  url: string,
  assetName: string,
  fetchImpl: FetchLike = fetch,
): Promise<string> {
  const res = await fetchFollowing(url, 'text/plain', fetchImpl)
  if (!res.ok) throw new ChecksumError(`Checksum download failed (${res.status})`)
  // Sidecars are ~100 bytes; cap the read so a wrong URL can't stream forever.
  const digest = parseChecksum((await res.text()).slice(0, 64_000), assetName)
  if (!digest) throw new ChecksumError(`Checksum file has no entry for ${assetName}`)
  return digest
}

/**
 * The digest for `assetName`, read only from a sidecar whose release signature
 * verifies. The signature is checked over the sidecar's exact bytes BEFORE it
 * is parsed. Throws a ChecksumError for a missing, unreadable or invalid
 * signature, and the caller installs nothing.
 */
export async function fetchSignedChecksum(
  checksumUrl: string,
  signatureUrl: string,
  assetName: string,
  fetchImpl: FetchLike = fetch,
): Promise<string> {
  const sumRes = await fetchFollowing(checksumUrl, 'text/plain', fetchImpl)
  if (!sumRes.ok) throw new ChecksumError(`Checksum download failed (${sumRes.status})`)
  const sidecar = new Uint8Array(await sumRes.arrayBuffer()).slice(0, 64_000)
  const sigRes = await fetchFollowing(signatureUrl, 'text/plain', fetchImpl)
  if (!sigRes.ok) throw new ChecksumError(`Signature download failed (${sigRes.status})`)
  const signature = (await sigRes.text()).slice(0, 4_000)
  if (!verifySidecarSignature(sidecar, signature)) {
    throw new ChecksumError('The release signature does not verify, so the update was not installed.')
  }
  const digest = parseChecksum(Buffer.from(sidecar).toString('utf8'), assetName)
  if (!digest) throw new ChecksumError(`Checksum file has no entry for ${assetName}`)
  return digest
}

/**
 * Download `info`'s asset to `destPath` and verify it against its SIGNED
 * checksum. Shared by the desktop stager and the web-host installer, so the two
 * cannot disagree about what counts as verified. Throws (a ChecksumError for a
 * verification failure) and leaves `destPath` for the caller to clean up.
 */
export async function downloadVerified(
  info: UpdateInfo,
  destPath: string,
  onProgress?: (fraction: number) => void,
  fetchImpl: FetchLike = fetch,
): Promise<void> {
  if (!info.assetUrl) throw new Error(`No download for this platform (${info.assetName}).`)
  if (!info.checksumUrl || !info.signatureUrl) {
    throw new ChecksumError(
      `This release publishes no ${info.checksumUrl ? 'signature' : 'checksum'} for ${info.assetName}, so the download cannot be verified.`,
    )
  }
  await downloadAsset(info.assetUrl, destPath, onProgress, fetchImpl)
  // Verified BEFORE anything unpacks the bytes: extraction trusts the archive.
  const expected = await fetchSignedChecksum(info.checksumUrl, info.signatureUrl, info.assetName, fetchImpl)
  const actual = await sha256File(destPath)
  if (actual !== expected) {
    throw new ChecksumError('Downloaded update failed its checksum check and was discarded.')
  }
}

/**
 * Stream a release asset to `destPath`, validating the host on every redirect
 * hop (SSRF guard). Reports progress 0..1 when a Content-Length is known.
 * Returns the number of bytes written.
 */
export async function downloadAsset(
  url: string,
  destPath: string,
  onProgress?: (fraction: number) => void,
  fetchImpl: FetchLike = fetch,
): Promise<number> {
  const res = await fetchFollowing(url, 'application/octet-stream', fetchImpl)
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status})`)

  const total = Number(res.headers.get('content-length')) || 0
  fs.mkdirSync(path.dirname(destPath), { recursive: true })
  const out = fs.createWriteStream(destPath)
  let written = 0
  try {
    // undici's response body is async-iterable over Uint8Array chunks.
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      out.write(Buffer.from(chunk))
      written += chunk.byteLength
      if (total > 0 && onProgress) onProgress(Math.min(1, written / total))
    }
  } finally {
    out.end()
    await new Promise<void>((resolve) => out.on('close', () => resolve()))
  }
  if (total > 0 && written !== total) {
    throw new Error(`Incomplete download (${written}/${total} bytes)`)
  }
  return written
}

// ── Extract (system tar; .tar.gz works cross-platform with bsdtar/GNU tar) ────

/**
 * Extract a `.tar.gz` into `destDir` using the system `tar`. argv-only spawn
 * (never a shell string), mirroring `translateDocker.ts`. Rejects on a non-zero
 * exit. Present on Win10 1803+ (bsdtar), macOS, and Linux.
 */
export function extractArchive(archivePath: string, destDir: string): Promise<void> {
  fs.mkdirSync(destDir, { recursive: true })
  // Run with cwd = the archive's dir and a BARE archive filename: a Windows
  // drive letter in the -f path (C:\…) is misread as a remote host (`host:path`)
  // by GNU tar. The -C dest dir is never host-parsed, so it can stay absolute.
  const cwd = path.dirname(archivePath)
  const file = path.basename(archivePath)
  return new Promise<void>((resolve, reject) => {
    const child = spawn('tar', ['-xzf', file, '-C', destDir], { cwd, stdio: 'ignore' })
    child.on('error', (err) => reject(new Error(`Could not run tar: ${err.message}`)))
    child.on('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`tar exited with code ${code}`))
    })
  })
}

/**
 * The launcher binary name inside an extracted/installed build, for the
 * structural sanity check and the swap script.
 */
export function nodeBinaryName(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? 'node.exe' : 'node'
}

/**
 * After extraction, confirm the tree looks like a real Resume Studio build
 * (the bundled launcher + a node binary). Guards against relaunching a broken
 * or foreign archive. Returns true when the staged dir is safe to install.
 */
export function looksLikeValidBuild(
  dir: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  return (
    fs.existsSync(path.join(dir, 'app', 'launcher.cjs')) &&
    fs.existsSync(path.join(dir, nodeBinaryName(platform)))
  )
}

export interface StagedUpdate {
  /** Directory holding the extracted, validated new build. */
  dir: string
  version: string
}

/**
 * Download + verify + extract + validate a release into
 * `<stagingRoot>/<version>/`. Cleans any prior staging for the same version
 * first. Throws if the asset is missing, the download is incomplete, the
 * SHA-256 doesn't match its published sidecar, or the extracted tree fails
 * validation — nothing is installed unless every check passes.
 */
export async function stageUpdate(
  info: UpdateInfo,
  stagingRoot: string,
  onProgress?: (fraction: number) => void,
  platform: NodeJS.Platform = process.platform,
  fetchImpl: FetchLike = fetch,
): Promise<StagedUpdate> {
  if (!info.assetUrl) throw new Error(`No download for this platform (${info.assetName}).`)
  // Fail closed before touching staging: an unverifiable download is not
  // installed. See the header note on why no legitimate update reaches this.
  if (!info.checksumUrl || !info.signatureUrl) {
    throw new ChecksumError(
      `This release publishes no ${info.checksumUrl ? 'signature' : 'checksum'} for ${info.assetName}, so the download cannot be verified.`,
    )
  }
  const verDir = path.join(stagingRoot, info.latestVersion)
  // Clear the WHOLE staging root, not just this version's dir: a cancelled or
  // failed update leaves its staging behind, and nothing else ever deletes it
  // (a real machine was found still carrying a version dir from months back).
  // Nothing but our own version dirs lives under stagingRoot.
  fs.rmSync(stagingRoot, { recursive: true, force: true })
  fs.mkdirSync(verDir, { recursive: true })

  try {
    const archive = path.join(verDir, info.assetName)
    // Verified BEFORE tar sees the bytes: the signed digest is what stands
    // between a tampered blob and our filesystem.
    await downloadVerified(info, archive, onProgress, fetchImpl)

    const extractDir = path.join(verDir, 'extracted')
    await extractArchive(archive, extractDir)
    // The build script tars the contents of release/ (so entries are at the root
    // of the archive). If a single wrapping dir slipped in, unwrap it.
    const root = resolveBuildRoot(extractDir, platform)
    if (!looksLikeValidBuild(root, platform)) {
      throw new Error('Downloaded update failed its integrity check.')
    }
    // Free the archive once extracted.
    try { fs.rmSync(archive, { force: true }) } catch { /* best-effort */ }
    return { dir: root, version: info.latestVersion }
  } catch (err) {
    // Whatever failed — download, verification, extraction — nothing staged
    // may remain: a rejected blob must not be left on disk, and a half-staged
    // dir would otherwise linger until the next attempt at the SAME version.
    try { fs.rmSync(verDir, { recursive: true, force: true }) } catch { /* best-effort */ }
    throw err
  }
}

/**
 * Return the directory that actually contains the build — `extractDir` itself,
 * or its sole subdirectory if the archive wrapped everything one level deep.
 */
function resolveBuildRoot(extractDir: string, platform: NodeJS.Platform): string {
  if (looksLikeValidBuild(extractDir, platform)) return extractDir
  try {
    const entries = fs.readdirSync(extractDir, { withFileTypes: true }).filter((e) => e.isDirectory())
    if (entries.length === 1) {
      const nested = path.join(extractDir, entries[0].name)
      if (looksLikeValidBuild(nested, platform)) return nested
    }
  } catch { /* fall through */ }
  return extractDir
}
