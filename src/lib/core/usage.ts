/**
 * Registry-usage enumeration.
 *
 * Pure helpers that list every entity referencing a given Skill or Role
 * registry entry. Powers the "expand to see usage" panel on the registry
 * cards, the "X projects | Y employments" meta strings, and the
 * "Unused" filter on the registry list.
 *
 * `countSkillReferences` / `countRoleReferences` in `merge.ts` are the
 * "how many references will the merge rewrite" number — these helpers
 * return the actual entities so the UI can render a clickable breakdown.
 */

import type {
  ResumeStore, Project, WorkExperience, Position, Course, Certification,
} from '../../../shared/types'

export interface SkillUsage {
  projects: Project[]
  courses: Course[]
  certifications: Certification[]
}

/** How many items reference a skill, every kind counted — the number a delete removes. */
export function skillUsageCount(u: SkillUsage): number {
  return u.projects.length + u.courses.length + u.certifications.length
}

export interface RoleUsage {
  projects: Project[]
  work_experiences: WorkExperience[]
  positions: Position[]
}

export interface IndustryUsage {
  projects: Project[]
}

/**
 * All entities that reference a given skill, deduplicated per-section. A
 * project that lists the same skill twice (different ProjectSkill rows on
 * the same `skill_id`) appears once in `projects`.
 */
export function usageOfSkill(store: ResumeStore, skillId: string): SkillUsage {
  const projects = store.projects.filter((p) =>
    p.skills.some((ps) => ps.skill_id === skillId),
  )
  const courses = store.courses.filter((c) => (c.skill_ids ?? []).includes(skillId))
  const certifications = store.certifications.filter((c) => (c.skill_ids ?? []).includes(skillId))
  return { projects, courses, certifications }
}

/**
 * All entities that reference a given role: projects through any
 * `ProjectRole.role_id`, work_experiences through their
 * `WorkExperience.role_ids`, and positions ("Other roles") through their
 * `Position.role_ids` registry links.
 */
export function usageOfRole(store: ResumeStore, roleId: string): RoleUsage {
  const projects = store.projects.filter((p) =>
    p.roles.some((pr) => pr.role_id === roleId),
  )
  const work_experiences = store.work_experiences.filter(
    (w) => w.role_ids.includes(roleId),
  )
  const positions = store.positions.filter(
    (p) => (p.role_ids ?? []).includes(roleId),
  )
  return { projects, work_experiences, positions }
}

/** True when no entity anywhere references this skill — safe to remove. */
export function isSkillUnused(store: ResumeStore, skillId: string): boolean {
  return usageOfSkill(store, skillId).projects.length === 0
}

/** True when no entity anywhere references this role — safe to remove. */
export function isRoleUnused(store: ResumeStore, roleId: string): boolean {
  const u = usageOfRole(store, roleId)
  return u.projects.length === 0 && u.work_experiences.length === 0 && u.positions.length === 0
}

/** All projects that reference a given industry via `industries[]`. */
export function usageOfIndustry(store: ResumeStore, industryId: string): IndustryUsage {
  return { projects: store.projects.filter((p) => p.industries.some((pi) => pi.industry_id === industryId)) }
}
