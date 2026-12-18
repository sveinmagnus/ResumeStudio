import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createHash } from 'crypto'
import {
  parseVersion, compareVersions, assetNameFor, isAllowedHost, checkForUpdate, installTarget,
  checksumNameFor, installBlocker, type UpdateInfo,
} from '../../server/update/releases'
import {
  parseChecksum, sha256File, fetchChecksum, ChecksumError, fetchSignedChecksum, downloadAsset, downloadVerified,
} from '../../server/update/verify'
import { stageUpdate } from '../../server/desktop/installer'
import { trustTestKey, signSidecar, signWithUntrustedKey } from '../helpers/releaseKeys'

describe('parseVersion', () => {
  it.each([
    ['1.2.3', [1, 2, 3]],
    ['v1.2.3', [1, 2, 3]],
    ['0.1', [0, 1, 0]],
    ['2', [2, 0, 0]],
    // Pre-release ignored for ordering
    ['1.2.3-beta.1', [1, 2, 3]],
    ['1.2.3+build9', [1, 2, 3]],
    ['garbage', [0, 0, 0]],
  ])('parses %s', (input, expected) => {
    expect(parseVersion(input as string)).toEqual(expected)
  })
})

describe('compareVersions', () => {
  it.each([
    ['1.0.0', '1.0.1', -1],
    ['1.2.0', '1.1.9', 1],
    ['0.1.1', '0.1.1', 0],
    ['v0.2.0', '0.1.9', 1],
    // Pre-release suffix ignored
    ['1.0.0-rc1', '1.0.0', 0],
    // Numeric, not lexical
    ['2.0.0', '10.0.0', -1],
  ])('compares %s vs %s', (a, b, expected) => {
    expect(compareVersions(a as string, b as string)).toBe(expected)
  })
})

describe('assetNameFor', () => {
  it.each([
    ['win32', 'x64', 'resume-studio-windows-x64.tar.gz'],
    ['darwin', 'arm64', 'resume-studio-macos-arm64.tar.gz'],
    ['darwin', 'x64', 'resume-studio-macos-x64.tar.gz'],
    ['linux', 'x64', 'resume-studio-linux-x64.tar.gz'],
  ])('%s/%s', (platform, arch, expected) => {
    expect(assetNameFor(platform as NodeJS.Platform, arch)).toBe(expected)
  })
})

describe('isAllowedHost (SSRF guard)', () => {
  it('allows GitHub hosts over https', () => {
    expect(isAllowedHost('https://api.github.com/repos/x/y/releases/latest')).toBe(true)
    expect(isAllowedHost('https://github.com/x/y/releases/download/v1/a.tgz')).toBe(true)
    expect(isAllowedHost('https://objects.githubusercontent.com/abc')).toBe(true)
    expect(isAllowedHost('https://codeload.github.com/x')).toBe(true)
  })
  it('rejects non-GitHub hosts, non-https, and lookalikes', () => {
    expect(isAllowedHost('https://evil.com/x')).toBe(false)
    // Must be https
    expect(isAllowedHost('http://github.com/x')).toBe(false)
    // Suffix trick
    expect(isAllowedHost('https://github.com.evil.com/x')).toBe(false)
    expect(isAllowedHost('https://notgithub.com/x')).toBe(false)
    expect(isAllowedHost('not a url')).toBe(false)
  })
})

