/** The resume's content: primitives, every section's item, and the shared registries. */

// ─── Primitives ──────────────────────────────────────────────────────────────

export type LocalizedString = Record<string, string>

export interface YearMonth {
  year: number
  month: number | null
}

// ─── Sub-entities (embedded) ─────────────────────────────────────────────────

export interface KeyPoint {
  id: string
  name: LocalizedString
  long_description: LocalizedString
  sort_order: number
  disabled: boolean
}

export interface ProjectRole {
  id: string
  role_id: string
  /** Denormalized copy of the registry name at link time, so renaming the
   *  registry entry doesn't rewrite history. `merge.ts` updates it. */
  name: LocalizedString
  sort_order: number
  disabled: boolean
}

export interface ProjectIndustry {
  id: string
  industry_id: string
  /** Denormalized copy of the registry name at link time — see `ProjectRole`. */
  name: LocalizedString
  sort_order: number
}

/**
 * A person at the client who can vouch for the engagement — the name a bid
 * lists when the project is offered as a reference. Embedded on the project
 * (it means nothing without it). Someone else's personal data, so it reaches
 * an export only when a view turns Contact persons on, and never on an
 * anonymized project.
 */
export interface ProjectContact {
  id: string
  name: string
  /** Their role on the engagement ("Project owner"), translatable. */
  role: LocalizedString
  phone: string | null
  email: string | null
  /** The contact a bid names first. At most one per project; when none is
   *  marked, the first contact stands in (`lib/core/projectContacts.ts`). */
  primary: boolean
}

export interface ProjectSkill {
  id: string
  skill_id: string
  /** Denormalized copy of the registry name at link time — see `ProjectRole`. */
  name: LocalizedString
  duration_in_years: number
  offset_in_years: number
  total_duration_in_years: number
  sort_order: number
}

// ─── Main entities ────────────────────────────────────────────────────────────

export interface Resume {
  id: string
  full_name: string
  email: string
  phone: string | null
  title: LocalizedString
  nationality: LocalizedString
  place_of_residence: LocalizedString
  date_of_birth: string | null
  /**
   * Any OTHER social profile URL or handle — Mastodon, Bluesky, GitHub, or the
   * historical Twitter/X value this field was named for. The name is kept (a
   * rename is a shape bump plus backup churn for zero data value); the editor
   * labels it "Other social media URL" and the export default label is the
   * neutral "Social media".
   */
  twitter: string | null
  linkedin_url: string | null
  /** The BUSINESS website (the consultancy / employer site). */
  website_url: string | null
  /** A personal site or portfolio, distinct from the business one. Additive/optional. */
  personal_website_url?: string | null
  profile_image_url: string | null
  /** Uploaded profile photo as a base64 data URL (distinct from profile_image_url, an external link). */
  profile_photo?: string | null
  /** Uploaded company / consultancy logo as a base64 data URL. */
  company_logo?: string | null
  /** Consultancy presenting the resume, e.g. "Cartavio AS". Used for the view footer copyright. */
  company_name?: string | null
  default_locale: string
  supported_locales: string[]
  /**
   * Per-warning "this is fine" acknowledgements for the Overview's "Needs
   * attention" panel: a warning key (e.g. `cert:<id>`, `stale:projects:<id>`)
   * → the ISO timestamp until which that warning stays suppressed. Lets the
   * consultant dismiss a flag they've judged irrelevant so it doesn't reappear
   * for a year (see `lib/insights/freshness.ts`). Additive + optional — absent on data
   * written before this shipped; consumers default to `{}`. Lives on the
   * resume (not a top-level store array) so it round-trips through the backup
   * `profile` and never widens the section-key unions.
   */
  attention_dismissals?: Record<string, string>
  /**
   * Cross-language "check" findings the consultant has judged false positives
   * and PERMANENTLY ignored — a list of `DriftFinding.dismissKey`s (see
   * `lib/insights/drift.ts`). Unlike `attention_dismissals` this never expires: a drift
   * false positive (a name that just reads differently across languages) stays
   * a false positive. Additive + optional — absent on older data; consumers
   * default to `[]`. Rides the backup `profile` like `attention_dismissals`.
   */
  drift_dismissals?: string[]
  created_at: string
  updated_at: string
}

