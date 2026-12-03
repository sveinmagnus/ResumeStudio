/**
 * The MCP server's mirrors of client logic, pinned to their originals.
 *
 * The server and client build trees are kept apart on purpose (CLAUDE.md §3),
 * so the agent layer carries its own copies of four client rules. A copy that
 * drifts fails here rather than in somebody's CV:
 *
 *  - the field map (`server/mcp/fields.ts` ↔ `src/lib/cvFields.ts`) — drift
 *    would let an agent rewrite a field the app treats as identity;
 *  - the item templates (`server/mcp/itemSpecs.ts` ↔ bulk-add's `make`) — drift
 *    would give an agent-added item a shape the editor does not expect;
 *  - the patch applier (`server/mcp/patches.ts` ↔ `src/lib/agentPatches.ts`) —
 *    the server applies apply-tier additions, the browser applies accepted
 *    proposals, and the two must do exactly the same thing;
 *  - view-scoped reads (`server/mcp/viewScope.ts` ↔ `applyView`) — drift would
 *    show a recruiter's agent something the view does not export.
 */

import { describe, it, expect } from 'vitest'
import { AGENT_FIELDS } from '../server/mcp/fields'
import { ITEM_SPECS } from '../server/mcp/itemSpecs'
import { VIEW_SECTION_KEYS } from '../server/mcp/ops'
import * as serverPatches from '../server/mcp/patches'
import * as clientPatches from '../src/lib/agentPatches'
import { scopeToView } from '../server/mcp/viewScope'
import { CV_FIELDS } from '../src/lib/cvFields'
import { BULK_SPECS } from '../src/lib/bulkImport'
import { SECTIONS } from '../src/lib/sections'
import { isExportableSection } from '../src/lib/viewSectionPlan'
import { applyView } from '../src/lib/viewFilter'
import { emptyStore, makeProject, makeView, makeKQ, makeKeyCompetency, makeCourse, makeSkill } from './fixtures'
import type { ResumeStore, ResumeView } from '../src/types'

type Rec = Record<string, unknown>

describe('field map', () => {
  it('names the same sections and fields, with the same prose/list flags, as cvFields', () => {
    expect(Object.keys(AGENT_FIELDS).sort()).toEqual(Object.keys(CV_FIELDS).sort())
    for (const [section, fields] of Object.entries(CV_FIELDS)) {
      expect(AGENT_FIELDS[section].map((f) => [f.key, f.prose, !!f.list]), section)
        .toEqual(fields.map((f) => [f.key, f.prose, !!f.list]))
    }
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
    const bulkKeys = BULK_SPECS.map((s) => s.key).filter((k) => k !== 'references').sort()
    expect(Object.keys(ITEM_SPECS).sort()).toEqual(bulkKeys)
    for (const spec of BULK_SPECS) {
      if (spec.key === 'references') continue
      const built = spec.make({}, ctx as never)
      const { id: _id, resume_id: _rid, _employer: _e, ...rest } = built as Rec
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
    link: { id: 'l1', skill_id: 's2', name: { en: 'Rust' }, duration_in_years: 0, offset_in_years: 0, total_duration_in_years: 0, sort_order: 0 },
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
    const c = clientPatches.applyPatches(base, p as clientPatches.Patch[])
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
    expect(clientPatches.applyPatches(base, stale as clientPatches.Patch[]).stale).toEqual([0, 1, 2, 3, 4, 5])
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