// A minimal fetch stub returning a JSON GitHub release.
function fakeFetch(body: unknown, status = 200): typeof fetch {
  return (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch
}

// For the current test runner's platform/arch
const asset = assetNameFor()

describe('checkForUpdate', () => {
  it('reports an available update when the release is newer', async () => {
    const f = fakeFetch({
      tag_name: 'v9.9.9',
      body: 'New stuff',
      html_url: 'https://github.com/sveinmagnus/resumestudio/releases/tag/v9.9.9',
      assets: [{ name: asset, browser_download_url: `https://github.com/sveinmagnus/resumestudio/releases/download/v9.9.9/${asset}` }],
    })
    const info = await checkForUpdate('0.1.0', f)
    expect(info.updateAvailable).toBe(true)
    expect(info.latestVersion).toBe('9.9.9')
    expect(info.assetUrl).toContain(asset)
    expect(info.notes).toBe('New stuff')
  })

  it('reports no update when the release equals the current version', async () => {
    const f = fakeFetch({ tag_name: 'v0.1.0', assets: [] })
    const info = await checkForUpdate('0.1.0', f)
    expect(info.updateAvailable).toBe(false)
  })

  it('reports no update when the release is older', async () => {
    const f = fakeFetch({ tag_name: 'v0.0.9', assets: [] })
    const info = await checkForUpdate('0.1.0', f)
    expect(info.updateAvailable).toBe(false)
  })

  it('leaves assetUrl null when no asset matches this platform', async () => {
    const f = fakeFetch({
      tag_name: 'v9.9.9',
      assets: [{ name: 'resume-studio-someotheros-mips.tar.gz', browser_download_url: 'https://github.com/x/y/z' }],
    })
    const info = await checkForUpdate('0.1.0', f)
    expect(info.updateAvailable).toBe(true)
    expect(info.assetUrl).toBeNull()
  })

  it('sanitizes an asset URL pointing at a non-GitHub host', async () => {
    const f = fakeFetch({
      tag_name: 'v9.9.9',
      assets: [{ name: asset, browser_download_url: 'https://evil.example.com/payload.tar.gz' }],
    })
    const info = await checkForUpdate('0.1.0', f)
    expect(info.assetUrl).toBeNull()
  })

  it('falls back to the releases page when html_url is foreign', async () => {
    const f = fakeFetch({ tag_name: 'v9.9.9', html_url: 'https://evil.example.com/x', assets: [] })
    const info = await checkForUpdate('0.1.0', f)
    expect(info.htmlUrl).toBe('https://github.com/sveinmagnus/resumestudio/releases')
  })

  it('throws on a non-200 GitHub response', async () => {
    await expect(checkForUpdate('0.1.0', fakeFetch({}, 404))).rejects.toThrow()
  })

  it('throws when the release has no tag', async () => {
    await expect(checkForUpdate('0.1.0', fakeFetch({ assets: [] }))).rejects.toThrow()
  })

  it('rejects a malicious tag that could inject into paths / the swap script', async () => {
    // The version becomes a filesystem path segment and is embedded in the
    // generated swap script — a tag with quotes / shell metacharacters / path
    // traversal must be refused.
    for (const tag of ['v1.0.0"; rm -rf /', 'v../../etc', 'v1.0 0', 'v1;reboot']) {
      await expect(checkForUpdate('0.1.0', fakeFetch({ tag_name: tag, assets: [] }))).rejects.toThrow()
    }
  })

  it('picks up the checksum sidecar alongside the asset', async () => {
    const f = fakeFetch({
      tag_name: 'v9.9.9',
      assets: [
        { name: asset, browser_download_url: `https://github.com/x/y/releases/download/v9.9.9/${asset}` },
        { name: `${asset}.sha256`, browser_download_url: `https://github.com/x/y/releases/download/v9.9.9/${asset}.sha256` },
        { name: `${asset}.sha256.sig`, browser_download_url: `https://github.com/x/y/releases/download/v9.9.9/${asset}.sha256.sig` },
      ],
    })
    const info = await checkForUpdate('0.1.0', f)
    expect(info.checksumUrl).toContain(`${asset}.sha256`)
    expect(info.signatureUrl).toContain(`${asset}.sha256.sig`)
    expect(installBlocker(info)).toBeNull()
  })

  it('blocks a release whose checksum is not signed', async () => {
    const f = fakeFetch({
      tag_name: 'v9.9.9',
      assets: [
        { name: asset, browser_download_url: `https://github.com/x/y/releases/download/v9.9.9/${asset}` },
        { name: `${asset}.sha256`, browser_download_url: `https://github.com/x/y/releases/download/v9.9.9/${asset}.sha256` },
      ],
    })
    const info = await checkForUpdate('0.1.0', f)
    expect(info.signatureUrl).toBeNull()
    expect(installBlocker(info)).toMatch(/not signed/)
  })

  it('looks up the asset it is asked for (the web-host package)', async () => {
    const zip = 'resume-studio-webhost.zip'
    const f = fakeFetch({
      tag_name: 'v9.9.9',
      assets: [
        { name: asset, browser_download_url: `https://github.com/x/y/releases/download/v9.9.9/${asset}` },
        { name: zip, browser_download_url: `https://github.com/x/y/releases/download/v9.9.9/${zip}` },
      ],
    })
    const info = await checkForUpdate('0.1.0', f, zip)
    expect(info.assetName).toBe(zip)
    expect(info.assetUrl).toContain(zip)
  })

  it('sanitizes a checksum URL pointing at a non-GitHub host', async () => {
    // Same SSRF guard as the asset: a foreign digest source is no digest at all.
    const f = fakeFetch({
      tag_name: 'v9.9.9',
      assets: [
        { name: asset, browser_download_url: `https://github.com/x/y/releases/download/v9.9.9/${asset}` },
        { name: `${asset}.sha256`, browser_download_url: 'https://evil.example.com/sums.txt' },
      ],
    })
    const info = await checkForUpdate('0.1.0', f)
    expect(info.checksumUrl).toBeNull()
    expect(installBlocker(info)).toMatch(/checksum/)
  })

  it('leaves checksumUrl null when the release publishes no sidecar', async () => {
    const f = fakeFetch({
      tag_name: 'v9.9.9',
      assets: [{ name: asset, browser_download_url: `https://github.com/x/y/releases/download/v9.9.9/${asset}` }],
    })
    const info = await checkForUpdate('0.1.0', f)
    expect(info.checksumUrl).toBeNull()
  })
})

// Answers /releases/latest with `latest` and the release listing with `list`.
function releaseFetch(latest: unknown, list: unknown, listStatus = 200) {
  const calls: string[] = []
  const f = (async (url: string) => {
    calls.push(String(url))
    return String(url).includes('/releases/latest')
      ? new Response(JSON.stringify(latest), { status: 200 })
      : new Response(JSON.stringify(list), { status: listStatus })
  }) as unknown as typeof fetch
  return { f, calls }
}

const rel = (tag: string, over: Record<string, unknown> = {}, withBuild = true) => ({
  tag_name: tag,
  html_url: `https://github.com/x/y/releases/tag/${tag}`,
  assets: withBuild
    ? [
        { name: asset, browser_download_url: `https://github.com/x/y/releases/download/${tag}/${asset}` },
        { name: `${asset}.sha256`, browser_download_url: `https://github.com/x/y/releases/download/${tag}/${asset}.sha256` },
        { name: `${asset}.sha256.sig`, browser_download_url: `https://github.com/x/y/releases/download/${tag}/${asset}.sha256.sig` },
      ]
    : [],
  ...over,
})

describe('checkForUpdate — an older installable release when the latest has no build here', () => {
  it('finds the newest release between current and latest that has a verified build', async () => {
    const { f } = releaseFetch(rel('v1.2.6', {}, false), [
      rel('v1.2.6', {}, false), rel('v1.2.5'), rel('v1.2.4'),
    ])
    const info = await checkForUpdate('1.2.3', f)
    expect(info.latestVersion).toBe('1.2.6')
    expect(installBlocker(info)).not.toBeNull()
    expect(info.fallback?.version).toBe('1.2.5')
    const target = installTarget(info)!
    expect(target.latestVersion).toBe('1.2.5')
    expect(target.assetUrl).toContain('/v1.2.5/')
    expect(target.checksumUrl).toContain('/v1.2.5/')
    expect(installBlocker(target)).toBeNull()
  })

  it('never offers the running version, an older one, a draft, a prerelease or an unverifiable build', async () => {
    const { f } = releaseFetch(rel('v2.0.0', {}, false), [
      rel('v1.9.0', { draft: true }),
      rel('v1.8.0', { prerelease: true }),
      rel('v1.7.0', { assets: [{ name: asset, browser_download_url: `https://github.com/x/y/releases/download/v1.7.0/${asset}` }] }),
      rel('v1.5.0'), rel('v1.4.0'),
      rel('v1.0.0; rm -rf /'),
    ])
    const info = await checkForUpdate('1.5.0', f)
    expect(info.fallback).toBeNull()
    expect(installTarget(info)).toBeNull()
  })

  it('does not look further back when the latest is installable', async () => {
    const { f, calls } = releaseFetch(rel('v1.2.6'), [rel('v1.2.5')])
    const info = await checkForUpdate('1.2.3', f)
    expect(info.fallback).toBeNull()
    expect(installTarget(info)).toBe(info)
    expect(calls).toHaveLength(1)
  })

  it('treats a failed or malformed listing as no fallback, not a failed check', async () => {
    for (const [list, code] of [[{}, 200], [[rel('v1.2.5')], 500], ['nonsense', 200]] as const) {
      const { f } = releaseFetch(rel('v1.2.6', {}, false), list, code)
      const info = await checkForUpdate('1.2.3', f)
      expect(info.updateAvailable).toBe(true)
      expect(info.fallback).toBeNull()
    }
  })
})

describe('checksumNameFor', () => {
  it('is the asset name plus .sha256 (must match build-desktop.mjs)', () => {
    expect(checksumNameFor('resume-studio-linux-x64.tar.gz')).toBe('resume-studio-linux-x64.tar.gz.sha256')
  })
})

describe('parseChecksum', () => {
  const digest = 'a'.repeat(64)

  it('reads a sha256sum-format line for the asset', () => {
    expect(parseChecksum(`${digest}  pkg.tar.gz\n`, 'pkg.tar.gz')).toBe(digest)
  })

  it('tolerates the binary marker, tabs, comments, blank lines and CRLF', () => {
    const text = `# generated by build-desktop\r\n\r\n${digest}\t*pkg.tar.gz\r\n`
    expect(parseChecksum(text, 'pkg.tar.gz')).toBe(digest)
  })

  it('picks the right line out of a multi-asset file', () => {
    const other = 'b'.repeat(64)
    const text = `${other}  other.tar.gz\n${digest}  pkg.tar.gz\n`
    expect(parseChecksum(text, 'pkg.tar.gz')).toBe(digest)
  })

  it('accepts a lone bare digest', () => {
    expect(parseChecksum(`${digest}\n`, 'pkg.tar.gz')).toBe(digest)
  })

  it('lower-cases the digest so comparison is case-insensitive', () => {
    expect(parseChecksum(`${'A'.repeat(64)}  pkg.tar.gz`, 'pkg.tar.gz')).toBe('a'.repeat(64))
  })

  it('will not read a digest out of a COMMENTED line', () => {
    // A commented-out entry is a revoked one. Recognising comments only at the
    // START of a line is what separates the two, and honouring a digest from
    // inside a comment would validate an archive somebody deliberately withdrew.
    expect(parseChecksum(`# ${digest}  pkg.tar.gz`, 'pkg.tar.gz')).toBeNull()
  })

  it('requires the digest to START the line', () => {
    // Unanchored, the pattern finds a 64-hex run anywhere — so a line whose
    // real content is something else entirely would still yield a digest.
    expect(parseChecksum(`sha256: ${digest}  pkg.tar.gz`, 'pkg.tar.gz')).toBeNull()
  })

  it('refuses a run of hex that is not exactly 64 characters', () => {
    expect(parseChecksum(`${'a'.repeat(63)}  pkg.tar.gz`, 'pkg.tar.gz')).toBeNull()
    expect(parseChecksum(`${'a'.repeat(65)}  pkg.tar.gz`, 'pkg.tar.gz')).toBeNull()
  })

  it('matches on the base name, so a path in either side still lines up', () => {
    expect(parseChecksum(`${digest}  ./dist/pkg.tar.gz`, 'pkg.tar.gz')).toBe(digest)
    expect(parseChecksum(`${digest}  pkg.tar.gz`, '  /tmp/pkg.tar.gz  ')).toBe(digest)
  })

  it('returns null for an empty or digest-free file', () => {
    expect(parseChecksum('', 'pkg.tar.gz')).toBeNull()
    expect(parseChecksum('# nothing here\n\n', 'pkg.tar.gz')).toBeNull()
  })

  it('returns null when no line matches the asset', () => {
    expect(parseChecksum(`${digest}  other.tar.gz\n`, 'pkg.tar.gz')).toBeNull()
  })

  it('returns null for junk and for a wrong-length digest', () => {
    expect(parseChecksum('not a checksum file', 'pkg.tar.gz')).toBeNull()
    expect(parseChecksum(`${'a'.repeat(63)}  pkg.tar.gz`, 'pkg.tar.gz')).toBeNull()
  })
})

describe('installBlocker', () => {
  const base: UpdateInfo = {
    currentVersion: '1.0.0', latestVersion: '2.0.0', updateAvailable: true,
    assetUrl: 'https://github.com/x/y/a.tar.gz', assetName: 'a.tar.gz',
    checksumUrl: 'https://github.com/x/y/a.tar.gz.sha256', signatureUrl: 'https://github.com/x/y/a.tar.gz.sha256.sig',
    notes: '', htmlUrl: 'https://github.com/x/y', fallback: null,
  }
  it('passes a complete release', () => {
    expect(installBlocker(base)).toBeNull()
  })
  it('blocks when there is no asset for this platform', () => {
    expect(installBlocker({ ...base, assetUrl: null })).toMatch(/no build for this platform/)
  })
  it('blocks when the asset cannot be verified', () => {
    expect(installBlocker({ ...base, checksumUrl: null })).toMatch(/no published checksum/)
  })
  it('blocks when the checksum is not signed', () => {
    expect(installBlocker({ ...base, signatureUrl: null })).toMatch(/not signed/)
  })
})

// ── Download verification (fail-closed paths) ────────────────────────────────

const tmpDirs: string[] = []
function tmpRoot(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-updater-'))
  tmpDirs.push(d)
  return d
}
afterEach(() => {
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true })
})

