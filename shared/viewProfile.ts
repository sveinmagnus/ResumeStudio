/**
 * The profile a Resume View presents — title, introduction, description and
 * competencies, as ONE package — read the same way by every renderer in the
 * browser and by the server's view-scoped agent reads: one definition, so what
 * a view exports and what an agent bound to it sees cannot drift apart.
 *
 * A view overrides the package PART BY PART (`ResumeView.profile`): a part it
 * holds is its own, a part it does not hold follows the master profile it
 * presents. Overrides apply only to the master they were written against; if
 * the view now presents a different master they are inert rather than pasted
 * over an unrelated profile. A package with no master (`source_id: null`) is a
 * CV with no profile at all, and applies while the view presents none.
 */

import type { LocalizedString, ProfileFields, ViewProfile } from './types'
import { plainToRich } from './plainText'

export const PROFILE_FIELD_KEYS = ['tag_line', 'summary', 'summary_short', 'competency_ids'] as const
export type ProfileFieldKey = (typeof PROFILE_FIELD_KEYS)[number]

const TEXT_KEYS = ['tag_line', 'summary', 'summary_short'] as const

type Rec = Record<string, unknown>

/** An OWN property (ES2020 has no Object.hasOwn; the browser build targets it). */
export function hasPart(o: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(o, key)
}

