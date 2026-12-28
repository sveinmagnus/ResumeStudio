/**
 * The MCP layer's agreement with the app.
 *
 * The field map and the patch applier are SHARED with the browser
 * (`shared/cvFields.ts`, `shared/agentPatches.ts`), so the checks below pin that
 * the server really uses them and that the applier behaves. What remains a
 * genuine cross-check:
 *
 *  - the item templates: bulk add builds each section's item as a typed literal,
 *    and agents start from `shared/itemTemplates.ts` — the two must agree, or an
 *    agent-added item has a shape the editor does not expect;
 *  - view-scoped reads (`server/mcp/viewScope.ts` ↔ `applyView`): `applyView`
 *    renders rich text through the DOM, so the server keeps a narrow copy, and
 *    drift would show a recruiter's agent something the view does not export.
 */

import { describe, it, expect } from 'vitest'
import { AGENT_FIELDS } from '../server/mcp/fields'
import { ITEM_SPECS } from '../server/mcp/itemSpecs'
import {
  ITEM_CATEGORIES, POSITION_TYPES as SCALAR_POSITION_TYPES, EMPLOYMENT_TYPES as SCALAR_EMPLOYMENT_TYPES,
  PUBLICATION_TYPES as SCALAR_PUBLICATION_TYPES, scalarFieldsOf,
} from '../server/mcp/scalars'
import { COURSE_CATEGORIES } from '../src/lib/editor/courseCategories'
import { POSITION_TYPES } from '../src/lib/editor/positionTypes'
import { EMPLOYMENT_TYPES } from '../src/lib/editor/employmentTypes'
import { PUBLICATION_TYPES } from '../src/lib/editor/publicationTypes'
import { VIEW_SECTION_KEYS } from '../server/mcp/ops'
import { AGENT_LOCALES, DEFAULT_HEADER_ROWS, FONT_IDS, HEADER_ROWS, PART_KEYS, PART_ROLE_KEYS } from '../server/mcp/viewFormat'
import { defaultHeaderFields } from '../src/lib/views/viewHeader'
import { LOCALE_CODES } from '../src/lib/core/locales'
import { fontOptions } from '../src/lib/views/fonts'
import { PART_ROLES, SECTION_PARTS } from '../src/lib/views/itemParts'
import * as serverPatches from '../shared/agentPatches'
const clientPatches = serverPatches
import { scopeToView } from '../server/mcp/viewScope'
import { CV_FIELDS } from '../shared/cvFields'
import { BULK_SPECS } from '../src/lib/import/bulkImport'
import { SECTIONS } from '../src/lib/core/sections'
import { isExportableSection } from '../src/lib/views/viewSectionPlan'
import { applyView } from '../src/lib/views/viewFilter'
import { emptyStore, makeProject, makeView, makeKQ, makeKeyCompetency, makeCourse, makeSkill } from './fixtures'
import type { ResumeStore, ResumeView } from '../shared/types'

type Rec = Record<string, unknown>

describe('field map', () => {
  it('starts from the shared table the advisors use: every advisor field, same flags, same order', () => {
    for (const [section, fields] of Object.entries(CV_FIELDS)) {
      expect(AGENT_FIELDS[section].slice(0, fields.length), section).toEqual(fields)
    }
  })

  it('adds only identity (never prose) fields on top, bar a cover letter\'s body', () => {
    for (const [section, fields] of Object.entries(AGENT_FIELDS)) {
      const extra = fields.slice((CV_FIELDS[section] ?? []).length)
      for (const f of extra) if (`${section}.${f.key}` !== 'cover_letters.body') expect(f.prose, `${section}.${f.key}`).toBe(false)
    }
    expect(Object.keys(AGENT_FIELDS).filter((s) => !(s in CV_FIELDS))).toEqual([
      'spoken_languages', 'resume', 'references', 'cover_letters', 'skills', 'roles', 'industries', 'skill_categories',
    ])
  })

  it('never marks an identity field as rich text', () => {
    for (const fields of Object.values(AGENT_FIELDS)) {
      for (const f of fields) if (!f.prose) expect(f.rich, f.key).toBeFalsy()
    }
  })
})