/** Serve fixed bodies per URL; anything else 404s. */
function routedFetch(routes: Record<string, string>): typeof fetch {
  return (async (url: string) => {
    const body = routes[String(url)]
    return body === undefined ? new Response('', { status: 404 }) : new Response(body)
  }) as unknown as typeof fetch
}

describe('sha256File', () => {
  it('matches the digest of the file contents', async () => {
    const dir = tmpRoot()
    const file = path.join(dir, 'x.bin')
    fs.writeFileSync(file, 'hello world')
    const expected = createHash('sha256').update('hello world').digest('hex')
    await expect(sha256File(file)).resolves.toBe(expected)
  })
})

describe('fetchChecksum', () => {
  const url = 'https://github.com/x/y/pkg.tar.gz.sha256'
  const digest = 'c'.repeat(64)

  it('returns the digest for the asset', async () => {
    const f = routedFetch({ [url]: `${digest}  pkg.tar.gz\n` })
    await expect(fetchChecksum(url, 'pkg.tar.gz', f)).resolves.toBe(digest)
  })

  it('throws a ChecksumError when the sidecar is missing', async () => {
    await expect(fetchChecksum(url, 'pkg.tar.gz', routedFetch({}))).rejects.toThrow(ChecksumError)
  })

  it('throws a ChecksumError when the sidecar has no entry for the asset', async () => {
    const f = routedFetch({ [url]: `${digest}  something-else.tar.gz\n` })
    await expect(fetchChecksum(url, 'pkg.tar.gz', f)).rejects.toThrow(ChecksumError)
  })

  it('refuses a non-GitHub sidecar host', async () => {
    await expect(fetchChecksum('https://evil.example.com/s.sha256', 'pkg.tar.gz', routedFetch({})))
      .rejects.toThrow(/host not allowed/)
  })
})

