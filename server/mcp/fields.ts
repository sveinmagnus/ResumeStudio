/**
 * The server's view of what an agent may read and write, per section.
 *
 * The text table is `shared/cvFields.ts` — the same one the in-app advisors
 * use, so an agent and an advisor can never disagree about which fields a
 * section has or which are prose. What lives here is what the agent surface
 * adds on top: localized fields the advisors have no business rewriting (the
 * anonymized customer, a link's text, the spoken languages), the date fields
 * `set_dates` may touch, and which sections carry a `starred` flag. Plain,
 * non-localized fields are in `scalars.ts`.
 */

import { CV_FIELDS, type CvField } from '../../shared/cvFields.js'

/** A cvField, or a plain field that keeps its line breaks (a cover letter's body). */
export type AgentField = CvField & { multiline?: boolean }

/** Localized fields only the agent surface reads and writes. Never prose: always a person's call. */
const AGENT_ONLY_FIELDS: Readonly<Record<string, readonly AgentField[]>> = {
  projects: [
    { key: 'customer_anonymized', label: 'Anonymized customer', prose: false },
    { key: 'external_url_label', label: 'Link text', prose: false },
  ],
  spoken_languages: [
    { key: 'name', label: 'Language', prose: false },
    { key: 'level', label: 'Level', prose: false },
  ],
  resume: [
    { key: 'title', label: 'Title', prose: false },
    { key: 'nationality', label: 'Nationality', prose: false },
    { key: 'place_of_residence', label: 'Place of residence', prose: false },
  ],
  references: [
    { key: 'relationship', label: 'Relationship', prose: false },
  ],
  cover_letters: [
    { key: 'company', label: 'Company', prose: false },
    { key: 'recipient', label: 'Recipient', prose: false },
    { key: 'role_applied', label: 'Role applied for', prose: false },
    { key: 'greeting', label: 'Greeting', prose: false },
    { key: 'body', label: 'Letter body', prose: true, multiline: true },
    { key: 'closing', label: 'Closing', prose: false },
  ],
  skills: [{ key: 'name', label: 'Skill', prose: false }],
  roles: [{ key: 'name', label: 'Role', prose: false }],
  industries: [{ key: 'name', label: 'Industry', prose: false }],
  skill_categories: [{ key: 'name', label: 'Skill category', prose: false }],
}

export const AGENT_FIELDS: Readonly<Record<string, readonly AgentField[]>> = (() => {
  const out: Record<string, readonly AgentField[]> = { ...CV_FIELDS }
  for (const [section, extra] of Object.entries(AGENT_ONLY_FIELDS)) out[section] = [...(out[section] ?? []), ...extra]
  return out
})()

export const AGENT_SECTIONS: readonly string[] = Object.keys(AGENT_FIELDS)

export function isAgentSection(section: unknown): section is string {
  return typeof section === 'string' && Object.hasOwn(AGENT_FIELDS, section)
}

export function agentFieldsOf(section: string): readonly AgentField[] {
  return isAgentSection(section) ? AGENT_FIELDS[section] : []
}

export function agentFieldOf(section: string, key: unknown): AgentField | null {
  if (typeof key !== 'string') return null
  return agentFieldsOf(section).find((f) => f.key === key) ?? null
}

/** Date-range keys per section, for `set_dates` (always a person's call). */
export const DATE_FIELDS: Readonly<Record<string, readonly string[]>> = {
  projects: ['start', 'end'],
  work_experiences: ['start', 'end'],
  positions: ['start', 'end'],
  educations: ['start', 'end'],
  courses: ['start', 'end'],
  certifications: ['issued', 'expires'],
  presentations: ['start', 'end'],
  publications: ['date'],
  honor_awards: ['date'],
  recommendations: ['date'],
}

export function dateFieldsOf(section: string): readonly string[] {
  return Object.hasOwn(DATE_FIELDS, section) ? DATE_FIELDS[section] : []
}

const STARRED: ReadonlySet<string> = new Set([
  'projects', 'work_experiences', 'positions', 'educations', 'courses', 'certifications', 'presentations',
  'publications', 'honor_awards', 'recommendations', 'key_qualifications', 'key_competencies', 'roles', 'industries',
])

/** Sections whose items carry a `starred` flag. */
export function hasStarred(section: string): boolean {
  return STARRED.has(section)
}

/** The registries other items link to by id: removing an entry takes its references with it. */
export const REGISTRY_SECTIONS: readonly string[] = ['skills', 'roles', 'industries', 'skill_categories']
