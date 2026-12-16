/**
 * The NON-localized fields an agent may read and propose, per section: URLs,
 * types and categories, numbers, flags, country codes, id references and the
 * few structured values (CEFR levels, project contacts). Pure.
 *
 * Localized text goes through `set_text` (fields.ts), dates through
 * `set_dates`, stars through `set_starred`. Everything here goes through ONE
 * op, `set_field`, and is ALWAYS a person's call (ops.ts): a URL, a team size
 * or a category an agent invents is a fact in an export, not prose, so even
 * filling an empty one waits in the inbox. The same table validates the plain
 * fields of `add_item`.
 *
 * Left out on purpose: fields nothing in the app reads or writes any more
 * (`WorkExperience.description`, `KeyQualification.label`/`key_points`,
 * `Course.completed`, `Presentation.date`), editor workflow state
 * (`Project.debriefed_at`), ordering (`sort_order`) and `disabled`.
 *
 * The category and position-type vocabularies are copies of the editor's
 * (`lib/editor/courseCategories.ts`, `lib/editor/positionTypes.ts`), which the
 * server cannot import; `tests/mcpMirrors.test.ts` keeps them equal.
 */

import { randomUUID } from 'node:crypto'
import { type LocalizedString } from '../../shared/agentPatches.js'

/** Longest single-line value (identity fields, short descriptions, highlights). */
export const MAX_LINE = 600

type Rec = Record<string, unknown>

export type ScalarKind =
  | 'line' | 'notes' | 'url' | 'enum' | 'bool' | 'int' | 'country'
  | 'ref' | 'ids' | 'strings' | 'cefr' | 'contacts'

export interface ScalarField {
  key: string
  label: string
  kind: ScalarKind
  /** enum: the allowed values. */
  values?: readonly string[]
  /** int: the inclusive range. */
  min?: number
  max?: number
  /** ref / ids: the section (or registry) whose ids are valid. */
  target?: string
  /** What an empty value is stored as, where the type is not nullable. */
  empty?: unknown
}

export const EMPLOYMENT_TYPES = ['permanent', 'contract', 'freelance', 'part_time', 'internship'] as const
export const PUBLICATION_TYPES = ['article', 'research', 'whitepaper', 'book', 'book_chapter', 'blog_post', 'report', 'thesis'] as const
export const ITEM_CATEGORIES = [
  'technical_expertise', 'non_technical_expertise', 'finance', 'management', 'project_management',
  'creativity_agile', 'architecture_design', 'food_beverage', 'sales', 'soft_skills', 'communication',
  'health_safety', 'legal_compliance', 'sustainability', 'quality', 'personal_development', 'leisure',
  'vehicles', 'medical',
] as const
export const POSITION_TYPES = [
  'board_member', 'committee_member', 'advisor', 'mentor', 'coach', 'organizer', 'volunteer',
  'reviewer', 'side_venture',
] as const
export const CEFR_CATEGORIES = ['listening', 'reading', 'spoken_interaction', 'spoken_production', 'writing'] as const
export const CEFR_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const

const notes: ScalarField = { key: 'internal_notes', label: 'Internal notes', kind: 'notes' }
const category: ScalarField = { key: 'category', label: 'Category', kind: 'enum', values: ITEM_CATEGORIES }
const country: ScalarField = { key: 'location_country_code', label: 'Country', kind: 'country' }