describe('fetchSignedChecksum', () => {
  const sumUrl = 'https://github.com/x/y/pkg.tar.gz.sha256'
  const sigUrl = `${sumUrl}.sig`
  const digest = 'd'.repeat(64)
  const sidecar = `${digest}  pkg.tar.gz\n`
  beforeEach(trustTestKey)
  afterEach(() => vi.unstubAllEnvs())

  it('returns the digest from a sidecar signed by a trusted key', async () => {
    const f = routedFetch({ [sumUrl]: sidecar, [sigUrl]: signSidecar(sidecar) })
    await expect(fetchSignedChecksum(sumUrl, sigUrl, 'pkg.tar.gz', f)).resolves.toBe(digest)
  })

  it('refuses a signature from a key the app does not trust', async () => {
    const f = routedFetch({ [sumUrl]: sidecar, [sigUrl]: signWithUntrustedKey(sidecar) })
    await expect(fetchSignedChecksum(sumUrl, sigUrl, 'pkg.tar.gz', f)).rejects.toThrow(/signature does not verify/)
  })

  it('refuses a sidecar changed after it was signed', async () => {
    const swapped = `${'e'.repeat(64)}  pkg.tar.gz\n`
    const f = routedFetch({ [sumUrl]: swapped, [sigUrl]: signSidecar(sidecar) })
    await expect(fetchSignedChecksum(sumUrl, sigUrl, 'pkg.tar.gz', f)).rejects.toThrow(ChecksumError)
  })

  it('refuses when the signature cannot be fetched or is junk', async () => {
    await expect(fetchSignedChecksum(sumUrl, sigUrl, 'pkg.tar.gz', routedFetch({ [sumUrl]: sidecar })))
      .rejects.toThrow(ChecksumError)
    await expect(fetchSignedChecksum(sumUrl, sigUrl, 'pkg.tar.gz', routedFetch({ [sumUrl]: sidecar, [sigUrl]: 'not base64!' })))
      .rejects.toThrow(ChecksumError)
  })

  it('trusts the BUILT-IN key without the override, so a test-key signature fails there', async () => {
    vi.unstubAllEnvs()
    const f = routedFetch({ [sumUrl]: sidecar, [sigUrl]: signSidecar(sidecar) })
    await expect(fetchSignedChecksum(sumUrl, sigUrl, 'pkg.tar.gz', f)).rejects.toThrow(ChecksumError)
  })
})

