/**
 * What a packaged build reports about itself — version, channel and commit —
 * shared by build-desktop.mjs and build-webhost.mjs so the two cannot drift.
 * The values are baked in because the bundle has no package.json to read at
 * runtime, and the auto-updater compares the version to the latest GitHub
 * release. See server/version.ts.
 *
 * Version precedence MIRRORS server/version.ts: an explicit RESUME_APP_VERSION
 * wins, else package.json. In the tag-triggered release workflow CI sets
 * RESUME_APP_VERSION from the git tag (the single source of truth for a
 * published build) AND fails if package.json drifted from it — so the baked
 * version can never silently fall back to a stale package.json again. A local
 * build (no env) keeps using package.json.
 *
 * `release` is DECLARED by the tag-triggered workflow, never inferred here: a
 * local build produces a near-identical tree, so any sniffing would let a
 * working-tree build claim to be the artifact people downloaded. Default dev,
 * and bake the commit so a `Dev-<commit>` report is actionable.
 */

import fs from 'fs'
import path from 'path'
import { execFileSync } from 'child_process'

export function buildInfo(root) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  const version = process.env.RESUME_APP_VERSION?.trim() || pkg.version || '0.0.0'
  const channel = process.env.RESUME_BUILD_CHANNEL?.trim().toLowerCase() === 'release' ? 'release' : 'dev'
  const commit = (() => {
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
  return { pkg, version, channel, commit }
}
