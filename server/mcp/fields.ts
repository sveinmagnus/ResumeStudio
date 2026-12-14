/**
 * The server's view of what an agent may read and write, per section.
 *
 * The table itself is `shared/cvFields.ts` — the same one the in-app advisors
 * use, so an agent and an advisor can never disagree about which fields a
 * section has or which are prose. What lives here is only what the agent
 * surface adds on top: the date fields `set_dates` may touch, and which
 * sections carry a `starred` flag.
 */

import { CV_FIELDS, type CvField } from '../../shared/cvFields.js'

export type AgentField = CvField

export const AGENT_FIELDS: Readonly<Record<string, readonly AgentField[]>> = CV_FIELDS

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

/** Sections whose items carry a `starred` flag. */
export function hasStarred(section: string): boolean {
  return isAgentSection(section) && section !== 'honor_awards'
}