describe('stageUpdate verification', () => {
  const assetUrl = 'https://github.com/x/y/releases/download/v9.9.9/pkg.tar.gz'
  const sumUrl = `${assetUrl}.sha256`
  const sigUrl = `${sumUrl}.sig`
  const payload = 'not-really-a-tarball'
  const realDigest = createHash('sha256').update(payload).digest('hex')
  const sidecar = `${realDigest}  pkg.tar.gz\n`
  beforeEach(trustTestKey)
  afterEach(() => vi.unstubAllEnvs())

  const info = (over: Partial<UpdateInfo> = {}): UpdateInfo => ({
    currentVersion: '1.0.0', latestVersion: '9.9.9', updateAvailable: true,
    assetUrl, assetName: 'pkg.tar.gz', checksumUrl: sumUrl, signatureUrl: sigUrl,
    notes: '', htmlUrl: 'https://github.com/x/y', fallback: null, ...over,
  })

  it('refuses to stage a release whose checksum is unsigned (fails closed)', async () => {
    await expect(
      stageUpdate(info({ signatureUrl: null }), tmpRoot(), undefined, 'linux', routedFetch({})),
    ).rejects.toThrow(/no signature/)
  })

  it('refuses to stage a release with no checksum (fails closed)', async () => {
    // No network should even be touched — the refusal is decided up front.
    await expect(
      stageUpdate(info({ checksumUrl: null }), tmpRoot(), undefined, 'linux', routedFetch({})),
    ).rejects.toThrow(ChecksumError)
  })

  it('rejects a tampered download and discards it before tar sees it', async () => {
    const root = tmpRoot()
    const f = routedFetch({
      [assetUrl]: 'TAMPERED-PAYLOAD',
      [sumUrl]: sidecar,
      [sigUrl]: signSidecar(sidecar),
    })
    await expect(stageUpdate(info(), root, undefined, 'linux', f)).rejects.toThrow(/failed its checksum check/)
    // The staged version dir is removed, so no tampered bytes are left behind.
    expect(fs.existsSync(path.join(root, '9.9.9'))).toBe(false)
  })

  it('rejects when the release publishes a sidecar it cannot serve', async () => {
    // Sidecar 404s
    const f = routedFetch({ [assetUrl]: payload })
    const root = tmpRoot()
    await expect(stageUpdate(info(), root, undefined, 'linux', f)).rejects.toThrow(ChecksumError)
    // This failure path used to leave the downloaded archive behind in staging
    // (a real machine still carried one from months back). Any failure cleans.
    expect(fs.existsSync(path.join(root, '9.9.9'))).toBe(false)
  })

  it('clears stale staging from PREVIOUS versions before staging a new one', async () => {
    // A cancelled swap leaves its version dir behind, and only the swap script
    // for that same run ever deleted it — so old dirs accumulated forever.
    const root = tmpRoot()
    fs.mkdirSync(path.join(root, '0.9.2', 'extracted'), { recursive: true })
    fs.writeFileSync(path.join(root, '0.9.2', 'apply-update.ps1'), 'stale')
    const f = routedFetch({
      [assetUrl]: 'TAMPERED',
      [sumUrl]: sidecar,
      [sigUrl]: signSidecar(sidecar),
    })
    await expect(stageUpdate(info(), root, undefined, 'linux', f)).rejects.toThrow(ChecksumError)
    expect(fs.existsSync(path.join(root, '0.9.2'))).toBe(false)
  })
})

