/**
 * Download a release asset and prove it is the one the release-signing key
 * vouched for: SHA-256 against the `<asset>.sha256` sidecar, and an Ed25519
 * signature over that sidecar (`releaseSignature.ts`). FAILS CLOSED — no
 * sidecar, no signature, a bad signature or a mismatch is a ChecksumError and
 * nothing is installed. `downloadVerified` is the ONE path both installers use.
 *
 * What each layer buys:
 *   ✓ the checksum: corruption, truncation, a tampered CDN blob (the asset is
 *     served from objects.githubusercontent.com, the digest via api.github.com).
 *   ✓ the signature: a compromised repo or release — whoever replaces the asset
 *     can replace the sidecar too, but cannot sign it without the key, which
 *     GitHub holds only as a CI secret.
 *
 * Every fetch follows redirects by hand so each hop passes `isAllowedHost`.
 */

import fs from 'fs'
import path from 'path'
import { createHash } from 'crypto'
import { isAllowedHost, type UpdateInfo } from './releases.js'
import { verifySidecarSignature } from './releaseSignature.js'

type FetchLike = typeof fetch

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
  // A write stream with no 'error' listener turns a disk error (a full disk, a
  // scanner holding the file) into an uncaught exception that ends the whole
  // app mid-download. Held and rethrown, it fails the install instead. The
  // close promise exists up front because a failed stream closes on its own,
  // possibly before the loop ends, and a listener added later would wait forever.
  let writeError: Error | null = null
  out.on('error', (err) => { writeError = err })
  const closed = new Promise<void>((resolve) => out.on('close', () => resolve()))
  let written = 0
  try {
    // undici's response body is async-iterable over Uint8Array chunks.
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      if (writeError) break
      out.write(Buffer.from(chunk))
      written += chunk.byteLength
      if (total > 0 && onProgress) onProgress(Math.min(1, written / total))
    }
  } finally {
    out.end()
    await closed
  }
  if (writeError) throw new Error(`Could not save the download (${(writeError as Error).message})`)
  if (total > 0 && written !== total) {
    throw new Error(`Incomplete download (${written}/${total} bytes)`)
  }
  return written
}

