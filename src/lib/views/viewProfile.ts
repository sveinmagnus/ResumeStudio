/**
 * Editing a view's profile package — title, introduction, description,
 * competencies — PART BY PART: override one part for this view, reset it to
 * follow the profile again, see when the profile has moved on since a part
 * was overridden, and carry a good variant back as a new master or into the
 * one it came from.
 *
 * Reading what a view presents lives in `shared/viewProfile.ts`; this module
 * is the editing side. Every function is pure and returns new objects, for
 * `updateItem` / `replaceData` to apply.
 */

import {
  hasPart, normalizeViewProfile, overriddenKeys, profileFieldsOf, PROFILE_FIELD_KEYS, type ProfileFieldKey,
} from '../../../shared/viewProfile'
import { uuidv4 } from '../core/uuid'
import type {
  KeyQualification, LocalizedString, ProfileFields, ResumeStore, ResumeView, ViewProfile,
} from '../../../shared/types'

export { PROFILE_FIELD_KEYS, overriddenKeys, type ProfileFieldKey }

/** What each part is called, in the order the document reads. */
export const PROFILE_FIELD_LABELS: Record<ProfileFieldKey, string> = {
  tag_line: 'Title',
  summary_short: 'Introduction',
  summary: 'Profile description',
  competency_ids: 'Competencies',
}

/** The view's package, narrowed; null when it overrides nothing. */
export function viewVariant(view: ResumeView): ViewProfile | null {
  return normalizeViewProfile(view.profile)
}

/** The package whose overrides apply to `master` (or the view-only one when there is no master). */
export function activeVariant(view: ResumeView, master: KeyQualification | undefined): ViewProfile | null {
  const v = viewVariant(view)
  if (!v) return null
  return (master ? v.source_id === master.id : v.source_id === null) ? v : null
}

function same(a: LocalizedString | string[], b: LocalizedString | string[]): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i])
  }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const k of keys) if ((a[k] ?? '').trim() !== (b[k] ?? '').trim()) return false
  return true
}

function cloneField<K extends ProfileFieldKey>(v: ProfileFields[K]): ProfileFields[K] {
  return (Array.isArray(v) ? [...v] : { ...v }) as ProfileFields[K]
}

/**
 * Override one part for this view. The profile's text for that part right
 * now becomes its `base`, so a later change to the profile shows up. A view
 * with no package yet starts one against `master` (or a view-only one).
 */
export function overrideField<K extends ProfileFieldKey>(
  variant: ViewProfile | null, master: KeyQualification | undefined, key: K, value: ProfileFields[K],
  now: string = new Date().toISOString(),
): ViewProfile {
  const start: ViewProfile = variant ?? { source_id: master?.id ?? null, copied_at: now, base: {} }
  const base = { ...start.base }
  if (!hasPart(start, key) && master) (base as Record<string, unknown>)[key] = cloneField(profileFieldsOf(master)[key])
  return { ...start, [key]: cloneField(value), base }
}

/** Stop overriding one part: it follows the profile again. Undefined when nothing is left. */
export function resetField(variant: ViewProfile, key: ProfileFieldKey): ViewProfile | undefined {
  const next: ViewProfile = { ...variant, base: { ...variant.base } }
  delete next[key]
  delete next.base[key]
  return overriddenKeys(next).length ? next : undefined
}

/** What a part reads as in this view: the override, else the profile's. */
export function effectiveField<K extends ProfileFieldKey>(
  variant: ViewProfile | null, master: KeyQualification | undefined, key: K,
): ProfileFields[K] {
  if (variant && hasPart(variant, key)) return variant[key] as ProfileFields[K]
  return (master ? profileFieldsOf(master)[key] : (key === 'competency_ids' ? [] : {})) as ProfileFields[K]
}

/** Start a view from another view's package. Its `base` stays: the text was written against the profile as it stood then. */
export function copyVariant(from: ViewProfile, now: string = new Date().toISOString()): ViewProfile {
  const out: ViewProfile = { source_id: from.source_id, copied_at: now, base: {} }
  for (const k of overriddenKeys(from)) (out as unknown as Record<string, unknown>)[k] = cloneField(from[k]!)
  for (const k of PROFILE_FIELD_KEYS) if (from.base[k] !== undefined) (out.base as Record<string, unknown>)[k] = cloneField(from.base[k]!)
  return out
}

/** Overridden parts the profile has changed since they were overridden. */
export function masterChanges(master: KeyQualification, variant: ViewProfile): ProfileFieldKey[] {
  const now = profileFieldsOf(master)
  return overriddenKeys(variant).filter((k) => variant.base[k] !== undefined && !same(now[k], variant.base[k]!))
}

