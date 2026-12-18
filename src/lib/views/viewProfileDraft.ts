/**
 * The profile generator's draft written into one view's profile copy. Its own
 * module so the view-profile editing logic does not pull the generator into
 * every chunk that reads a view's profile.
 */

import { internBundle, type DraftProfile } from '../ai/advanced/profileGenerator'
import { activeVariant, effectiveField, overrideField } from './viewProfile'
import type { KeyQualification, ResumeStore, ViewProfile } from '../../../shared/types'

/**
 * A drafted profile (the profile generator's) written into one view's package,
 * in `locale`: title, description, introduction (when the draft has one) and
 * competencies become the view's own, keeping the package's other languages.
 * Any competency the draft names that the library lacks is created there, as
 * for a new master.
 */
export function applyDraftToVariant(
  store: ResumeStore, viewId: string, draft: DraftProfile, locale: string, master?: KeyQualification,
): ResumeStore {
  const view = store.views.find((v) => v.id === viewId)
  if (!view) return store
  const { competencies, competencyIds } = internBundle(store, draft, locale)
  let next: ViewProfile | null = activeVariant(view, master)
  const put = (key: 'tag_line' | 'summary' | 'summary_short', text: string) => {
    next = overrideField(next, master, key, { ...effectiveField(next, master, key), [locale]: text })
  }
  put('tag_line', draft.tagLine)
  put('summary', draft.summary)
  if (draft.summaryShort) put('summary_short', draft.summaryShort)
  next = overrideField(next, master, 'competency_ids', competencyIds)
  return {
    ...store,
    key_competencies: competencies,
    views: store.views.map((v) => (v.id === viewId ? { ...v, profile: next! } : v)),
  }
}
