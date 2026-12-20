/**
 * What `add_item` builds, per section. Pure.
 *
 * Each TEMPLATE is the section's empty item from `shared/itemTemplates.ts` —
 * the same one bulk add starts from — so an item an agent adds has exactly
 * the shape an item the user pastes in has. A new item takes its localized
 * text from `fields.ts`, its plain fields from `scalars.ts` and its dates
 * from `dates` here.
 *
 * The registries and cover letters have no shared template: they start from
 * the same constructors the editor's own "add" uses (`newSkill`, `newRole`,
 * `newIndustry`) or its shape (`CoverLettersEditor`), stamped when built.
 */

import { itemTemplate, newIndustry, newRole, newSkill } from '../../shared/itemTemplates.js'

export interface ItemSpec {
  /** The empty item, without its id. A function where it carries a timestamp. */
  template: Record<string, unknown> | (() => Record<string, unknown>)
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
  references: { template: itemTemplate('references'), dates: [] },
  cover_letters: {
    template: () => {
      const now = new Date().toISOString()
      return {
        name: '', view_id: null, company: {}, recipient: {}, role_applied: {}, greeting: {}, body: {}, closing: {},
        place_dated: null, posting: '', created_at: now, updated_at: now,
      }
    },
    dates: [],
  },
  skills: { template: () => withoutId(newSkill('', {}, new Date().toISOString())), dates: [] },
  roles: { template: withoutId(newRole('', {}, 0)), dates: [] },
  industries: { template: withoutId(newIndustry('', {}, 0)), dates: [] },
  skill_categories: { template: { name: {}, sort_order: 0 }, dates: [] },
}

function withoutId(o: object): Record<string, unknown> {
  const { id: _id, ...rest } = o as Record<string, unknown>
  return rest
}

/** A fresh empty item of a spec, without its id. */
export function emptyItemOf(spec: ItemSpec): Record<string, unknown> {
  return typeof spec.template === 'function' ? spec.template() : structuredClone(spec.template)
}

export function itemSpecOf(section: string): ItemSpec | null {
  return Object.hasOwn(ITEM_SPECS, section) ? ITEM_SPECS[section] : null
}
