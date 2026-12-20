/**
 * Third-party licence notices for a bundle, and the dependency closure they
 * are drawn from.
 *
 * Both bundles inline their dependencies with esbuild (`legalComments: 'none'`)
 * and the web-host package ships no node_modules, so the copyright notices and
 * licence texts that MIT, ISC, BSD and Apache-2.0 require to travel with a
 * redistribution were not in either one. This writes them into a single
 * THIRD-PARTY-NOTICES.txt from what is actually installed: each package's own
 * LICENSE file, verbatim, or its declared licence where it ships no file.
 *
 * Scope: the closure of package.json `dependencies` (everything the client
 * bundle and the server bundle can contain) plus any package an esbuild
 * metafile shows was inlined, so a server import of a devDependency is covered
 * too. Used by build-desktop.mjs and build-webhost.mjs; also run directly:
 *
 *   node scripts/third-party-notices.mjs <out-file>
 */

import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** Node's lookup: <dir>/node_modules/<name>, then each parent up to `root`. */
function resolveFrom(root, dir, name) {
  let d = dir
  for (;;) {
    const candidate = path.join(d, 'node_modules', name)
    if (fs.existsSync(path.join(candidate, 'package.json'))) return candidate
    if (path.resolve(d) === path.resolve(root)) return null
    const up = path.dirname(d)
    if (up === d) return null
    d = up
  }
}

/**
 * Every package reachable from `names` through dependencies and installed
 * optional dependencies, each once per installed copy. A missing required
 * dependency is reported in `missing`, never silently skipped.
 */
export function packageClosure(root, names) {
  const seen = new Map()
  const missing = []
  const visit = (fromDir, name, optional) => {
    const dir = resolveFrom(root, fromDir, name)
    if (!dir) { if (!optional) missing.push(name); return }
    if (seen.has(dir)) return
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    seen.set(dir, { name: pkg.name ?? name, version: pkg.version ?? '', license: licenseOf(pkg), dir })
    for (const dep of Object.keys(pkg.dependencies ?? {})) visit(dir, dep, false)
    for (const dep of Object.keys(pkg.optionalDependencies ?? {})) visit(dir, dep, true)
  }
  for (const name of names) visit(root, name, false)
  return { packages: [...seen.values()], missing }
}

function licenseOf(pkg) {
  if (typeof pkg.license === 'string') return pkg.license
  if (pkg.license && typeof pkg.license.type === 'string') return pkg.license.type
  if (Array.isArray(pkg.licenses)) return pkg.licenses.map((l) => l.type ?? l).join(' OR ')
  return 'UNKNOWN'
}

/** Packages an esbuild metafile shows were inlined (by their node_modules path). */
export function packagesInMetafile(root, metafile) {
  const dirs = new Set()
  for (const input of Object.keys(metafile?.inputs ?? {})) {
    const parts = input.split(/[\\/]/)
    const at = parts.lastIndexOf('node_modules')
    if (at < 0) continue
    const nameParts = parts[at + 1]?.startsWith('@') ? parts.slice(at + 1, at + 3) : parts.slice(at + 1, at + 2)
    dirs.add(path.resolve(root, ...parts.slice(0, at + 1), ...nameParts))
  }
  return [...dirs]
}

const LICENSE_FILE = /^(licen[cs]e|copying|notice)(\.|-|$)/i

function licenseTexts(dir) {
  return fs.readdirSync(dir)
    .filter((f) => LICENSE_FILE.test(f) && fs.statSync(path.join(dir, f)).isFile())
    .sort()
    .map((f) => ({ file: f, text: fs.readFileSync(path.join(dir, f), 'utf8').trim() }))
}

/**
 * Write the notices file. `extraDirs` are package directories found by other
 * means (a metafile); `nodeLicense` is the Node runtime's LICENSE text when the
 * bundle ships the Node binary itself.
 */
export function writeNotices(outFile, { root = here, extraDirs = [], nodeLicense = null, title } = {}) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  const { packages, missing } = packageClosure(root, Object.keys(pkg.dependencies ?? {}))
  if (missing.length) throw new Error(`dependencies not installed: ${missing.join(', ')} — run npm ci`)
  const byDir = new Map(packages.map((p) => [path.resolve(p.dir), p]))
  for (const dir of extraDirs) {
    const abs = path.resolve(dir)
    if (byDir.has(abs) || !fs.existsSync(path.join(abs, 'package.json'))) continue
    const extra = JSON.parse(fs.readFileSync(path.join(abs, 'package.json'), 'utf8'))
    byDir.set(abs, { name: extra.name, version: extra.version ?? '', license: licenseOf(extra), dir: abs })
  }
  const all = [...byDir.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))

  const rule = '='.repeat(78)
  const out = [
    title ?? 'Resume Studio — third-party notices',
    rule,
    '',
    'This build contains the following third-party software. Each is listed with',
    'its version and licence, followed by the licence and copyright notice its',
    'authors ship with it. See THIRD-PARTY-LICENSES.md for fonts, data and other',
    'components that are not npm packages.',
    '',
  ]
  for (const p of all) {
    out.push(rule, `${p.name} ${p.version}  —  ${p.license}`, rule, '')
    const texts = licenseTexts(p.dir)
    if (texts.length === 0) out.push(`(No licence file is shipped with this package. Its declared licence is ${p.license}.)`, '')
    for (const t of texts) out.push(t.text, '')
  }
  if (nodeLicense) out.push(rule, 'Node.js runtime (node / node.exe in this folder)', rule, '', nodeLicense.trim(), '')
  fs.writeFileSync(outFile, out.join('\n'))
  return { count: all.length, unlicensed: all.filter((p) => licenseTexts(p.dir).length === 0).map((p) => p.name) }
}

/** The LICENSE that ships beside a Node binary, where the install kept one. */
export function findNodeLicense(execPath = process.execPath) {
  const dir = path.dirname(execPath)
  for (const candidate of [path.join(dir, 'LICENSE'), path.join(dir, '..', 'LICENSE'),
    path.join(dir, '..', 'share', 'doc', 'node', 'LICENSE')]) {
    if (fs.existsSync(candidate)) return fs.readFileSync(candidate, 'utf8')
  }
  return null
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const out = process.argv[2]
  if (!out) { console.error('usage: third-party-notices.mjs <out-file>'); process.exit(1) }
  const { count, unlicensed } = writeNotices(out)
  console.log(`[third-party-notices] ${count} packages → ${out}${unlicensed.length ? ` (no licence file: ${unlicensed.join(', ')})` : ''}`)
}
