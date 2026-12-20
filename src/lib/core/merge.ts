/**
 * Registry-merge operations.
 *
 * When a user has accidentally created two registry entries that should be
 * the same — e.g. "Løsningarkitekt" vs "Løsningsarkitekt", or "Finance" vs
 * "finance" — these helpers rewrite every reference from the source id to the
 * target id and return the rewritten store with the source entry removed.
 *
 * `mergeRegistry(store, kind, source, target)` is the generic engine: a
 * descriptor table (`REGISTRIES`) declares, per registry kind, how to rewrite
 * its references and how to count them. The shared envelope (no-op guards,
 * find source/target, delete source) lives once. `mergeSkills` / `mergeRoles`
 * / `mergeIndustries` are thin wrappers kept for call-site readability.
 *
 * Pure functions over ResumeStore so they are easy to test. Callers wire the
 * result into the store via `replaceData` (bumps mutationCount so the
 * auto-save + undo systems pick it up).
 */

import type { ResumeStore, LocalizedString } from '../../../shared/types'

/** The store section a registry lives in — not shared/types' RegistryKind, which names the server's cross-resume registry kinds. */
export type RegistrySection = 'skills' | 'roles' | 'industries'

interface RegistryEntry { id: string; name: LocalizedString }

interface RegistryDescriptor {
  /**
   * Rewrite every reference pointing at `sourceId` to `targetId`, refreshing
   * any denormalized name snapshot to the target's name. Returns the store
   * with references rewritten but the source registry entry still present
   * (the envelope deletes it).
   */
  rewrite(store: ResumeStore, sourceId: string, target: RegistryEntry): ResumeStore
  /** Count references to `id` (the "this will affect N" number on the merge UI). */
  count(store: ResumeStore, id: string): number
  /** Remove every reference to `id` (the registry entry itself stays; the envelope deletes it). */
  drop(store: ResumeStore, id: string): ResumeStore
}