describe('item templates', () => {
  const ctx = { resumeId: 'R', defaultLocale: 'en', internSkill: () => 'S', internRole: () => 'RO' }

  it('match what bulk add builds, section by section (references deliberately absent)', () => {
    // Bulk add has no languages (a section of a handful, typed in place); agents may add one.
    // References come from the shared template too; the registries and letters from the editor's constructors.
    const bulkKeys = [...BULK_SPECS.map((s) => s.key).filter((k) => k !== 'references'), 'spoken_languages'].sort()
    const notBulk = ['references', 'cover_letters', 'skills', 'roles', 'industries', 'skill_categories']
    expect(Object.keys(ITEM_SPECS).filter((k) => !notBulk.includes(k)).sort()).toEqual(bulkKeys)
    for (const spec of BULK_SPECS) {
      if (spec.key === 'references') continue
      const built = spec.make({}, ctx as never)
      const { id: _id, _employer: _e, ...rest } = built as Rec
      expect(ITEM_SPECS[spec.key].template, spec.key).toEqual(rest)
    }
  })
})

describe('view sections', () => {
  it('are exactly the exportable sections', () => {
    expect([...VIEW_SECTION_KEYS].sort()).toEqual(SECTIONS.filter(isExportableSection).map((s) => s.key).sort())
  })
})

// ─── Patch applier parity ────────────────────────────────────────────────────

function fixture(): Rec {
  const s = emptyStore()
  s.projects = [
    makeProject({ id: 'p1', long_description: { en: '<p>Old</p>' }, highlights: [{ en: 'H1' }] }),
    makeProject({ id: 'p2' }),
  ]
  s.courses = [makeCourse({ id: 'c1' })]
  s.skills = [makeSkill({ id: 's1', name: { en: 'Go' } })]
  s.views = [makeView({ id: 'v1', name: 'V' })]
  return s as unknown as Rec
}

const patches: serverPatches.Patch[] = [
  { kind: 'set_text', section: 'projects', itemId: 'p1', field: 'long_description', locale: 'en', before: '<p>Old</p>', after: '<p>New</p>' },
  { kind: 'set_text', section: 'projects', itemId: 'p1', field: 'long_description', locale: 'no', before: '', after: '<p>Ny</p>' },
  { kind: 'set_text', section: 'projects', itemId: 'p1', field: 'highlights', locale: 'no', index: 0, before: '', after: 'H1 no' },
  { kind: 'add_list_entry', section: 'projects', itemId: 'p2', field: 'highlights', value: { en: 'Fresh' } },
  { kind: 'insert_item', section: 'courses', item: { id: 'c2', name: { en: 'Rust' }, sort_order: 0, disabled: false } },
  {
    kind: 'add_link', section: 'projects', itemId: 'p2', field: 'skills',
    link: { id: 'l1', skill_id: 's2', name: { en: 'Rust' }, sort_order: 0 },
    registry: { section: 'skills', entry: { id: 's2', name: { en: 'Rust' } } },
  },
  { kind: 'set_starred', section: 'projects', itemId: 'p2', before: false, after: true },
  { kind: 'set_dates', section: 'projects', itemId: 'p2', before: { end: { year: 2023, month: 6 } }, after: { end: null } },
  { kind: 'insert_view', view: { id: 'v2', name: 'Tailored', sections: [], excluded_item_ids: [] } },
  { kind: 'update_view', viewId: 'v1', before: { name: 'V' }, after: { name: 'Renamed' } },
  { kind: 'remove_item', section: 'courses', itemId: 'c1', before: makeCourse({ id: 'c1' }) as unknown as Rec },
]

/** Views carry a timestamp the applier stamps; equality is about everything else. */
function comparable(data: Rec): string {
  const views = (data.views as Rec[] | undefined)?.map((v) => ({ ...v, updated_at: 'x' }))
  return serverPatches.stableJson({ ...data, views })
}

