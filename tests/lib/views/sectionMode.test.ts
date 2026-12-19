import { describe, it, expect } from 'vitest'
import { sectionModes, sectionModeOf, tabulatesNow, withSectionMode } from '../../../src/lib/views/sectionMode'
import type { ViewSection } from '../../../shared/types'

const sec = (over: Partial<ViewSection> = {}): ViewSection =>
  ({ key: 'courses', detail: 'summary', sort_order: 0, ...over }) as ViewSection

describe('sectionModes', () => {
  it('offers no Tabulated where there is no grid: the profile, a quote, the matrix', () => {
    expect(sectionModes('key_qualifications')).toEqual(['off', 'summary', 'full'])
    expect(sectionModes('recommendations')).toEqual(['off', 'summary', 'full'])
    expect(sectionModes('skill_matrix')).toEqual(['off', 'summary', 'full'])
    expect(sectionModes('courses')).toEqual(['off', 'tabulated', 'summary', 'full'])
  })
})

// The view's "Summary sections: Tabulated" is inherited by every section that
// has no setting of its own. The mode shown has to read it the same way the
// exports do, or a section printing as a grid shows as Summary.
describe('sectionModeOf — the view-wide setting counts', () => {
  it('shows Tabulated for a section inheriting the view\u2019s columns', () => {
    expect(sectionModeOf(sec(), true)).toBe('tabulated')
    expect(sectionModeOf(sec(), false)).toBe('summary')
  })

  it('lets the section\u2019s own setting win either way', () => {
    expect(sectionModeOf(sec({ style: { tabulate: false } }), true)).toBe('summary')
    expect(sectionModeOf(sec({ style: { tabulate: true } }), false)).toBe('tabulated')
  })

  it('never shows Tabulated for a section that cannot tabulate', () => {
    expect(sectionModeOf(sec({ key: 'recommendations' }), true)).toBe('summary')
    expect(tabulatesNow({ key: 'skill_matrix' }, true)).toBe(false)
  })

  it('reads Off and Full from the detail alone', () => {
    expect(sectionModeOf(sec({ detail: 'off' }), true)).toBe('off')
    expect(sectionModeOf(sec({ detail: 'full' }), true)).toBe('full')
  })
})

describe('withSectionMode — choosing a mode really changes it', () => {
  it('Summary in a Tabulated view writes tabulate:false — clearing it handed it back to the view', () => {
    const out = withSectionMode(sec(), 'summary', true)
    expect(out.detail).toBe('summary')
    expect(out.style?.tabulate).toBe(false)
    expect(sectionModeOf(out, true)).toBe('summary')
  })

  it('leaves no setting behind where the view already says the same', () => {
    expect(withSectionMode(sec({ style: { tabulate: false } }), 'tabulated', true).style).toBeUndefined()
    expect(withSectionMode(sec({ style: { tabulate: true } }), 'summary', false).style).toBeUndefined()
  })

  it('Tabulated in a lines view writes tabulate:true', () => {
    const out = withSectionMode(sec(), 'tabulated', false)
    expect(out.style?.tabulate).toBe(true)
    expect(sectionModeOf(out, false)).toBe('tabulated')
  })

  it('keeps every other style setting', () => {
    const out = withSectionMode(sec({ style: { density: 'compact' } }), 'summary', true)
    expect(out.style).toEqual({ density: 'compact', tabulate: false })
  })

  it('round-trips every offered mode for every kind of section', () => {
    for (const key of ['courses', 'recommendations', 'skill_matrix', 'key_qualifications']) {
      for (const viewTab of [true, false]) {
        for (const mode of sectionModes(key)) {
          expect(sectionModeOf(withSectionMode(sec({ key }), mode, viewTab), viewTab), `${key} ${mode} ${viewTab}`).toBe(mode)
        }
      }
    }
  })
})
