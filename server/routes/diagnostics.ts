/**
 * GET /api/diagnostics — the plain-text report behind Settings → Version →
 * "Copy diagnostics" (server/platform/diagnostics.ts). Owner only: it names
 * folders on the machine and quotes the log. It holds no resume content.
 */

import { Router, type Request, type Response } from 'express'
import type { ResumeDb } from '../persistence/db.js'
import { SYSTEM_VIEWER } from '../persistence/db.js'
import { authMode, requireOwner } from '../auth/auth.js'
import { getUpdateStatus } from '../update/runtime.js'
import { APP_VERSION, APP_VERSION_LABEL } from '../version.js'
import { diagnosticsReport } from '../platform/diagnostics.js'

export function createDiagnosticsRouter(db: () => ResumeDb): Router {
  const router = Router()

  router.get('/', (_req: Request, res: Response): void => {
    if (!requireOwner(res)) return
    let resumeCount: number | null = null
    try { resumeCount = db().listResumes(SYSTEM_VIEWER).length } catch { /* reported as unknown */ }
    const upd = getUpdateStatus()
    const report = diagnosticsReport({
      version: APP_VERSION,
      build: APP_VERSION_LABEL,
      update: { state: upd.state, error: upd.error, lastCheckedAt: upd.lastCheckedAt },
      resumeCount,
      authMode: authMode(),
    })
    res.type('text/plain; charset=utf-8').set('Cache-Control', 'no-store').send(report)
  })

  return router
}