export interface Skill {
  id: string
  resume_id: string
  name: LocalizedString
  /**
   * @deprecated as a user-editable total. Now a LEGACY FALLBACK base: the
   * skill's years of experience are computed from the calendar span of the
   * projects that reference it (`lib/core/experience.ts → skillExperience`); this
   * stored number is only used when the skill has no dated project usage (so
   * imported numbers aren't lost). The user-facing knob is
   * `experience_offset_years`.
   */
  total_duration_in_years: number
  /**
   * Signed manual ADJUSTMENT to the computed experience, in years (decimals =
   * month precision, e.g. 0.5 = +6 months, -0.25 = -3 months). Added on top of
   * the calendar time computed from referencing projects. Additive/optional —
   * absent reads as 0.
   */
  experience_offset_years?: number
  /** 0–5. CVpartner exports can be 0 across the board — don't assume non-zero. */
  proficiency: number
  /**
   * Featured in the compact Skills Showcase view section (the showcase
   * unification) — the showcase renders every highlighted skill, grouped by
   * `category_id`. Also used for compact skill-summary rendering elsewhere.
   */
  is_highlighted: boolean
  /**
   * Authoritative classification from the Quadim skill library (e.g.
   * "Technical", "Management", "Analytical"), stamped at import when the name
   * matches the library (the Quadim classification). Optional/additive. Used as the
   * skill-matrix Category column when present, else the linked `category_id`'s
   * name.
   */
  classification?: string
  /**
   * Link into the shared `ResumeStore.skill_categories` registry — the
   * consultant's own grouping (e.g. "Frontend", "Cloud", "Data"),
   * auto-fillable from the Quadim library. This is the SINGLE category
   * concept: the list card, the By-category view, the category filter AND
   * the Skills Showcase export section all group on it. `null`/absent reads
   * as "Uncategorized". Additive — pre-v6 data has this backfilled by
   * `migrate.ts` from the old free-text `category` string.
   */
  category_id?: string | null
  /**
   * Cross-resume shared-registry link (Stage 3, additive). When set, this
   * skill's IDENTITY — its `name`, `classification`, `category_id` — is owned by
   * the instance-level `RegistryEntry` with this id and reconciled from it at
   * load, so a rename in one resume propagates to every resume that links the
   * same canonical entry. This resume's PER-PERSON facts (`proficiency`,
   * `is_highlighted`, `experience_offset_years`, `total_duration_in_years`) stay
   * here regardless — see CLAUDE.md §14 (sync) and §4. `null`/absent =
   * a purely per-resume skill (today's behaviour); the stored `name` is then
   * authoritative. Additive/optional: pre-Stage-3 data simply has no link.
   */
  canonical_id?: string | null
  /**
   * Retired: offered by no skill picker and printed in no skill section (the
   * matrix, the showcase). Links already made keep their snapshot names, as a
   * hidden role's do. Additive/optional — absent reads as shown.
   */
  disabled?: boolean
  created_at: string
}

/**
 * A named grouping of skills (shape v6, the showcase→category unification) — the
 * consultant's own organisation of the Skill registry, referenced by
 * `Skill.category_id`. Also the source of the Skills Showcase export section:
 * every HIGHLIGHTED skill (`Skill.is_highlighted`) linked to a category is
 * rendered under that category's name (see `lib/views/showcase.ts`).
 *
 * Deliberately NOT a `SectionKey` / generic-CRUD section (see
 * `lib/skills/skillCategorize.ts` for its dedicated pure helpers) — a category
 * persists after its last skill leaves (or is emptied by "Clear category"),
 * and is removed ONLY by an explicit delete, so generic array CRUD would be
 * the wrong shape for it.
 */
export interface SkillCategory {
  id: string
  resume_id: string
  name: LocalizedString
  /** Curated display / export order — drives the By-category view's header
   *  order and the Skills Showcase section's group order. */
  sort_order: number
  /** Cross-resume shared-registry link — see the note on `Skill.canonical_id`. */
  canonical_id?: string | null
}

// ─── Instance-level (cross-resume) registry ───────────────────────────────────

