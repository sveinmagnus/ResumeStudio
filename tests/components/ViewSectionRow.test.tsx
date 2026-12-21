import { describe, it, expect } from 'vitest'
import { sectionConfigChips } from '../../src/components/editor/views/ViewSectionRow'
import { DEFAULT_VIEW_STYLE } from '../../src/lib/views/styleScales'
import type { ViewSection, SectionStyle } from '../../shared/types'

const full = (style: SectionStyle): ViewSection =>
  ({ key: 'projects', detail: 'full', style }) as ViewSection

describe('sectionConfigChips: the full item group order', () => {
  it('names a stored details_first in the group vocabulary while no groups are stored', () => {
    expect(sectionConfigChips(full({ details_first: true }), DEFAULT_VIEW_STYLE)).toContain('Details group first')
  })

  it('drops details_first once groups are stored, since it is never read again', () => {
    const chips = sectionConfigChips(full({
      details_first: true,
      full_groups: [{ id: 'heading' }, { id: 'details' }],
    } as SectionStyle), DEFAULT_VIEW_STYLE)
    expect(chips).toContain('Arranged groups')
    expect(chips).not.toContain('Details group first')
    expect(chips).not.toContain('Details first')
  })

  it('says when a summary\u2019s groups are arranged, but not over a grid, which has none', () => {
    const summary = (tabulate: boolean): ViewSection =>
      ({ key: 'projects', detail: 'summary', style: { tabulate, summary_groups: [{ id: 'details' }] } }) as ViewSection
    expect(sectionConfigChips(summary(false), DEFAULT_VIEW_STYLE)).toContain('Arranged groups')
    expect(sectionConfigChips(summary(true), DEFAULT_VIEW_STYLE)).not.toContain('Arranged groups')
  })

  it('shows neither on an untouched full section', () => {
    expect(sectionConfigChips(full({}), DEFAULT_VIEW_STYLE)).toEqual([])
  })
})
