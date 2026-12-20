/**
 * Resume Studio — in-memory data migrations.
 *
 * These run on EVERY path where data enters the running app from outside —
 * server load, the localStorage offline queue, backup files, snapshot
 * restores — via `migrateStore()` below. They are pure functions over
 * `ResumeStore` and must be idempotent — running them twice is a no-op.
 * (Idempotence is load-bearing: data written before versioning existed is
 * unstamped, so the only safe dispatch for it is shape-sniffing.)
 *
 * The chain itself is `MIGRATIONS` below, in application order; what each
 * shape version changed is the numbered list on `CURRENT_SHAPE_VERSION`.
 */

import type {
  ResumeStore, LocalizedString, ProjectRole, ProjectIndustry, KeyCompetency, KeyPoint,
  WorkExperience, Industry, Project, Skill, SkillCategory, ViewStyle, Course, Presentation, YearMonth, ResumeView,
} from './types'
import { uuidv4 } from './uuid'
import { liftLegacyViewFields } from './viewProfile'
import { DOCUMENT_COLLECTIONS, normaliseCollections } from './documentShape'

// ─── Shape versioning ─────────────────────────────────────────────────────────

/**
 * The data-shape version this build reads and writes.
 *
 *  - absent / 1 — everything written before versioning existed.
 *  - 2          — the three structural migrations (role descriptions, key
 *                 points → competencies, employment role links) applied.
 *  - 3          — the Industry registry (A8.1): `industries[]` + every
 *                 project's `industry_id`, with legacy/imported free-text
 *                 `industry` interned into the registry.
 *  - 4          — a project may reference MULTIPLE industries: the single
 *                 `industry`/`industry_id` pair becomes `Project.industries[]`
 *                 (ProjectIndustry links, snapshot names), mirroring
 *                 `roles`/`skills`.
 *  - 5          — `skill_categories[]` seeded from the categories skills already
 *                 use, so a category persists after its last skill leaves (it's
 *                 removed only by an explicit "Delete category").
 *  - 6          — the Skills Showcase (`technology_categories` +
 *                 `Skill.category`) is unified into the skill-category system:
 *                 `skill_categories` becomes localized `SkillCategory`
 *                 ENTITIES (was `string[]`), every skill's free-text
 *                 `category` becomes a `category_id` link, and legacy
 *                 showcase membership is folded in (a skill in a showcase
 *                 group takes THAT group's category + is marked
 *                 highlighted — see `unifyShowcaseCategories`). The Skills
 *                 Showcase view section is now a virtual projection of
 *                 highlighted, categorized skills.
 *  - 7          — `Recommendation.recommender_title` becomes a localized
 *                 `LocalizedString` (was `string | null`) so a recommender's
 *                 title/role renders per export language like every other
 *                 translatable field. A legacy string is wrapped as
 *                 `{ en: title }`; null/absent becomes `{}`.
 *  - 8          — `WorkExperience.role_id` becomes `role_ids[]`, and the
 *                 deprecated free-text `company_size` seeds
 *                 `company_size_national` (`migrateEmploymentShape`). The
 *                 legacy `company_size` is left in place — it round-trips
 *                 harmlessly and nothing reads it.
 *  - 9          — un-pin the heading font on views written before fonts became
 *                 configurable (`unpinLegacyHeadingFont`), so the app-wide
 *                 default in Settings actually reaches them.
 *  - 10         — guarantee the new top-level `cover_letters[]` array exists
 *                 (`ensureCoverLetters`). Nothing to backfill — the feature is
 *                 new — but code iterates the array, so it must be present (the
 *                 same reason `industries` bumped, per the note below).
 *  - 11         — Courses gain a from/to date RANGE (`start`/`end`) in place of
 *                 the single `completed` date (`migrateCourseDates`): `end` is
 *                 seeded from `completed`, `start` starts blank, and an empty
 *                 `end` now means ongoing (like every other date range).
 *  - 12         — Profile "bundles" (`migrateBundleMembership`): a
 *                 competency's editor-only `profile_id` link becomes the owning
 *                 profile's ordered `KeyQualification.competency_ids`. Each
 *                 profile collects the competencies that pointed at it (ordered
 *                 by competency `sort_order`); the legacy `profile_id` is
 *                 stripped and every profile is guaranteed a `competency_ids`
 *                 array. A view now shows exactly the selected profile's bundle
 *                 (see `viewFilter`).
 *  - 13         — Presentations gain a from/to date RANGE (`start`/`end`) in
 *                 place of the single `date` (`migratePresentationDates`),
 *                 mirroring Courses v11: `end` is seeded from `date`, `start`
 *                 starts blank, and an empty `end` means ongoing.
 *  - 14         — `skill_tags` removed from every entity: declared by the
 *                 original scaffold, editable on one section, read by nothing.
 *                 Stripped on load so it doesn't linger in stored resumes.
 *  - 15         — A view's title and introduction join its profile package
 *                 (`liftViewPackages`): `header.title_override` becomes the
 *                 package title and `introduction` its introduction (the
 *                 profile's short summary), overrides held PER PART. See
 *                 `shared/viewProfile.ts → liftLegacyViewFields` for how each
 *                 view keeps exporting what it did.
 *  - 16         — Three write-only fields removed (`stripWriteOnlyFields`):
 *                 `resume_id` on every item, the duration trio on a project's
 *                 skill links, and `include_photo` on views. Declared,
 *                 written, read by nothing — the v14 class.
 *
 * Bump this ONLY for structural changes that need a migration (moving or
 * reshaping data). Additive optional fields are handled by render-boundary
 * defaults (`with*Defaults`) and must NOT bump it — a bump makes every other
 * install consider its data outdated. A new top-level array that code iterates
 * (like `industries`) is NOT a tolerable "optional field" — it must be
 * guaranteed present, hence the bump + migration.
 */
