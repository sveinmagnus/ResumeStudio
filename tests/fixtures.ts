import type {
  ResumeStore, ResumeView, ProfileFields, ViewProfile, Project, WorkExperience, Education,
  Course, Certification, Skill, Role, Industry, KeyQualification, SpokenLanguage,
  SkillCategory, Position, Presentation, Publication, HonorAward,
  Reference, Resume, KeyCompetency, Recommendation, CoverLetter,
  ProjectSkill, ProjectRole, ProjectIndustry,
} from '../shared/types'
import { DEFAULT_VIEW_STYLE } from '../src/lib/views/viewStyle'
import { DEFAULT_VIEW_HEADER, DEFAULT_VIEW_FOOTER, defaultHeaderFields } from '../src/lib/views/viewHeader'
import { CURRENT_SHAPE_VERSION } from '../src/lib/core/migrate'
import type { ResumeMeta, SnapshotMeta } from '../shared/contracts'

export function emptyStore(): ResumeStore {
  return {
    shape_version: CURRENT_SHAPE_VERSION,
    resume: makeResume(),
    skills: [], roles: [], industries: [], key_qualifications: [], key_competencies: [],
    recommendations: [], projects: [],
    work_experiences: [], educations: [], courses: [], certifications: [],
    spoken_languages: [], positions: [],
    presentations: [], honor_awards: [], publications: [], references: [],
    views: [], skill_categories: [], cover_letters: [],
  }
}

let _seq = 0
const id = () => `id-${++_seq}`

export function makeResume(over: Partial<Resume> = {}): Resume {
  return {
    id: 'resume-1',
    full_name: 'Test Person',
    email: 'test@example.com',
    phone: null,
    title: { en: 'Consultant', no: 'Konsulent' },
    nationality: {},
    place_of_residence: {},
    date_of_birth: null,
    twitter: null,
    linkedin_url: null,
    website_url: null,
    profile_image_url: null,
    profile_photo: null,
    company_logo: null,
    company_name: null,
    default_locale: 'en',
    supported_locales: ['en', 'no'],
    created_at: '2024-01-01T00:00:00Z',
    updated_at: '2024-01-01T00:00:00Z',
    ...over,
  }
}

export function makeProject(over: Partial<Project> = {}): Project {
  return {
    id: id(),
    resume_id: 'resume-1',
    work_experience_id: null,
    customer: { en: 'Acme', no: 'Acme' },
    customer_anonymized: {},
    use_anonymized: false,
    industries: [],
    description: { en: 'Short desc' },
    long_description: { en: 'Long desc' },
    highlights: [],
    roles: [],
    skills: [],
    start: { year: 2022, month: 1 },
    end: { year: 2023, month: 6 },
    percent_allocated: null,
    team_size: null,
    location_country_code: null,
    external_url: null,
    sort_order: 0,
    starred: false,
    disabled: false,
    internal_notes: null,
    ...over,
  }
}

export function makeProjectSkill(over: Partial<ProjectSkill> = {}): ProjectSkill {
  return {
    id: id(),
    skill_id: 'skill-1',
    name: { en: 'TypeScript' },
    duration_in_years: 0,
    offset_in_years: 0,
    total_duration_in_years: 0,
    sort_order: 0,
    ...over,
  }
}

export function makeProjectRole(over: Partial<ProjectRole> = {}): ProjectRole {
  return {
    id: id(),
    role_id: 'role-1',
    name: { en: 'Developer' },
    sort_order: 0,
    disabled: false,
    ...over,
  }
}

export function makeProjectIndustry(over: Partial<ProjectIndustry> = {}): ProjectIndustry {
  return {
    id: id(),
    industry_id: 'industry-1',
    name: { en: 'Finance' },
    sort_order: 0,
    ...over,
  }
}

export function makeWork(over: Partial<WorkExperience> = {}): WorkExperience {
  return {
    id: id(),
    resume_id: 'resume-1',
    employer: { en: 'BigCo' },
    role_title: { en: 'Engineer' },
    description: {},
    long_description: {},
    employment_type: null,
    company_size: null,
    company_url: null,
    start: { year: 2020, month: 1 },
    end: null,
    role_ids: [],
    sort_order: 0,
    starred: false,
    disabled: false,
    internal_notes: null,
    ...over,
  }
}