const REGISTRIES: Record<RegistrySection, RegistryDescriptor> = {
  skills: {
    rewrite: (store, sourceId, target) => ({
      ...store,
      projects: store.projects.map((p) => ({
        ...p,
        skills: p.skills.map((ps) =>
          ps.skill_id === sourceId ? { ...ps, skill_id: target.id, name: target.name } : ps,
        ),
      })),
      // Course and certification skill links: remap the id in place, deduped.
      // `count` and `drop` cover them; a merge that skipped them left the link
      // pointing at the entry the merge deletes.
      courses: store.courses.map((c) => ((c.skill_ids ?? []).includes(sourceId)
        ? { ...c, skill_ids: [...new Set(c.skill_ids.map((id) => (id === sourceId ? target.id : id)))] }
        : c)),
      certifications: store.certifications.map((c) => ((c.skill_ids ?? []).includes(sourceId)
        ? { ...c, skill_ids: [...new Set(c.skill_ids.map((id) => (id === sourceId ? target.id : id)))] }
        : c)),
    }),
    count: (store, id) => {
      let n = 0
      for (const p of store.projects) for (const ps of p.skills) if (ps.skill_id === id) n++
      for (const c of store.courses) if ((c.skill_ids ?? []).includes(id)) n++
      for (const c of store.certifications) if ((c.skill_ids ?? []).includes(id)) n++
      return n
    },
    drop: (store, id) => ({
      ...store,
      projects: store.projects.map((p) =>
        p.skills.some((ps) => ps.skill_id === id) ? { ...p, skills: p.skills.filter((ps) => ps.skill_id !== id) } : p),
      courses: store.courses.map((c) => ((c.skill_ids ?? []).includes(id) ? { ...c, skill_ids: c.skill_ids.filter((x) => x !== id) } : c)),
      certifications: store.certifications.map((c) => ((c.skill_ids ?? []).includes(id) ? { ...c, skill_ids: c.skill_ids.filter((x) => x !== id) } : c)),
    }),
  },
  roles: {
    rewrite: (store, sourceId, target) => ({
      ...store,
      projects: store.projects.map((p) => ({
        ...p,
        roles: p.roles.map((pr) =>
          pr.role_id === sourceId ? { ...pr, role_id: target.id, name: target.name } : pr,
        ),
      })),
      // Employment role-type links: remap the id in place, deduped (never
      // touches the independent, company-specific role_title).
      work_experiences: store.work_experiences.map((w) =>
        w.role_ids.includes(sourceId)
          ? { ...w, role_ids: [...new Set(w.role_ids.map((id) => (id === sourceId ? target.id : id)))] }
          : w,
      ),
      // Other-roles (positions) role-type links: same remap, dedupe.
      positions: store.positions.map((pos) =>
        (pos.role_ids ?? []).includes(sourceId)
          ? { ...pos, role_ids: [...new Set((pos.role_ids ?? []).map((id) => (id === sourceId ? target.id : id)))] }
          : pos,
      ),
    }),
    count: (store, id) => {
      let n = 0
      for (const p of store.projects) for (const pr of p.roles) if (pr.role_id === id) n++
      for (const w of store.work_experiences) if (w.role_ids.includes(id)) n++
      for (const pos of store.positions) if ((pos.role_ids ?? []).includes(id)) n++
      return n
    },
    drop: (store, id) => ({
      ...store,
      projects: store.projects.map((p) =>
        p.roles.some((pr) => pr.role_id === id) ? { ...p, roles: p.roles.filter((pr) => pr.role_id !== id) } : p),
      work_experiences: store.work_experiences.map((w) => (w.role_ids.includes(id) ? { ...w, role_ids: w.role_ids.filter((x) => x !== id) } : w)),
      positions: store.positions.map((pos) => ((pos.role_ids ?? []).includes(id) ? { ...pos, role_ids: (pos.role_ids ?? []).filter((x) => x !== id) } : pos)),
    }),
  },
  industries: {
    rewrite: (store, sourceId, target) => ({
      ...store,
      projects: store.projects.map((p) => {
        if (!p.industries.some((pi) => pi.industry_id === sourceId)) return p
        // Point source links at the target + refresh the snapshot, then dedupe
        // so a project that already listed the target doesn't end up with two.
        const seen = new Set<string>()
        const industries = p.industries
          .map((pi) => (pi.industry_id === sourceId ? { ...pi, industry_id: target.id, name: target.name } : pi))
          .filter((pi) => (seen.has(pi.industry_id) ? false : (seen.add(pi.industry_id), true)))
        return { ...p, industries }
      }),
    }),
    count: (store, id) => {
      let n = 0
      for (const p of store.projects) for (const pi of p.industries) if (pi.industry_id === id) n++
      return n
    },
    drop: (store, id) => ({
      ...store,
      projects: store.projects.map((p) =>
        p.industries.some((pi) => pi.industry_id === id) ? { ...p, industries: p.industries.filter((pi) => pi.industry_id !== id) } : p),
    }),
  },
}

/**
 * Merge `sourceId` into `targetId` within the given registry kind: rewrite
 * every reference, refresh denormalized name snapshots, and delete the source
 * entry. No-ops if either id is missing or both ids are the same.
 */
export function mergeRegistry(
  store: ResumeStore,
  kind: RegistrySection,
  sourceId: string,
  targetId: string,
): ResumeStore {
  if (sourceId === targetId) return store
  const list = store[kind] as RegistryEntry[]
  const source = list.find((x) => x.id === sourceId)
  const target = list.find((x) => x.id === targetId)
  if (!source || !target) return store

  const rewritten = REGISTRIES[kind].rewrite(store, sourceId, target)
  return {
    ...rewritten,
    [kind]: (rewritten[kind] as RegistryEntry[]).filter((x) => x.id !== sourceId),
  }
}

/**
 * Delete a registry entry AND every reference to it — project links, the
 * employment/position role lists, the course/certification skill lists. An
 * entry deleted alone left those links behind: still printed in every export
 * from their snapshot name, and no longer editable from anywhere. No-op (same
 * reference) when the id is unknown.
 */