export const CURRENT_SHAPE_VERSION = 16

/**
 * True when `store` was written by a build with a NEWER shape than this one
 * (e.g. the cloud-folder sync carried data from an auto-updated machine to a
 * stale one). The store loads best-effort — unknown fields survive in memory
 * because the store only spreads/shallow-merges — but a save from this build
 * may still lose details a newer shape moved. The editor shows a warning.
 */
export function isNewerShape(store: ResumeStore): boolean {
  return (store.shape_version ?? 1) > CURRENT_SHAPE_VERSION
}

/**
 * Bring external data up to the current shape and stamp it. The single
 * migration choke point: `loadStore` runs it on every load, and any UI that
 * feeds outside data through `replaceData` (snapshot restore) must call it
 * first. In-app computed data (undo snapshots, registry merges) is current by
 * construction and skips it.
 *
 *  - already current → returned as-is (same reference, zero work);
 *  - newer than this build → returned as-is, stamp untouched (never
 *    downgrade — see `isNewerShape`);
 *  - older / unstamped → idempotent migration chain, then stamped.
 *
 * TOTAL, whatever arrives: the structure is repaired first, whatever the
 * stamp (`shared/documentShape.ts`), and a step that still throws on a
 * malformed item is skipped rather than allowed to fail the load — the data
 * that loads is recoverable from inside the editor, and data that does not
 * load is not. `onStepError` lets a caller log the skip.
 */
export function migrateStore(
  store: ResumeStore,
  onStepError?: (step: string, error: unknown) => void,
): ResumeStore {
  const input = typeof store === 'object' && store !== null && !Array.isArray(store)
    ? store : ({} as ResumeStore)
  const repaired = normaliseCollections(input)
  const stored = typeof repaired.shape_version === 'number' ? repaired.shape_version : 1
  if (stored >= CURRENT_SHAPE_VERSION) return repaired
  const migrated = MIGRATIONS.reduce((s, step) => {
    try {
      return step(s)
    } catch (error) {
      onStepError?.(step.name, error)
      return s
    }
  }, repaired)
  return { ...migrated, shape_version: CURRENT_SHAPE_VERSION }
}

/**
 * The migration chain, in application order — oldest first. Each step is an
 * idempotent shape-sniffer that returns the SAME reference when it has nothing
 * to do, so running the whole chain over already-current data is nearly free
 * and re-running it is harmless.
 *
 * Adding a migration is appending one line here (plus a CURRENT_SHAPE_VERSION
 * bump and a note in the header comment above). Order is load-bearing: a step
 * may depend on an earlier one having normalised the shape it reads.
 */
const MIGRATIONS: ReadonlyArray<(store: ResumeStore) => ResumeStore> = [
  foldRoleDescriptions,
  extractKeyPointsToCompetencies,
  migrateEmploymentShape,
  internProjectIndustries,
  internSkillCategories,
  unifyShowcaseCategories,
  localizeRecommenderTitles,
  unpinLegacyHeadingFont,
  ensureCoverLetters,
  migrateCourseDates,
  migrateBundleMembership,
  migratePresentationDates,
  stripSkillTags,
  liftViewPackages,
  stripWriteOnlyFields,
]

/**
 * Shape v10: guarantee `cover_letters[]` exists. Idempotent shape-sniffer like
 * the rest — a store that already has the array is returned untouched (same
 * reference), so re-running the chain is a no-op.
 */
export function ensureCoverLetters(store: ResumeStore): ResumeStore {
  if (Array.isArray(store.cover_letters)) return store
  return { ...store, cover_letters: [] }
}

/**
 * Shape v11: Courses gain a from/to date RANGE. The single `completed` date
 * becomes the range's `end` (its natural meaning — when the course finished),
 * `start` begins blank, and an empty `end` now signals ongoing like every other
 * date range. The deprecated `completed` is left in place (round-trips
 * harmlessly and keeps importers unchanged). Idempotent shape-sniff: a course
 * that already carries `start`/`end` is untouched.
 */
