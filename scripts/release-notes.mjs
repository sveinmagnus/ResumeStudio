/**
 * Write one version's CHANGELOG.md section to a file, for the release page.
 *
 *   node scripts/release-notes.mjs <version> <out-file>
 *
 * Fails when CHANGELOG.md has no `## <version> ` heading, or the section is
 * empty. The release page is what the app's "Release notes" link opens and what
 * the in-app update notice quotes, and RELEASING.md has the section written
 * before tagging; a release that went out with a pointer instead was a tag
 * pushed too early, so it now stops in the first minute instead.
 */

import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const fail = (msg) => { console.error(`[release-notes] ERROR: ${msg}`); process.exit(1) }

export function sectionFor(changelog, version) {
  const lines = changelog.split(/\r?\n/)
  const start = lines.findIndex((l) => l.startsWith(`## ${version} `) || l === `## ${version}`)
  if (start < 0) return null
  const body = []
  for (let i = start + 1; i < lines.length && !lines[i].startsWith('## '); i++) body.push(lines[i])
  return body.join('\n').trim()
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const [version, out] = process.argv.slice(2)
  if (!version || !out) fail('usage: release-notes.mjs <version> <out-file>')
  const text = sectionFor(fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8'), version)
  if (text === null) fail(`CHANGELOG.md has no "## ${version} — <date>" section. Write it, commit, then re-tag.`)
  if (!text) fail(`the CHANGELOG.md section for ${version} is empty.`)
  fs.writeFileSync(out, `${text}\n`)
  console.log(text)
}
