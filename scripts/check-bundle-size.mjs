#!/usr/bin/env node
/**
 * Bundle-size budget.
 *
 * The project has real, documented bundle discipline — lucide icons imported by
 * name, the DOCX and PDF exporters behind dynamic imports, no fonts CDN — and
 * all of it was enforced by build output that nobody reads on a green run.
 * Vite's own `chunkSizeWarningLimit` prints a warning and exits 0, which is the
 * same as not checking.
 *
 * This asserts the numbers instead. It checks the INITIAL payload, gzipped,
 * because that is what a user waits for — and it reads that payload off
 * `dist/index.html`, the document the browser actually gets: every module
 * script, every `modulepreload` and every stylesheet it names. Counting
 * `index-*.js` plus its CSS instead was wrong by a hundred kilobytes: the build
 * splits shared code into side chunks (react-dom alone is ~60 kB gzip) that the
 * page preloads on first paint, and weight that landed in one of them was
 * invisible. The gate reported ~300 kB while the page fetched ~408 kB.
 *
 * The lazy chunks are checked for still BEING lazy: present as their own file
 * and absent from the document. If pdfmake or the docx exporter ever collapses
 * into the first paint, the budget catches it too, but an explicit assertion
 * says so in one line instead of leaving you to work out why the number moved
 * by a megabyte.
 *
 * Budgets are deliberately close to current: a budget with generous headroom
 * gets consumed silently and teaches nothing. Raise them on purpose, in a
 * commit that says why.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import path from 'node:path'

const DIST = path.join(process.cwd(), 'dist')
const ASSETS = path.join(DIST, 'assets')

/** Gzipped kB — the unit the budgets are written in. */
const gz = (file) => gzipSync(readFileSync(file)).length / 1024

const BUDGETS = {
  /**
   * Everything dist/index.html loads before the app can render, gzipped.
   * Measured at 327.9 kB (2026-12-20) once the view editor, cover letters and
   * the click-to-open dialogs went lazy; 408 kB before.
   */
  initialGzipKb: 340,
  /**
   * Each of these must remain a SEPARATE chunk that the document does not load.
   * The font families are listed individually because pdfmake 0.3 ships one
   * module per family instead of a single `vfs_fonts`: Roboto alone is ~470 kB
   * gzipped, so any one of them collapsing into the entry is a bigger
   * regression than the whole library was.
   */
  mustStayLazy: ['pdfmake', 'Roboto', 'Times', 'Helvetica', 'Courier', 'exporter'],
}

/**
 * The same-origin assets the document fetches up front, by kind.
 *
 * Attribute order varies between Vite versions, so each tag is matched whole and
 * its attributes read individually rather than with one positional pattern.
 */
function initialAssets(html) {
  const out = { scripts: [], preloads: [], styles: [], fonts: [] }
  const attr = (tag, name) => tag.match(new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`, 'i'))?.[1]
  for (const [tag] of html.matchAll(/<script\b[^>]*>/gi)) {
    const src = attr(tag, 'src')
    if (src && attr(tag, 'type') === 'module') out.scripts.push(src)
  }
  for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
    const rel = (attr(tag, 'rel') ?? '').toLowerCase()
    const href = attr(tag, 'href')
    if (!href) continue
    if (rel === 'modulepreload') out.preloads.push(href)
    else if (rel === 'stylesheet') out.styles.push(href)
    else if (rel === 'preload' && attr(tag, 'as') === 'font') out.fonts.push(href)
  }
  return out
}

function main() {
  let html
  let files
  try {
    html = readFileSync(path.join(DIST, 'index.html'), 'utf8')
    files = readdirSync(ASSETS)
  } catch {
    console.error(`No build output at ${DIST}. Run \`npm run build\` first.`)
    process.exit(1)
  }

  const assets = initialAssets(html)
  const problems = []
  if (assets.scripts.length === 0) problems.push('dist/index.html loads no module script — the parse above no longer matches the build.')

  const local = (url) => path.join(DIST, url.replace(/^\//, ''))
  const counted = [...new Set([...assets.scripts, ...assets.preloads, ...assets.styles])]
  const sized = counted.map((url) => {
    try {
      return { url, kb: gz(local(url)) }
    } catch {
      problems.push(`dist/index.html names ${url}, which is not in dist/.`)
      return { url, kb: 0 }
    }
  }).sort((a, b) => b.kb - a.kb)
  const initial = sized.reduce((n, s) => n + s.kb, 0)

  if (initial > BUDGETS.initialGzipKb) {
    problems.push(
      `Initial payload ${initial.toFixed(1)} kB gzipped exceeds the ${BUDGETS.initialGzipKb} kB budget `
      + `(+${(initial - BUDGETS.initialGzipKb).toFixed(1)} kB). Something that should be lazy probably isn't — `
      + 'check the largest files listed above, a static import of lib/export/exporter or '
      + 'lib/export/pdfExporter, or a namespace import of lucide-react.',
    )
  }

  const initialNames = new Set(counted.map((url) => path.basename(url)))
  for (const name of BUDGETS.mustStayLazy) {
    const own = files.filter((f) => f.startsWith(`${name}-`) || f.startsWith(`${name}.`))
    if (!own.length) {
      problems.push(`"${name}" is no longer its own chunk — it has been pulled into another bundle.`)
    } else if (own.some((f) => initialNames.has(f))) {
      problems.push(`"${name}" is loaded by dist/index.html — it must only arrive through a dynamic import().`)
    }
  }

  const fontKb = assets.fonts.reduce((n, url) => {
    try { return n + statSync(local(url)).size / 1024 } catch { return n }
  }, 0)
  const lazy = files.filter((f) => f.endsWith('.js') && !initialNames.has(f))
  console.log([
    `initial (every script, modulepreload and stylesheet in dist/index.html, gzip): `
      + `${initial.toFixed(1)} kB / ${BUDGETS.initialGzipKb} kB budget`,
    ...sized.map((s) => `  ${s.kb.toFixed(1).padStart(6)} kB  ${s.url}`),
    `  (+ ${assets.fonts.length} preloaded font(s), ${fontKb.toFixed(1)} kB woff2 — already compressed, not budgeted)`,
    '',
    ...lazy.map((f) => `  lazy: ${f} — ${gz(path.join(ASSETS, f)).toFixed(1)} kB gzip `
      + `(${(statSync(path.join(ASSETS, f)).size / 1024).toFixed(0)} kB raw)`).sort(),
  ].join('\n'))

  if (problems.length) {
    console.error('\nBundle budget exceeded:\n' + problems.map((p) => `  - ${p}`).join('\n'))
    process.exit(1)
  }
  console.log('\nBundle budget OK.')
}

main()