/** A Course as it may exist pre-v11: a single `completed` date, no range yet. */
type PreV11Course = Omit<Course, 'start' | 'end'> & {
  start?: YearMonth | null
  end?: YearMonth | null
  completed?: YearMonth | null
}

export function migrateCourseDates(store: ResumeStore): ResumeStore {
  let changed = false
  const courses = store.courses.map((c): Course => {
    const legacy = c as unknown as PreV11Course
    // Already migrated (both range ends present as keys) → leave as-is.
    if ('start' in legacy && 'end' in legacy) return c
    changed = true
    return { ...legacy, start: legacy.start ?? null, end: legacy.end ?? legacy.completed ?? null }
  })
  if (!changed) return store
  return { ...store, courses }
}

/**
 * Shape v13: Presentations gain a from/to date RANGE, mirroring Courses (v11).
 * The single `date` becomes the range's `end` (when the talk was last given),
 * `start` begins blank, and an empty `end` signals ongoing. The deprecated
 * `date` is left in place (round-trips harmlessly, keeps importers unchanged).
 * Idempotent shape-sniff: a presentation already carrying `start`/`end` is left
 * untouched.
 */
type PreV13Presentation = Omit<Presentation, 'start' | 'end'> & {
  start?: YearMonth | null
  end?: YearMonth | null
  date?: YearMonth | null
}

export function migratePresentationDates(store: ResumeStore): ResumeStore {
  let changed = false
  const presentations = store.presentations.map((p): Presentation => {
    const legacy = p as unknown as PreV13Presentation
    if ('start' in legacy && 'end' in legacy) return p
    changed = true
    return { ...legacy, start: legacy.start ?? null, end: legacy.end ?? legacy.date ?? null }
  })
  if (!changed) return store
  return { ...store, presentations }
}

/**
 * Merge localized `addition` into `base`, joining non-empty values per-locale
 * with a blank line. Existing text comes first. Returns a new object.
 */
export function appendLocalized(
  base: LocalizedString,
  addition: LocalizedString | undefined,
): LocalizedString {
  if (!addition) return { ...base }
  const out: LocalizedString = { ...base }
  for (const [locale, raw] of Object.entries(addition)) {
    const text = (raw ?? '').trim()
    if (!text) continue
    const existing = (out[locale] ?? '').trim()
    out[locale] = existing ? `${existing}\n\n${text}` : text
  }
  return out
}

/**
 * Build a single localized paragraph for a (legacy) project role, combining
 * its long_description and summary, prefixed with the role name for context.
 * Produces a value only for locales that actually have role text.
 */
export function buildRoleParagraph(role: {
  name?: LocalizedString
  long_description?: LocalizedString
  summary?: LocalizedString
}): LocalizedString {
  const name = role.name ?? {}
  const desc = role.long_description ?? {}
  const summ = role.summary ?? {}
  const out: LocalizedString = {}
  const locales = new Set([...Object.keys(desc), ...Object.keys(summ)])
  for (const locale of locales) {
    const body = [desc[locale], summ[locale]]
      .map((s) => (s ?? '').trim())
      .filter(Boolean)
      .join('\n\n')
    if (!body) continue
    const label = (name[locale] ?? '').trim()
    out[locale] = label ? `${label}: ${body}` : body
  }
  return out
}

/** A ProjectRole as it may exist on older persisted data (extra free-text fields). */
type LegacyProjectRole = ProjectRole & {
  long_description?: LocalizedString
  summary?: LocalizedString
}

function roleHasText(role: LegacyProjectRole): boolean {
  const hasIn = (ls?: LocalizedString) => !!ls && Object.values(ls).some((v) => (v ?? '').trim())
  return hasIn(role.long_description) || hasIn(role.summary)
}

/**
 * Fold any legacy per-role description text into the owning project's single
 * `long_description`, then strip the description fields from the roles so they
 * are pure registry links. Idempotent: projects whose roles carry no such
 * fields are returned untouched (and the same object reference is preserved
 * so the migration is cheap on already-current data).
 */
export function foldRoleDescriptions(store: ResumeStore): ResumeStore {
  let storeChanged = false

  const projects = store.projects.map((p) => {
    let longDesc = p.long_description
    let projectChanged = false

    const roles = p.roles.map((role) => {
      const legacy = role as LegacyProjectRole
      const hasLegacyKeys =
        'long_description' in legacy || 'summary' in legacy
      if (!hasLegacyKeys) return role

      if (roleHasText(legacy)) {
        longDesc = appendLocalized(longDesc, buildRoleParagraph(legacy))
      }
      projectChanged = true
      // Rebuild the role without the legacy free-text fields.
      const clean: ProjectRole = {
        id: legacy.id,
        role_id: legacy.role_id,
        name: legacy.name,
        sort_order: legacy.sort_order,
        disabled: legacy.disabled,
      }
      return clean
    })

    if (!projectChanged) return p
    storeChanged = true
    return { ...p, long_description: longDesc, roles }
  })

  if (!storeChanged) return store
  return { ...store, projects }
}