// ── Redirects, response codes and the streamed download ─────────────────────

describe('fetchFollowing (through fetchChecksum)', () => {
  const start = 'https://api.github.com/repos/x/y/releases/assets/1'
  const cdn = 'https://objects.githubusercontent.com/blob/1'
  const digest = 'c'.repeat(64)

  /** One canned response per URL, recording every request made. */
  function hops(routes: Record<string, () => Response>) {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = []
    const f = (async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), init })
      const r = routes[String(url)]
      return r ? r() : new Response('', { status: 404 })
    }) as unknown as typeof fetch
    return { f, calls }
  }
  const redirect = (to: string | null, status = 302) =>
    () => new Response(null, { status, headers: to === null ? {} : { location: to } })

  it('follows a redirect to an allowed host, asking fetch NOT to follow it itself', async () => {
    const { f, calls } = hops({ [start]: redirect(cdn), [cdn]: () => new Response(`${digest}  pkg.tar.gz\n`) })
    await expect(fetchChecksum(start, 'pkg.tar.gz', f)).resolves.toBe(digest)
    expect(calls.map((c) => c.url)).toEqual([start, cdn])
    // An automatic redirect would land wherever the server pointed it, past
    // the host check that runs before every hop.
    for (const c of calls) {
      expect(c.init?.redirect).toBe('manual')
      expect((c.init?.headers as Record<string, string>)['User-Agent']).toBe('ResumeStudio')
      expect((c.init?.headers as Record<string, string>).Accept).toBe('text/plain')
    }
  })

  it('resolves a relative location against the hop it came from', async () => {
    const { f, calls } = hops({
      [start]: redirect('/repos/x/y/releases/assets/2'),
      'https://api.github.com/repos/x/y/releases/assets/2': () => new Response(`${digest}  pkg.tar.gz\n`),
    })
    await expect(fetchChecksum(start, 'pkg.tar.gz', f)).resolves.toBe(digest)
    expect(calls).toHaveLength(2)
  })

  it('re-checks the host on every hop: a redirect off GitHub is refused before it is fetched', async () => {
    const { f, calls } = hops({ [start]: redirect('https://evil.example.com/x') })
    await expect(fetchChecksum(start, 'pkg.tar.gz', f)).rejects.toThrow(/host not allowed/)
    expect(calls.map((c) => c.url)).toEqual([start])
  })

  it('treats every 3xx as a redirect, and nothing outside 300-399', async () => {
    for (const status of [300, 301, 307, 308, 399]) {
      const { f, calls } = hops({ [start]: redirect(cdn, status), [cdn]: () => new Response(`${digest}  pkg.tar.gz\n`) })
      await expect(fetchChecksum(start, 'pkg.tar.gz', f)).resolves.toBe(digest)
      expect(calls).toHaveLength(2)
    }
    // A 400 with a location header is an error response, not a redirect.
    const { f, calls } = hops({ [start]: () => new Response('', { status: 400, headers: { location: cdn } }) })
    await expect(fetchChecksum(start, 'pkg.tar.gz', f)).rejects.toThrow('Checksum download failed (400)')
    expect(calls).toHaveLength(1)
  })

  it('refuses a redirect without a location', async () => {
    const { f } = hops({ [start]: redirect(null) })
    await expect(fetchChecksum(start, 'pkg.tar.gz', f)).rejects.toThrow('Redirect without a location')
  })

  it('gives up after six hops', async () => {
    const urls = Array.from({ length: 7 }, (_, i) => `https://github.com/hop/${i}`)
    const routes: Record<string, () => Response> = {}
    urls.forEach((u, i) => { routes[u] = i < 6 ? redirect(urls[i + 1]) : () => new Response(`${digest}  pkg.tar.gz\n`) })
    const { f, calls } = hops(routes)
    await expect(fetchChecksum(urls[0], 'pkg.tar.gz', f)).rejects.toThrow('Too many redirects')
    expect(calls).toHaveLength(6)
    // Five redirects then a body is within the limit.
    const { f: f5 } = hops({ ...routes, [urls[5]]: () => new Response(`${digest}  pkg.tar.gz\n`) })
    await expect(fetchChecksum(urls[0], 'pkg.tar.gz', f5)).resolves.toBe(digest)
  })
})

