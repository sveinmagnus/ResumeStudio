/**
 * The web-host server bundle (`versions/<version>/server.js`, see
 * scripts/build-webhost.mjs), started by the package's loader (`app.js`).
 * The defaults module runs first; ESM evaluates imports in order, so by the
 * time the last line runs the database is open and the app is listening.
 */
import './webhostEnv.js'
import '../index.js'
import { initWebhostUpdates } from './webhostUpdate.js'

initWebhostUpdates()