describe('patch applier parity', () => {
  it('server and browser produce the same resume from the same patches', () => {
    // The remove_item fixture is built with a fresh id counter, so give it the
    // exact stored item to compare against.
    const base = fixture()
    const p = patches.map((x) => (x.kind === 'remove_item' ? { ...x, before: (base.courses as Rec[])[0] } : x))
    const s = serverPatches.applyPatches(base, p)
    const c = clientPatches.applyPatches(base, p as serverPatches.Patch[])
    expect(s.stale).toEqual([])
    expect(c.stale).toEqual([])
    expect(comparable(s.data)).toBe(comparable(c.data))
  })

  it('every patch inverts back to the original, in both appliers', () => {
    for (const lib of [serverPatches, clientPatches] as const) {
      const base = fixture()
      const p = patches.map((x) => (x.kind === 'remove_item' ? { ...x, before: (base.courses as Rec[])[0] } : x)) as serverPatches.Patch[]
      const forward = lib.applyPatches(base, p as never)
      const back = lib.applyPatches(forward.data, [...p].reverse().map((x) => lib.invertPatch(x as never)) as never)
      expect(back.stale).toEqual([])
      expect(comparable(back.data)).toBe(comparable(base))
    }
  })

  it('both refuse — identically — a patch whose before-value is gone', () => {
    const base = fixture()
    const stale: serverPatches.Patch[] = [
      { kind: 'set_text', section: 'projects', itemId: 'p1', field: 'long_description', locale: 'en', before: '<p>Something else</p>', after: 'x' },
      { kind: 'set_starred', section: 'projects', itemId: 'p1', before: true, after: false },
      { kind: 'insert_item', section: 'projects', item: { id: 'p1' } },
      { kind: 'remove_item', section: 'projects', itemId: 'p1', before: { id: 'p1' } },
      { kind: 'add_list_entry', section: 'projects', itemId: 'p1', field: 'highlights', value: { en: 'H1' } },
      { kind: 'set_text', section: 'projects', itemId: 'ghost', field: 'long_description', locale: 'en', before: '', after: 'x' },
    ]
    expect(serverPatches.applyPatches(base, stale).stale).toEqual([0, 1, 2, 3, 4, 5])
    expect(clientPatches.applyPatches(base, stale as serverPatches.Patch[]).stale).toEqual([0, 1, 2, 3, 4, 5])
  })

  it('an inserted item goes to the top of the custom order, like addItem', () => {
    const base = fixture()
    ;(base.courses as Rec[])[0].sort_order = 5
    const find = (d: Rec) => (d.courses as Rec[]).find((c) => c.id === 'c9')
    const r = clientPatches.applyPatches(base, [{ kind: 'insert_item', section: 'courses', item: { id: 'c9', sort_order: 0 } }])
    expect(find(r.data)).toMatchObject({ sort_order: -1 })
    const r2 = serverPatches.applyPatches({ ...base, courses: [{ id: 'a', sort_order: -2 }] }, [{ kind: 'insert_item', section: 'courses', item: { id: 'c9', sort_order: 0 } }])
    expect(find(r2.data)).toMatchObject({ sort_order: -3 })
  })

  it('removing a link drops the registry entry it created only when nothing else uses it', () => {
    const base = fixture()
    const add: serverPatches.Patch = {
      kind: 'add_link', section: 'projects', itemId: 'p1', field: 'skills',
      link: { id: 'lk', skill_id: 's9', name: { en: 'Zig' } }, registry: { section: 'skills', entry: { id: 's9', name: { en: 'Zig' } } },
    }
    const added = serverPatches.applyPatches(base, [add]).data
    const shared = { ...added, courses: [{ ...(added.courses as Rec[])[0], skill_ids: ['s9'] }] }
    const kept = serverPatches.applyPatches(shared, [serverPatches.invertPatch(add)]).data
    expect((kept.skills as Rec[]).some((s) => s.id === 's9')).toBe(true)
    const gone = serverPatches.applyPatches(added, [serverPatches.invertPatch(add)]).data
    expect((gone.skills as Rec[]).some((s) => s.id === 's9')).toBe(false)
  })
})

// ─── View-scoped reads vs applyView ──────────────────────────────────────────

function viewStore(): ResumeStore {
  const s = emptyStore()
  s.projects = [
    makeProject({ id: 'p1', starred: true, customer: { en: 'Real Co' }, customer_anonymized: { en: 'A retailer' } }),
    makeProject({ id: 'p2', customer: { en: 'Bank' }, customer_anonymized: {}, use_anonymized: true }),
    makeProject({ id: 'p3', disabled: true }),
    makeProject({ id: 'p4' }),
  ]
  s.courses = [makeCourse({ id: 'c1' }), makeCourse({ id: 'c2', starred: true })]
  s.key_qualifications = [makeKQ({ id: 'k0', disabled: true, competency_ids: ['kc2'] }), makeKQ({ id: 'k1', competency_ids: ['kc2', 'kc1'] }), makeKQ({ id: 'k2' })]
  s.key_competencies = [makeKeyCompetency({ id: 'kc1' }), makeKeyCompetency({ id: 'kc2' }), makeKeyCompetency({ id: 'kc3' })]
  return s
}

