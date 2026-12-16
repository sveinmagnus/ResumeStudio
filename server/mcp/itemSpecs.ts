/**
 * What `add_item` builds, per section. Pure.
 *
 * Each TEMPLATE is the section's empty item from `shared/itemTemplates.ts` —
 * the same one bulk add starts from — so an item an agent adds has exactly
 * the shape an item the user pastes in has. A new item takes its localized
 * text from `fields.ts`, its plain fields from `scalars.ts` and its dates
 * from `dates` here.
 *
 * The References section is absent: an agent adding whole people to somebody's
 * CV is not a use case. (A project's contacts are a field of the project, in
 * scalars.ts, and every change to them waits for a person.)
 */

import { itemTemplate } from '../../shared/itemTemplates.js'

export interface ItemSpec {
  template: Record<string, unknown>
  /** The date fields a new item may set ("YYYY-MM", "YYYY" or null). */
  dates: readonly string[]
}

export const ITEM_SPECS: Readonly<Record<string, ItemSpec>> = {
  projects: { template: itemTemplate('projects'), dates: ['start', 'end'] },
  work_experiences: { template: itemTemplate('work_experiences'), dates: ['start', 'end'] },
  positions: { template: itemTemplate('positions'), dates: ['start', 'end'] },
  educations: { template: itemTemplate('educations'), dates: ['start', 'end'] },
  courses: { template: itemTemplate('courses'), dates: ['start', 'end'] },
  certifications: { template: itemTemplate('certifications'), dates: ['issued', 'expires'] },
  presentations: { template: itemTemplate('presentations'), dates: ['start', 'end'] },
  publications: { template: itemTemplate('publications'), dates: ['date'] },
  honor_awards: { template: itemTemplate('honor_awards'), dates: ['date'] },
  recommendations: { template: itemTemplate('recommendations'), dates: ['date'] },
  key_qualifications: { template: itemTemplate('key_qualifications'), dates: [] },
  key_competencies: { template: itemTemplate('key_competencies'), dates: [] },
  spoken_languages: { template: itemTemplate('spoken_languages'), dates: [] },
}

export function itemSpecOf(section: string): ItemSpec | null {
  return Object.hasOwn(ITEM_SPECS, section) ? ITEM_SPECS[section] : null
}
