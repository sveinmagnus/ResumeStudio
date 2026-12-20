/**
 * scripts/check-bundle-size.mjs, run as CI runs it, against small fixture builds.
 *
 * The gate once counted `index-*.js` and its CSS and nothing else, so the side
 * chunks dist/index.html preloads on first paint (react-dom among them) were
 * never weighed: it reported ~300 kB while the page fetched ~408 kB. These pin
 * that every file the document loads is counted, and that the lazy chunks stay
 * out of the document.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'

const SCRIPT = path.resolve('scripts/check-bundle-size.mjs')
const LAZY = ['pdfmake', 'Roboto', 'Times', 'Helvetica', 'Courier', 'exporter']

let root = ''
afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true })
  root = ''
})

/** Random bytes do not compress, so `kb` of them gzip to roughly `kb` kB. */
const incompressible = (kb: number) => randomBytes(Math.round(kb * 1024))

function build(html: string, assets: Record<string, number>) {
  root = mkdtempSync(path.join(tmpdir(), 'bundle-check-'))
  mkdirSync(path.join(root, 'dist', 'assets'), { recursive: true })
  writeFileSync(path.join(root, 'dist', 'index.html'), html)
  const all = { ...Object.fromEntries(LAZY.map((n) => [`${n}-x.js`, 1])), ...assets }
  for (const [name, kb] of Object.entries(all)) writeFileSync(path.join(root, 'dist', 'assets', name), incompressible(kb))
  return spawnSync(process.execPath, [SCRIPT], { cwd: root, encoding: 'utf8' })
}

const page = (...tags: string[]) => `<!doctype html><html><head>${tags.join('\n')}</head><body></body></html>`
const entry = '<script type="module" crossorigin src="/assets/index-a.js"></script>'
const preload = (f: string) => `<link rel="modulepreload" crossorigin href="/assets/${f}">`

describe('check-bundle-size', () => {
  it('passes a build whose whole first paint fits the budget', () => {
    const run = build(page(entry, preload('vendor-b.js'), '<link rel="stylesheet" href="/assets/index-c.css">'),
      { 'index-a.js': 200, 'vendor-b.js': 60, 'index-c.css': 3 })
    expect(run.status, run.stderr).toBe(0)
    expect(run.stdout).toMatch(/\/assets\/vendor-b\.js/)
  })

  it('counts a modulepreloaded side chunk, not only the entry', () => {
    // 200 + 160 exceeds 340 only if the preload is weighed.
    const run = build(page(entry, preload('vendor-b.js')), { 'index-a.js': 200, 'vendor-b.js': 160 })
    expect(run.status).toBe(1)
    expect(run.stderr).toMatch(/exceeds the 340 kB budget/)
  })

  it('counts a stylesheet', () => {
    const run = build(page(entry, '<link href="/assets/big.css" rel="stylesheet">'), { 'index-a.js': 200, 'big.css': 160 })
    expect(run.status).toBe(1)
  })

  it('fails when the document loads a chunk that must stay lazy', () => {
    const run = build(page(entry, preload('pdfmake-x.js')), { 'index-a.js': 10 })
    expect(run.status).toBe(1)
    expect(run.stderr).toMatch(/"pdfmake" is loaded by dist\/index\.html/)
  })

  it('fails when a lazy chunk is no longer its own file', () => {
    root = mkdtempSync(path.join(tmpdir(), 'bundle-check-'))
    mkdirSync(path.join(root, 'dist', 'assets'), { recursive: true })
    writeFileSync(path.join(root, 'dist', 'index.html'), page(entry))
    writeFileSync(path.join(root, 'dist', 'assets', 'index-a.js'), 'x')
    const run = spawnSync(process.execPath, [SCRIPT], { cwd: root, encoding: 'utf8' })
    expect(run.status).toBe(1)
    expect(run.stderr).toMatch(/"exporter" is no longer its own chunk/)
  })

  it('fails rather than passing on a document it cannot read a script from', () => {
    const run = build(page('<script src="/assets/index-a.js"></script>'), { 'index-a.js': 1 })
    expect(run.status).toBe(1)
    expect(run.stderr).toMatch(/loads no module script/)
  })
})
