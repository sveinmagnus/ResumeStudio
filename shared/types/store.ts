/** The whole resume as the store holds it, and the editor's UI state. */
import type { Resume, Skill, SkillCategory, Industry, Role, KeyQualification, KeyCompetency, Recommendation, Project, WorkExperience, Education, Course, Certification, SpokenLanguage, Position, Presentation, HonorAward, Publication, Reference } from './content'
import type { ResumeView, CoverLetter } from './views'

// ─── Full resume store ────────────────────────────────────────────────────────

export interface ResumeStore {
  /**
   * Data-shape version stamp (see `lib/core/migrate.ts`). Absent on data written
   * before versioning existed (treated as 1). Bumped only for STRUCTURAL
   * migrations — additive optional fields stay covered by render-boundary
   * defaults (`with*Defaults`) and do not bump it. An older app may load data
   * carrying a higher version (best-effort, with an editor warning) and must
   * never downgrade the stamp.
   */
  shape_version?: number
  resume: Resume | null
  skills: Skill[]
  roles: Role[]
  industries: Industry[]
  key_qualifications: KeyQualification[]
  key_competencies: KeyCompetency[]
  recommendations: Recommendation[]
  projects: Project[]
  work_experiences: WorkExperience[]
  educations: Education[]
  courses: Course[]
  certifications: Certification[]
  spoken_languages: SpokenLanguage[]
  positions: Position[]
  presentations: Presentation[]
  honor_awards: HonorAward[]
  publications: Publication[]
  references: Reference[]
  views: ResumeView[]
  /**
   * Skill-category entities (shape v6), kept independent of skill assignments
   * so an emptied category (last skill removed or recategorized) persists in
   * the By-category view and filters until it's EXPLICITLY deleted (the
   * header trash button / "Delete category…"). Additive/optional; the
   * displayed list is the union of this and the categories actually used by
   * skills (`lib/skills/skillCategorize.ts → skillCategoryList`). Not a CRUD section
   * — see `SectionKey` below. Also the source of the Skills Showcase export
   * section (`lib/views/showcase.ts`) — a former, separate `technology_categories`
   * structure was unified into this.
   */
  skill_categories?: SkillCategory[]
  /**
   * Cover letters (shape v10). Additive top-level array — older data omits it;
   * `migrateStore` seeds `[]` and readers tolerate `?? []`. A CRUD section like
   * `views` (both are "documents built from the CV", not CV content), so it's a
   * `SectionKey` and uses the generic store actions.
   */
  cover_letters: CoverLetter[]
}

// ─── UI state ────────────────────────────────────────────────────────────────

/**
 * The item-array sections of the store — everything except the singular
 * `resume` object and non-content metadata like `shape_version`. This is the
 * canonical "all sections" type; generic CRUD and sortable components alias it.
 */
export type SectionKey = Exclude<keyof ResumeStore, 'resume' | 'shape_version' | 'skill_categories'>
