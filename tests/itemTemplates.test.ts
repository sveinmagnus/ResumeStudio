/**
 * One shape for a new item, whoever makes it. The section editors build from
 * `newItem` (pinned against the real editors in `components/newItemShape.test.tsx`);
 * this file pins the factory itself and the agent path (`add_item`, `create_view`),
 * so an item an agent adds carries exactly the keys an item the person adds does.
 */
import { describe, it, expect } from 'vitest'
import {
  TEMPLATE_SECTIONS, itemTemplate, newItem, newIndustry, newRole, newSkill, newViewBase, type TemplateSection,
} from '../shared/itemTemplates'
import { resolveOp, type OpContext } from '../server/mcp/ops'
import { ITEM_SPECS } from '../server/mcp/itemSpecs'
import { newView } from '../src/lib/views/newView'
import { emptyStore, makeResume, makeView } from './fixtures'

type Rec = Record<string, unknown>
const keys = (o: object) => Object.keys(o).sort()

describe('newItem', () => {
  it.each(TEMPLATE_SECTIONS)('%s: the template plus its id, nothing else', (section) => {
    const item = newItem(section, 'i1') as unknown as Rec
    expect(item.id).toBe('i1')
    expect(keys(item)).toEqual(keys({ id: 0, ...itemTemplate(section) }))
  })

  it('hands out fresh arrays and objects, never the template\'s own', () => {
    const a = newItem('projects', 'a')
    const b = newItem('projects', 'b')
    a.skills.push({ id: 's', skill_id: 's', name: {}, sort_order: 0 } as never)
    a.customer.en = 'Acme'
    expect(b.skills).toEqual([])
    expect(b.customer).toEqual({})
    expect(itemTemplate('projects').skills).toEqual([])
  })

  it('every sortable section starts with sort_order, so addItem can place it at the top', () => {
    for (const section of TEMPLATE_SECTIONS) {
      if (section === 'references') continue
      expect(newItem(section, 'i'), section).toHaveProperty('sort_order', 0)
    }
  })

  it('a new industry has the registry entry shape', () => {
    expect(newIndustry('x', { en: 'Energy' }, 3)).toEqual({
      id: 'x', name: { en: 'Energy' }, sort_order: 3, disabled: false,
    })
  })
})

function ctx(): OpContext {
  const s = emptyStore() as unknown as Rec
  s.resume = makeResume({ id: 'r1', supported_locales: ['en'] })
  s.views = [makeView({ id: 'v1', name: 'Base', sort_order: -2 })]
  return { data: s, locales: ['en'], primary: 'en', writableLocales: null, ownUnreviewed: new Map() }
}

/** The one text field each section's add_item needs, so the op resolves. */
const TITLE_FIELD: Record<string, string> = {
  projects: 'customer', work_experiences: 'employer', positions: 'name', educations: 'school',
  courses: 'name', certifications: 'name', presentations: 'title', publications: 'title',
  honor_awards: 'name', recommendations: 'recommender_title', key_qualifications: 'tag_line',
  key_competencies: 'title', spoken_languages: 'name', references: 'name', cover_letters: 'name',
  skills: 'name', roles: 'name', industries: 'name', skill_categories: 'name',
}

/** What the editor builds for the sections the shared templates leave out. */
const EDITOR_KEYS: Record<string, string[]> = {
  cover_letters: ['body', 'closing', 'company', 'created_at', 'greeting', 'id', 'name', 'place_dated', 'posting', 'recipient', 'role_applied', 'updated_at', 'view_id'],
  skills: keys(newSkill('i', {}, 'now')),
  roles: keys(newRole('i', {}, 0)),
  industries: keys(newIndustry('i', {}, 0)),
  skill_categories: ['id', 'name', 'sort_order'],
}

describe('an agent\'s add_item builds the same item as newItem', () => {
  it.each(Object.keys(ITEM_SPECS))('%s', (section) => {
    const r = resolveOp(ctx(), { op: 'add_item', section, fields: { [TITLE_FIELD[section]]: 'X' } })
    if (!r.ok) throw new Error(r.error)
    const insert = r.resolved.patches.find((p) => p.kind === 'insert_item')
    if (!insert || insert.kind !== 'insert_item') throw new Error('no insert_item patch')
    expect(keys(insert.item)).toEqual(EDITOR_KEYS[section] ?? keys(newItem(section as TemplateSection, 'i')))
  })
})

describe('a new view', () => {
  it('the browser\'s view carries every base field and lands at the top of the list', () => {
    const v = newView('v', '2026-01-01T00:00:00.000Z', { name: 'N' })
    for (const k of keys(newViewBase('v', 'now'))) expect(v, k).toHaveProperty(k)
    expect(v.sort_order).toBe(0)
    expect(v.style).toBeDefined()
    expect(v.header.fields.length).toBeGreaterThan(0)
  })

  it('an agent\'s create_view has the base fields and sorts above the existing views', () => {
    const r = resolveOp(ctx(), { op: 'create_view', name: 'Agent view' })
    if (!r.ok) throw new Error(r.error)
    const insert = r.resolved.patches[0]
    if (insert.kind !== 'insert_view') throw new Error('no insert_view patch')
    for (const k of keys(newViewBase('v', 'now'))) expect(insert.view, k).toHaveProperty(k)
    expect(insert.view.name).toBe('Agent view')
    expect(insert.view.sort_order).toBe(-3)
  })
})
