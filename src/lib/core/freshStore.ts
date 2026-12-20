/**
 * Empty-store + fresh-store factories.
 *
 * `emptyStore()` returns the canonical "nothing here yet" shape (resume:null,
 * empty arrays). `freshStore()` returns the same shape but with a scaffolded
 * `resume` object — what the user gets when they pick "Start fresh".
 *
 * Both are pure (no IDs, no timestamps captured at module load) so they can be
 * called from anywhere — the store action, the picker create flow, tests.
 */
import { uuidv4 } from './uuid'
import type { Resume, ResumeStore } from '../../../shared/types'
import { CURRENT_SHAPE_VERSION } from '../../../shared/migrate'

export function emptyStore(): ResumeStore {
  return {
    shape_version: CURRENT_SHAPE_VERSION,
    resume: null,
    skills: [], roles: [], industries: [], key_qualifications: [], key_competencies: [],
    recommendations: [], projects: [],
    work_experiences: [], educations: [], courses: [], certifications: [],
    spoken_languages: [], positions: [],
    presentations: [], honor_awards: [], publications: [], references: [],
    views: [],
    skill_categories: [],
    cover_letters: [],
  }
}

/** A resume header with nothing filled in. */
export function blankResume(id: string, locale: string, now: string): Resume {
  return {
    id,
    full_name: '', email: '', phone: null,
    title: {}, nationality: {}, place_of_residence: {},
    date_of_birth: null, twitter: null, linkedin_url: null,
    website_url: null, profile_image_url: null,
    profile_photo: null, company_logo: null, company_name: null,
    default_locale: locale, supported_locales: [locale],
    created_at: now, updated_at: now,
  }
}

/**
 * The empty store around `resume`, WITHOUT a shape stamp: what an importer
 * builds on. An import can carry legacy fields (a project's free-text
 * `industry`), and only an unstamped store runs every migration on load.
 */
export function unstampedStore(resume: Resume): ResumeStore {
  const { shape_version: _stamp, ...empty } = emptyStore()
  return { ...empty, resume }
}

export function freshStore(): ResumeStore {
  const now = new Date().toISOString()
  return {
    ...emptyStore(),
    resume: { ...blankResume(uuidv4(), 'en', now), attention_dismissals: {} },
  }
}