export const SCALAR_FIELDS: Readonly<Record<string, readonly ScalarField[]>> = {
  projects: [
    { key: 'external_url', label: 'Link', kind: 'url' },
    { key: 'use_anonymized', label: 'Use the anonymized customer', kind: 'bool' },
    { key: 'percent_allocated', label: 'Allocation (%)', kind: 'int', min: 1, max: 100 },
    { key: 'team_size', label: 'Team size', kind: 'int', min: 1, max: 100000 },
    country,
    { key: 'work_experience_id', label: 'Employer (work experience)', kind: 'ref', target: 'work_experiences' },
    { key: 'contacts', label: 'Contacts', kind: 'contacts', empty: [] },
    notes,
  ],
  work_experiences: [
    { key: 'company_url', label: 'Company website', kind: 'url' },
    { key: 'employment_type', label: 'Employment type', kind: 'enum', values: EMPLOYMENT_TYPES },
    { key: 'company_size', label: 'Company size', kind: 'line' },
    { key: 'company_size_local', label: 'Headcount, local company', kind: 'line' },
    { key: 'company_size_national', label: 'Headcount, national division', kind: 'line' },
    { key: 'company_size_global', label: 'Headcount, global group', kind: 'line' },
    country,
    { key: 'role_ids', label: 'Roles', kind: 'ids', target: 'roles', empty: [] },
    notes,
  ],
  positions: [
    { key: 'position_type', label: 'Type', kind: 'enum', values: POSITION_TYPES },
    { key: 'role_ids', label: 'Roles', kind: 'ids', target: 'roles', empty: [] },
  ],
  educations: [
    { key: 'grade', label: 'Grade', kind: 'line' },
    { key: 'exchange', label: 'Exchange', kind: 'bool' },
    country,
  ],
  courses: [
    category,
    { key: 'skill_ids', label: 'Skills', kind: 'ids', target: 'skills', empty: [] },
  ],
  certifications: [
    { key: 'credential_url', label: 'Credential link', kind: 'url' },
    category,
    { key: 'skill_ids', label: 'Skills', kind: 'ids', target: 'skills', empty: [] },
  ],
  presentations: [
    { key: 'url', label: 'Link', kind: 'url' },
    category,
  ],
  publications: [
    { key: 'url', label: 'Link', kind: 'url' },
    { key: 'publication_type', label: 'Publication type', kind: 'enum', values: PUBLICATION_TYPES, empty: 'article' },
    category,
    { key: 'co_authors', label: 'Co-authors', kind: 'strings', empty: [] },
    notes,
  ],
  honor_awards: [],
  recommendations: [
    { key: 'recommender_name', label: 'Recommender name', kind: 'line', empty: '' },
    { key: 'recommender_company', label: 'Recommender company', kind: 'line' },
    { key: 'source', label: 'Source', kind: 'line' },
    { key: 'contact_url', label: 'Contact link', kind: 'url' },
  ],
  key_qualifications: [
    { key: 'competency_ids', label: 'Competency bundle', kind: 'ids', target: 'key_competencies', empty: [] },
    notes,
  ],
  key_competencies: [],
  spoken_languages: [
    { key: 'cefr', label: 'CEFR levels', kind: 'cefr', empty: {} },
  ],
}

export function scalarFieldsOf(section: string): readonly ScalarField[] {
  return Object.hasOwn(SCALAR_FIELDS, section) ? SCALAR_FIELDS[section] : []
}

export function scalarFieldOf(section: string, key: unknown): ScalarField | null {
  if (typeof key !== 'string') return null
  return scalarFieldsOf(section).find((f) => f.key === key) ?? null
}

const MAX_NOTES = 4000
const MAX_LIST = 200

/** An http(s) URL, or null for none; undefined for anything else. */
export function safeUrl(v: unknown): string | null | undefined {
  if (v === null || v === '') return null
  if (typeof v !== 'string' || v.length > 2000) return undefined
  try {
    const u = new URL(v.trim())
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : undefined
  } catch {
    return undefined
  }
}