function isRec(v: unknown): v is Rec {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** Own string values only: a stored record is untrusted import surface. */
function localized(v: unknown): LocalizedString {
  const out: LocalizedString = {}
  if (!isRec(v)) return out
  for (const [k, x] of Object.entries(v)) if (k !== '__proto__' && typeof x === 'string') out[k] = x
  return out
}

function ids(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
}

/** Only the parts `v` actually holds — absence is meaningful (follow the master). */
function presentFields(v: Rec): Partial<ProfileFields> {
  const out: Partial<ProfileFields> = {}
  for (const k of TEXT_KEYS) if (hasPart(v, k) && isRec(v[k])) out[k] = localized(v[k])
  if (hasPart(v, 'competency_ids') && Array.isArray(v.competency_ids)) out.competency_ids = ids(v.competency_ids)
  return out
}

/** Every part of a profile, copied (never shared by reference); a missing part reads empty. */
export function profileFieldsOf(master: { tag_line?: unknown; summary?: unknown; summary_short?: unknown; competency_ids?: unknown }): ProfileFields {
  const m = master as Rec
  return {
    tag_line: localized(m.tag_line),
    summary: localized(m.summary),
    summary_short: localized(m.summary_short),
    competency_ids: ids(m.competency_ids),
  }
}

/** A stored view profile, narrowed; null when there is none or it holds nothing. */
export function normalizeViewProfile(raw: unknown): ViewProfile | null {
  if (!isRec(raw)) return null
  const source = typeof raw.source_id === 'string' && raw.source_id ? raw.source_id : null
  const fields = presentFields(raw)
  if (!Object.keys(fields).length) return null
  return {
    ...fields,
    source_id: source,
    copied_at: typeof raw.copied_at === 'string' ? raw.copied_at : '',
    base: isRec(raw.base) ? presentFields(raw.base) : {},
  }
}

/** The parts a package overrides, in package order. */
export function overriddenKeys(p: ViewProfile): ProfileFieldKey[] {
  return PROFILE_FIELD_KEYS.filter((k) => hasPart(p, k))
}

/**
 * The profile a view presents: `master`, with the view's overrides laid over
 * it when they were written against this master. Everything else on the
 * master — its id, label, flags — is kept, so exclusions and the single-select
 * rule still recognise it.
 */
export function withViewProfile<T extends { id?: unknown }>(master: T, rawProfile: unknown): T {
  const variant = normalizeViewProfile(rawProfile)
  if (!variant || variant.source_id !== master.id) return master
  const out: Rec = { ...master }
  for (const k of TEXT_KEYS) if (variant[k]) out[k] = { ...variant[k] }
  if (variant.competency_ids) out.competency_ids = [...variant.competency_ids]
  return out as T
}

/**
 * The MASTER profile a view presents: the first in the profiles' own order
 * (`sort_order`, array position breaking ties) that is neither disabled nor
 * excluded from it. This is THE answer to "which profile does this view
 * present" — the view editor's radio, every export and the server's agent
 * reads all ask it. Array position alone was wrong: a new profile is appended
 * to the array but sorted to the top, so the radio showed one profile while
 * the export printed another. The star filter never applies: a view presents
 * exactly one profile whether or not it is starred. Typed loosely, because
 * the server reads raw stored data.
 */
export function selectedMasterOf<T extends { id?: unknown; disabled?: unknown; sort_order?: unknown }>(
  profiles: readonly T[] | undefined, excludedIds: readonly unknown[] | undefined,
): T | undefined {
  const excluded = new Set((excludedIds ?? []).map(String))
  const order = (k: T) => (typeof k.sort_order === 'number' && Number.isFinite(k.sort_order) ? k.sort_order : 0)
  let best: T | undefined
  for (const k of profiles ?? []) {
    if (k.disabled === true || excluded.has(String(k.id))) continue
    if (!best || order(k) < order(best)) best = k
  }
  return best
}

/**
 * The package a view presents, every part resolved: the master's parts with
 * the view's overrides on top, or — when the view presents no master — the
 * view-only package. Empty parts when there is neither.
 */
export function resolveViewPackage(
  data: { key_qualifications?: unknown },
  view: { excluded_item_ids?: unknown; profile?: unknown },
): ProfileFields & { hasMaster: boolean } {
  const profiles = Array.isArray(data.key_qualifications) ? (data.key_qualifications as Rec[]).filter(isRec) : []
  const excluded = Array.isArray(view.excluded_item_ids) ? (view.excluded_item_ids as unknown[]) : []
  const master = selectedMasterOf(profiles, excluded)
  if (master) return { ...profileFieldsOf(withViewProfile(master, view.profile)), hasMaster: true }
  const variant = normalizeViewProfile(view.profile)
  const own = variant && variant.source_id === null ? variant : null
  return {
    tag_line: { ...(own?.tag_line ?? {}) },
    summary: { ...(own?.summary ?? {}) },
    summary_short: { ...(own?.summary_short ?? {}) },
    competency_ids: [...(own?.competency_ids ?? [])],
    hasMaster: false,
  }
}

/**
 * The one rule for overriding a part: `value` becomes the package's own, and
 * when the part was not overridden yet the master's text for it becomes its
 * `base`, so a later change to the profile shows up. Both values are copied.
 */
export function withOverride<K extends ProfileFieldKey>(
  start: ViewProfile, master: { tag_line?: unknown; summary?: unknown; summary_short?: unknown; competency_ids?: unknown } | null | undefined,
  key: K, value: ProfileFields[K],
): ViewProfile {
  const base: Rec = { ...start.base }
  if (!hasPart(start, key) && master) base[key] = profileFieldsOf(master)[key]
  const copy = (Array.isArray(value) ? [...value] : { ...value }) as ProfileFields[K]
  return { ...start, [key]: copy, base: base as Partial<ProfileFields> }
}

/**
 * Override one part of a view's package, against the master the view presents
 * (or as a view-only package when it presents none). For callers that read raw
 * data (the MCP ops); the editor's typed entry is `lib/views/viewProfile.ts →
 * overrideField`. Both apply `withOverride`.
 */
export function overridePart<K extends ProfileFieldKey>(
  data: { key_qualifications?: unknown },
  view: { excluded_item_ids?: unknown; profile?: unknown },
  key: K, value: ProfileFields[K], now: string,
): ViewProfile {
  const profiles = Array.isArray(data.key_qualifications) ? (data.key_qualifications as Rec[]).filter(isRec) : []
  const master = selectedMasterOf(profiles, Array.isArray(view.excluded_item_ids) ? view.excluded_item_ids as unknown[] : [])
  const source = master ? String(master.id) : null
  const existing = normalizeViewProfile(view.profile)
  const start: ViewProfile = existing && existing.source_id === source ? existing : { source_id: source, copied_at: now, base: {} }
  return withOverride(start, master, key, value)
}

// ─── Shape v15: the old per-view title and introduction join the package ─────


function hasWords(s: string | undefined): boolean {
  return !!s && s.replace(/<[^>]*>/g, '').replace(/&nbsp;|&#160;/gi, ' ').trim() !== ''
}

function anyWords(ls: LocalizedString): boolean {
  return Object.values(ls).some(hasWords)
}

/** Two values of a part say the same: equal id lists, or the same text per locale ignoring outer whitespace. */
export function sameParts(a: LocalizedString | string[], b: LocalizedString | string[]): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i])
  }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const k of keys) if ((a[k] ?? '').trim() !== (b[k] ?? '').trim()) return false
  return true
}

