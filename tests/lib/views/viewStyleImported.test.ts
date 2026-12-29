/**
 * Style values as an imported view can carry them: what the render boundary
 * lets through to the CSS, the PDF and the Word file, and what it falls back to.
 */
import { describe, it, expect } from 'vitest'
import {
  DEFAULT_VIEW_STYLE, deriveTokens, dividerSpec, linkLeadChoices, normalizeNoteAlign, normalizeNotePosition, normalizeNoteSpace,
  normalizeRoleSeparator, normalizeHeadingSeparator, normalizeTeamFormat, normalizeOngoingLabel, normalizeLinkLead,
  resolveSectionStyle, sectionHeadingText, sectionNote, MAX_FIT_STEP,
} from '../../../src/lib/views/viewStyle'
import type { DividerStyle } from '../../../shared/types'

const cc = (...codes: number[]) => String.fromCharCode(...codes)

describe('free text a view prints between or before facts', () => {
  const cleaners = { normalizeRoleSeparator, normalizeHeadingSeparator, normalizeTeamFormat, normalizeOngoingLabel, normalizeLinkLead }

  it('loses every control character, and nothing beside them', () => {
    for (const [name, clean] of Object.entries(cleaners)) {
      expect(clean(`a${cc(0x00, 0x1f, 0x7f, 0x80, 0x85, 0x9f)}b`), name).toBe('ab')
      expect(clean(`a${cc(0x20, 0x7e, 0xa0, 0xa1)}b`), name).toBe(`a${cc(0x20, 0x7e, 0xa0, 0xa1)}b`)
    }
  })

  it('is capped in length, a wording more generously than a separator', () => {
    const long = 'x'.repeat(200)
    expect(Object.values(cleaners).map((clean) => clean(long)?.length)).toEqual([12, 12, 40, 24, 40])
  })
})

describe('the spill fit\u2019s step', () => {
  const at = (fit_step: unknown) => {
    const { lineHeight, itemGapPx, itemGapTwips, sectionHeadingAfterPx, sectionHeadingAfterTwips } =
      deriveTokens({ ...DEFAULT_VIEW_STYLE, fit_step: fit_step as number })
    return { lineHeight, itemGapPx, itemGapTwips, sectionHeadingAfterPx, sectionHeadingAfterTwips }
  }

  it('tightens the line and every gap, no further than the last step', () => {
    expect(at(1)).toEqual({ lineHeight: 1.5, itemGapPx: 12, itemGapTwips: 123, sectionHeadingAfterPx: 9, sectionHeadingAfterTwips: 106 })
    expect(at(99)).toEqual(at(MAX_FIT_STEP))
    expect(at(MAX_FIT_STEP).lineHeight).toBe(1.4)
  })

  it('changes nothing for a step that is not a whole number above zero', () => {
    for (const bad of [0, -2, 1.5, NaN, Infinity, '2', null, undefined, {}]) expect(at(bad), String(bad)).toEqual(at(0))
    expect(at(0).lineHeight).toBe(1.55)
  })
})

describe('the note\u2019s choices', () => {
  it('pass every known value and fall back for anything else', () => {
    for (const v of ['below', 'beside', 'after']) expect(normalizeNotePosition(v)).toBe(v)
    for (const v of ['left', 'center', 'right']) expect(normalizeNoteAlign(v)).toBe(v)
    for (const v of ['tight', 'normal', 'loose']) expect(normalizeNoteSpace(v)).toBe(v)
    for (const bad of ['', 'toString', 'red;}', 3, null, ['left'], {}]) {
      expect([normalizeNotePosition(bad), normalizeNoteAlign(bad), normalizeNoteSpace(bad)]).toEqual(['below', 'left', 'normal'])
    }
  })

  it('reaches the note a section renders', () => {
    const at = (note_space: string) => sectionNote(resolveSectionStyle(DEFAULT_VIEW_STYLE, {
      note_text: { en: 'N' }, note_position: 'after', note_align: 'center', note_space: note_space as never,
    }), 'en')
    expect(at('tight')).toMatchObject({ position: 'after', align: 'center', gapScale: 0.5 })
    expect(at('toString')).toMatchObject({ gapScale: 1 })
  })
})

describe('linkLeadChoices', () => {
  it('offers a section its own wordings, then the general two', () => {
    const own = (key: string) => {
      const all = linkLeadChoices(key, undefined)
      expect(all.slice(-2), key).toEqual(['{read_more}', '{more_info}'])
      return all.slice(0, -2)
    }
    expect(own('projects')).toEqual(['{case_study}'])
    expect(own('work_experiences')).toEqual(['{website}'])
    expect(own('certifications')).toEqual(['{verify}'])
    expect(own('presentations')).toEqual(['{slides}', '{recording}'])
    expect(own('publications')).toEqual(['{read_online}'])
    expect(own('references')).toEqual(['{linkedin}'])
    expect(own('recommendations')).toEqual(['{linkedin}'])
    expect(own('courses')).toEqual([])
    expect(own('toString')).toEqual([])
  })

  it('also offers the wording an import stored from another section, once', () => {
    expect(linkLeadChoices('projects', '{verify}')).toEqual(['{case_study}', '{verify}', '{read_more}', '{more_info}'])
    expect(linkLeadChoices('projects', '{read_more}')).toEqual(['{case_study}', '{read_more}', '{more_info}'])
    expect(linkLeadChoices('projects', 'See the case:')).toEqual(['{case_study}', '{read_more}', '{more_info}'])
  })
})

describe('dividers', () => {
  it('write a valid eight-digit colour whatever the style', () => {
    const color = (divider_style: DividerStyle) => dividerSpec({ item_divider: true, divider_style }, '002E6E').colorCss
    expect((['line', 'thick', 'dashed', 'dotted', 'double', 'short', 'space'] as const).map(color))
      .toEqual(['#002E6E1a', '#002E6E1a', '#002E6E40', '#002E6E55', '#002E6E40', '#002E6E55', '#002E6E00'])
  })

  it('have no weight when switched off', () => {
    expect(dividerSpec({ item_divider: false, divider_style: 'thick' }, '002E6E')).toMatchObject({ kind: 'none', weightPt: 0 })
  })
})

describe('sectionHeadingText — a null language slot', () => {
  it('is passed over for the next language with text, then the label', () => {
    const at = (heading_text: Record<string, string | null>) =>
      sectionHeadingText(resolveSectionStyle(DEFAULT_VIEW_STYLE, { heading_text: heading_text as Record<string, string> }), 'Projects', 'en')
    expect(at({ no: null, dk: 'Projekter' })).toBe('Projekter')
    expect(at({ no: null })).toBe('Projects')
  })
})
