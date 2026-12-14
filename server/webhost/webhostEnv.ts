/**
 * Defaults for the WEB-HOST build (`npm run build:webhost`, WEBHOSTING.md),
 * applied before `server/index.ts` reads anything.
 *
 * A shared host's Node panel starts `app.js` with almost nothing configured,
 * and the server's own defaults assume a source checkout (client in ../dist,
 * the database in ./data). So this fills in what a hosted bundle needs — but
 * only where neither the real environment NOR the `.env` beside `app.js` says
 * otherwise, so the precedence the rest of the server documents still holds:
 * environment, then `.env`, then these.
 *
 * Imported only by `server/webhost/webhost.ts`; the dev server and the desktop
 * launcher never run it.
 */

import fs from 'fs'
import os from 'os'
import path from 'path'
import { envPath, parseEnvFile } from '../platform/env.js'

declare const __RS_VERSION__: string
declare const __RS_CHANNEL__: string
declare const __RS_COMMIT__: string

/** The folder this server bundle sits in — `__dirname` in the CJS bundle. */
const bundleDir = typeof __dirname === 'string' && __dirname ? __dirname : process.cwd()
/**
 * The package root: where `app.js` and `.env` are. The loader names it, because
 * the server itself runs from `versions/<version>/` (webhostLayout.ts); without
 * the loader the bundle is the root.
 */
const appRoot = process.env.RESUME_WEBHOST_ROOT?.trim() || bundleDir

// A panel may start the app from another directory; `.env` is looked for in the
// working directory, and it belongs beside app.js.
try { process.chdir(appRoot) } catch { /* keep the cwd we were given */ }

const fromFile: Record<string, string> = (() => {
  try { return parseEnvFile(fs.readFileSync(envPath(), 'utf8')) } catch { return {} }
})()

function setDefault(key: string, value: string): void {
  if (process.env[key] === undefined && !Object.hasOwn(fromFile, key)) process.env[key] = value
}

setDefault('NODE_ENV', 'production')
// The client that belongs to THIS server: each version folder carries its own.
setDefault('RESUME_CLIENT_DIR', path.join(bundleDir, 'dist'))
// One folder for the database and the settings an owner saves in the app:
// outside the uploaded folder, so replacing the app on upgrade cannot touch
// it, and outside any public web root.
setDefault('RESUME_DATA_DIR', path.join(os.homedir(), 'resume-studio-data'))
const dataDir = (process.env.RESUME_DATA_DIR ?? fromFile.RESUME_DATA_DIR ?? '').trim()
if (dataDir) setDefault('RESUME_DB_PATH', path.join(dataDir, 'resume.db'))
// Every commercial host puts a proxy in front of the app (Apache/nginx before
// Passenger, a load balancer before a container). Set it empty to turn off.
setDefault('RESUME_TRUST_PROXY', '1')
// A public site must not run unauthenticated while it waits for its owner
// (server/auth/auth.ts → accountsRequired).
setDefault('RESUME_REQUIRE_ACCOUNTS', '1')
setDefault('RESUME_APP_VERSION', __RS_VERSION__)
setDefault('RESUME_BUILD_CHANNEL', __RS_CHANNEL__)
setDefault('RESUME_BUILD_COMMIT', __RS_COMMIT__)

// db.ts creates its default folder but not the parent of an explicit path.
const dbPath = (process.env.RESUME_DB_PATH ?? fromFile.RESUME_DB_PATH ?? '').trim()
if (dbPath) {
  try { fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true, mode: 0o700 }) } catch { /* db.ts reports it */ }
}