/**
 * The canonical, instance-owned half of a registry entry — the SHARED identity
 * a `canonical_id` link points at (see `Skill.canonical_id` and
 * CLAUDE.md §14). Lives on the SERVER
 * (`server/persistence/registryDb.ts`), fetched via `api.listRegistry()`; this is the
 * client mirror. Per-person facts (proficiency, highlight, ordering) are NOT
 * here — they stay on the resume's own registry entry.
 */
export type RegistryKind = 'skill' | 'role' | 'industry' | 'category'

export interface RegistryEntry {
  id: string
  kind: RegistryKind
  name: LocalizedString
  key: string
  /** Skill-only canonical extras (classification + category link). `{}` otherwise. */
  extra: { classification?: string; category_id?: string | null }
  /** Optimistic-concurrency token, like a resume's `version`. */
  version: number
  updated_at: string
}

/**
 * A portable snapshot of one canonical registry entry's IDENTITY (no version /
 * updated_at). Embedded in a per-resume backup (`BackupV1.canonical_registry`)
 * so a restore into a different instance can re-intern the resume's
 * `canonical_id` links by `key` instead of leaving them dangling.
 */
export interface CanonicalSnapshot {
  id: string
  kind: RegistryKind
  name: LocalizedString
  key: string
}

/**
 * A shared Industry registry entry. Like Role, it lives in a global
 * registry (`data.industries`) and is referenced by `Project.industries[]`
 * (shape v4; a single `industry_id` pre-v4), so "Finance" / "finance" /
 * "Banking" can be consolidated with the same merge machinery as skills and
 * roles. Each `ProjectIndustry` snapshots the registry name at link time.
 */
export interface Industry {
  id: string
  resume_id: string
  name: LocalizedString
  sort_order: number
  /** Featured in the registry, as a role can be. Additive/optional. */
  starred?: boolean
  disabled: boolean
  /** Cross-resume shared-registry link — see the note on `Skill.canonical_id`. */
  canonical_id?: string | null
}

export interface Role {
  id: string
  resume_id: string
  name: LocalizedString
  /**
   * @deprecated as a user-editable total. Now a LEGACY FALLBACK base: a role's
   * years of experience are computed from the calendar span of the projects,
   * employments and other-roles that link it (`lib/core/experience.ts →
   * roleExperience`); this stored number is only used when the role has no
   * dated assignments (so imported numbers aren't lost). The user-facing knob
   * is `years_of_experience_offset`.
   */
  years_of_experience: number
  /**
   * Signed manual ADJUSTMENT to the computed experience, in years (decimals =
   * month precision). Added on top of the calendar time computed from the
   * assignments that reference the role.
   */
  years_of_experience_offset: number
  starred: boolean
  sort_order: number
  disabled: boolean
  /**
   * Optional free-text grouping label for the Role registry's "by category"
   * view (e.g. "Architecture", "Leadership"). Additive/optional — absent roles
   * group under "Uncategorized". Not a registry of its own; the distinct values
   * across roles form the category headers.
   */
  category?: string | null
  /** Cross-resume shared-registry link — see the note on `Skill.canonical_id`. */
  canonical_id?: string | null
}

export interface KeyQualification {
  id: string
  resume_id: string
  label: LocalizedString
  tag_line: LocalizedString
  /** The long-form professional summary (rich text). */
  summary: LocalizedString
  /** A shorter alternative summary (rich text) for compact views. Additive/optional. */
  summary_short?: LocalizedString
  key_points: KeyPoint[]
  /**
   * The competencies that belong to this profile, as an ordered list of
   * `KeyCompetency` ids — the profile's "bundle". A view that presents this
   * profile shows exactly these competencies, in this order (see
   * `viewFilter.applyView`). A competency id may appear on more than one profile
   * (reuse across bundles). Editing lives in the Profile editor (add / reorder /
   * remove / add-existing) and the standalone Key Competencies library.
   */
  competency_ids: string[]
  sort_order: number
  starred: boolean
  disabled: boolean
  internal_notes: string | null
}