export function makeEducation(over: Partial<Education> = {}): Education {
  return {
    id: id(),
    resume_id: 'resume-1',
    school: { en: 'University' },
    degree: { en: 'BSc' },
    description: {},
    grade: null,
    exchange: false,
    start: { year: 2015, month: 8 },
    end: { year: 2018, month: 5 },
    sort_order: 0,
    starred: false,
    disabled: false,
    ...over,
  }
}

export function makeCourse(over: Partial<Course> = {}): Course {
  return {
    id: id(),
    resume_id: 'resume-1',
    name: { en: 'A Course' },
    program: {},
    description: {},
    start: null,
    end: null,
    skill_ids: [],
    sort_order: 0,
    starred: false,
    disabled: false,
    ...over,
  }
}

export function makeCertification(over: Partial<Certification> = {}): Certification {
  return {
    id: id(),
    resume_id: 'resume-1',
    name: { en: 'A Cert' },
    organiser: {},
    description: {},
    issued: null,
    expires: null,
    credential_url: null,
    skill_ids: [],
    sort_order: 0,
    starred: false,
    disabled: false,
    ...over,
  }
}

export function makeSkill(over: Partial<Skill> = {}): Skill {
  return {
    id: id(),
    resume_id: 'resume-1',
    name: { en: 'TypeScript' },
    category_id: null,
    total_duration_in_years: 0,
    proficiency: 0,
    is_highlighted: false,
    created_at: '2024-01-01T00:00:00Z',
    ...over,
  }
}

export function makeSkillCategory(over: Partial<SkillCategory> = {}): SkillCategory {
  return {
    id: id(),
    resume_id: 'resume-1',
    name: { en: 'Frontend' },
    sort_order: 0,
    ...over,
  }
}

export function makeRole(over: Partial<Role> = {}): Role {
  return {
    id: id(),
    resume_id: 'resume-1',
    name: { en: 'Developer' },
    years_of_experience: 0,
    years_of_experience_offset: 0,
    starred: false,
    sort_order: 0,
    disabled: false,
    ...over,
  }
}

export function makeIndustry(over: Partial<Industry> = {}): Industry {
  return {
    id: id(),
    resume_id: 'resume-1',
    name: { en: 'Finance' },
    sort_order: 0,
    disabled: false,
    ...over,
  }
}

export function makeKQ(over: Partial<KeyQualification> = {}): KeyQualification {
  return {
    id: id(),
    resume_id: 'resume-1',
    label: { en: 'Profile' },
    tag_line: {},
    summary: { en: 'Summary here' },
    key_points: [],
    competency_ids: [],
    sort_order: 0,
    starred: false,
    disabled: false,
    internal_notes: null,
    ...over,
  }
}

export function makeKeyCompetency(over: Partial<KeyCompetency> = {}): KeyCompetency {
  return {
    id: id(),
    resume_id: 'resume-1',
    title: { en: 'Solution architecture' },
    description: { en: 'Designing scalable systems.' },
    sort_order: 0,
    starred: false,
    disabled: false,
    ...over,
  }
}

export function makeRecommendation(over: Partial<Recommendation> = {}): Recommendation {
  return {
    id: id(),
    resume_id: 'resume-1',
    recommender_name: 'Jane Colleague',
    recommender_title: { en: 'CTO' },
    recommender_company: 'BigCo',
    relationship: { en: 'Worked together on the platform' },
    text: { en: 'A pleasure to work with.' },
    date: null,
    source: null,
    contact_url: null,
    sort_order: 0,
    starred: false,
    disabled: false,
    ...over,
  }
}

export function makeSpokenLanguage(over: Partial<SpokenLanguage> = {}): SpokenLanguage {
  return {
    id: id(),
    resume_id: 'resume-1',
    name: { en: 'English' },
    level: { en: 'Native' },
    sort_order: 0,
    disabled: false,
    ...over,
  }
}

