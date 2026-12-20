import { describe, it, expect, expectTypeOf } from 'vitest'
import { asFieldRow, fieldRowsNamed, sectionFieldRowsOf, sectionItemsOf, type SectionItem, type SectionRow } from '../src/lib/core/sectionRows'
import { sortItems } from '../src/lib/editor/sectionSort'
import { emptyStore, makeProject, makeSkill } from './fixtures'
import type { Project, ResumeStore, SectionKey, Skill } from '../shared/types'

describe('sectionItemsOf', () => {
  it('returns the section\'s own array, typed as that section\'s items', () => {
    const store = { ...emptyStore(), projects: [makeProject({ id: 'p1' })] }
    const items = sectionItemsOf(store, 'projects')
    expect(items).toBe(store.projects)
    expectTypeOf(items).toEqualTypeOf<readonly Project[]>()
  })

  it('reads a missing array as empty — the same empty value every time, so a selector stays stable', () => {
    const partial: Partial<ResumeStore> = {}
    const a = sectionItemsOf(partial, 'courses')
    const b = sectionItemsOf(partial, 'projects')
    expect(a).toEqual([])
    expect(a).toBe(b)
  })

  it('an item of ANY section is a SectionRow, so generic code needs no cast', () => {
    expectTypeOf<SectionItem<SectionKey>>().toMatchTypeOf<SectionRow>()
    expectTypeOf<SectionItem<'skills'>>().toEqualTypeOf<Skill>()
    const rows: readonly SectionRow[] = sectionItemsOf({ ...emptyStore(), skills: [makeSkill({ id: 's' })] }, 'skills')
    expect(rows.map((r) => r.id)).toEqual(['s'])
  })

  it('sorts a section whose items carry no sort_order (registry skills) by position in custom order', () => {
    const store = { ...emptyStore(), skills: [makeSkill({ id: 'b' }), makeSkill({ id: 'a' })] }
    const sorted = sortItems('skills', sectionItemsOf(store, 'skills'), 'custom', 'en')
    expect(sorted.map((s) => s.id)).toEqual(['b', 'a'])
  })
})

describe('field rows — reading items by field name', () => {
  it('keeps each row\'s identity, so a filter result can be matched back by reference', () => {
    const store = { ...emptyStore(), projects: [makeProject({ id: 'p1' })] }
    expect(sectionFieldRowsOf(store, 'projects')[0]).toBe(store.projects[0])
    expect(asFieldRow(store.projects[0])['id']).toBe('p1')
  })

  it('a section named by string reads only an own array of the store', () => {
    const store = { ...emptyStore(), courses: [] }
    expect(fieldRowsNamed(store, 'projects')).toBe(store.projects)
    for (const name of ['toString', 'constructor', 'resume', 'shape_version', 'nope']) {
      expect(fieldRowsNamed(store, name)).toEqual([])
    }
  })
})