/**
 * A single key-competency entry — a short title plus a longer description,
 * summarising one facet of the consultant's skillset. Lives in its own
 * top-level collection (a shared library) and is rendered as a section in
 * views (by default just below the profile). Which competencies a view shows —
 * and in what order — comes from the selected profile's bundle
 * (`KeyQualification.competency_ids`), not the competency itself; a competency
 * may belong to several bundles (reuse).
 */
export interface KeyCompetency {
  id: string
  resume_id: string
  title: LocalizedString
  description: LocalizedString
  /** Single-line summary shown in a view's SUMMARY mode (in place of the long
   *  description used in FULL mode). Additive/optional. */
  short_description?: LocalizedString
  sort_order: number
  starred: boolean
  disabled: boolean
}

/**
 * A testimonial / recommendation received from a colleague or customer.
 * The recommender's name and company are plain strings (rarely localized);
 * their title/role, the relationship, and the quote itself are localized.
 */
export interface Recommendation {
  id: string
  resume_id: string
  recommender_name: string
  /** The recommender's title / role at the time (localized). */
  recommender_title: LocalizedString
  recommender_company: string | null
  /** How the recommender knows the consultant (localized). */
  relationship: LocalizedString
  /** The testimonial text (localized). */
  text: LocalizedString
  /** Single-line summary shown in SUMMARY mode (in place of the long text). Additive/optional. */
  short_description?: LocalizedString
  /** When the recommendation was given. */
  date: YearMonth | null
  /** Where it came from, e.g. "LinkedIn". */
  source: string | null
  /** Link to the recommender / source profile. */
  contact_url: string | null
  sort_order: number
  starred: boolean
  disabled: boolean
}

export interface Project {
  id: string
  resume_id: string
  work_experience_id: string | null
  customer: LocalizedString
  customer_anonymized: LocalizedString
  use_anonymized: boolean
  /**
   * Industries this project belongs to — a multi-link into the shared Industry
   * registry (shape v4), mirroring `roles`/`skills`. A project can span several
   * sectors (e.g. "Banking" + "Public sector"). Each entry snapshots the
   * registry name at link time (the snapshot-name pattern). Migrated from the
   * pre-v4 single `industry`/`industry_id` pair.
   */
  industries: ProjectIndustry[]
  description: LocalizedString
  long_description: LocalizedString
  /** Single-line summary shown in SUMMARY mode (in place of the long description). Additive/optional. */
  short_description?: LocalizedString
  highlights: LocalizedString[]
  roles: ProjectRole[]
  skills: ProjectSkill[]
  start: YearMonth | null
  end: YearMonth | null
  percent_allocated: number | null
  team_size: number | null
  location_country_code: string | null
  external_url: string | null
  /**
   * The words the case-study link is drawn with in an export ("Read the case
   * study"). Absent or empty → the URL itself. Additive/optional.
   */
  external_url_label?: LocalizedString
  /** Client-side contact persons, for offering the project as a reference in
   *  a bid. Additive/optional — absent reads as none. */
  contacts?: ProjectContact[]
  sort_order: number
  starred: boolean
  disabled: boolean
  /**
   * When the project was last debriefed (the guided post-engagement interview,
   * `lib/ai/debrief.ts`) — stamped on apply, also by "mark as debriefed". Gates
   * the Overview's "recently finished — debrief it?" nudge so a captured
   * project stops nagging. Editor-only, never exported. Additive/optional.
   */
  debriefed_at?: string | null
  internal_notes: string | null
}

