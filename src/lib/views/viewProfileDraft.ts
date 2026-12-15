/**
 * The profile generator's draft written into one view's profile copy. Its own
 * module so the view-profile editing logic does not pull the generator into
 * every chunk that reads a view's profile.
 */

import { internBundle, type DraftProfile } from '../ai/advanced/profileGenerator'
import { customizeFrom, viewVariant } from './viewProfile'
import type { KeyQualification, ResumeStore, ViewProfile } from '../../../shared/types'

/**
 * A drafted profile (the profile generator's) written into one view's copy, in
 * `locale`: the other languages of the copy are kept, and any competency the
 * draft names that the library lacks is created there, as for a new master.
 * A view without a copy yet gets one from `master` first.
 */
export function applyDraftToVariant(
  store: ResumeStore, viewId: string, draft: DraftProfile, locale: string, master?: KeyQualification,
): ResumeStore {
  const view = store.views.find((v) => v.id === viewId)
  const variant = view ? (viewVariant(view) ?? (master ? customizeFrom(master) : null)) : null
  if (!view || !variant) return store
  const { competencies, competencyIds } = internBundle(store, draft, locale)
  const next: ViewProfile = {
    ...variant,
    tag_line: { ...variant.tag_line, [locale]: draft.tagLine },
    summary: { ...variant.summary, [locale]: draft.summary },
    summary_short: draft.summaryShort ? { ...variant.summary_short, [locale]: draft.summaryShort } : variant.summary_short,
    competency_ids: competencyIds,
  }
  return {
    ...store,
    key_competencies: competencies,
    views: store.views.map((v) => (v.id === viewId ? { ...v, profile: next } : v)),
  }
}