const VIEWS: Array<[string, Partial<ResumeView>]> = [
  ['plain', { sections: [] }],
  ['exclusions', { excluded_item_ids: ['p4', 'k1', 'kc2'] }],
  ['starred only', { starred_only: true }],
  ['projects off', { sections: [{ key: 'projects', detail: 'off', sort_order: 0 }] }],
  ['force anonymized', { force_anonymized: true }],
  ['per-section starred override', { starred_only: true, sections: [{ key: 'courses', detail: 'full', sort_order: 0, style: { starred_only: false } }] }],
]

describe('view-scoped reads match what the view exports', () => {
  for (const [name, over] of VIEWS) {
    it(`${name}`, () => {
      const store = viewStore()
      const view = makeView({ id: 'vv', ...over })
      store.views = [view]
      const client = applyView(store, view) as unknown as Rec
      const server = scopeToView(store as unknown as Rec, 'vv')!
      for (const key of ['projects', 'courses', 'key_qualifications', 'key_competencies']) {
        expect((server[key] as Rec[]).map((i) => i.id), `${name}: ${key}`)
          .toEqual((client[key] as Rec[]).map((i) => i.id))
      }
      // What the export would print as the customer is what the agent sees.
      for (const p of client.projects as Rec[]) {
        const shown = p.use_anonymized ? p.customer_anonymized : p.customer
        const agentSees = (server.projects as Rec[]).find((x) => x.id === p.id)!.customer
        expect(agentSees, `${name}: ${String(p.id)}`).toEqual(shown)
      }
    })
  }

  it('an unknown view grants nothing', () => {
    expect(scopeToView(viewStore() as unknown as Rec, 'nope')).toBeNull()
  })
})

describe('view settings (server/mcp/viewFormat.ts ↔ the view editor)', () => {
  it('knows the editor\'s languages, fonts, parts and roles', () => {
    expect([...AGENT_LOCALES].sort()).toEqual([...LOCALE_CODES].sort())
    expect([...FONT_IDS].sort()).toEqual(fontOptions().map((f) => f.id).sort())
    expect(PART_KEYS).toEqual(Object.fromEntries(Object.entries(SECTION_PARTS).map(([k, v]) => [k, v.parts.map((p) => p.key)])))
    expect(PART_ROLE_KEYS).toEqual(PART_ROLES.map((r) => r.role))
  })

  it('knows the header rows a view prints before any are stored, in the editor\'s order', () => {
    expect(DEFAULT_HEADER_ROWS).toEqual(defaultHeaderFields().map(({ key, show, same_line }) => ({ key, show, same_line })))
    expect([...HEADER_ROWS].sort()).toEqual(DEFAULT_HEADER_ROWS.map((r) => r.key).sort())
  })
})

describe('plain-field vocabularies (server/mcp/scalars.ts ↔ the editor)', () => {
  it('offers exactly the editor\'s categories, position types, employment and publication types', () => {
    expect([...ITEM_CATEGORIES].sort()).toEqual(COURSE_CATEGORIES.map((c) => c.value).sort())
    expect([...SCALAR_POSITION_TYPES].sort()).toEqual(POSITION_TYPES.map((t) => t.value).sort())
    expect([...SCALAR_EMPLOYMENT_TYPES].sort()).toEqual(EMPLOYMENT_TYPES.map((t) => t.value).sort())
    expect([...SCALAR_PUBLICATION_TYPES].sort()).toEqual(PUBLICATION_TYPES.map((t) => t.value).sort())
  })

  it('offers every field of every template, except the ones listed with their reason', () => {
    // A field in the data model but in no table is a field an agent cannot see or
    // write: the gap this table closed. Each leftover is listed with its reason.
    const NOT_OFFERED: Record<string, string[]> = {
      '*': ['sort_order', 'starred', 'disabled'],
      // Links, through the link op and get_items' skills/roles/industries.
      projects: ['industries', 'roles', 'skills'],
      // Retired fields nothing reads: a work item's old second description, the
      // profile label and key points (moved to Key competencies), and the
      // single presentation date that shape v13 turned into start/end.
      presentations: ['date'],
      work_experiences: ['description'],
      key_qualifications: ['label', 'key_points'],
    }
    for (const [section, spec] of Object.entries(ITEM_SPECS)) {
      const offered = new Set([
        ...AGENT_FIELDS[section].map((f) => f.key),
        ...scalarFieldsOf(section).map((f) => f.key),
        ...spec.dates,
        ...NOT_OFFERED['*'],
        ...(NOT_OFFERED[section] ?? []),
      ])
      for (const key of Object.keys(spec.template)) expect(offered.has(key), `${section}.${key} is not offered to agents`).toBe(true)
    }
  })
})