// ─── Move key_points off key_qualifications and into key_competencies ────────
//
// Earlier importer revisions stuffed CVpartner's per-KQ "key_points" array onto
// each KeyQualification as a sub-list under the Profile editor. Those points
// are conceptually the same thing as the standalone "Key Competencies" section
// (short heading + longer description), so the UX now treats them that way: the
// sub-list under Profile is gone, and the data lives in `key_competencies`.
//
// This migration takes any existing per-KQ key_points and appends them to the
// top-level key_competencies array (mapping name → title, long_description →
// description), then clears the per-KQ list. Idempotent: a store whose KQs
// already have empty key_points is returned untouched.

function pointHasText(p: KeyPoint): boolean {
  const any = (ls: LocalizedString | undefined) => !!ls && Object.values(ls).some((v) => (v ?? '').trim())
  return any(p.name) || any(p.long_description)
}

// ─── WorkExperience shape (role links + company size) ────────────────────────
//
// Two idempotent shape-sniffs on employment, folded into one pass:
//  - role links: the pre-v8 single `role_id` (optional registry link) becomes
//    `role_ids: string[]` (multiple general role types, independent of the
//    company-specific `role_title`). `role_id ? [role_id] : []`. Unstamped
//    legacy data (neither field) yields `[]`.
//  - company size: the pre-v8 single free-text `company_size` seeds the new
//    `company_size_national` (National / Regional division) so the value the
//    consultant already entered isn't lost; the local/global fields start blank.
//    The deprecated `company_size` is left in place (round-trips harmlessly).

export function migrateEmploymentShape(store: ResumeStore): ResumeStore {
  let changed = false
  const work_experiences = store.work_experiences.map((w) => {
    const legacy = w as WorkExperience & { role_id?: string | null }
    const needsRoles = !Array.isArray(legacy.role_ids)
    const needsSize = legacy.company_size_national === undefined
      && (legacy.company_size ?? '').trim() !== ''
    if (!needsRoles && !needsSize) return w
    changed = true
    const copy: WorkExperience = { ...legacy }
    if (needsRoles) copy.role_ids = legacy.role_id ? [legacy.role_id] : []
    if (needsSize) copy.company_size_national = legacy.company_size
    return copy
  })
  if (!changed) return store
  return { ...store, work_experiences }
}

// ─── Industry registry + multi-link (A8.1 shape v3, multi shape v4) ───────────
//
// `Project.industry` used to be free LocalizedString text; v3 promoted it to a
// shared registry with a single `industry_id` link; v4 lets a project reference
// MULTIPLE industries via `Project.industries[]` (ProjectIndustry links). This
// single migration folds both steps — interning any legacy free-text name into
// the registry (deduped case-insensitively) and producing the `industries[]`
// array — because they always run together on load. Idempotent: a project that
// already carries `industries[]` is left alone (bar stripping stray legacy
// fields), and a store already at v4 is a no-op.

/** A representative lowercased key for a localized name (first non-empty value). */
function localizedKey(ls: LocalizedString | undefined): string {
  if (!ls) return ''
  for (const v of Object.values(ls)) {
    const t = (v ?? '').trim()
    if (t) return t.toLowerCase()
  }
  return ''
}

/** A project as it may exist pre-v4: single industry link + denormalized name. */
type PreV4Project = { industries?: ProjectIndustry[]; industry?: LocalizedString; industry_id?: string | null }

export function internProjectIndustries(store: ResumeStore): ResumeStore {
  const existing: Industry[] = Array.isArray(store.industries) ? [...store.industries] : []
  // Normalized name → industry id.
  const byKey = new Map<string, string>()
  for (const ind of existing) {
    const k = localizedKey(ind.name)
    if (k && !byKey.has(k)) byKey.set(k, ind.id)
  }
  // A missing array is itself a change worth writing back.
  let changed = !Array.isArray(store.industries)

  const stripLegacy = (raw: Project, industries: ProjectIndustry[]): Project => {
    const clean = { ...raw } as Record<string, unknown>
    delete clean.industry
    delete clean.industry_id
    clean.industries = industries
    return clean as unknown as Project
  }

  const projects = store.projects.map((raw): Project => {
    const p = raw as unknown as PreV4Project
    const hasArray = Array.isArray(p.industries)
    const hasLegacyKeys = 'industry' in p || 'industry_id' in p
    // Clean v4 project (array present, no stray legacy fields) → nothing to do.
    if (hasArray && !hasLegacyKeys) return raw

    changed = true
    const industries: ProjectIndustry[] = hasArray ? [...(p.industries as ProjectIndustry[])] : []
    if (p.industry_id) {
      // v3 link → snapshot from the registry (fall back to the denormalized name).
      if (!industries.some((pi) => pi.industry_id === p.industry_id)) {
        const reg = existing.find((i) => i.id === p.industry_id)
        industries.push({
          id: uuidv4(), industry_id: p.industry_id,
          name: reg ? { ...reg.name } : { ...(p.industry ?? {}) }, sort_order: industries.length,
        })
      }
    } else {
      // Pre-v3 / imported free text → intern into the registry, deduped by name.
      const key = localizedKey(p.industry)
      if (key) {
        let id = byKey.get(key)
        if (!id) {
          id = uuidv4()
          byKey.set(key, id)
          existing.push({ id, name: { ...(p.industry ?? {}) }, sort_order: existing.length, disabled: false })
        }
        if (!industries.some((pi) => pi.industry_id === id)) {
          industries.push({ id: uuidv4(), industry_id: id, name: { ...(p.industry ?? {}) }, sort_order: industries.length })
        }
      }
    }
    return stripLegacy(raw, industries)
  })

  if (!changed) return store
  return { ...store, industries: existing, projects }
}