export interface WorkExperience {
  id: string
  resume_id: string
  employer: LocalizedString
  /** The company-specific position title (e.g. "Senior Consultant, Platform"). Free text, independent of the role-type links. */
  role_title: LocalizedString
  description: LocalizedString
  long_description: LocalizedString
  /** Single-line summary shown in SUMMARY mode (in place of the long description). Additive/optional. */
  short_description?: LocalizedString
  employment_type: 'permanent' | 'contract' | 'freelance' | 'part_time' | 'internship' | null
  /**
   * @deprecated Superseded by the company_size_* triple (shape v7). Kept so
   * pre-v7 data round-trips; `migrate.ts` seeds `company_size_national` from it.
   */
  company_size: string | null
  /** Descriptive headcount of the local company / office (free text, e.g. "~50"). Additive (shape v7). */
  company_size_local?: string | null
  /** Descriptive headcount of the national / regional division (free text). Additive (shape v7). */
  company_size_national?: string | null
  /** Descriptive headcount of the global group (free text, e.g. "40,000"). Additive (shape v7). */
  company_size_global?: string | null
  company_url: string | null
  /** ISO 3166 country of the employment; absent/null = home (Place of
   *  residence), as on a project. Additive/optional. */
  location_country_code?: string | null
  start: YearMonth | null
  end: YearMonth | null
  /**
   * Optional links to registry Roles indicating the GENERAL role type(s) held
   * (e.g. "Architect", "Team Lead") — independent of the company-specific
   * `role_title`. Used to summarise experience across positions and by the Role
   * registry usage panel; registry merges rewrite these ids. Multiple allowed
   * (shape v7, migrated from the single pre-v7 `role_id`). Not shown in exports.
   */
  role_ids: string[]
  sort_order: number
  starred: boolean
  disabled: boolean
  internal_notes: string | null
}

export interface Education {
  id: string
  resume_id: string
  school: LocalizedString
  degree: LocalizedString
  description: LocalizedString
  /** Single-line summary shown in SUMMARY mode. Additive/optional. */
  short_description?: LocalizedString
  grade: string | null
  exchange: boolean
  /** ISO 3166 country of the school; absent/null = home (Place of residence).
   *  Additive/optional. */
  location_country_code?: string | null
  start: YearMonth | null
  end: YearMonth | null
  sort_order: number
  starred: boolean
  disabled: boolean
}

export interface Course {
  id: string
  resume_id: string
  name: LocalizedString
  program: LocalizedString
  description: LocalizedString
  /** Single-line summary shown in SUMMARY mode. Additive/optional. */
  short_description?: LocalizedString
  /**
   * @deprecated Superseded by the `start`/`end` range (shape v11). Kept so
   * pre-v11 data + importers round-trip; `migrate.ts` seeds `end` from it.
   */
  completed?: YearMonth | null
  /** When the course/training began (shape v11). `null` = unknown/blank. */
  start: YearMonth | null
  /** When it finished (shape v11). `null` = ongoing (like other date ranges). */
  end: YearMonth | null
  /**
   * Editor-only classification (see lib/editor/courseCategories.ts) for grouping and
   * filtering while editing + quick view-selection. NEVER exported. Additive/
   * optional — absent reads as "no category".
   */
  category?: string | null
  skill_ids: string[]
  sort_order: number
  starred: boolean
  disabled: boolean
}

export interface Certification {
  id: string
  resume_id: string
  name: LocalizedString
  organiser: LocalizedString
  description: LocalizedString
  /** Single-line summary shown in SUMMARY mode. Additive/optional. */
  short_description?: LocalizedString
  /**
   * Editor-only classification (see lib/editor/courseCategories.ts), shared with
   * Courses. NEVER exported. Additive/optional.
   */
  category?: string | null
  issued: YearMonth | null
  expires: YearMonth | null
  credential_url: string | null
  skill_ids: string[]
  sort_order: number
  starred: boolean
  disabled: boolean
}

/** Europass / CEFR self-assessment level. */
export type CefrLevel = 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2'
/** Europass / CEFR self-assessment skill categories. */
export type CefrCategory = 'listening' | 'reading' | 'spoken_interaction' | 'spoken_production' | 'writing'

export interface SpokenLanguage {
  id: string
  resume_id: string
  name: LocalizedString
  level: LocalizedString
  /**
   * Europass CEFR self-assessment levels per skill category (Listening, Reading,
   * Spoken interaction, Spoken production, Writing). Additive/optional — a
   * partial map; unset categories are simply not shown.
   */
  cefr?: Partial<Record<CefrCategory, CefrLevel>>
  sort_order: number
  disabled: boolean
}

