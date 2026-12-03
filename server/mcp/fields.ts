/**
 * The server's map of what an agent may read and write, per section.
 *
 * A MIRROR of `src/lib/cvFields.ts`, kept on this side because the two build
 * trees are deliberately uncoupled (see `server/skillKey.ts`). The cross-check
 * in `tests/mcpMirrors.test.ts` fails if the two disagree about which fields a
 * section has or which of them are prose, so drift is a red test rather than an
 * agent quietly rewriting an employer's name.
 *
 * Two facts the client map does not carry, because the advisors never needed
 * them:
 *
 *  - `rich` — the field stores sanitised HTML. An agent never sends markup; the
 *    server builds the canonical `<p>`/`<ul>` shape from plain text for these
 *    and stores plain text everywhere else.
 *  - the per-section item TEMPLATE in `itemSpecs.ts`, for `add_item`.
 */

export interface AgentField {
  key: string
  label: string
  /** Free-form writing. False = identity (customer, employer…): always a proposal. */
  prose: boolean
  /** Stored as sanitised HTML (edited through RichField in the app). */
  rich?: boolean
  /** A `LocalizedString[]` bullet list (project highlights). */
  list?: boolean
}

export const AGENT_FIELDS: Readonly<Record<string, readonly AgentField[]>> = {
  key_qualifications: [
    { key: 'tag_line', label: 'Tag line', prose: false },
    { key: 'summary', label: 'Full profile', prose: true, rich: true },
    { key: 'summary_short', label: 'Short summary', prose: true, rich: true },
  ],
  key_competencies: [
    { key: 'title', label: 'Title', prose: false },
    { key: 'description', label: 'Description', prose: true, rich: true },
    { key: 'short_description', label: 'Short description', prose: true },
  ],
  projects: [
    { key: 'customer', label: 'Customer', prose: false },
    { key: 'description', label: 'Project name', prose: false },
    { key: 'long_description', label: 'Description', prose: true, rich: true },
    { key: 'short_description', label: 'Short description', prose: true },
    { key: 'highlights', label: 'Highlights', prose: true, list: true },
  ],
  work_experiences: [
    { key: 'employer', label: 'Employer', prose: false },
    { key: 'role_title', label: 'Role', prose: false },
    { key: 'long_description', label: 'Description', prose: true, rich: true },
    { key: 'short_description', label: 'Short description', prose: true },
  ],
  positions: [
    { key: 'name', label: 'Position', prose: false },
    { key: 'organisation', label: 'Organisation', prose: false },
    { key: 'description', label: 'Description', prose: true, rich: true },
    { key: 'short_description', label: 'Short description', prose: true },
  ],
  educations: [
    { key: 'school', label: 'School', prose: false },
    { key: 'degree', label: 'Degree', prose: false },
    { key: 'description', label: 'Description', prose: true, rich: true },
    { key: 'short_description', label: 'Short description', prose: true },
  ],
  courses: [
    { key: 'name', label: 'Course', prose: false },
    { key: 'program', label: 'Programme', prose: false },
    { key: 'description', label: 'Description', prose: true, rich: true },
    { key: 'short_description', label: 'Short description', prose: true },
  ],
  certifications: [
    { key: 'name', label: 'Certification', prose: false },
    { key: 'organiser', label: 'Issuer', prose: false },
    { key: 'description', label: 'Description', prose: true, rich: true },
    { key: 'short_description', label: 'Short description', prose: true },
  ],
  presentations: [
    { key: 'title', label: 'Title', prose: false },
    { key: 'event', label: 'Event', prose: false },
    { key: 'description', label: 'Description', prose: true, rich: true },
    { key: 'short_description', label: 'Short description', prose: true },
  ],
  publications: [
    { key: 'title', label: 'Title', prose: false },
    { key: 'publisher', label: 'Publisher', prose: false },
    { key: 'abstract', label: 'Abstract', prose: true, rich: true },
    { key: 'short_description', label: 'Short description', prose: true },
  ],
  honor_awards: [
    { key: 'name', label: 'Award', prose: false },
    { key: 'issuer', label: 'Issuer', prose: false },
    { key: 'for_work', label: 'For', prose: false },
    { key: 'description', label: 'Description', prose: true, rich: true },
    { key: 'short_description', label: 'Short description', prose: true },
  ],
  recommendations: [
    { key: 'recommender_title', label: 'Recommender', prose: false },
    { key: 'relationship', label: 'Relationship', prose: false },
    { key: 'text', label: 'Recommendation', prose: true, rich: true },
    { key: 'short_description', label: 'Short description', prose: true },
  ],
}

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