// ─── Persist skill categories (shape v5) ─────────────────────────────────────
//
// Categories used to exist only as `Skill.category` values, so an emptied
// category vanished. `skill_categories[]` makes them first-class: seed it from
// the categories skills already use (union with any existing list) so old data
// keeps every category it had, persisting after the last skill leaves until an
// explicit delete. Idempotent — once the list covers the used categories, the
// same store reference is returned.

export function internSkillCategories(store: ResumeStore): ResumeStore {
  // The current type says `skill_categories` is entities, but at THIS point in
  // the chain (pre-v5 data) it's really absent or a plain string[] — read
  // defensively and skip anything already object-shaped (v6+ entities passed
  // straight through unifyShowcaseCategories's idempotence guard below).
  const existingRaw: unknown[] = Array.isArray(store.skill_categories) ? store.skill_categories : []
  const set = new Set<string>()
  for (const c of existingRaw) { if (typeof c === 'string') { const t = c.trim(); if (t) set.add(t) } }
  const before = set.size
  for (const s of store.skills) {
    const c = ((s as unknown as { category?: string }).category ?? '').trim()
    if (c) set.add(c)
  }
  // No change and the field already exists → keep the same reference.
  if (Array.isArray(store.skill_categories) && set.size === before) return store
  return {
    ...store,
    skill_categories: [...set].sort((a, b) => a.localeCompare(b)) as unknown as SkillCategory[],
  }
}

// ─── Unify the Skills Showcase into skill categories (shape v6) ──────────────
//
// Pre-v6 data has TWO parallel skill groupings: `Skill.category` (a free
// string, made durable by v5's `skill_categories: string[]`) and a separate
// `technology_categories[]` structure (`TechnologyCategory` + `CategorySkill`)
// — the old "Skills Showcase" editor's own curated membership, where a skill
// could sit in several groups. v6 unifies them into ONE concept:
//
//   1. `skill_categories` becomes localized `SkillCategory` ENTITIES — a v5
//      `string[]` is upgraded in place (wrapped as `{ en: name }`); a legacy
//      showcase group is found-or-created by name, adopting its (richer,
//      localized) name.
//   2. Every skill's `category` string becomes a `category_id` link to the
//      matching entity.
//   3. Legacy showcase membership WINS over a differing registry string
//      (export fidelity: the rendered showcase must look the same after this
//      migration runs) and marks the skill `is_highlighted` — the Showcase
//      view section now renders exactly the highlighted+categorized set, so
//      this preserves "which skills used to show in the Showcase". A skill in
//      several legacy groups takes the FIRST one (deterministic: showcase
//      array order). A DISABLED legacy category was invisible in every export
//      before, so it's skipped entirely (no entity, no highlighting).
//   4. Every view's `excluded_item_ids` is rewritten from old
//      TechnologyCategory ids to the new SkillCategory ids so per-view
//      excluded showcase groups stay excluded.
//   5. The legacy `technology_categories` key is dropped from the store.
//
// Idempotent: data that's already all-entities, with no legacy
// `technology_categories` and no skill carrying a `category` string, is
// returned untouched (same reference).

interface LegacyCategorySkill {
  id: string
  skill_id: string
  name?: LocalizedString
}

interface LegacyTechnologyCategory {
  id: string
  resume_id?: string
  name: LocalizedString
  skills?: LegacyCategorySkill[]
  sort_order?: number
  disabled?: boolean
}

/** A Skill as it may exist pre-v6: free-text category, no category_id yet. */
type PreV6Skill = Skill & { category?: string | null; default_category?: unknown }
/** A store as it may exist pre-v6: still carries the legacy showcase array
 *  (not a `ResumeStore` field anymore, hence the loose local type). */
type PreV6Store = ResumeStore & { technology_categories?: LegacyTechnologyCategory[] }

