#!/usr/bin/env node
/**
 * The architecture map (.claude/architecture/architecture-map.md) is complete
 * AND true, folder by folder.
 *
 * An agent reads the map to decide where a thing lives before opening anything.
 * A module absent from it reads as a module that does not exist, so the next
 * reader writes a second one beside it; a module listed under the wrong folder
 * sends them to the wrong place. The previous version of this check matched
 * basenames anywhere in a region, which let the map list server files flat
 * (`auth.ts`, `db.ts`) long after they moved into `server/auth/` and
 * `server/persistence/`, with CI green.
 *
 * The map is one `### \`folder/\`` heading per real folder and one bullet per
 * module. Two directions are checked:
 *
 *   - COMPLETE: every tracked `.ts`/`.mjs` module under a covered root is named
 *     by a bullet under the heading of its own folder.
 *   - TRUE: every name a bullet opens with (the backticked names before the
 *     first " — ") is a file or subfolder of that heading's folder. This holds
 *     for every heading, `src/components/` included, so a renamed component
 *     cannot linger either.
 *
 * Components are covered by the TRUE direction only: the map groups them by
 * role, so a new component needs no line.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const DOC = '.claude/architecture/architecture-map.md'

/** Roots whose every module must be named. `src` covers its top-level files only. */
const COVERED = ['shared', 'src/lib', 'src/store', 'server', 'scripts']
const TOP_LEVEL_ONLY = ['src']

const MODULE_EXT = new Set(['.ts', '.mjs'])

/**
 * `git ls-files -z` separator, built with fromCharCode: a raw NUL in a source
 * file is what `npm run check:text` rejects.
 */
const NUL = String.fromCharCode(0)

function tracked(root) {
  const out = execFileSync('git', ['ls-files', '-z', '--', root], {
    encoding: 'buffer',
    maxBuffer: 32 * 1024 * 1024,
  })
  return out.toString('utf8').split(NUL).filter(Boolean)
}

const isModule = (file) =>
  MODULE_EXT.has(path.extname(file)) && !file.endsWith('.d.ts')

/** `### \`server/auth/\`` → `server/auth`. */
const HEADING = /^###\s+`([^`]+?)\/?`\s*$/

/**
 * Folder → the names its bullets open with. A bullet is a `- ` line plus its
 * indented continuation lines; its NAME RUN is everything before the first
 * " — ", and every backticked token in that run is a name.
 */
function parseMap(doc) {
  const folders = new Map()
  let current = null
  let bullet = null
  const flush = () => {
    if (current && bullet !== null) {
      const run = bullet.split(' — ')[0]
      for (const m of run.matchAll(/`([^`]+)`/g)) folders.get(current).push(m[1])
    }
    bullet = null
  }
  for (const line of doc.split('\n')) {
    const h = HEADING.exec(line)
    if (h) {
      flush()
      current = h[1]
      if (!folders.has(current)) folders.set(current, [])
      continue
    }
    if (/^#{1,3}\s/.test(line)) {
      flush()
      current = null
      continue
    }
    if (line.startsWith('- ')) {
      flush()
      bullet = line.slice(2)
    } else if (bullet !== null && /^\s{2,}\S/.test(line)) {
      bullet += ' ' + line.trim()
    } else {
      flush()
    }
  }
  flush()
  return folders
}

/** The names a folder's entries answer to: full name, name without extension, `.d.ts` stripped. */
function entryNames(folder, files) {
  const names = new Set()
  const prefix = folder + '/'
  for (const f of files) {
    if (!f.startsWith(prefix)) continue
    const rest = f.slice(prefix.length)
    const first = rest.split('/')[0]
    if (rest.includes('/')) {
      names.add(first)
      continue
    }
    names.add(first)
    names.add(first.replace(/\.d\.ts$/, ''))
    names.add(path.basename(first, path.extname(first)))
  }
  return names
}

function main() {
  let doc
  try {
    doc = readFileSync(DOC, 'utf8')
  } catch {
    console.error(`[check:arch] cannot read ${DOC}: run this from the repo root.`)
    process.exit(1)
  }
  const map = parseMap(doc)
  const all = tracked('.')

  const missing = []
  let checked = 0
  const modules = [
    ...COVERED.flatMap((root) => tracked(root)),
    ...TOP_LEVEL_ONLY.flatMap((root) => tracked(root).filter((f) => path.dirname(f) === root)),
  ].filter(isModule)
  for (const file of new Set(modules)) {
    checked++
    const folder = path.posix.dirname(file)
    const name = path.basename(file, path.extname(file))
    const named = map.get(folder)
    if (!named) missing.push(`${file}  (the map has no "### \`${folder}/\`" heading)`)
    else if (!named.includes(name)) missing.push(`${file}  (expected a bullet under ${folder}/)`)
  }

  const stale = []
  for (const [folder, names] of map) {
    const present = entryNames(folder, all)
    if (present.size === 0) {
      stale.push(`### \`${folder}/\`  (no such folder is tracked)`)
      continue
    }
    for (const n of names) if (!present.has(n)) stale.push(`${folder}/${n}  (named in the map, not in the folder)`)
  }

  if (missing.length > 0 || stale.length > 0) {
    if (missing.length > 0) {
      console.error(`[check:arch] ${missing.length} module(s) missing from ${DOC}:\n`)
      for (const f of missing) console.error(`  ${f}`)
      console.error(
        '\nAdd `- \\`name\\` — what it is for` under the heading of the module\'s own folder.',
      )
    }
    if (stale.length > 0) {
      console.error(`\n[check:arch] ${stale.length} name(s) in ${DOC} do not exist:\n`)
      for (const s of stale) console.error(`  ${s}`)
    }
    process.exit(1)
  }

  console.log(`[check:arch] ${checked} modules named under their own folder in ${DOC}; every name in it exists.`)
}

main()
