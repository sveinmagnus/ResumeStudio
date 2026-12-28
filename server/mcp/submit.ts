/**
 * One agent write call, end to end: budget → resolve → classify → apply the
 * additions the tier allows → queue the rest → record.
 *
 * THE TIER TABLE (.claude/architecture/mcp-agents.md):
 *
 *   tier      add ops        replace ops
 *   read      refused        refused
 *   propose   queued         queued
 *   apply     applied now    queued
 *
 * Validation is ALL-OR-NOTHING per call: one bad op rejects the whole call with
 * a per-op error list, so a model fixes op 3 and resends rather than being left
 * to work out which half of its batch landed. Classification is per op, so a
 * mixed apply-tier call applies its additions and queues its replacements, and
 * says exactly which.
 */

import type { Viewer } from '../auth/accounts.js'
import type { ResumeDb } from '../persistence/db.js'
import { canWrite } from '../auth/access.js'
import type { AgentValues, ChangesetEntry, Changeset } from '../agents/agentStore.js'
import { agentOwns, resolveOp, type ResolvedOp, type OpContext } from './ops.js'
import { applyEntries, applyPatches, createdIds, touchedId, type Patch } from '../../shared/agentPatches.js'
import { isRec, type Rec } from './rec.js'

export const MAX_OPS_PER_CALL = 50
export const MAX_PENDING_CHANGESETS = 50
export const MAX_OPS_PER_DAY = 500

export type SubmitMode = 'propose' | 'apply'

export interface SubmitResult {
  ok: boolean
  error?: string
  /** Per-op validation errors, by op index, when the call was rejected. */
  op_errors?: Array<{ index: number; error: string }>
  applied?: { changeset_id: string; ops: Array<{ index: number; label: string; state: string }> }
  queued?: { changeset_id: string; ops: Array<{ index: number; label: string }> }
  version?: number
}

/** The item or view a patch touches, as it stands in `data`, or null. */
function currentOf(data: Rec, p: Patch): Rec | null {
  const list = data['section' in p ? p.section : 'views']
  if (!Array.isArray(list)) return null
  const id = touchedId(p)
  const found = (list as unknown[]).find((x) => isRec(x) && String(x.id) === id)
  return isRec(found) ? found : null
}

/** The resume's locales, primary first. */
export function localesOf(data: Rec, primary: string): { primary: string; locales: string[] } {
  const r = isRec(data.resume) ? data.resume : {}
  const supported = Array.isArray(r.supported_locales)
    ? (r.supported_locales as unknown[]).filter((l): l is string => typeof l === 'string')
    : []
  const locales = supported.length ? supported : [primary]
  return { primary: locales.includes(primary) ? primary : locales[0], locales }
}

