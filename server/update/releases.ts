/**
 * The release FEED: what a GitHub release publishes for this app, and whether
 * one newer than the running build exists. Shared by every build that updates
 * itself — the desktop app (`desktop/installer.ts`) and the web-host package
 * (`webhostUpdate.ts`) — and by the plain "is there a new version?" check.
 *
 * SECURITY: every URL this reads or hands on is constrained to GitHub hosts
 * (`isAllowedHost`), and the release tag must pass `isVersionName` before it
 * becomes a path segment or script text. Downloading and verifying what it
 * finds is `verify.ts`.
 */

import { compareVersions, isVersionName } from './versionName.js'
import { signatureNameFor } from './releaseSignature.js'
import { runtimeConfig } from '../platform/runtimeConfig.js'

export { parseVersion, compareVersions } from './versionName.js'

export function updateRepo(): string {
  return runtimeConfig.updateRepo()
}

/**
 * The page a person downloads a release from by hand: always on github.com,
 * so it works when the app, its update check and the API are all unavailable.
 */
export function releasesPageUrl(): string {
  return `https://github.com/${updateRepo()}/releases/latest`
}

// ── Asset naming (pure) ──────────────────────────────────────────────────────

/**
 * The DESKTOP release-asset filename for a given platform/arch, matching what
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

/** The web-host package's release asset. KEEP IN SYNC with build-webhost.mjs. */
export const WEBHOST_ASSET = 'resume-studio-webhost.zip'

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

/** How much of a release's notes the in-app notice shows. */
export const NOTES_LIMIT = 2000

/**
 * The release notes, shortened for the in-app notice at a boundary rather than
 * at a character count: a plain cut ended 1.3.3's notes mid-sentence. Prefers,
 * in order, the last heading, paragraph break or list item that keeps at least
 * half the room, then any line break; and says the rest is on the release page
 * (the notice links it).
 */
export function trimNotes(body: string, limit = NOTES_LIMIT): string {
  const text = body.replace(/\r\n/g, '\n').trim()
  if (text.length <= limit) return text
  const marker = '\n\n… the full notes are on the release page.'
  const room = text.slice(0, limit - marker.length)
  const boundaries = [/\n#/g, /\n\n/g, /\n[-*] /g, /\n/g].map((re) => {
    let last = -1
    for (const m of room.matchAll(re)) last = m.index ?? last
    return last
  })
  const cut = boundaries.find((i) => i > room.length / 2) ?? Math.max(...boundaries)
  return `${text.slice(0, cut > 0 ? cut : room.length).trimEnd()}${marker}`
}

/** A GitHub release reduced to what the updater reads, every URL host-checked. */
function parseRelease(rel: GithubRelease, wantName: string): ParsedRelease {
  const tag = typeof rel.tag_name === 'string' ? rel.tag_name : ''
  if (!tag) throw new Error('Release has no tag')
  const version = tag.replace(/^v/i, '')
  // SECURITY: the version becomes a path segment AND is embedded in the
  // generated swap script, so a crafted tag must not reach either.
  if (!isVersionName(version)) {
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
    notes: trimNotes(typeof rel.body === 'string' ? rel.body : ''),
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