export function unifyShowcaseCategories(store: ResumeStore): ResumeStore {
  const raw = store as PreV6Store
  const legacyTechCats = Array.isArray(raw.technology_categories) ? raw.technology_categories : null
  const rawCats: unknown[] = Array.isArray(store.skill_categories) ? store.skill_categories : []
  const alreadyEntities = rawCats.length === 0 || typeof rawCats[0] === 'object'
  const anySkillHasCategoryString = store.skills.some(
    (s) => typeof (s as PreV6Skill).category === 'string' && !!(s as PreV6Skill).category,
  )
  if (alreadyEntities && !legacyTechCats && !anySkillHasCategoryString) return store

  const entities: SkillCategory[] = []
  // Normalized name → entity id.
  const byNameKey = new Map<string, string>()

  /** Find-or-create an entity by its localized name's representative key. */
  const ensureEntity = (name: LocalizedString): string => {
    const key = localizedKey(name)
    if (key) {
      const existing = byNameKey.get(key)
      if (existing) return existing
    }
    const id = uuidv4()
    if (key) byNameKey.set(key, id)
    entities.push({ id, name: { ...name }, sort_order: entities.length })
    return id
  }

  // 1. Legacy showcase groups FIRST — preserves the curated showcase order.
  // Disabled groups were invisible in every export before; skip entirely.
  const oldCatIdToNewId = new Map<string, string>()
  const skillToCategoryFromShowcase = new Map<string, string>()
  const sortedTechCats = [...(legacyTechCats ?? [])].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
  for (const tc of sortedTechCats) {
    if (tc.disabled) continue
    const newId = ensureEntity(tc.name)
    oldCatIdToNewId.set(tc.id, newId)
    for (const cs of tc.skills ?? []) {
      if (!skillToCategoryFromShowcase.has(cs.skill_id)) skillToCategoryFromShowcase.set(cs.skill_id, newId)
    }
  }

  // 2. Any category from skill_categories not already created by a showcase
  // group, appended after (a v5 string[] is already alphabetical).
  for (const c of rawCats) {
    if (typeof c === 'string') {
      const t = c.trim()
      if (t) ensureEntity({ en: t })
    } else if (c && typeof c === 'object' && 'id' in (c as Record<string, unknown>)) {
      const entity = c as SkillCategory
      const key = localizedKey(entity.name)
    // Deduplicate against a showcase group carrying the same name.
    if (key && byNameKey.has(key)) continue
      if (key) byNameKey.set(key, entity.id)
      entities.push({ ...entity })
    }
  }

  // 3. Rewrite skills: showcase membership wins; else the registry string
  // becomes a category_id; strip the legacy string fields either way.
  const skills = store.skills.map((raw): Skill => {
    const s = raw as PreV6Skill
    const fromShowcase = skillToCategoryFromShowcase.get(s.id)
    let category_id = s.category_id ?? null
    if (fromShowcase) {
      category_id = fromShowcase
    } else if (typeof s.category === 'string' && s.category.trim()) {
      category_id = ensureEntity({ en: s.category.trim() })
    }
    const is_highlighted = s.is_highlighted || skillToCategoryFromShowcase.has(s.id)
    const clean = { ...s } as Record<string, unknown>
    delete clean.category
    delete clean.default_category
    clean.category_id = category_id
    clean.is_highlighted = is_highlighted
    return clean as unknown as Skill
  })

  // 4. Rewrite every view's excluded_item_ids: old TechnologyCategory id →
  // the matching new SkillCategory id. Unmatched ids pass through untouched.
  const views = store.views.map((v) => ({
    ...v,
    excluded_item_ids: v.excluded_item_ids.map((id) => oldCatIdToNewId.get(id) ?? id),
  }))

  // 5. Drop the legacy technology_categories key from the store.
  const next = { ...store, skills, views, skill_categories: entities } as Record<string, unknown>
  delete next.technology_categories
  return next as unknown as ResumeStore
}

// ─── Localize recommender titles (shape v7) ──────────────────────────────────
//
// `Recommendation.recommender_title` used to be `string | null`; it's now a
// `LocalizedString` so a title renders in each export language like every other
// translatable field. This migration wraps any legacy string as `{ en: title }`
// (the resolve() fallback chain then surfaces it in any locale) and turns
// null/absent into `{}`. Idempotent: a recommendation whose title is already an
// object is left untouched (same store reference when nothing changed).

export function localizeRecommenderTitles(store: ResumeStore): ResumeStore {
  let changed = false
  const recommendations = store.recommendations.map((r) => {
    const raw = (r as { recommender_title?: unknown }).recommender_title
  // Already a LocalizedString — nothing to promote.
  if (raw && typeof raw === 'object') return r
    changed = true
    const title = typeof raw === 'string' ? raw.trim() : ''
    return { ...r, recommender_title: title ? { en: title } : {} }
  })
  if (!changed) return store
  return { ...store, recommendations }
}

