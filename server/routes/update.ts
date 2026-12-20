/**
 * Auto-update API (auth-gated, mounted at /api/update).
 *
 * INSTALLING needs a build that seeded the updater runtime
 * (`isUpdateSupported()`): the desktop launcher, and the web-host package
 * where it may update itself (`server/webhost/webhostUpdate.ts` — never a source
 * checkout or a container). Drives the same runtime the system tray uses.
 *
 * ASKING is not. A hosted owner could otherwise never find out a release exists
 * — the one thing they need in order to update deliberately, by pulling and
 * restarting. `POST /check-only` performs the version comparison and reports
 * it, without staging or touching anything.
 *
 * On demand rather than on a timer, on purpose: PRIVACY.md's line is that
 * nothing leaves the machine unless you configure it, and a background poll
 * would make a hosted instance contact GitHub by default. The web-host
 * package's daily check runs only once the owner ticks "install new versions
 * automatically" (`PUT /auto`), which is that configuration.
 */

import { Router, type Request, type Response } from 'express'
import {
  getUpdateStatus, isUpdateSupported, noteClientSeen, runCheck, runInstall, runRollback, setAutoInstall,
} from '../update/runtime.js'
import { checkForUpdate } from '../update/releases.js'
import { APP_VERSION } from '../version.js'
import { ownerOnly } from '../auth/auth.js'
import { bodyOf } from '../http/body.js'
import type { UpdateCheck } from '../../shared/contracts.js'

export function createUpdateRouter(): Router {
  const router = Router()

  /**
   * POST /api/update/check-only — is there a newer release? Owner only.
   *
   * Available on every build. On the desktop it duplicates what `/check` already
   * reports; on a server it is the only way to ask. It never stages, downloads or
   * installs — the answer is a version string and a boolean.
   */
  router.post('/check-only', ownerOnly, (_req: Request, res: Response): void => {
    void (async () => {
      try {
        const info = await checkForUpdate(APP_VERSION)
        res.json({
          ok: true,
          current: APP_VERSION,
          latest: info.latestVersion,
          update_available: info.updateAvailable,
          notes: info.notes,
          // Says plainly that finding out and acting are different things here.
          installable: isUpdateSupported(),
        } satisfies UpdateCheck & { ok: true })
      } catch {
        // Never echo the upstream error: it can carry a URL or a rate-limit body.
        res.status(502).json({ ok: false, error: 'Could not reach the release feed.' })
      }
    })()
  })

  /** GET /api/update/status — current version + update state (always available). */
  router.get('/status', (_req: Request, res: Response): void => {
    noteClientSeen()
    res.json(getUpdateStatus())
  })

  /** Refuse a build that cannot install, naming why when it knows. */
  function refuseUnsupported(res: Response): boolean {
    if (isUpdateSupported()) return false
    res.status(403).json({ error: getUpdateStatus().unavailableReason ?? 'This installation does not update itself.' })
    return true
  }

  /** POST /api/update/check — force a GitHub check (builds that install). */
  router.post('/check', ownerOnly, (_req: Request, res: Response): void => {
    if (refuseUnsupported(res)) return
    void runCheck().then((status) => res.json(status))
  })

  /**
   * POST /api/update/install — download + install the available update (desktop
   * only). Returns 202 immediately; the app then downloads, swaps files and
   * restarts. 409 if no update is currently staged/available.
   */
  router.post('/install', ownerOnly, (_req: Request, res: Response): void => {
    if (refuseUnsupported(res)) return
    const { state, updateAvailable, downloadable } = getUpdateStatus()
    if (!updateAvailable || (state !== 'available' && state !== 'staged')) {
      res.status(409).json({ error: 'No update is ready to install. Check for updates first.' })
      return
    }
    if (!downloadable) {
      res.status(409).json({ error: 'No downloadable build for this platform. Use the release page to update manually.' })
      return
    }
    // Fire-and-forget: progress is reported via /status, then the app restarts.
    void runInstall()
    res.status(202).json({ ok: true })
  })

  /**
   * PUT /api/update/auto — { enabled: boolean }. The owner's choice to install
   * new versions automatically, where this build offers one (the web-host
   * package). 409 where it does not.
   */
  router.put('/auto', ownerOnly, (req: Request, res: Response): void => {
    if (refuseUnsupported(res)) return
    const enabled = bodyOf(req).enabled
    if (typeof enabled !== 'boolean') {
      res.status(400).json({ error: 'enabled must be true or false.' })
      return
    }
    if (!setAutoInstall(enabled)) {
      res.status(409).json({ error: 'This installation has no automatic install.' })
      return
    }
    res.json(getUpdateStatus())
  })

  /**
   * POST /api/update/rollback — go back to the version that ran before this one
   * (web-host package). 202 and a restart, or 409 when there is nothing to go
   * back to or an update is under way.
   */
  router.post('/rollback', ownerOnly, (_req: Request, res: Response): void => {
    if (refuseUnsupported(res)) return
    if (!runRollback()) {
      res.status(409).json({ error: 'There is no earlier version to go back to right now.' })
      return
    }
    res.status(202).json({ ok: true })
  })

  return router
}