export function removeRegistryEntry(store: ResumeStore, kind: RegistrySection, id: string): ResumeStore {
  const list = store[kind] as RegistryEntry[]
  if (!list.some((x) => x.id === id)) return store
  const dropped = REGISTRIES[kind].drop(store, id)
  return { ...dropped, [kind]: (dropped[kind] as RegistryEntry[]).filter((x) => x.id !== id) }
}

/**
 * Remove every reference to `id` while leaving the registry itself alone — for
 * a caller that already knows the entry is gone (a merge that adopted one
 * side's deletion), where `removeRegistryEntry` would no-op on the missing entry.
 */
export function dropRegistryReferences(store: ResumeStore, kind: RegistrySection, id: string): ResumeStore {
  return REGISTRIES[kind].count(store, id) === 0 ? store : REGISTRIES[kind].drop(store, id)
}

/** What deleting a registry entry takes with it, in one sentence for the confirm dialog. */
export function registryDeleteNote(store: ResumeStore, kind: RegistrySection, id: string): string {
  const n = REGISTRIES[kind].count(store, id)
  return n === 0
    ? 'Nothing links to it.'
    : `It is linked from ${n} place${n === 1 ? '' : 's'} in this CV; ${n === 1 ? 'that link is' : 'those links are'} removed too.`
}

/**
 * A competency leaves the library and every profile bundle that holds it, in
 * one step. The list card's delete once left the id in those bundles while the
 * open competency's delete took it out — one item, two meanings of Delete.
 */
export function removeCompetency(store: ResumeStore, id: string): ResumeStore {
  return {
    ...store,
    key_competencies: store.key_competencies.filter((c) => c.id !== id),
    key_qualifications: store.key_qualifications.map((q) => ((q.competency_ids ?? []).includes(id)
      ? { ...q, competency_ids: (q.competency_ids ?? []).filter((x) => x !== id) }
      : q)),
  }
}

/**
 * What a delete confirmation says about an item, wherever the delete starts:
 * what goes with it. One sentence for the card and the open editor alike.
 */
export function deleteItemNote(store: ResumeStore, section: string, id: string): string {
  if (isRegistryKind(section)) return `This removes it from the resume. ${registryDeleteNote(store, section, id)}`
  if (section === 'key_competencies') {
    const n = store.key_qualifications.filter((q) => (q.competency_ids ?? []).includes(id)).length
    return n === 0
      ? 'This removes it from the competency library. No profile uses it.'
      : `This removes it from the competency library and from the ${n} profile${n === 1 ? '' : 's'} that use${n === 1 ? 's' : ''} it.`
  }
  return 'This removes it from the resume.'
}

/** True for the three registries whose entries other items reference by id. */
export function isRegistryKind(section: string): section is RegistrySection {
  return section === 'skills' || section === 'roles' || section === 'industries'
}

/** Count how many entities reference a registry entry of the given kind. */
export function countRegistryReferences(store: ResumeStore, kind: RegistrySection, id: string): number {
  return REGISTRIES[kind].count(store, id)
}

// ─── Thin wrappers (call-site readability + back-compat) ──────────────────────

export const mergeSkills = (store: ResumeStore, sourceId: string, targetId: string): ResumeStore =>
  mergeRegistry(store, 'skills', sourceId, targetId)

export const mergeRoles = (store: ResumeStore, sourceId: string, targetId: string): ResumeStore =>
  mergeRegistry(store, 'roles', sourceId, targetId)

export const mergeIndustries = (store: ResumeStore, sourceId: string, targetId: string): ResumeStore =>
  mergeRegistry(store, 'industries', sourceId, targetId)

export const countSkillReferences = (store: ResumeStore, skillId: string): number =>
  countRegistryReferences(store, 'skills', skillId)

export const countRoleReferences = (store: ResumeStore, roleId: string): number =>
  countRegistryReferences(store, 'roles', roleId)

export const countIndustryReferences = (store: ResumeStore, industryId: string): number =>
  countRegistryReferences(store, 'industries', industryId)