/**
 * Lift one view's pre-v15 fields into its package, exporting what it did
 * before as nearly as the new model can say it:
 *
 *  - `header.title_override` becomes the package title, and wins over a title
 *    the package already had (the override was what the header printed).
 *  - The old introduction opened the document; the profile's short summary
 *    showed only when the profile section was in Summary mode. Both now ARE
 *    the package introduction. A view that showed both gets them joined, in
 *    reading order; a view that showed the short summary nowhere gets an
 *    explicit empty introduction, so a short summary it never printed does
 *    not start appearing.
 *  - Summary mode now prints the description (without key points). A view
 *    that printed only the short summary there has it as its introduction, so
 *    the section is switched off rather than printing a description it never
 *    showed — unless the section showed its tag line too.
 *  - An override that still says exactly what the master says, and what it
 *    said when copied, is dropped: the part follows the master again, which is
 *    what a copy that was never edited meant.
 *
 * Returns the same reference when there is nothing to lift.
 */
export function liftLegacyViewFields<V extends Rec>(view: V, data: { key_qualifications?: unknown }): V {
  const header = isRec(view.header) ? view.header : null
  const hasTitle = !!header && hasPart(header, 'title_override')
  const hasIntro = hasPart(view, 'introduction')
  const variantNow = normalizeViewProfile(view.profile)
  if (!hasTitle && !hasIntro) return view

  const profiles = Array.isArray(data.key_qualifications) ? (data.key_qualifications as Rec[]).filter(isRec) : []
  const master = selectedMasterOf(profiles, Array.isArray(view.excluded_item_ids) ? view.excluded_item_ids as unknown[] : [])
  const masterFields = master ? profileFieldsOf(master) : null
  const matches = !!variantNow && !!master && variantNow.source_id === master.id

  // Start from the overrides that still apply; an inert copy (another
  // master's) is left exactly as it was.
  const pkg: ViewProfile = matches
    ? { ...variantNow!, base: { ...variantNow!.base } }
    : { source_id: master ? String(master.id) : null, copied_at: new Date().toISOString(), base: {} }
  if (matches && masterFields) {
    for (const k of overriddenKeys(pkg)) {
      const mine = pkg[k]!
      const base = pkg.base[k]
      if (sameParts(mine, masterFields[k]) && (base === undefined || sameParts(base, masterFields[k]))) {
        delete pkg[k]
        delete pkg.base[k]
      }
    }
  }
  const override = (k: ProfileFieldKey, value: LocalizedString) => {
    ;(pkg as unknown as Rec)[k] = value
    if (masterFields) (pkg.base as Rec)[k] = masterFields[k]
  }

  const title = header ? localized(header.title_override) : {}
  if (anyWords(title)) override('tag_line', title)

  const sections = Array.isArray(view.sections) ? (view.sections as Rec[]).filter(isRec) : []
  let nextSections: Rec[] | null = null
  const kqSection = sections.find((s) => s.key === 'key_qualifications')
  const shortShown = kqSection?.detail === 'summary'
  const oldIntro = localized(view.introduction)
  const introRich: LocalizedString = {}
  for (const [l, v] of Object.entries(oldIntro)) if (hasWords(v)) introRich[l] = plainToRich(v)
  const shortNow = pkg.summary_short ?? masterFields?.summary_short ?? {}

  if (shortShown) {
    if (Object.keys(introRich).length) {
      const joined: LocalizedString = {}
      for (const l of new Set([...Object.keys(introRich), ...Object.keys(shortNow)])) {
        const parts = [introRich[l], hasWords(shortNow[l]) ? shortNow[l] : ''].filter(Boolean)
        if (parts.length) joined[l] = parts.join('')
      }
      override('summary_short', joined)
    }
    const styled = isRec(kqSection!.style) ? kqSection!.style : {}
    if (styled.kq_show_tagline !== true) {
      nextSections = sections.map((s) => (s === kqSection ? { ...s, detail: 'off' } : s))
    }
  } else if (Object.keys(introRich).length) {
    override('summary_short', introRich)
  } else if (anyWords(shortNow)) {
    override('summary_short', {})
  }

  const out: Rec = { ...view }
  delete out.introduction
  if (nextSections) out.sections = nextSections
  if (header) {
    const h = { ...header }
    delete h.title_override
    out.header = h
  }
  // An inert copy (another master's) stays unless the lift has something to say.
  if (overriddenKeys(pkg).length) out.profile = pkg
  else if (matches) delete out.profile
  return out as V
}
