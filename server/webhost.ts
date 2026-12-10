/**
 * Entry point of the web-host bundle (`app.js`, see scripts/build-webhost.mjs).
 * The defaults module runs first; ESM evaluates imports in order.
 */
import './webhostEnv.js'
import './index.js'
