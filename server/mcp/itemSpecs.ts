/**
 * What `add_item` builds, per section. Pure.
 *
 * Each TEMPLATE is the section's empty item from `shared/itemTemplates.ts` —
 * the same one bulk add starts from — so an item an agent adds has exactly
 * the shape an item the user pastes in has.
 *
 * References are deliberately absent: they hold a third person's contact
 * details, and an agent adding people to somebody's CV is not a use case.
 */

import { itemTemplate } from '../../shared/itemTemplates.js'

export type ScalarKind = 'plain' | 'url' | 'enum' | 'bool' | 'date'

export interface ScalarInput {
  key: string
  kind: ScalarKind
  values?: readonly string[]
}

export interface ItemSpec {
  template: Record<string, unknown>
  /** Non-localized inputs an agent may set on a new item. Localized ones come from AGENT_FIELDS. */
  scalars: readonly ScalarInput[]
}

export const EMPLOYMENT_TYPES = ['permanent', 'contract', 'freelance', 'part_time', 'internship'] as const
export const PUBLICATION_TYPES = ['article', 'research', 'whitepaper', 'book', 'book_chapter', 'blog_post', 'report', 'thesis'] as const

export const ITEM_SPECS: Readonly<Record<string, ItemSpec>> = {
  projects: {
    template: itemTemplate('projects'),
    scalars: [{ key: 'start', kind: 'date' }, { key: 'end', kind: 'date' }, { key: 'external_url', kind: 'url' }],
  },
  work_experiences: {
    template: itemTemplate('work_experiences'),
    scalars: [
      { key: 'start', kind: 'date' }, { key: 'end', kind: 'date' }, { key: 'company_url', kind: 'url' },
      { key: 'employment_type', kind: 'enum', values: EMPLOYMENT_TYPES },
    ],
  },
  positions: {
    template: itemTemplate('positions'),
    scalars: [{ key: 'start', kind: 'date' }, { key: 'end', kind: 'date' }, { key: 'position_type', kind: 'plain' }],
  },
  educations: {
    template: itemTemplate('educations'),
    scalars: [
      { key: 'start', kind: 'date' }, { key: 'end', kind: 'date' },
      { key: 'grade', kind: 'plain' }, { key: 'exchange', kind: 'bool' },
    ],
  },
  courses: {
    template: itemTemplate('courses'),
    scalars: [{ key: 'start', kind: 'date' }, { key: 'end', kind: 'date' }],
  },
  certifications: {
    template: itemTemplate('certifications'),
    scalars: [{ key: 'issued', kind: 'date' }, { key: 'expires', kind: 'date' }, { key: 'credential_url', kind: 'url' }],
  },
  presentations: {
    template: itemTemplate('presentations'),
    scalars: [{ key: 'start', kind: 'date' }, { key: 'end', kind: 'date' }, { key: 'url', kind: 'url' }],
  },
  publications: {
    template: itemTemplate('publications'),
    scalars: [
      { key: 'date', kind: 'date' }, { key: 'url', kind: 'url' },
      { key: 'publication_type', kind: 'enum', values: PUBLICATION_TYPES },
    ],
  },
  honor_awards: {
    template: itemTemplate('honor_awards'),
    scalars: [{ key: 'date', kind: 'date' }],
  },
  recommendations: {
    template: itemTemplate('recommendations'),
    scalars: [
      { key: 'date', kind: 'date' }, { key: 'recommender_name', kind: 'plain' },
      { key: 'recommender_company', kind: 'plain' }, { key: 'source', kind: 'plain' },
    ],
  },
  key_qualifications: {
    template: itemTemplate('key_qualifications'),
    scalars: [],
  },
  key_competencies: {
    template: itemTemplate('key_competencies'),
    scalars: [],
  },
}

export function itemSpecOf(section: string): ItemSpec | null {
  return Object.hasOwn(ITEM_SPECS, section) ? ITEM_SPECS[section] : null
}
