#!/usr/bin/env node
/**
 * Production entry for `npm start`. Wiring only: it sets NODE_ENV and hands off
 * to `server/index.ts`, the single dev/VPS entry (CLAUDE.md §14). Setting the
 * variable here rather than as a `NODE_ENV=production tsx …` prefix in
 * package.json keeps `npm start` working from PowerShell and cmd, which have no
 * such prefix syntax.
 */
process.env.NODE_ENV = 'production'

await import('../server/index.ts')