// ─── Un-pin the legacy heading font (shape v9) ───────────────────────────────
//
// Fonts used to be a per-view choice between three brand faces, and
// `DEFAULT_VIEW_STYLE.heading_font` was the literal `'condensed'` — so EVERY
// view created back then persisted that concrete id, whether or not the user
// ever opened the font picker. Fonts are now an app-wide default (Settings)
// that a view inherits via `'inherit'`, which means those baked-in ids pin an
// old view to Open Sans Condensed forever: changing the global default has no
// visible effect on it. (`body_font` didn't exist pre-v9, so it's simply absent
// and already inherits — headings were the only pinned half.)
//
// The sniff for "the default nobody chose" is exact: a style that carries
// `heading_font` but NO `body_font` predates configurable fonts, and only the
// value that equals the OLD default (`'condensed'`) is rewritten to
// `'inherit'`. A pre-v9 view whose heading was deliberately set to 'serif' or
// 'sans' keeps that choice. Rendering is unchanged either way — 'inherit'
// resolves to the brand condensed default — until the user picks a different
// global font, which is exactly the point.
//
// Idempotent: after the rewrite `heading_font` is 'inherit', so the guard no
// longer matches; a post-v9 style always has `body_font` and is skipped.

const LEGACY_DEFAULT_HEADING_FONT = 'condensed'

export function unpinLegacyHeadingFont(store: ResumeStore): ResumeStore {
  let changed = false
  const views = store.views.map((v) => {
    const style = v.style as Partial<ViewStyle> | undefined
    if (!style) return v
    const preFontFeature = 'heading_font' in style && !('body_font' in style)
    if (!preFontFeature || style.heading_font !== LEGACY_DEFAULT_HEADING_FONT) return v
    changed = true
    return { ...v, style: { ...style, heading_font: 'inherit' } as ViewStyle }
  })
  if (!changed) return store
  return { ...store, views }
}

export function extractKeyPointsToCompetencies(store: ResumeStore): ResumeStore {
  const hasAny = store.key_qualifications.some((kq) => (kq.key_points?.length ?? 0) > 0)
  if (!hasAny) return store

  const competencies: KeyCompetency[] = [...store.key_competencies]
  let nextOrder = competencies.length
    ? Math.max(...competencies.map((c) => c.sort_order)) + 1
    : 0

  const key_qualifications = store.key_qualifications.map((kq) => {
    if (!kq.key_points || kq.key_points.length === 0) return kq
    for (const kp of kq.key_points) {
      if (!pointHasText(kp)) continue
      competencies.push({
        id: uuidv4(),
        title: kp.name,
        description: kp.long_description,
        sort_order: nextOrder++,
        starred: false,
        disabled: kp.disabled ?? false,
      })
    }
    return { ...kq, key_points: [] }
  })

  return { ...store, key_qualifications, key_competencies: competencies }
}

// ─── Profile bundles (shape v12) ─────────────────────────────────────────────
//
// A competency used to carry an editor-only `profile_id` linking it to a
// Profile purely for grouping (never exported). v12 turns that into a real
// relationship the exporter honours: each Profile owns an ORDERED
// `competency_ids` bundle, and a view shows exactly the selected profile's
// bundle (see `viewFilter.applyView`). This migration collects, per profile,
// the competencies that pointed at it (ordered by the competency's
// `sort_order`), unions them onto any `competency_ids` already present, strips
// the legacy `profile_id`, and guarantees every profile has the array.
//
// A competency whose `profile_id` names no existing profile is simply left
// unbundled (its id is dropped) — matching the old behaviour where a stale link
// fell into the facet's "No type" group. Idempotent: once every profile has a
// `competency_ids` array and no competency carries a `profile_id`, the same
// store reference is returned.

/** A KeyCompetency as it may exist pre-v12: still carries the grouping link. */
type PreV12Competency = KeyCompetency & { profile_id?: string | null }

export function migrateBundleMembership(store: ResumeStore): ResumeStore {
  const anyProfileId = store.key_competencies.some(
    (c) => (c as PreV12Competency).profile_id != null,
  )
  const allHaveBundles = store.key_qualifications.every((kq) => Array.isArray(kq.competency_ids))
  if (!anyProfileId && allHaveBundles) return store

  // Competency ids grouped by the profile they pointed at, in `sort_order`.
  const byProfile = new Map<string, string[]>()
  const ordered = [...store.key_competencies].sort((a, b) => a.sort_order - b.sort_order)
  for (const c of ordered) {
    const pid = (c as PreV12Competency).profile_id
    if (!pid) continue
    const bucket = byProfile.get(pid)
    if (bucket) bucket.push(c.id)
    else byProfile.set(pid, [c.id])
  }

  const key_qualifications = store.key_qualifications.map((kq) => {
    const existing = Array.isArray(kq.competency_ids) ? kq.competency_ids : []
    const linked = byProfile.get(kq.id) ?? []
    // Union: keep the existing order, append newly-linked ids not already present.
    const seen = new Set(existing)
    const competency_ids = [...existing]
    for (const id of linked) if (!seen.has(id)) { seen.add(id); competency_ids.push(id) }
    return { ...kq, competency_ids }
  })

  // Strip the legacy `profile_id` off every competency.
  const key_competencies = store.key_competencies.map((c) => {
    if (!('profile_id' in (c as PreV12Competency))) return c
    const clean = { ...c } as Record<string, unknown>
    delete clean.profile_id
    return clean as unknown as KeyCompetency
  })

  return { ...store, key_qualifications, key_competencies }
}

