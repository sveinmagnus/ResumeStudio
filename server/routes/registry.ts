import { Router, type Request, type Response } from 'express'
import { type ResumeDb } from '../persistence/db.js'
import { ownerOnly } from '../auth/auth.js'
import type { RegistryKind } from '../persistence/registryDb.js'
import { objectBody } from '../http/body.js'
import type {
  RegistryConflict, RegistryDeleteResult, RegistryEntryResponse, RegistryListResponse,
} from '../../shared/contracts.js'

/**
 * Instance-level registry API (cross-resume registries, Increment 1).
 * Auth-gated + rate-limited like the rest (wired in app.ts). Additive: no client
 * consumes it yet — it's the endpoint the store-projection rewire (Increment 2)
 * will use. Errors stay generic (no SQL/internal detail), matching the codebase.
 *
 * NOT SCOPED PER USER, deliberately: the registry holds skill, role and
 * industry NAMES, not personal data, and every member sharing one vocabulary is
 * the entire point of it — a per-user registry is just a per-user spelling of
 * "Kubernetes". Delete is the exception, and is owner-only: it rewrites
 * references across resumes the deleter may not be able to see, so its blast
 * radius is not bounded by what they can read.
 *
 * PRIVACY.md has to say that a registry name is visible to everyone, because a
 * skill can be named after a client.
 */
export function createRegistryRouter(db: () => ResumeDb): Router {
  const router = Router()

  const KINDS = new Set<RegistryKind>(['skill', 'role', 'industry', 'category'])
  type IdParams = { id: string }

  function isLocalized(v: unknown): v is Record<string, string> {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return false
    return Object.values(v as Record<string, unknown>).every((s) => typeof s === 'string')
  }

  /** GET /api/registry?kind=skill — list canonical entries (optionally one kind). */
  router.get('/', (req: Request, res: Response): void => {
    const kind = req.query.kind
    if (kind !== undefined && (typeof kind !== 'string' || !KINDS.has(kind as RegistryKind))) {
      res.status(400).json({ error: 'Unknown registry kind' })
      return
    }
    res.json({ entries: db().listRegistry(kind as RegistryKind | undefined) } satisfies RegistryListResponse)
  })

  /** GET /api/registry/:id — one entry. */
  router.get('/:id', (req: Request<IdParams>, res: Response): void => {
    const entry = db().getRegistryEntry(req.params.id)
    if (!entry) { res.status(404).json({ error: 'Not found' }); return }
    res.json({ entry } satisfies RegistryEntryResponse)
  })

  /**
   * POST /api/registry — create a canonical entry.
   * Body: { kind, name: LocalizedString, extra? }.
   */
  router.post('/', (req: Request, res: Response): void => {
    const body = objectBody(req, res, 'Body must be an object')
    if (!body) return
    if (typeof body.kind !== 'string' || !KINDS.has(body.kind as RegistryKind)) {
      res.status(400).json({ error: 'Unknown registry kind' }); return
    }
    if (!isLocalized(body.name)) { res.status(400).json({ error: 'name must be a localized string map' }); return }
    const result = db().upsertRegistryEntry({
      kind: body.kind as RegistryKind,
      name: body.name,
      extra: (body.extra && typeof body.extra === 'object' && !Array.isArray(body.extra))
        ? (body.extra as Record<string, unknown>) : {},
    })
    // Create can't conflict/not-found; narrow for the type. A create whose key
    // already exists REUSES the canonical entry (201 for a fresh insert, 200 for
    // a reuse) rather than 500ing on the UNIQUE(kind, key) index.
    if (result.ok) res.status(result.created ? 201 : 200).json({ entry: result.entry } satisfies RegistryEntryResponse)
    else res.status(500).json({ error: 'Could not create entry' })
  })

  /**
   * PUT /api/registry/:id — update a canonical entry (rename / re-classify).
   * Body: { name, extra?, base_version? }. A stale base_version → 409 with the
   * current entry, mirroring the resume optimistic-concurrency contract.
   */
  router.put('/:id', (req: Request<IdParams>, res: Response): void => {
    const body = objectBody(req, res, 'Body must be an object')
    if (!body) return
    if (!isLocalized(body.name)) { res.status(400).json({ error: 'name must be a localized string map' }); return }
    const existing = db().getRegistryEntry(req.params.id)
    if (!existing) { res.status(404).json({ error: 'Not found' }); return }

    const base = body.base_version
    const result = db().upsertRegistryEntry({
      id: req.params.id,
      kind: existing.kind,
      name: body.name,
      extra: (body.extra && typeof body.extra === 'object' && !Array.isArray(body.extra))
        ? (body.extra as Record<string, unknown>) : existing.extra,
      expectedVersion: typeof base === 'number' ? base : undefined,
    })
    if (result.ok) { res.json({ entry: result.entry } satisfies RegistryEntryResponse); return }
    if (result.reason === 'conflict') { res.status(409).json({ error: 'Version conflict', current: result.current } satisfies RegistryConflict & { error: string }); return }
    res.status(404).json({ error: 'Not found' })
  })

  /** DELETE /api/registry/:id — owner only; see the note at the top of this file. */
  router.delete('/:id', ownerOnly, (req: Request<IdParams>, res: Response): void => {
    res.json({ deleted: db().deleteRegistryEntry(req.params.id) } satisfies RegistryDeleteResult)
  })

  return router
}
