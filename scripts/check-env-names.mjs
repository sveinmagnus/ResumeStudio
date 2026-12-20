/**
 * Every environment variable the server reads is documented in .env.example,
 * or listed below as internal with the reason nobody sets it by hand.
 *
 *   node scripts/check-env-names.mjs        (npm run check:env)
 *
 * Variables were documented in six places and drifted apart: RESUME_DB_PATH,
 * RESUME_NO_UPDATE and RESUME_UPDATE_REPO were read by the server and absent from
 * the one file an operator copies. This is the same gate check:arch is for
 * modules: a new knob fails CI until it is written down.
 *
 * What counts as a read, found by parsing every .ts file under server/ with the
 * TypeScript compiler (comments never match):
 *   - `process.env.NAME`, `process.env['NAME']`, `env.NAME`, `env['NAME']`
 *   - a string literal shaped like a variable name (`RESUME_X`, `SMTP_HOST`) —
 *     how runtimeConfig's getters and the settings field table name them
 *   - `envVar(env, 'X')` in server/ai/llm.ts, which reads LLM_X then SUMMARIZE_X
 */

import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import ts from 'typescript'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** Read by the server but set by something other than an operator. */
const INTERNAL = {
  // Set by the launcher shims or the launcher itself for the rest of the server.
  RESUME_DESKTOP: 'set by the desktop launcher',
  RESUME_INSTALL_DIR: 'exported by the desktop launcher shims',
  RESUME_CLIENT_DIR: 'exported by the launcher shims and the web-host loader',
  RESUME_COMPOSE_FILE: 'exported by the desktop launcher shims',
  RESUME_BACKGROUND: 'set by the sign-in shortcut (/background)',
  RESUME_UPDATE_RELAUNCH: 'set by the update swap script for the relaunched app',
  // Baked in at build time.
  RESUME_APP_VERSION: 'baked in by the build (release.yml / build scripts)',
  RESUME_BUILD_CHANNEL: 'baked in by the build; only release.yml may say "release"',
  RESUME_BUILD_COMMIT: 'baked in by the build',
  // Web-host and container plumbing.
  RESUME_WEBHOST_ROOT: 'set by the web-host loader (app.js)',
  RESUME_WEBHOST_VERSION: 'set by the web-host loader (app.js)',
  RESUME_IN_CONTAINER: 'set by the Dockerfile',
  // The platform's own variables.
  APPDATA: 'Windows per-user folder',
  SystemRoot: 'Windows system folder',
  XDG_DATA_HOME: 'XDG base directory',
  XDG_CONFIG_HOME: 'XDG base directory',
  IN_PASSENGER: 'set by Phusion Passenger',
  PASSENGER_APP_ENV: 'set by Phusion Passenger',
  pm_id: 'set by pm2',
}

/** Old names still read as fallbacks; .env.example documents the prefix change. */
const LEGACY_PREFIXES = ['SUMMARIZE_']

const VAR_SHAPED = /^[A-Z][A-Z0-9]*_[A-Z0-9_]+$/

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, e.name)
    if (e.isDirectory()) walk(abs, out)
    else if (e.name.endsWith('.ts') && !e.name.endsWith('.d.ts')) out.push(abs)
  }
  return out
}

const isProcessEnv = (n) => ts.isPropertyAccessExpression(n) && n.name.text === 'env'
  && ts.isIdentifier(n.expression) && n.expression.text === 'process'
const isEnvObject = (n) => isProcessEnv(n) || (ts.isIdentifier(n) && n.text === 'env')

/** name → files that read it */
export function collectReads(files) {
  const reads = new Map()
  const add = (name, file) => {
    if (!reads.has(name)) reads.set(name, new Set())
    reads.get(name).add(path.relative(root, file).split(path.sep).join('/'))
  }
  for (const file of files) {
    const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
    const consumed = new Set()
    const visit = (n) => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'envVar'
        && n.arguments.length === 2 && ts.isStringLiteral(n.arguments[1])) {
        add(`LLM_${n.arguments[1].text}`, file)
        add(`SUMMARIZE_${n.arguments[1].text}`, file)
        consumed.add(n.arguments[1])
      } else if (ts.isPropertyAccessExpression(n) && isEnvObject(n.expression)) {
        add(n.name.text, file)
      } else if (ts.isElementAccessExpression(n) && isEnvObject(n.expression)
        && ts.isStringLiteralLike(n.argumentExpression)) {
        add(n.argumentExpression.text, file)
        consumed.add(n.argumentExpression)
      } else if (ts.isStringLiteralLike(n) && !consumed.has(n) && VAR_SHAPED.test(n.text)) {
        add(n.text, file)
      }
      ts.forEachChild(n, visit)
    }
    visit(sf)
  }
  return reads
}

export function undocumented(reads, envExample) {
  const documented = (name) => new RegExp(`(^|[^A-Za-z0-9_])${name}([^A-Za-z0-9_]|$)`, 'm').test(envExample)
  return [...reads.keys()]
    .filter((name) => !Object.hasOwn(INTERNAL, name))
    .filter((name) => !LEGACY_PREFIXES.some((p) => name.startsWith(p)))
    .filter((name) => !documented(name))
    .sort()
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const reads = collectReads(walk(path.join(root, 'server')))
  const missing = undocumented(reads, fs.readFileSync(path.join(root, '.env.example'), 'utf8'))
  if (missing.length) {
    console.error('[check-env] these environment variables are read under server/ but are not in .env.example:')
    for (const name of missing) console.error(`  ${name}   (read in ${[...reads.get(name)].join(', ')})`)
    console.error('Document each in .env.example, or — if no operator ever sets it — add it to INTERNAL in scripts/check-env-names.mjs with the reason.')
    process.exit(1)
  }
  const stale = Object.keys(INTERNAL).filter((name) => !reads.has(name))
  if (stale.length) {
    console.error(`[check-env] INTERNAL lists names nothing under server/ reads any more: ${stale.join(', ')}. Remove them.`)
    process.exit(1)
  }
  console.log(`[check-env] OK — ${reads.size} variables read under server/, all documented or internal`)
}
