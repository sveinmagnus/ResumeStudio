/**
 * Delete every value attached to a given locale from a ResumeStore.
 *
 * Pure function. Walks the resume in one pass — for every LocalizedString
 * value (top-level, nested in arrays, nested in arrays of arrays), drop the
 * entry for the wiped locale. Also removes the locale from
 * `resume.supported_locales`.
 *
 * The use case: a CVpartner import often pulls in `int`/`en` content even
 * when the consultant only ever wrote in Norwegian. The completeness drill-
 * down then shows every field as 99% missing in the unused locale.
 * Wipe-language gives the user a single button to clean up that ghost
 * language entirely.
 *
 * Does NOT mutate the input.
 */

import type {
  ResumeStore, LocalizedString, Resume,
  KeyQualification, KeyCompetency, Recommendation, Project, WorkExperience,
  Education, Course, Certification, SpokenLanguage,
  Position, Presentation, HonorAward, Publication, Reference, Skill, Role,
  Industry, SkillCategory, KeyPoint, ProjectRole, ProjectIndustry, ProjectSkill, ResumeView,
  CoverLetter, ViewProfile,
} from '../../../shared/types'

export function wipeLocale(store: ResumeStore, locale: string): ResumeStore {
  const ls = (v: LocalizedString | undefined): LocalizedString => {
    if (!v) return {}
    if (!(locale in v)) return v
    const next = { ...v }
    delete next[locale]
    return next
  }

  const next: ResumeStore = {
    shape_version: store.shape_version,
    resume: store.resume ? wipeResume(store.resume, locale, ls) : null,
    skills: store.skills.map((s): Skill => ({ ...s, name: ls(s.name) })),
    roles: store.roles.map((r): Role => ({ ...r, name: ls(r.name) })),
    industries: store.industries.map((i): Industry => ({ ...i, name: ls(i.name) })),
    key_qualifications: store.key_qualifications.map((kq): KeyQualification => ({
      ...kq,
      label: ls(kq.label),
      tag_line: ls(kq.tag_line),
      summary: ls(kq.summary),
      summary_short: ls(kq.summary_short),
      key_points: kq.key_points.map((kp): KeyPoint => ({
        ...kp,
        name: ls(kp.name),
        long_description: ls(kp.long_description),
      })),
    })),
    key_competencies: store.key_competencies.map((k): KeyCompetency => ({
      ...k,
      title: ls(k.title),
      description: ls(k.description),
      short_description: ls(k.short_description),
    })),
    recommendations: store.recommendations.map((r): Recommendation => ({
      ...r,
      recommender_title: ls(r.recommender_title),
      relationship: ls(r.relationship),
      text: ls(r.text),
    })),
    projects: store.projects.map((p): Project => ({
      ...p,
      customer: ls(p.customer),
      customer_anonymized: ls(p.customer_anonymized),
      industries: p.industries.map((pi): ProjectIndustry => ({ ...pi, name: ls(pi.name) })),
      description: ls(p.description),
      short_description: ls(p.short_description),
      long_description: ls(p.long_description),
      highlights: p.highlights.map((h) => ls(h)),
      roles: p.roles.map((r): ProjectRole => ({ ...r, name: ls(r.name) })),
      skills: p.skills.map((s): ProjectSkill => ({ ...s, name: ls(s.name) })),
    })),
    work_experiences: store.work_experiences.map((w): WorkExperience => ({
      ...w,
      employer: ls(w.employer),
      role_title: ls(w.role_title),
      description: ls(w.description),
      long_description: ls(w.long_description),
      short_description: ls(w.short_description),
    })),
    educations: store.educations.map((e): Education => ({
      ...e,
      school: ls(e.school),
      degree: ls(e.degree),
      description: ls(e.description),
      short_description: ls(e.short_description),
    })),
    courses: store.courses.map((c): Course => ({
      ...c,
      name: ls(c.name),
      program: ls(c.program),
      description: ls(c.description),
      short_description: ls(c.short_description),
    })),
    certifications: store.certifications.map((c): Certification => ({
      ...c,
      name: ls(c.name),
      organiser: ls(c.organiser),
      description: ls(c.description),
      short_description: ls(c.short_description),
    })),
    spoken_languages: store.spoken_languages.map((l): SpokenLanguage => ({
      ...l,
      name: ls(l.name),
      level: ls(l.level),
    })),
    skill_categories: (store.skill_categories ?? []).map((c): SkillCategory => ({ ...c, name: ls(c.name) })),
    positions: store.positions.map((p): Position => ({
      ...p,
      name: ls(p.name),
      organisation: ls(p.organisation),
      description: ls(p.description),
      short_description: ls(p.short_description),
    })),
    presentations: store.presentations.map((p): Presentation => ({
      ...p,
      title: ls(p.title),
      event: ls(p.event),
      description: ls(p.description),
      short_description: ls(p.short_description),
    })),
    honor_awards: store.honor_awards.map((a): HonorAward => ({
      ...a,
      name: ls(a.name),
      issuer: ls(a.issuer),
      for_work: ls(a.for_work),
      description: ls(a.description),
      short_description: ls(a.short_description),
    })),
    publications: store.publications.map((p): Publication => ({
      ...p,
      title: ls(p.title),
      publisher: ls(p.publisher),
      abstract: ls(p.abstract),
      short_description: ls(p.short_description),
    })),
    references: store.references.map((r): Reference => ({
      ...r,
      relationship: ls(r.relationship),
    })),
    views: store.views.map((v): ResumeView => (v.profile ? { ...v, profile: wipePackage(v.profile, ls) } : v)),
    cover_letters: (store.cover_letters ?? []).map((c): CoverLetter => ({
      ...c,
      company: ls(c.company),
      recipient: ls(c.recipient),
      role_applied: ls(c.role_applied),
      greeting: ls(c.greeting),
      body: ls(c.body),
      closing: ls(c.closing),
    })),
  }
  return next
}

function wipeResume(
  r: Resume,
  locale: string,
  ls: (v: LocalizedString | undefined) => LocalizedString,
): Resume {
  // Drop the wiped locale from supported_locales, but never leave the list
  // empty — fall back to 'en' (the resolution chain assumes at least one
  // supported locale exists).
  const filtered = r.supported_locales.filter((l) => l !== locale)
  return {
    ...r,
    title: ls(r.title),
    nationality: ls(r.nationality),
    place_of_residence: ls(r.place_of_residence),
    supported_locales: filtered.length ? filtered : ['en'],
    updated_at: new Date().toISOString(),
  }
}

/** A view's profile package: its own title, introduction and description, and what each was written against. */
function wipePackage(p: ViewProfile, ls: (v: LocalizedString | undefined) => LocalizedString): ViewProfile {
  const text = (o: Partial<Pick<ViewProfile, 'tag_line' | 'summary' | 'summary_short'>>) => {
    const out: Partial<Record<'tag_line' | 'summary' | 'summary_short', LocalizedString>> = {}
    for (const k of ['tag_line', 'summary', 'summary_short'] as const) if (o[k]) out[k] = ls(o[k])
    return out
  }
  return { ...p, ...text(p), base: { ...p.base, ...text(p.base) } }
}
