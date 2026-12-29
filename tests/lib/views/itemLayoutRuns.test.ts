/**
 * The runs of text every target prints: a quote's name line, joined and merged
 * runs, and what a summary carries onto its segments and grid columns.
 */
import { describe, it, expect } from 'vitest'
import {
  attributionRuns, mergeRuns, joinedRuns, summaryRows, isEmptySummary, orderedSegments, orderedColumns, tabulatedShares, slotsFor,
} from '../../../src/lib/views/itemLayout'
import type { SummaryPart, SummaryView } from '../../../src/lib/views/sectionCatalog'

const view = (parts: SummaryPart[]): SummaryView => ({ parts, sep: '—' })

describe('slotsFor — a layout holding one unknown slot', () => {
  it('is refused whole rather than printed with a gap', () => {
    for (const bad of ['title-evil-date', 'title-org-evil', 'title-org-date-evil', null]) {
      expect(slotsFor(bad), String(bad)).toEqual(['title', 'role', 'org', 'date'])
    }
  })
})

describe('attributionRuns', () => {
  it('reads an attribution without per-part weights as one plain run', () => {
    expect(attributionRuns({ attribution: 'Jane, CTO', attributionMeta: ['May 2024'] })).toEqual([
      { text: 'Jane, CTO', bold: false }, { text: ' · ', bold: false }, { text: 'May 2024', bold: false },
    ])
    expect(attributionRuns({ attribution: '', attributionMeta: [] })).toEqual([])
  })

  it('leaves no separator behind for an empty part, and keeps each fact\u2019s own look', () => {
    expect(attributionRuns({
      attribution: '', attributionSegs: [{ text: '', bold: true }, { text: 'Jane', bold: true }, { text: 'CTO', bold: false }],
      attributionMeta: ['', '(client)', '2024'], attributionMetaBold: [true, false, true], attributionMetaItalic: [false, true, false],
    })).toEqual([
      { text: 'Jane', bold: true }, { text: ', ', bold: false }, { text: 'CTO', bold: false },
      { text: ' · ', bold: false }, { text: '(client)', bold: false, italic: true },
      { text: ' · ', bold: false }, { text: '2024', bold: true },
    ])
  })
})

describe('mergeRuns and joinedRuns', () => {
  it('merge neighbours of one weight and slant only', () => {
    expect(mergeRuns([
      { text: 'a', bold: false }, { text: '', bold: true }, { text: 'b', bold: false },
      { text: 'c', bold: true }, { text: 'd', bold: true, italic: true }, { text: 'e', bold: true, italic: true },
    ])).toEqual([{ text: 'ab', bold: false }, { text: 'c', bold: true }, { text: 'de', bold: true, italic: true }])
  })

  it('put a plain joiner between runs, never before the first', () => {
    expect(joinedRuns([{ text: 'a', bold: true }, { text: 'b', bold: true }], ' · ')).toEqual([
      { text: 'a', bold: true }, { text: ' · ', bold: false }, { text: 'b', bold: true },
    ])
    expect(joinedRuns([{ text: 'a', bold: false }, { text: 'b', bold: false }], ' · ')).toEqual([{ text: 'a · b', bold: false }])
    expect(joinedRuns([], ' · ')).toEqual([])
  })
})

describe('a grid\u2019s summary read as lines', () => {
  it('is one line a step under the body, or nothing when no part has text', () => {
    const parts = [{ key: 'title', value: 'K8s' }]
    expect(summaryRows(view(parts))).toEqual([{ kind: 'line', parts, size: -1 }])
    expect(summaryRows(view([{ key: 'title', value: '' }]))).toEqual([])
    expect(isEmptySummary(view(parts))).toBe(false)
    expect(isEmptySummary(view([]))).toBe(true)
  })
})

describe('what a segment and a column carry', () => {
  it('a segment keeps italic, the trailing mark and a tag list', () => {
    const [title, skills, short] = orderedSegments(view([
      { key: 'title', value: 'Cloud', anchor: true }, { key: 'org', value: 'AWS, GCP', list: ['AWS', 'GCP'], italic: true },
      { key: 'short', value: 'Since 2015', trail: true },
    ]))
    expect(title).toEqual({ slot: 'title', text: 'Cloud', bold: false, anchor: true, joiner: '' })
    expect(skills).toMatchObject({ italic: true, list: ['AWS', 'GCP'] })
    expect(short).toMatchObject({ trail: true, joiner: ' • ' })
  })

  it('a column keeps its italic', () => {
    expect(orderedColumns([view([{ key: 'title', value: 'x', bold: true }, { key: 'org', value: 'y', italic: true }])]))
      .toEqual([{ key: 'title', bold: true }, { key: 'org', bold: false, italic: true }])
  })
})

describe('tabulatedShares — short columns', () => {
  it('weighs a date by its text plus one, the range marker by a sliver, and copes with a row missing one', () => {
    const rows = [view([{ key: 'title', value: 'x'.repeat(20) }, { key: 'start', value: 'Jan 2020' }]), view([{ key: 'title', value: 'y' }])]
    const [title, start, sep, end] = tabulatedShares(['title', 'start', 'sep', 'end'], rows)
    expect(start / title).toBeCloseTo(9 / 20)
    expect(sep / title).toBeCloseTo(1.5 / 20)
    // An empty date column still holds a year.
    expect(end / title).toBeCloseTo(5 / 20)
  })
})
