/**
 * A Resume View's own copy of its profile (`ResumeView.profile`), read the same
 * way by every renderer in the browser and by the server's view-scoped agent
 * reads: one definition, so what a view exports and what an agent bound to it
 * sees cannot drift apart.
 *
 * A variant applies only to the master it was copied from. If the view now
 * presents a different master, the variant is inert rather than pasted over
 * an unrelated profile.
 */

import type { LocalizedString, ProfileFields, ViewProfile } from './types'

const FIELDS = ['tag_line', 'summary', 'summary_short'] as const

function isRec(v: unknown): v is Record<string, unknown> {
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

function fields(v: Record<string, unknown>): ProfileFields {
  return {
    tag_line: localized(v.tag_line),
    summary: localized(v.summary),
    summary_short: localized(v.summary_short),
    competency_ids: ids(v.competency_ids),
  }
}

/** A stored view profile, narrowed; null when there is none or it is unusable. */
export function normalizeViewProfile(raw: unknown): ViewProfile | null {
  if (!isRec(raw) || typeof raw.source_id !== 'string' || !raw.source_id) return null
  return {
    ...fields(raw),
    source_id: raw.source_id,
    copied_at: typeof raw.copied_at === 'string' ? raw.copied_at : '',
    base: fields(isRec(raw.base) ? raw.base : {}),
  }
}

/** The profile fields of a master profile, copied (never shared by reference). */
export function profileFieldsOf(master: { tag_line?: unknown; summary?: unknown; summary_short?: unknown; competency_ids?: unknown }): ProfileFields {
  return fields(master as Record<string, unknown>)
}

/**
 * The profile a view presents: `master`, with the view's own copy laid over it
 * when that copy was made from this master. Everything else on the master —
 * its id, label, flags — is kept, so exclusions and the single-select rule
 * still recognise it.
 */
export function withViewProfile<T extends { id?: unknown }>(master: T, rawProfile: unknown): T {
  const variant = normalizeViewProfile(rawProfile)
  if (!variant || variant.source_id !== master.id) return master
  const out: Record<string, unknown> = { ...master }
  for (const f of FIELDS) out[f] = { ...variant[f] }
  out.competency_ids = [...variant.competency_ids]
  return out as T
}