/**
 * Shape v14: drop `skill_tags` from every entity that carried it.
 *
 * It was declared across ten entity types by the original scaffold, editable on
 * exactly one (projects), and read by NOTHING — not the exporters, not view
 * filtering, not search, not tailoring, not the skill matrix, not any AI pass.
 * Write-only data behind a label ("for targeting") that promised a feature the
 * code never had. The registry-linked `Skill` entities do that job properly.
 *
 * Removing the field from the types would leave the key sitting in every stored
 * resume forever, so this strips it on load. Idempotent shape-sniffer like the
 * rest: a store with no `skill_tags` anywhere is returned by reference.
 */
const SKILL_TAG_SECTIONS = [
  'projects', 'work_experiences', 'educations', 'courses', 'certifications',
  'positions', 'presentations', 'publications', 'honor_awards', 'key_qualifications',
] as const

function stripSkillTags(store: ResumeStore): ResumeStore {
  const raw = store as unknown as Record<string, unknown>
  let touched = false
  const patch: Record<string, unknown> = {}

  for (const section of SKILL_TAG_SECTIONS) {
    const list = raw[section]
    if (!Array.isArray(list)) continue
    if (!list.some((it) => it && typeof it === 'object' && 'skill_tags' in it)) continue
    touched = true
    patch[section] = list.map((it) => {
      if (!it || typeof it !== 'object' || !('skill_tags' in it)) return it
      const clean = { ...(it as Record<string, unknown>) }
      delete clean.skill_tags
      return clean
    })
  }

  return touched ? { ...store, ...patch } as ResumeStore : store
}

/**
 * Shape v15: every view's old title override and introduction move into its
 * profile package (`shared/viewProfile.ts`, where the server's view-scoped
 * reads use the same lift). Idempotent: a store whose views hold neither field
 * is returned by reference.
 */
function liftViewPackages(store: ResumeStore): ResumeStore {
  const views = store.views ?? []
  let touched = false
  const next = views.map((v) => {
    const lifted = liftLegacyViewFields(v as unknown as Record<string, unknown>, store)
    if (lifted !== (v as unknown)) touched = true
    return lifted as unknown as ResumeView
  })
  return touched ? { ...store, views: next } : store
}

/**
 * Shape v16: three fields every writer filled and no reader ever read, the
 * same class as `skill_tags` (v14), dropped from stored documents:
 *
 *  - `resume_id` on every item and registry entry — the document IS one
 *    resume, so the id was a copy of `resume.id` that importers, editors and
 *    agents stamped and nothing consulted;
 *  - `duration_in_years`, `offset_in_years` and `total_duration_in_years` on a
 *    project's skill links — computed once by the CVpartner importer, zero
 *    everywhere else, never shown (a skill's experience is computed from the
 *    projects' dates, `lib/core/experience.ts`). The REGISTRY skill's
 *    `total_duration_in_years` is a different, live field and stays;
 *  - `include_photo` on views — the photo follows the view's header settings.
 *
 * Idempotent: a document holding none of them is returned by reference.
 */
const ITEM_SECTIONS = DOCUMENT_COLLECTIONS.filter((k) => k !== 'skill_categories' && k !== 'views')
const LINK_DURATIONS = ['duration_in_years', 'offset_in_years', 'total_duration_in_years'] as const

function without<T extends object>(item: T, keys: readonly string[]): T {
  if (!keys.some((k) => k in item)) return item
  const copy = { ...item } as Record<string, unknown>
  for (const k of keys) delete copy[k]
  return copy as T
}

export function stripWriteOnlyFields(store: ResumeStore): ResumeStore {
  const raw = store as unknown as Record<string, unknown>
  const patch: Record<string, unknown> = {}
  const strip = (key: string, map: (item: Record<string, unknown>) => Record<string, unknown>) => {
    const list = raw[key]
    if (!Array.isArray(list)) return
    let changed = false
    const next = list.map((item: unknown) => {
      if (!item || typeof item !== 'object') return item
      const out = map(item as Record<string, unknown>)
      if (out !== item) changed = true
      return out
    })
    if (changed) patch[key] = next
  }
  for (const key of ITEM_SECTIONS) {
    strip(key, (item) => {
      const own = without(item, ['resume_id'])
      if (key !== 'projects' || !Array.isArray(own.skills)) return own
      const links = own.skills as Record<string, unknown>[]
      const clean = links.map((l) => (l && typeof l === 'object' ? without(l, LINK_DURATIONS) : l))
      return clean.some((l, i) => l !== links[i]) ? { ...own, skills: clean } : own
    })
  }
  strip('skill_categories', (item) => without(item, ['resume_id']))
  strip('views', (item) => without(item, ['resume_id', 'include_photo']))
  return Object.keys(patch).length ? ({ ...store, ...patch } as ResumeStore) : store
}