describe('checksum and signature responses', () => {
  const sumUrl = 'https://github.com/x/y/pkg.tar.gz.sha256'
  const sigUrl = `${sumUrl}.sig`
  const digest = 'd'.repeat(64)
  const sidecar = `${digest}  pkg.tar.gz\n`
  beforeEach(trustTestKey)
  afterEach(() => vi.unstubAllEnvs())

  /** Like routedFetch, with a status per URL. */
  function statusFetch(routes: Record<string, [number, string]>): typeof fetch {
    return (async (url: string) => {
      const r = routes[String(url)]
      return r ? new Response(r[1], { status: r[0] }) : new Response('', { status: 404 })
    }) as unknown as typeof fetch
  }

  it('an error status is a failed download, even with a digest-shaped body', async () => {
    await expect(fetchChecksum(sumUrl, 'pkg.tar.gz', statusFetch({ [sumUrl]: [500, sidecar] })))
      .rejects.toThrow('Checksum download failed (500)')
    await expect(fetchSignedChecksum(sumUrl, sigUrl, 'pkg.tar.gz', statusFetch({ [sumUrl]: [503, sidecar], [sigUrl]: [200, signSidecar(sidecar)] })))
      .rejects.toThrow('Checksum download failed (503)')
    await expect(fetchSignedChecksum(sumUrl, sigUrl, 'pkg.tar.gz', statusFetch({ [sumUrl]: [200, sidecar], [sigUrl]: [403, signSidecar(sidecar)] })))
      .rejects.toThrow('Signature download failed (403)')
  })

  it('a validly signed sidecar with no line for this asset is refused, not returned empty', async () => {
    const other = `${digest}  other.tar.gz\n`
    const f = routedFetch({ [sumUrl]: other, [sigUrl]: signSidecar(other) })
    await expect(fetchSignedChecksum(sumUrl, sigUrl, 'pkg.tar.gz', f)).rejects.toThrow('Checksum file has no entry for pkg.tar.gz')
  })

  it('reads no further than 64 kB into a sidecar', async () => {
    const padded = `${'#'.repeat(64_000)}\n${digest}  pkg.tar.gz\n`
    await expect(fetchChecksum(sumUrl, 'pkg.tar.gz', routedFetch({ [sumUrl]: padded }))).rejects.toThrow(/no entry/)
    const f = routedFetch({ [sumUrl]: padded, [sigUrl]: signSidecar(padded) })
    // The signature covers the whole file, so a truncated read does not verify.
    await expect(fetchSignedChecksum(sumUrl, sigUrl, 'pkg.tar.gz', f)).rejects.toThrow(ChecksumError)
  })
})