export function submitChanges(
  db: ResumeDb,
  viewer: Viewer,
  resumeId: string,
  summaryIn: unknown,
  ops: unknown,
  mode: SubmitMode,
): SubmitResult {
  const grant = viewer.grant
  if (!grant) return { ok: false, error: 'not an agent request' }
  if (grant.tier === 'read') return { ok: false, error: 'this token is read-only' }
  if (mode === 'apply' && grant.tier !== 'apply') return { ok: false, error: 'this token may only propose changes' }
  if (grant.viewId) return { ok: false, error: 'a view-scoped token is read-only' }

  const summary = typeof summaryIn === 'string' ? summaryIn.replace(/\s+/g, ' ').trim().slice(0, 300) : ''
  if (summary.length < 3) return { ok: false, error: 'summary is required: one line a person can read in the inbox' }
  if (!Array.isArray(ops) || !ops.length) return { ok: false, error: 'ops must be a non-empty list' }
  if (ops.length > MAX_OPS_PER_CALL) return { ok: false, error: `at most ${MAX_OPS_PER_CALL} ops per call` }

  const full = db.getResume(viewer, resumeId)
  if (!full || !canWrite(viewer, { ...full.meta, id: full.meta.id })) return { ok: false, error: 'resume not found' }

  // Budgets. A runaway loop SUCCEEDS, so failure-counting limiters never see it.
  if (db.agents.countPending(grant.tokenId) >= MAX_PENDING_CHANGESETS) {
    return { ok: false, error: `${MAX_PENDING_CHANGESETS} changesets are waiting for review; ask the user to review the inbox before sending more` }
  }
  if (db.agents.opsSince(grant.tokenId, 86_400_000) + ops.length > MAX_OPS_PER_DAY) {
    return { ok: false, error: `daily limit of ${MAX_OPS_PER_DAY} ops reached for this token` }
  }

  const { primary, locales } = localesOf(full.data, full.meta.primary_locale)
  const own = db.agents.ownUnreviewedIds(resumeId, grant.tokenId)
  let working: Rec = full.data
  /** Ids whose recorded value this call moves forward: its own additions and their edits. */
  const agentTouched = new Set<string>()
  const resolved: ResolvedOp[] = []
  const errors: Array<{ index: number; error: string }> = []

  ops.forEach((op, index) => {
    const ctx: OpContext = { data: working, locales, primary, writableLocales: grant.locales, ownUnreviewed: own }
    const r = resolveOp(ctx, op)
    if (!r.ok) { errors.push({ index, error: r.error }); return }
    // Later ops see earlier ones: "add a project, then fill its Norwegian
    // description" works in one call, and an item created in this call counts
    // as the agent's own unreviewed addition.
    // Which items this op touches were the agent's own BEFORE it, judged
    // against the document as it stands — so a person's edit is never folded
    // into the agent's record by the agent's next op.
    const ownedBefore = new Set<string>()
    for (const p of r.resolved.patches) {
      const cur = currentOf(working, p)
      if (cur && agentOwns(ctx, cur)) ownedBefore.add(touchedId(p))
    }
    const applied = applyPatches(working, r.resolved.patches)
    if (applied.stale.length) { errors.push({ index, error: 'conflicts with an earlier op in this call' }); return }
    working = applied.data
    for (const p of r.resolved.patches) {
      const id = touchedId(p)
      if (!createdIds(p).includes(id) && !ownedBefore.has(id)) continue
      const cur = currentOf(working, p)
      if (cur) { own.set(id, cur); agentTouched.add(id) }
    }
    resolved.push(r.resolved)
  })
  if (errors.length) {
    db.agents.audit({ token_id: grant.tokenId, resume_id: resumeId, tool: `${mode}_changes`, outcome: 'error', ops: 0, detail: `${errors.length} invalid of ${ops.length}` })
    return { ok: false, error: 'no changes were made; fix the listed ops and resend', op_errors: errors }
  }

  /** What the agent left each of its own items at, from the document as saved. */
  const agentValuesOf = (saved: Rec, landed: ResolvedOp[]): AgentValues => {
    const out: AgentValues = {}
    for (const r of landed) {
      for (const p of r.patches) {
        const id = touchedId(p)
        if (!agentTouched.has(id)) continue
        const cur = currentOf(saved, p)
        if (cur) out[id] = cur
      }
    }
    return out
  }

  let toApply: number[] = []
  let toQueue: number[] = []
  resolved.forEach((r, i) => (mode === 'apply' && r.cls === 'add' ? toApply : toQueue).push(i))
  /*
   * An addition lands only if it stands without what is queued. Later ops
   * resolve against earlier ones, so a `link` can name a skill that a queued
   * replacement creates: applied alone it saved an id no registry entry had,
   * for good if the person then rejected the queued change. An op that builds
   * on a queued one waits with it, and so does one that will not apply without
   * it; nothing here is ever recorded as applied without having landed.
   */
  const createdBy = (i: number): string[] => resolved[i].patches.flatMap((p) => [
    ...createdIds(p),
    ...(p.kind === 'add_link' && p.registry ? [String(p.registry.entry.id)] : []),
  ]).map((id) => JSON.stringify(id))
  for (;;) {
    const waits = toApply.filter((i) => {
      const text = JSON.stringify(resolved[i].patches)
      return toQueue.some((j) => j < i && createdBy(j).some((id) => text.includes(id)))
    })
    const held = waits.length
      ? waits
      : applyEntries(full.data, toApply.map((i) => resolved[i].patches)).stale.map((k) => toApply[k])
    if (!held.length) break
    toApply = toApply.filter((i) => !held.includes(i))
    toQueue = [...toQueue, ...held].sort((a, b) => a - b)
  }

  const entry = (r: ResolvedOp, state: ChangesetEntry['state']): ChangesetEntry => ({
    op: r.op, label: r.label, why: r.why, cls: r.cls, patches: r.patches, state,
  })
  const result: SubmitResult = { ok: true, version: full.meta.version }

  if (toApply.length) {
    const groups = toApply.map((i) => resolved[i].patches)
    const outcome = applyEntries(full.data, groups)
    const appliedSet = new Set(outcome.applied)
    if (outcome.applied.length) {
      const saved = db.saveResume(
        viewer, resumeId, outcome.data, undefined, full.meta.version,
        `${grant.tokenName} (agent)`, { source: 'agent' },
      )
      if (saved.status !== 'saved') return { ok: false, error: 'the resume changed while applying; read it again and resend' }
      result.version = saved.version
    }
    const cs: Changeset = db.agents.createChangeset({
      resume_id: resumeId, token_id: grant.tokenId, token_name: grant.tokenName, summary,
      status: 'applied',
      entries: toApply.map((i, k) => entry(resolved[i], appliedSet.has(k) ? 'applied' : 'stale')),
      agent_values: agentValuesOf(outcome.data, toApply.filter((_, k) => appliedSet.has(k)).map((i) => resolved[i])),
    })
    result.applied = {
      changeset_id: cs.id,
      ops: toApply.map((i, k) => ({ index: i, label: resolved[i].label, state: appliedSet.has(k) ? 'applied' : 'stale' })),
    }
  }

  if (toQueue.length) {
    const cs = db.agents.createChangeset({
      resume_id: resumeId, token_id: grant.tokenId, token_name: grant.tokenName, summary,
      status: 'pending',
      entries: toQueue.map((i) => entry(resolved[i], 'pending')),
    })
    result.queued = { changeset_id: cs.id, ops: toQueue.map((i) => ({ index: i, label: resolved[i].label })) }
  }

  db.agents.audit({
    token_id: grant.tokenId, resume_id: resumeId, tool: `${mode}_changes`, outcome: 'ok', ops: resolved.length,
    detail: `${toApply.length} applied, ${toQueue.length} queued`,
  })
  return result
}