/** Overridden parts that say something other than the profile does now. */
export function customizedFields(master: KeyQualification, variant: ViewProfile): ProfileFieldKey[] {
  const now = profileFieldsOf(master)
  return overriddenKeys(variant).filter((k) => !same(now[k], variant[k]!))
}

/** Keep the view's text and stop flagging the profile's changes so far — for `keys`, or every overridden part. */
export function keepMine(variant: ViewProfile, master: KeyQualification, keys?: readonly ProfileFieldKey[]): ViewProfile {
  const now = profileFieldsOf(master)
  const base = { ...variant.base }
  for (const k of keys ?? overriddenKeys(variant)) {
    if (hasPart(variant, k)) (base as Record<string, unknown>)[k] = cloneField(now[k])
  }
  return { ...variant, base }
}

/**
 * The view switches to presenting `master`: its own parts come along (a title
 * or introduction written for this bid still says what the bid needs), now
 * written against the new profile, whose text becomes their `base`.
 * Undefined when there is nothing to carry.
 */
export function rebaseVariant(variant: ViewProfile | null, master: KeyQualification): ViewProfile | undefined {
  if (!variant) return undefined
  if (variant.source_id === master.id) return variant
  return keepMine({ ...variant, source_id: master.id, base: {} }, master)
}

export interface VariantRef {
  view: ResumeView
  variant: ViewProfile
}

/** Every view with a package written against a master, optionally only `sourceId`'s. */
export function variantsIn(store: ResumeStore, sourceId?: string): VariantRef[] {
  const out: VariantRef[] = []
  for (const view of store.views ?? []) {
    const variant = viewVariant(view)
    if (!variant || variant.source_id === null) continue
    if (sourceId === undefined || variant.source_id === sourceId) out.push({ view, variant })
  }
  return out
}

/** Append " — suffix" to every language a label is written in (or start one from it). */
function suffixed(label: LocalizedString, suffix: string, locale: string): LocalizedString {
  const entries = Object.entries(label).filter(([, v]) => v.trim())
  if (!entries.length) return { [locale]: suffix }
  return Object.fromEntries(entries.map(([k, v]) => [k, `${v} — ${suffix}`]))
}

/**
 * A new MASTER profile made from a view's package, for the library: each part
 * as the view reads it. It goes LAST (see `applyProfileDraft`): a view presents
 * the first profile it does not exclude, so one added at the top would change
 * what every view shows.
 */
export function promoteVariant(
  store: ResumeStore, master: KeyQualification, variant: ViewProfile, viewName: string, locale: string,
): { store: ResumeStore; profile: KeyQualification } {
  const profile: KeyQualification = {
    ...master,
    id: uuidv4(),
    label: suffixed(master.label, viewName.trim() || 'Variant', locale),
    tag_line: { ...effectiveField(variant, master, 'tag_line') },
    summary: { ...effectiveField(variant, master, 'summary') },
    summary_short: { ...effectiveField(variant, master, 'summary_short') },
    competency_ids: [...effectiveField(variant, master, 'competency_ids')],
    key_points: [],
    sort_order: Math.max(-1, ...store.key_qualifications.map((k) => k.sort_order)) + 1,
    starred: false,
    internal_notes: null,
  }
  // Like a profile added by hand, it is excluded from every existing view, so
  // no view starts presenting it unasked.
  const views = store.views.map((v) => ({ ...v, excluded_item_ids: [...v.excluded_item_ids, profile.id] }))
  return { store: { ...store, key_qualifications: [...store.key_qualifications, profile], views }, profile }
}

/**
 * Write chosen overridden parts back into the master. Those parts then follow
 * the master again — the view no longer needs its own copy of the same text.
 */
export function mergeIntoMaster(
  store: ResumeStore, viewId: string, keys: readonly ProfileFieldKey[],
): ResumeStore {
  const view = store.views.find((v) => v.id === viewId)
  const variant = view ? viewVariant(view) : null
  if (!view || !variant || variant.source_id === null || !keys.length) return store
  const take = keys.filter((k) => hasPart(variant, k))
  if (!take.length) return store
  const patch: Partial<KeyQualification> = {}
  let rest: ViewProfile | undefined = variant
  for (const k of take) {
    ;(patch as Record<string, unknown>)[k] = cloneField(variant[k]!)
    rest = rest ? resetField(rest, k) : undefined
  }
  return {
    ...store,
    key_qualifications: store.key_qualifications.map((k) => (k.id === variant.source_id ? { ...k, ...patch } : k)),
    views: store.views.map((v) => (v.id === viewId ? { ...v, profile: rest } : v)),
  }
}