function isRec(v: unknown): v is Rec {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function oneLine(v: string): string {
  return v.replace(/\s+/g, ' ').trim()
}

export interface ScalarCtx {
  data: Rec
  /** The op layer's localized-text reader (locale checks, plain text in). */
  localize: (key: string, input: unknown) => { value: LocalizedString } | { error: string }
  /** The item being written, so an edited list keeps its entries' ids. */
  current?: unknown
}

/** Validate one input for `f` and return the value to store. */
export function parseScalar(f: ScalarField, input: unknown, ctx: ScalarCtx): { value: unknown } | { error: string } {
  const none = { value: f.empty ?? null }
  switch (f.kind) {
    case 'line': {
      if (input === null || input === '') return none
      if (typeof input !== 'string') return { error: `${f.key}: text or null` }
      const t = oneLine(input)
      if (t.length > MAX_LINE) return { error: `${f.key}: at most ${MAX_LINE} characters` }
      return t ? { value: t } : none
    }
    case 'notes': {
      if (input === null || input === '') return none
      if (typeof input !== 'string') return { error: `${f.key}: text or null` }
      const t = input.replace(/\r\n?/g, '\n').trim()
      if (t.length > MAX_NOTES) return { error: `${f.key}: at most ${MAX_NOTES} characters` }
      return t ? { value: t } : none
    }
    case 'url': {
      const u = safeUrl(input)
      if (u === undefined) return { error: `${f.key}: an http(s) URL or null` }
      return u === null ? none : { value: u }
    }
    case 'enum': {
      if (input === null || input === '') return none
      if (typeof input !== 'string' || !f.values?.includes(input)) return { error: `${f.key}: one of ${f.values?.join(', ')} or null` }
      return { value: input }
    }
    case 'bool': {
      if (typeof input !== 'boolean') return { error: `${f.key}: true or false` }
      return { value: input }
    }
    case 'int': {
      if (input === null) return none
      if (typeof input !== 'number' || !Number.isInteger(input) || input < (f.min ?? 0) || input > (f.max ?? Number.MAX_SAFE_INTEGER)) {
        return { error: `${f.key}: a whole number ${f.min ?? 0}-${f.max} or null` }
      }
      return { value: input }
    }
    case 'country': {
      if (input === null || input === '') return none
      const c = typeof input === 'string' ? input.trim().toUpperCase() : ''
      if (c !== 'MULTI' && !/^[A-Z]{2}$/.test(c)) return { error: `${f.key}: an ISO 3166 two-letter code ("NO"), "MULTI" for several countries, or null` }
      return { value: c }
    }
    case 'ref': {
      if (input === null || input === '') return none
      if (typeof input !== 'string' || !idsOf(ctx.data, f.target!).has(input)) return { error: `${f.key}: the id of an existing ${f.target} item, or null` }
      return { value: input }
    }
    case 'ids': {
      if (input === null) return none
      if (!Array.isArray(input) || input.length > MAX_LIST) return { error: `${f.key}: a list (max ${MAX_LIST}) of ${f.target} ids` }
      const known = idsOf(ctx.data, f.target!)
      const out: string[] = []
      for (const id of input) {
        if (typeof id !== 'string' || !known.has(id)) return { error: `${f.key}: ${JSON.stringify(id)} is not an existing ${f.target} id` }
        if (!out.includes(id)) out.push(id)
      }
      return { value: out }
    }
    case 'strings': {
      if (input === null) return none
      if (!Array.isArray(input) || input.length > 50) return { error: `${f.key}: a list (max 50) of names` }
      const out: string[] = []
      for (const s of input) {
        if (typeof s !== 'string') return { error: `${f.key}: every entry must be text` }
        const t = oneLine(s)
        if (t.length > MAX_LINE) return { error: `${f.key}: each entry at most ${MAX_LINE} characters` }
        if (t && !out.includes(t)) out.push(t)
      }
      return { value: out }
    }
    case 'cefr': {
      if (input === null) return none
      if (!isRec(input)) return { error: `${f.key}: {${CEFR_CATEGORIES.join(', ')}}: A1-C2 each, or null` }
      const out: Rec = {}
      for (const [k, v] of Object.entries(input)) {
        if (!(CEFR_CATEGORIES as readonly string[]).includes(k)) return { error: `${f.key}: unknown category ${JSON.stringify(k)}; one of ${CEFR_CATEGORIES.join(', ')}` }
        if (v === null) continue
        if (typeof v !== 'string' || !(CEFR_LEVELS as readonly string[]).includes(v)) return { error: `${f.key}.${k}: one of ${CEFR_LEVELS.join(', ')}` }
        out[k] = v
      }
      return { value: out }
    }
    case 'contacts':
      return parseContacts(f, input, ctx)
  }
}

/**
 * Project contacts as a whole list. An entry at an index that already exists
 * keeps that contact's id, so editing one person's phone number is not a new
 * person. At most one is primary.
 */
function parseContacts(f: ScalarField, input: unknown, ctx: ScalarCtx): { value: unknown } | { error: string } {
  if (input === null) return { value: [] }
  if (!Array.isArray(input) || input.length > 20) return { error: `${f.key}: a list (max 20) of {name, role?, phone?, email?, primary?}` }
  const before = isRec(ctx.current) && Array.isArray(ctx.current.contacts) ? (ctx.current.contacts as Rec[]) : []
  const out: Rec[] = []
  for (const [i, c] of input.entries()) {
    if (!isRec(c)) return { error: `${f.key}[${i}]: an object {name, role?, phone?, email?, primary?}` }
    const name = typeof c.name === 'string' ? oneLine(c.name) : ''
    if (!name || name.length > 200) return { error: `${f.key}[${i}].name: 1-200 characters` }
    let role: LocalizedString = {}
    if (c.role !== undefined && c.role !== null && c.role !== '') {
      const r = ctx.localize(`${f.key}[${i}].role`, c.role)
      if ('error' in r) return r
      role = r.value
    }
    const phone = c.phone === undefined || c.phone === null || c.phone === '' ? null : typeof c.phone === 'string' && c.phone.length <= 60 ? oneLine(c.phone) : undefined
    if (phone === undefined) return { error: `${f.key}[${i}].phone: text (max 60) or null` }
    const email = c.email === undefined || c.email === null || c.email === '' ? null : typeof c.email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email.trim()) && c.email.length <= 254 ? c.email.trim() : undefined
    if (email === undefined) return { error: `${f.key}[${i}].email: an email address or null` }
    if (c.primary !== undefined && typeof c.primary !== 'boolean') return { error: `${f.key}[${i}].primary: true or false` }
    const id = typeof before[i]?.id === 'string' ? (before[i].id as string) : randomUUID()
    out.push({ id, name, role, phone, email, primary: c.primary === true })
  }
  if (out.filter((c) => c.primary).length > 1) return { error: `${f.key}: at most one contact may be primary` }
  return { value: out }
}

function idsOf(data: Rec, section: string): Set<string> {
  const list = data[section]
  return new Set(Array.isArray(list) ? (list as Rec[]).map((x) => String(x?.id ?? '')).filter(Boolean) : [])
}
