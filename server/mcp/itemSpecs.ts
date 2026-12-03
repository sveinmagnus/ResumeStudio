/**
 * What `add_item` builds, per section. Pure.
 *
 * Each TEMPLATE is the empty item the client's bulk-add builds for that section
 * (`src/lib/bulkImport.ts → BULK_SPECS[].make`), minus the per-call `id` and
 * `resume_id`. `tests/mcpMirrors.test.ts` asserts the key sets are identical,
 * so an item an agent adds has exactly the shape an item the user pastes in
 * through Bulk add has — nothing the editor or the exporters don't expect.
 *
 * References are deliberately absent: they hold a third person's contact
 * details, and an agent adding people to somebody's CV is not a use case.
 */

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

const base = { sort_order: 0, starred: false, disabled: false }

export const EMPLOYMENT_TYPES = ['permanent', 'contract', 'freelance', 'part_time', 'internship'] as const
export const PUBLICATION_TYPES = ['article', 'research', 'whitepaper', 'book', 'book_chapter', 'blog_post', 'report', 'thesis'] as const

export const ITEM_SPECS: Readonly<Record<string, ItemSpec>> = {
  projects: {
    template: {
      work_experience_id: null, customer: {}, customer_anonymized: {}, use_anonymized: false,
      industries: [], description: {}, long_description: {}, short_description: {},
      highlights: [], roles: [], skills: [], start: null, end: null,
      percent_allocated: null, team_size: null, location_country_code: null, external_url: null,
      ...base, internal_notes: null,
    },
    scalars: [{ key: 'start', kind: 'date' }, { key: 'end', kind: 'date' }, { key: 'external_url', kind: 'url' }],
  },
  work_experiences: {
    template: {
      employer: {}, role_title: {}, description: {}, long_description: {}, short_description: {},
      employment_type: null, company_size: null, company_url: null, start: null, end: null,
      role_ids: [], ...base, internal_notes: null,
    },
    scalars: [
      { key: 'start', kind: 'date' }, { key: 'end', kind: 'date' }, { key: 'company_url', kind: 'url' },
      { key: 'employment_type', kind: 'enum', values: EMPLOYMENT_TYPES },
    ],
  },
  positions: {
    template: {
      name: {}, organisation: {}, description: {}, short_description: {},
      position_type: null, start: null, end: null, role_ids: [], ...base,
    },
    scalars: [{ key: 'start', kind: 'date' }, { key: 'end', kind: 'date' }, { key: 'position_type', kind: 'plain' }],
  },
  educations: {
    template: {
      school: {}, degree: {}, description: {}, short_description: {},
      grade: null, exchange: false, start: null, end: null, ...base,
    },
    scalars: [
      { key: 'start', kind: 'date' }, { key: 'end', kind: 'date' },
      { key: 'grade', kind: 'plain' }, { key: 'exchange', kind: 'bool' },
    ],
  },
  courses: {
    template: {
      name: {}, program: {}, description: {}, short_description: {},
      start: null, end: null, skill_ids: [], ...base,
    },
    scalars: [{ key: 'start', kind: 'date' }, { key: 'end', kind: 'date' }],
  },
  certifications: {
    template: {
      name: {}, organiser: {}, description: {}, short_description: {},
      issued: null, expires: null, credential_url: null, skill_ids: [], ...base,
    },
    scalars: [{ key: 'issued', kind: 'date' }, { key: 'expires', kind: 'date' }, { key: 'credential_url', kind: 'url' }],
  },
  presentations: {
    template: {
      title: {}, event: {}, description: {}, short_description: {},
      url: null, date: null, start: null, end: null, ...base,
    },
    scalars: [{ key: 'start', kind: 'date' }, { key: 'end', kind: 'date' }, { key: 'url', kind: 'url' }],
  },
  publications: {
    template: {
      title: {}, publisher: {}, co_authors: [], abstract: {}, short_description: {},
      url: null, date: null, publication_type: 'article', ...base, internal_notes: null,
    },
    scalars: [
      { key: 'date', kind: 'date' }, { key: 'url', kind: 'url' },
      { key: 'publication_type', kind: 'enum', values: PUBLICATION_TYPES },
    ],
  },
  honor_awards: {
    template: {
      name: {}, issuer: {}, for_work: {}, description: {}, short_description: {},
      date: null, sort_order: 0, disabled: false,
    },
    scalars: [{ key: 'date', kind: 'date' }],
  },
  recommendations: {
    template: {
      recommender_name: '', recommender_title: {}, recommender_company: null, relationship: {},
      text: {}, short_description: {}, date: null, source: null, contact_url: null, ...base,
    },
    scalars: [
      { key: 'date', kind: 'date' }, { key: 'recommender_name', kind: 'plain' },
      { key: 'recommender_company', kind: 'plain' }, { key: 'source', kind: 'plain' },
    ],
  },
  key_qualifications: {
    template: {
      label: {}, tag_line: {}, summary: {}, summary_short: {},
      key_points: [], competency_ids: [], ...base, internal_notes: null,
    },
    scalars: [],
  },
  key_competencies: {
    template: { title: {}, description: {}, short_description: {}, ...base },
    scalars: [],
  },
}

export function itemSpecOf(section: string): ItemSpec | null {
  return Object.hasOwn(ITEM_SPECS, section) ? ITEM_SPECS[section] : null
}