export interface Position {
  id: string
  resume_id: string
  name: LocalizedString
  organisation: LocalizedString
  description: LocalizedString
  /** Single-line summary shown in SUMMARY mode. Additive/optional. */
  short_description?: LocalizedString
  /** Classification for sorting/filtering (board_member, volunteer, mentor…; see lib/editor/positionTypes.ts). Additive/optional. */
  position_type?: string | null
  start: YearMonth | null
  end: YearMonth | null
  /**
   * Optional links to registry Roles indicating the general role type(s) this
   * engagement represents (e.g. "Board Member", "Advisor") — so an "Other role"
   * feeds the Role registry's computed years-of-experience like employments and
   * projects do. Mirrors {@link WorkExperience.role_ids}. Additive/optional —
   * absent reads as `[]`. Registry merges rewrite these ids. Not shown in exports.
   */
  role_ids?: string[]
  sort_order: number
  starred: boolean
  disabled: boolean
}

export interface Presentation {
  id: string
  resume_id: string
  title: LocalizedString
  event: LocalizedString
  description: LocalizedString
  /** Single-line summary shown in SUMMARY mode. Additive/optional. */
  short_description?: LocalizedString
  url: string | null
  /**
   * @deprecated Superseded by the `start`/`end` range (shape v13). Kept so
   * pre-v13 data + importers round-trip; `migrate.ts` seeds `end` from it.
   */
  date: YearMonth | null
  /** When the talk was first given (shape v13). `null` = unknown/blank. A
   *  presentation held once has only an `end`; one given regularly over a
   *  period carries both. */
  start: YearMonth | null
  /** When it was last given (shape v13). `null` = ongoing (like other ranges). */
  end: YearMonth | null
  /**
   * Editor-only classification (see lib/editor/courseCategories.ts), the same
   * vocabulary Courses and Certifications use. NEVER exported. Additive/
   * optional — absent reads as "no category".
   */
  category?: string | null
  sort_order: number
  starred: boolean
  disabled: boolean
}

export interface HonorAward {
  id: string
  resume_id: string
  name: LocalizedString
  issuer: LocalizedString
  for_work: LocalizedString
  description: LocalizedString
  /** Single-line summary shown in SUMMARY mode. Additive/optional. */
  short_description?: LocalizedString
  date: YearMonth | null
  sort_order: number
  /** Featured, like every other dated section's items. Additive/optional. */
  starred?: boolean
  disabled: boolean
}

export interface Publication {
  id: string
  resume_id: string
  title: LocalizedString
  publisher: LocalizedString
  co_authors: string[]
  abstract: LocalizedString
  /** Single-line summary shown in SUMMARY mode (in place of the abstract). Additive/optional. */
  short_description?: LocalizedString
  url: string | null
  date: YearMonth | null
  publication_type: 'article' | 'research' | 'whitepaper' | 'book' | 'book_chapter' | 'blog_post' | 'report' | 'thesis'
  /**
   * Editor-only classification (see lib/editor/courseCategories.ts), the same
   * vocabulary Courses and Certifications use. Orthogonal to
   * {@link Publication.publication_type}, which says what KIND of artefact this
   * is and IS exported; the category says what subject area it belongs to and
   * is never exported. Additive/optional.
   */
  category?: string | null
  sort_order: number
  starred: boolean
  disabled: boolean
  internal_notes: string | null
}

/**
 * Where the app stands with a referee's permission to be listed. A reference is
 * another person's contact data, so the editor tracks whether they know about
 * and agreed to the listing (GDPR consent). Editor-only — never exported.
 */
export type ReferenceConsentStatus = 'not_asked' | 'asked' | 'confirmed' | 'declined'

export interface Reference {
  id: string
  resume_id: string
  name: string
  title: string | null
  company: string | null
  relationship: LocalizedString
  email: string | null
  phone: string | null
  linkedin_url: string | null
  project_id: string | null
  work_experience_id: string | null
  include_in_exports: boolean
  /**
   * Consent tracking (see {@link ReferenceConsentStatus}). Additive/optional —
   * absent reads as 'not_asked'. Drives the Overview's consent warnings
   * (`lib/insights/freshness.ts`): an export-included reference without confirmed
   * consent is flagged, and a confirmation ages out after a couple of years.
   */
  consent_status?: ReferenceConsentStatus
  /**
   * ISO timestamp of the LAST consent confirmation — stamped by the editor when
   * `consent_status` is set to 'confirmed', kept when it changes away (it is a
   * record of what happened, not the current state). Additive/optional.
   */
  consent_confirmed_at?: string | null
  internal_notes: string | null
}
