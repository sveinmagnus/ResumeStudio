/**
 * The web-host package's `app.js`: picks the version to run (see
 * webhostLayout.ts → bootWebhost) and starts it. This is what a hosting panel's
 * "Application startup file" points at, and the one file a self-update never
 * replaces, so it stays small and holds nothing that could need fixing later.
 *
 * Bundled to CommonJS by scripts/build-webhost.mjs, separately from the server.
 */

import path from 'path'
import { createRequire } from 'module'
import { bootWebhost } from './webhostLayout.js'

const root = typeof __dirname === 'string' && __dirname ? __dirname : process.cwd()
bootWebhost(root, (file) => { createRequire(path.join(root, 'app.js'))(file) })
