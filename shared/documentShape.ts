/**
 * The STRUCTURE every stored resume document must have, checked at the two
 * places a malformed one would otherwise do damage:
 *
 *  - the server's write boundary refuses it (`documentShapeIssues`), because a
 *    document missing an array threw inside a migration on the next load, and
 *    the boot path reported that as "could not reach the server" — with History
 *    reachable only from inside the editor the user could not open, nothing
 *    could recover it;
 *  - the migration chain repairs what is already stored (`normaliseCollections`),
 *    so a document that slipped in before the check, or arrived by a path that
 *    is not the PUT, still opens.
 *
 * Structure only: which keys hold arrays and that their items are objects.
 * Field-level content stays the business of the render-boundary defaults.
 */

import type { ResumeStore, SectionKey } from './types'

/**
 * Every top-level collection. `satisfies` makes a section added to
 * `ResumeStore` without an entry here a compile error.
 */
const COLLECTION_FLAGS = {
  skills: true, roles: true, industries: true, key_qualifications: true, key_competencies: true,
  recommendations: true, projects: true, work_experiences: true, educations: true, courses: true,
  certifications: true, spoken_languages: true, positions: true, presentations: true,
  honor_awards: true, publications: true, references: true, views: true, cover_letters: true,
  skill_categories: true,
} as const satisfies Record<SectionKey | 'skill_categories', true>

export const DOCUMENT_COLLECTIONS = Object.keys(COLLECTION_FLAGS) as readonly (SectionKey | 'skill_categories')[]

/**
 * Collections whose items may legitimately be something other than an object:
 * before shape v6 `skill_categories` was a list of plain category names.
 */
const SCALAR_ITEMS_ALLOWED = new Set<string>(['skill_categories'])

/** Optional on the type itself: absent is a valid state, not one to repair. */
const MAY_BE_ABSENT = new Set<string>(['skill_categories'])

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** Most issues reported for one document — enough to act on, bounded for a hostile body. */
const MAX_ISSUES = 20

/**
 * What is structurally wrong with a document, as short field-pathed messages;
 * empty when it may be stored. An ABSENT collection is not an issue — older
 * shapes lack several, and the migration chain seeds them.
 */
export function documentShapeIssues(doc: unknown): string[] {
  if (!isPlainObject(doc)) return ['the document must be a JSON object']
  const issues: string[] = []
  if ('resume' in doc && doc.resume !== null && !isPlainObject(doc.resume)) {
    issues.push('resume must be an object or null')
  }
  for (const key of DOCUMENT_COLLECTIONS) {
    if (!(key in doc) || doc[key] === undefined) continue
    const value = doc[key]
    if (!Array.isArray(value)) {
      issues.push(`${key} must be an array`)
      continue
    }
    if (SCALAR_ITEMS_ALLOWED.has(key)) continue
    const bad = value.findIndex((item) => !isPlainObject(item))
    if (bad >= 0) issues.push(`${key}[${bad}] must be an object`)
    if (issues.length >= MAX_ISSUES) break
  }
  return issues.slice(0, MAX_ISSUES)
}

/**
 * The document with every collection present as an array of objects and
 * `resume` an object or null. Returns the SAME reference when nothing needed
 * repair, so the migration chain's "already current costs nothing" contract
 * holds. An item that is not an object is dropped: no section can render it,
 * and every migration that walks the section would throw on it.
 */
export function normaliseCollections(store: ResumeStore): ResumeStore {
  const doc = store as unknown as Record<string, unknown>
  let out: Record<string, unknown> | null = null
  const edit = () => (out ??= { ...doc })
  if ('resume' in doc && doc.resume != null && !isPlainObject(doc.resume)) edit().resume = null
  for (const key of DOCUMENT_COLLECTIONS) {
    const value = doc[key]
    if (value === undefined && MAY_BE_ABSENT.has(key)) continue
    if (!Array.isArray(value)) {
      edit()[key] = []
      continue
    }
    if (SCALAR_ITEMS_ALLOWED.has(key)) continue
    if (value.some((item) => !isPlainObject(item))) edit()[key] = value.filter(isPlainObject)
  }
  return (out ?? doc) as unknown as ResumeStore
}