describe('downloadAsset', () => {
  const url = 'https://github.com/x/y/releases/download/v9.9.9/pkg.tar.gz'

  /** A body streamed in the given chunks, with an optional Content-Length. */
  function streamed(chunks: string[], length?: number, status = 200): typeof fetch {
    return (async () => new Response(
      new ReadableStream({
        start(c) { for (const ch of chunks) c.enqueue(new TextEncoder().encode(ch)); c.close() },
      }),
      { status, headers: length === undefined ? {} : { 'content-length': String(length) } },
    )) as unknown as typeof fetch
  }

  it('writes every chunk and reports progress against Content-Length', async () => {
    const dest = path.join(tmpRoot(), 'nested', 'pkg.tar.gz')
    const seen: number[] = []
    const n = await downloadAsset(url, dest, (f) => seen.push(f), streamed(['ab', 'cd'], 4))
    expect(n).toBe(4)
    expect(fs.readFileSync(dest, 'utf8')).toBe('abcd')
    expect(seen).toEqual([0.5, 1])
  })

  it('reports no progress without a Content-Length, and still writes the file', async () => {
    const dest = path.join(tmpRoot(), 'pkg.tar.gz')
    const seen: number[] = []
    expect(await downloadAsset(url, dest, (f) => seen.push(f), streamed(['abc']))).toBe(3)
    expect(seen).toEqual([])
    expect(fs.readFileSync(dest, 'utf8')).toBe('abc')
  })

  it('never reports progress past 1 when the server under-states the length', async () => {
    const dest = path.join(tmpRoot(), 'pkg.tar.gz')
    const seen: number[] = []
    await expect(downloadAsset(url, dest, (f) => seen.push(f), streamed(['ab', 'cd'], 2))).rejects.toThrow('Incomplete download (4/2 bytes)')
    expect(seen).toEqual([1, 1])
  })

  it('refuses a download that ends short of its Content-Length', async () => {
    const dest = path.join(tmpRoot(), 'pkg.tar.gz')
    await expect(downloadAsset(url, dest, undefined, streamed(['ab'], 10))).rejects.toThrow('Incomplete download (2/10 bytes)')
  })

  it('refuses an error status', async () => {
    const dest = path.join(tmpRoot(), 'pkg.tar.gz')
    await expect(downloadAsset(url, dest, undefined, streamed(['x'], 1, 500))).rejects.toThrow('Download failed (500)')
    expect(fs.existsSync(dest)).toBe(false)
  })

  it('refuses a response with no body', async () => {
    const dest = path.join(tmpRoot(), 'pkg.tar.gz')
    const f = (async () => new Response(null, { status: 200 })) as unknown as typeof fetch
    await expect(downloadAsset(url, dest, undefined, f)).rejects.toThrow('Download failed (200)')
  })

  it('turns a disk error into a failed install rather than an uncaught exception', async () => {
    // The destination is a directory, so opening it for writing fails.
    const dest = tmpRoot()
    await expect(downloadAsset(url, dest, undefined, streamed(['abc'], 3))).rejects.toThrow(/^Could not save the download \(/)
  })
})

describe('downloadVerified', () => {
  const assetUrl = 'https://github.com/x/y/releases/download/v9.9.9/pkg.tar.gz'
  const payload = 'the-real-bytes'
  const realDigest = createHash('sha256').update(payload).digest('hex')
  const sidecar = `${realDigest}  pkg.tar.gz\n`
  const base: UpdateInfo = {
    currentVersion: '1.0.0', latestVersion: '9.9.9', updateAvailable: true, notes: '', htmlUrl: 'https://github.com/x/y/releases',
    assetName: 'pkg.tar.gz', assetUrl, checksumUrl: `${assetUrl}.sha256`, signatureUrl: `${assetUrl}.sha256.sig`, fallback: null,
  }
  beforeEach(trustTestKey)
  afterEach(() => vi.unstubAllEnvs())

  it('accepts bytes that match a signed checksum', async () => {
    const dest = path.join(tmpRoot(), 'pkg.tar.gz')
    const f = routedFetch({ [assetUrl]: payload, [base.checksumUrl!]: sidecar, [base.signatureUrl!]: signSidecar(sidecar) })
    await expect(downloadVerified(base, dest, undefined, f)).resolves.toBeUndefined()
    expect(fs.readFileSync(dest, 'utf8')).toBe(payload)
  })

  it('says so when there is no asset for this platform, and fetches nothing', async () => {
    const f = vi.fn()
    await expect(downloadVerified({ ...base, assetUrl: null }, path.join(tmpRoot(), 'x'), undefined, f as unknown as typeof fetch))
      .rejects.toThrow('No download for this platform (pkg.tar.gz).')
    expect(f).not.toHaveBeenCalled()
  })

  it('names what is missing when the release cannot be verified', async () => {
    const dest = path.join(tmpRoot(), 'x')
    await expect(downloadVerified({ ...base, signatureUrl: null }, dest, undefined, routedFetch({})))
      .rejects.toThrow('This release publishes no signature for pkg.tar.gz, so the download cannot be verified.')
    await expect(downloadVerified({ ...base, checksumUrl: null }, dest, undefined, routedFetch({})))
      .rejects.toThrow('This release publishes no checksum for pkg.tar.gz, so the download cannot be verified.')
  })
})
