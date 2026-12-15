/**
 * Customizing a profile for one Resume View: copy the master into the view,
 * edit the copy, see when the master has moved on since, and carry a good
 * variant back — as a new master, or field by field into the one it came from.
 *
 * Reading a view's profile (what every export prints) lives in
 * `shared/viewProfile.ts`; this module is the editing side. Every function is
 * pure and returns new objects, for `updateItem` / `replaceData` to apply.
 */

import { normalizeViewProfile, profileFieldsOf } from '../../../shared/viewProfile'
import { uuidv4 } from '../core/uuid'
import type {
  KeyQualification, LocalizedString, ProfileFields, ResumeStore, ResumeView, ViewProfile,
} from '../../../shared/types'

export const PROFILE_FIELD_KEYS = ['tag_line', 'summary', 'summary_short', 'competency_ids'] as const
export type ProfileFieldKey = (typeof PROFILE_FIELD_KEYS)[number]

export const PROFILE_FIELD_LABELS: Record<ProfileFieldKey, string> = {
  tag_line: 'Tag line',
  summary: 'Full profile',
  summary_short: 'Short summary',
  competency_ids: 'Competencies',
}

/** The view's own profile copy, narrowed; null when it has none. */
export function viewVariant(view: ResumeView): ViewProfile | null {
  return normalizeViewProfile(view.profile)
}

/** A fresh copy of `master` for a view to make its own. */
export function customizeFrom(master: KeyQualification, now: string = new Date().toISOString()): ViewProfile {
  return { ...profileFieldsOf(master), source_id: master.id, copied_at: now, base: profileFieldsOf(master) }
}

/**
 * Start a view from another view's variant. It keeps that variant's `base`,
 * because the text was written against the master as it stood then — so a
 * master change since still shows up here.
 */
export function copyVariant(from: ViewProfile, now: string = new Date().toISOString()): ViewProfile {
  return {
    ...profileFieldsOf(from),
    source_id: from.source_id,
    copied_at: now,
    base: profileFieldsOf(from.base),
  }
}

function sameText(a: LocalizedString, b: LocalizedString): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const k of keys) if ((a[k] ?? '').trim() !== (b[k] ?? '').trim()) return false
  return true
}

function sameField(a: ProfileFields, b: ProfileFields, key: ProfileFieldKey): boolean {
  if (key === 'competency_ids') {
    return a.competency_ids.length === b.competency_ids.length
      && a.competency_ids.every((id, i) => id === b.competency_ids[i])
  }
  return sameText(a[key], b[key])
}

/** The fields the master has changed since the variant was copied. */
export function masterChanges(master: KeyQualification, variant: ViewProfile): ProfileFieldKey[] {
  const now = profileFieldsOf(master)
  return PROFILE_FIELD_KEYS.filter((k) => !sameField(now, variant.base, k))
}

/** The fields where the variant says something other than the master does now. */
export function customizedFields(master: KeyQualification, variant: ViewProfile): ProfileFieldKey[] {
  const now = profileFieldsOf(master)
  return PROFILE_FIELD_KEYS.filter((k) => !sameField(now, variant, k))
}

/** Take one field from the master as it is now, and record that as the new base for it. */
export function takeFromMaster(variant: ViewProfile, master: KeyQualification, key: ProfileFieldKey): ViewProfile {
  const now = profileFieldsOf(master)
  return { ...variant, [key]: now[key], base: { ...variant.base, [key]: now[key] } }
}

/** Keep the variant's text and stop flagging the master's changes so far. */
export function keepMine(variant: ViewProfile, master: KeyQualification): ViewProfile {
  return { ...variant, base: profileFieldsOf(master) }
}

/** Set one of the variant's text fields, or its bundle. */
export function setVariantField<K extends ProfileFieldKey>(
  variant: ViewProfile, key: K, value: ProfileFields[K],
): ViewProfile {
  return { ...variant, [key]: value }
}

export interface VariantRef {
  view: ResumeView
  variant: ViewProfile
}

/** Every view with its own variant, optionally only those copied from one master. */
export function variantsIn(store: ResumeStore, sourceId?: string): VariantRef[] {
  const out: VariantRef[] = []
  for (const view of store.views ?? []) {
    const variant = viewVariant(view)
    if (variant && (sourceId === undefined || variant.source_id === sourceId)) out.push({ view, variant })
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
 * A new MASTER profile made from a view's variant, for the library. It goes
 * LAST (see `applyProfileDraft`): a view presents the first profile it does
 * not exclude, so one added at the top would change what every view shows.
 */
export function promoteVariant(
  store: ResumeStore, master: KeyQualification, variant: ViewProfile, viewName: string, locale: string,
): { store: ResumeStore; profile: KeyQualification } {
  const profile: KeyQualification = {
    ...master,
    id: uuidv4(),
    label: suffixed(master.label, viewName.trim() || 'Variant', locale),
    tag_line: { ...variant.tag_line },
    summary: { ...variant.summary },
    summary_short: { ...variant.summary_short },
    competency_ids: [...variant.competency_ids],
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
 * Write chosen fields of a variant back into its master. The variant's base
 * for those fields becomes the new master text, so it does not then report
 * its own merge as a change.
 */
export function mergeIntoMaster(
  store: ResumeStore, viewId: string, keys: readonly ProfileFieldKey[],
): ResumeStore {
  const view = store.views.find((v) => v.id === viewId)
  const variant = view ? viewVariant(view) : null
  if (!view || !variant || !keys.length) return store
  const patch: Partial<KeyQualification> = {}
  for (const k of keys) {
    if (k === 'competency_ids') patch.competency_ids = [...variant.competency_ids]
    else patch[k] = { ...variant[k] }
  }
  const base = { ...variant.base }
  for (const k of keys) {
    if (k === 'competency_ids') base.competency_ids = [...variant.competency_ids]
    else base[k] = { ...variant[k] }
  }
  return {
    ...store,
    key_qualifications: store.key_qualifications.map((k) => (k.id === variant.source_id ? { ...k, ...patch } : k)),
    views: store.views.map((v) => (v.id === viewId ? { ...v, profile: { ...variant, base } } : v)),
  }
}
