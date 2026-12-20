/**
 * The migration chain against WHOLE documents in the shapes older builds
 * actually stored (`tests/fixtures/shapes/*.json`, frozen — a new shape gets a
 * new file, an old file is never edited to fit). `migrate.test.ts` proves each
 * step on a store built in code; this proves the chain composes, end to end,
 * on documents nobody built with the current types in hand — and that the
 * server's read boundary hands every one of them out in the current shape.
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { migrateStore, CURRENT_SHAPE_VERSION } from '../../shared/migrate'
import { createResumeDb, SYSTEM_VIEWER } from '../../server/persistence/db'
import type { ResumeStore } from '../../shared/types'

const DIR = path.join(__dirname, '..', 'fixtures', 'shapes')
const load = (name: string): ResumeStore =>
  JSON.parse(fs.readFileSync(path.join(DIR, name), 'utf8')) as ResumeStore
const FILES = fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).sort()

type Rec = Record<string, unknown>

/** Every key path in `value` whose last segment is `key`. */
function pathsWithKey(value: unknown, key: string, at = '$'): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => pathsWithKey(v, key, `${at}[${i}]`))
  if (!value || typeof value !== 'object') return []
  return Object.entries(value as Rec).flatMap(([k, v]) =>
    [...(k === key ? [`${at}.${k}`] : []), ...pathsWithKey(v, key, `${at}.${k}`)])
}

describe('golden old-shape documents', () => {
  it('has fixtures to run', () => {
    expect(FILES.length).toBeGreaterThanOrEqual(3)
  })

  for (const file of FILES) {
    describe(`fixture ${file}`, () => {
      it('migrates to the current stamp with nothing a step consumes left behind', () => {
        const out = migrateStore(load(file))
        expect(out.shape_version).toBe(CURRENT_SHAPE_VERSION)
        for (const key of ['skill_tags', 'technology_categories', 'profile_id', 'title_override', 'resume_id', 'include_photo']) {
          expect(pathsWithKey(out, key), key).toEqual([])
        }
        for (const view of out.views) expect('introduction' in view).toBe(false)
        for (const p of out.projects) {
          expect('industry' in p).toBe(false)
          for (const link of p.skills) expect(Object.keys(link)).not.toContain('duration_in_years')
        }
        expect(Array.isArray(out.cover_letters)).toBe(true)
      })

      it('is idempotent: a second pass changes nothing', () => {
        const once = migrateStore(load(file))
        expect(migrateStore(once)).toBe(once)
        expect(JSON.parse(JSON.stringify(migrateStore({ ...once, shape_version: 1 })))).toEqual(
          JSON.parse(JSON.stringify(once)),
        )
      })

      it('leaves the server read boundary in the current shape', () => {
        const db = createResumeDb(':memory:')
        const meta = db.createResume(SYSTEM_VIEWER, { name: file, data: load(file) })
        const read = db.getResume(SYSTEM_VIEWER, meta.id)!
        expect(read.data.shape_version).toBe(CURRENT_SHAPE_VERSION)
        expect(pathsWithKey(read.data, 'skill_tags')).toEqual([])
      })
    })
  }

  it('v1: every legacy structure lands where the current shape keeps it', () => {
    const out = migrateStore(load('v1-unstamped.json'))

    // Free-text industries interned once, case-insensitively, and linked.
    expect(out.industries).toHaveLength(1)
    const banking = out.industries[0]
    expect(out.projects.map((p) => p.industries.map((i) => i.industry_id))).toEqual([[banking.id], [banking.id]])

    // Per-role prose folded into the project; the role is a bare link again.
    const p1 = out.projects[0]
    expect(p1.long_description.en).toContain('Led a team of six.')
    expect(Object.keys(p1.roles[0]).sort()).toEqual(['disabled', 'id', 'name', 'role_id', 'sort_order'])

    // Key points became competencies (the empty one is dropped).
    expect(out.key_qualifications[0].key_points).toEqual([])
    expect(out.key_competencies.map((c) => c.title.en)).toEqual(['Delivery'])
    expect(Array.isArray(out.key_qualifications[0].competency_ids)).toBe(true)

    // Employment: one role link becomes a list; company size seeds the national one.
    expect(out.work_experiences[0].role_ids).toEqual(['ro1'])
    expect(out.work_experiences[0].company_size_national).toBe('500')

    // Showcase membership wins and highlights; free-text categories become entities.
    const cats = new Map((out.skill_categories ?? []).map((c) => [c.id, c.name.en]))
    const [k8s, go] = out.skills
    expect(cats.get(k8s.category_id ?? '')).toBe('Cloud')
    expect(k8s.is_highlighted).toBe(true)
    expect(cats.get(go.category_id ?? '')).toBe('Languages')
    for (const s of out.skills) expect('category' in s).toBe(false)

    expect(out.recommendations[0].recommender_title).toEqual({ en: 'CTO' })
    expect(out.courses[0]).toMatchObject({ start: null, end: { year: 2021, month: 6 } })
  })

  it('v8: bundles, date ranges, the unpinned font and the lifted title', () => {
    const out = migrateStore(load('v8.json'))
    expect(out.key_qualifications[0].competency_ids).toEqual(['kc1', 'kc2'])
    expect(out.courses[0]).toMatchObject({ start: null, end: { year: 2022, month: 2 } })
    expect(out.presentations[0]).toMatchObject({ start: null, end: { year: 2023, month: 9 } })
    const view = out.views[0]
    expect(view.style?.heading_font).toBe('inherit')
    expect(view.profile?.tag_line).toEqual({ en: 'Data lead' })
  })

  it('v14: the view title and introduction join its profile package', () => {
    const view = migrateStore(load('v14.json')).views[0]
    expect(view.profile?.tag_line).toEqual({ en: 'Design lead' })
    expect(view.profile?.summary_short?.en).toContain('Hello agencies.')
  })
})
