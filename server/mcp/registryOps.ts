/**
 * Registry ops: removing a skill/role/industry entry and merging one into
 * another. Pure, like the rest of `ops.ts`, and ALWAYS a replacement — a
 * person accepts every one of them in the inbox, whatever the token's tier.
 *
 * Both resolve into the patches the inbox already knows how to apply, revert
 * and report stale: a `remove_item` of the registry entry FIRST (it carries the
 * meaning: the inbox previews and groups an entry by its first patch), then one
 * `set_value` per item whose references change. Each is compare-and-swap on the
 * whole field, so a project a person edited since the proposal makes the entry
 * stale instead of overwriting the edit, and the entry applies as one unit.
 *
 * The reference sites mirror `src/lib/core/merge.ts` (the editor's merge),
 * plus the course/certification `skill_ids` an agent can set through
 * `set_field`: a merge leaves no id pointing at the entry it deleted.
 */

import { sameValue, type Patch } from '../../shared/agentPatches.js'
import type { OpContext, OpResult } from './ops.js'

type Rec = Record<string, unknown>

export const REGISTRY_KINDS = {
  skill: { section: 'skills', idKey: 'skill_id', links: 'skills', idLists: [['courses', 'skill_ids'], ['certifications', 'skill_ids']] },
  role: { section: 'roles', idKey: 'role_id', links: 'roles', idLists: [['work_experiences', 'role_ids'], ['positions', 'role_ids']] },
  industry: { section: 'industries', idKey: 'industry_id', links: 'industries', idLists: [] },
} as const

type RegistryKind = keyof typeof REGISTRY_KINDS

function isRec(v: unknown): v is Rec {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

function items(data: Rec, section: string): Rec[] {
  const v = data[section]
  return Array.isArray(v) ? (v as Rec[]).filter(isRec) : []
}

function why(op: Rec): string {
  return str(op.why).replace(/\s+/g, ' ').trim().slice(0, 400)
}

function kindOf(op: Rec): RegistryKind | null {
  const k = op.kind
  return k === 'skill' || k === 'role' || k === 'industry' ? k : null
}

/** A registry entry's display name, in the primary locale when it has one. */
function entryName(entry: Rec, primary: string): string {
  const n = isRec(entry.name) ? entry.name : {}
  const v = n[primary]
  if (typeof v === 'string' && v.trim()) return v.trim()
  const any = Object.values(n).find((x) => typeof x === 'string' && x.trim())
  return typeof any === 'string' ? any.trim() : String(entry.id ?? '')
}

/**
 * The `set_value` patches that rewrite every reference to `fromId`: pointed at
 * `into` (a merge, snapshot name refreshed, duplicates dropped) or dropped (a
 * removal, `into` null).
 */
function referencePatches(data: Rec, kind: RegistryKind, fromId: string, into: Rec | null): Patch[] {
  const spec = REGISTRY_KINDS[kind]
  const out: Patch[] = []
  for (const p of items(data, 'projects')) {
    const links = p[spec.links]
    if (!Array.isArray(links) || !links.some((l) => isRec(l) && l[spec.idKey] === fromId)) continue
    const seen = new Set<unknown>()
    const next: unknown[] = []
    for (const l of links) {
      if (!isRec(l)) { next.push(l); continue }
      let link: Rec = l
      if (l[spec.idKey] === fromId) {
        if (!into) continue
        link = { ...l, [spec.idKey]: into.id, name: into.name }
      }
      // A project that already listed the target keeps ONE link to it.
      if (seen.has(link[spec.idKey])) continue
      seen.add(link[spec.idKey])
      next.push(link)
    }
    out.push({ kind: 'set_value', section: 'projects', itemId: String(p.id), field: spec.links, before: links, after: next })
  }
  for (const [section, field] of spec.idLists) {
    for (const it of items(data, section)) {
      const ids = it[field]
      if (!Array.isArray(ids) || !ids.includes(fromId)) continue
      const next = [...new Set(ids.flatMap((id) => (id === fromId ? (into ? [into.id] : []) : [id])))]
      out.push({ kind: 'set_value', section, itemId: String(it.id), field, before: ids, after: next })
    }
  }
  return out.filter((p) => p.kind !== 'set_value' || !sameValue(p.before, p.after))
}

function findEntry(ctx: OpContext, kind: RegistryKind, id: unknown): Rec | null {
  if (typeof id !== 'string' || !id) return null
  return items(ctx.data, REGISTRY_KINDS[kind].section).find((e) => e.id === id) ?? null
}

function usedIn(n: number): string {
  return n === 0 ? 'unused' : `used by ${n} item${n === 1 ? '' : 's'}`
}

/** Remove a registry entry, and every reference to it. */
export function removeRegistryEntry(ctx: OpContext, op: Rec): OpResult {
  const kind = kindOf(op)
  if (!kind) return { ok: false, error: 'kind must be skill, role or industry' }
  const entry = findEntry(ctx, kind, op.entry_id)
  if (!entry) return { ok: false, error: `no ${kind} with id ${JSON.stringify(op.entry_id)} (ids from get_registry)` }
  if (why(op).length < 10) return { ok: false, error: 'remove_registry_entry needs a "why" a person can judge (10+ characters)' }
  const refs = referencePatches(ctx.data, kind, String(entry.id), null)
  const section = REGISTRY_KINDS[kind].section
  return {
    ok: true,
    resolved: {
      op: 'remove_registry_entry',
      label: `Remove ${kind}: ${entryName(entry, ctx.primary)} (${usedIn(refs.length)})`,
      why: why(op),
      cls: 'replace',
      patches: [{ kind: 'remove_item', section, itemId: String(entry.id), before: entry }, ...refs],
    },
  }
}

/** Merge one registry entry into another: references move to the target, the source goes. */
export function mergeRegistryEntries(ctx: OpContext, op: Rec): OpResult {
  const kind = kindOf(op)
  if (!kind) return { ok: false, error: 'kind must be skill, role or industry' }
  const from = findEntry(ctx, kind, op.from_id)
  if (!from) return { ok: false, error: `no ${kind} with id ${JSON.stringify(op.from_id)} (from_id; ids from get_registry)` }
  const into = findEntry(ctx, kind, op.into_id)
  if (!into) return { ok: false, error: `no ${kind} with id ${JSON.stringify(op.into_id)} (into_id; ids from get_registry)` }
  if (from.id === into.id) return { ok: false, error: 'from_id and into_id are the same entry' }
  if (why(op).length < 10) return { ok: false, error: 'merge_registry_entries needs a "why" a person can judge (10+ characters)' }
  const refs = referencePatches(ctx.data, kind, String(from.id), into)
  const section = REGISTRY_KINDS[kind].section
  return {
    ok: true,
    resolved: {
      op: 'merge_registry_entries',
      label: `Merge ${kind}: ${entryName(from, ctx.primary)} → ${entryName(into, ctx.primary)} (${usedIn(refs.length)})`,
      why: why(op),
      cls: 'replace',
      patches: [{ kind: 'remove_item', section, itemId: String(from.id), before: from }, ...refs],
    },
  }
}
