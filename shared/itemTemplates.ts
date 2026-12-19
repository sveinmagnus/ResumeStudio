/**
 * The EMPTY item each content section starts from — what bulk add builds before
 * it maps the pasted fields in, and what an agent's `add_item` builds before it
 * applies the agent's values. One table, type-checked against the domain types,
 * so a field added to `Course` is a compile error here rather than an item that
 * reaches the store without it.
 *
 * `id` and `resume_id` are per-call and never part of a template. References
 * are absent: an agent never adds one, and bulk add builds its own.
 */

import type {
  Certification, Course, Education, HonorAward, KeyCompetency, KeyQualification, LocalizedString,
  Position, Presentation, Project, Publication, Recommendation, Role, Skill, SpokenLanguage, WorkExperience,
} from './types'

type Template<T> = Omit<T, 'id' | 'resume_id'>

const base = { sort_order: 0, starred: false, disabled: false } as const

const TEMPLATES = {
  projects: {
    work_experience_id: null, customer: {}, customer_anonymized: {}, use_anonymized: false,
    industries: [], description: {}, long_description: {}, short_description: {},
    highlights: [], roles: [], skills: [], start: null, end: null,
    percent_allocated: null, team_size: null, location_country_code: null, external_url: null,
    ...base, internal_notes: null,
  } satisfies Template<Project>,
  work_experiences: {
    employer: {}, role_title: {}, description: {}, long_description: {}, short_description: {},
    employment_type: null, company_size: null, company_url: null, start: null, end: null,
    role_ids: [], ...base, internal_notes: null,
  } satisfies Template<WorkExperience>,
  positions: {
    name: {}, organisation: {}, description: {}, short_description: {},
    position_type: null, start: null, end: null, role_ids: [], ...base,
  } satisfies Template<Position>,
  educations: {
    school: {}, degree: {}, description: {}, short_description: {},
    grade: null, exchange: false, start: null, end: null, ...base,
  } satisfies Template<Education>,
  courses: {
    name: {}, program: {}, description: {}, short_description: {},
    start: null, end: null, skill_ids: [], ...base,
  } satisfies Template<Course>,
  certifications: {
    name: {}, organiser: {}, description: {}, short_description: {},
    issued: null, expires: null, credential_url: null, skill_ids: [], ...base,
  } satisfies Template<Certification>,
  presentations: {
    title: {}, event: {}, description: {}, short_description: {},
    url: null, date: null, start: null, end: null, ...base,
  } satisfies Template<Presentation>,
  publications: {
    title: {}, publisher: {}, co_authors: [], abstract: {}, short_description: {},
    url: null, date: null, publication_type: 'article', ...base, internal_notes: null,
  } satisfies Template<Publication>,
  honor_awards: {
    name: {}, issuer: {}, for_work: {}, description: {}, short_description: {},
    date: null, sort_order: 0, disabled: false,
  } satisfies Template<HonorAward>,
  recommendations: {
    recommender_name: '', recommender_title: {}, recommender_company: null, relationship: {},
    text: {}, short_description: {}, date: null, source: null, contact_url: null, ...base,
  } satisfies Template<Recommendation>,
  key_qualifications: {
    label: {}, tag_line: {}, summary: {}, summary_short: {},
    key_points: [], competency_ids: [], ...base, internal_notes: null,
  } satisfies Template<KeyQualification>,
  key_competencies: {
    title: {}, description: {}, short_description: {}, ...base,
  } satisfies Template<KeyCompetency>,
  spoken_languages: {
    name: {}, level: {}, cefr: {}, sort_order: 0, disabled: false,
  } satisfies Template<SpokenLanguage>,
}

export type TemplateSection = keyof typeof TEMPLATES

export const TEMPLATE_SECTIONS = Object.keys(TEMPLATES) as readonly TemplateSection[]


/**
 * A fresh copy of a section's empty item (templates are plain JSON). A copy, because the template's
 * `{}` and `[]` would otherwise be shared by every item built from it.
 */
export function itemTemplate<S extends TemplateSection>(section: S): (typeof TEMPLATES)[S] {
  return JSON.parse(JSON.stringify(TEMPLATES[section])) as (typeof TEMPLATES)[S]
}

/** A new registry skill: unused, uncategorised. Every path that creates one from a name starts here. */
export const newSkill = (id: string, resumeId: string, name: LocalizedString, createdAt: string): Skill => ({
  id, resume_id: resumeId, name, category_id: null, total_duration_in_years: 0,
  proficiency: 0, is_highlighted: false, created_at: createdAt,
})

/** A new registry role at `sortOrder`. */
export const newRole = (id: string, resumeId: string, name: LocalizedString, sortOrder: number): Role => ({
  id, resume_id: resumeId, name, years_of_experience: 0, years_of_experience_offset: 0,
  starred: false, sort_order: sortOrder, disabled: false,
})
