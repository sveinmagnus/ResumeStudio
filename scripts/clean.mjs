/**
 * Remove every generated folder: builds, release bundles, coverage and
 * Playwright output, and Stryker's sandboxes (which reach a gigabyte and more
 * across a full mutation sweep).
 *
 *   npm run clean
 *
 * Never touches data/ (the dev database), node_modules/ or anything git tracks.
 * Stop a running `npm run test:mutation` first: it works inside .stryker-tmp.
 */

import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const GENERATED = [
  'dist',
  'release',
  'release-dist',
  'release-webhost',
  'staging',
  'coverage',
  'reports',
  'test-results',
  'playwright-report',
  '.stryker-tmp',
]

let freed = 0
function size(p) {
  let total = 0
  try {
    const st = fs.lstatSync(p)
    if (!st.isDirectory()) return st.size
    for (const e of fs.readdirSync(p)) total += size(path.join(p, e))
  } catch { /* gone or unreadable */ }
  return total
}

for (const rel of GENERATED) {
  const abs = path.join(root, rel)
  if (!fs.existsSync(abs)) continue
  const bytes = size(abs)
  fs.rmSync(abs, { recursive: true, force: true })
  freed += bytes
  console.log(`[clean] removed ${rel}/ (${(bytes / 1024 / 1024).toFixed(1)} MB)`)
}
console.log(`[clean] done — ${(freed / 1024 / 1024).toFixed(1)} MB freed`)