export function makePosition(over: Partial<Position> = {}): Position {
  return {
    id: id(),
    resume_id: 'resume-1',
    name: { en: 'Board Member' },
    organisation: { en: 'Org' },
    description: {},
    start: null,
    end: null,
    sort_order: 0,
    starred: false,
    disabled: false,
    ...over,
  }
}

export function makePresentation(over: Partial<Presentation> = {}): Presentation {
  return {
    id: id(),
    resume_id: 'resume-1',
    title: { en: 'A Talk' },
    event: { en: 'Conf' },
    description: {},
    url: null,
    date: null,
    start: null,
    end: null,
    sort_order: 0,
    starred: false,
    disabled: false,
    ...over,
  }
}

export function makePublication(over: Partial<Publication> = {}): Publication {
  return {
    id: id(),
    resume_id: 'resume-1',
    title: { en: 'A Paper' },
    publisher: { en: 'ACM' },
    co_authors: [],
    abstract: {},
    url: null,
    date: null,
    publication_type: 'article',
    sort_order: 0,
    starred: false,
    disabled: false,
    internal_notes: null,
    ...over,
  }
}

export function makeAward(over: Partial<HonorAward> = {}): HonorAward {
  return {
    id: id(),
    resume_id: 'resume-1',
    name: { en: 'Hackathon Win' },
    issuer: { en: 'TechCo' },
    for_work: {},
    description: {},
    date: null,
    sort_order: 0,
    disabled: false,
    ...over,
  }
}

export function makeReference(over: Partial<Reference> = {}): Reference {
  return {
    id: id(),
    resume_id: 'resume-1',
    name: 'Jane Doe',
    title: 'Engineering Manager',
    company: 'BigCo',
    relationship: { en: 'Former manager' },
    email: null,
    phone: null,
    linkedin_url: null,
    project_id: null,
    work_experience_id: null,
    include_in_exports: false,
    internal_notes: null,
    ...over,
  }
}

export function makeCoverLetter(over: Partial<CoverLetter> = {}): CoverLetter {
  return {
    id: id(),
    name: 'Default Letter',
    view_id: null,
    company: {}, recipient: {}, role_applied: {},
    greeting: {}, body: {}, closing: {},
    place_dated: null, posting: '',
    created_at: '2024-01-01T00:00:00Z',
    updated_at: '2024-01-01T00:00:00Z',
    ...over,
  }
}

/**
 * A view's own profile parts (`ResumeView.profile`), e.g. its title or
 * introduction. `source_id` null = a view-only package, which applies while
 * the view presents no profile; pass the presented profile's id otherwise.
 */
export function viewPackage(parts: Partial<ProfileFields>, source_id: string | null = null): ViewProfile {
  return { ...parts, source_id, copied_at: '2026-01-01T00:00:00.000Z', base: {} }
}

export function makeView(over: Partial<ResumeView> = {}): ResumeView {
  return {
    id: id(),
    name: 'Default View',
    sections: [],
    excluded_item_ids: [],
    include_photo: false,
    starred_only: false,
    page_limit: null,
    template_id: null,
    style: { ...DEFAULT_VIEW_STYLE },
    header: { ...DEFAULT_VIEW_HEADER, fields: defaultHeaderFields() },
    footer: { ...DEFAULT_VIEW_FOOTER, copyright_custom: {}, note: {} },
    last_exported_at: null,
    created_at: '2024-01-01T00:00:00Z',
    updated_at: '2024-01-01T00:00:00Z',
    ...over,
  }
}

/** A resume list row as the server sends it — every field present. */
export function makeResumeMeta(over: Partial<ResumeMeta> = {}): ResumeMeta {
  return {
    id: 'r1', name: 'CV', primary_locale: 'en', secondary_locale: null,
    saved_at: '2026-06-01T00:00:00Z', created_at: '2026-06-01T00:00:00Z', version: 1,
    saved_by: null, owner_id: null, visibility: 'private', agents: 'allowed', email: null,
    ...over,
  }
}

/** A snapshot list row as the server sends it. */
export function makeSnapshotMeta(over: Partial<SnapshotMeta> = {}): SnapshotMeta {
  return { id: 1, saved_at: '2026-06-01T00:00:00Z', size: 0, saved_by: null, source: 'human', ...over }
}
