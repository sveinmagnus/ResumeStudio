/**
 * The ONE rule for a release version: what may name one, and how two compare.
 *
 * A version becomes a folder name (`versions/<v>/` in the web-host package),
 * a staging path segment, and text inside the desktop's swap script, so this
 * charset is a security boundary, not a style choice. Used by the release
 * feed (a tag from GitHub), the web-host loader (a name from `current.json`)
 * and, as a checked copy, `scripts/build-webhost.mjs` (`tests/server/versionName.test.ts`
 * holds the two together).
 *
 * Zero imports: the web-host loader is bundled from this.
 */

/** The longest version name accepted. */
export const MAX_VERSION_LENGTH = 64

/** The charset. KEEP IN SYNC with the copy in scripts/build-webhost.mjs. */
export const VERSION_NAME_PATTERN = /^[0-9A-Za-z][0-9A-Za-z.+-]*$/

/** Safe to use as a version: the charset, a length cap, and no `..`. */
export function isVersionName(v: unknown): v is string {
  return typeof v === 'string'
    && v.length <= MAX_VERSION_LENGTH
    && VERSION_NAME_PATTERN.test(v)
    && !v.includes('..')
}

/**
 * Parse a semver-ish string into numeric components, tolerating a leading `v`
 * and a `-prerelease`/`+build` suffix (ignored for ordering). Missing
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
