/**
 * The item layout every render adapter shares (CLAUDE.md §7).
 *
 * Like `viewSectionPlan`, this module was reached only through viewFilter,
 * exporter, pdfExporter and viewText — each of which asserts its own output, so
 * a slot order was only ever checked as one detail of a rendered string, and
 * the mutation report read that as no coverage at all. What is asserted here is
 * the ordering itself: which slot leads, which separator joins two parts, and
 * where a full item's date lands, since getting one of those wrong moves all
 * four exports at once.
 */
import { describe, it, expect } from 'vitest'
import {
  slotsFor, summarySegments, summaryColumns, tabulatedColumns, fullItemLayout,
  summaryLayoutLabel, tabulatedShares, blockOrderOf, orderedSegments, segmentColumns, estimateTextWidthEm,
  tabStopsEm, lineSegments, orderedColumns, gridColumns, isTextColumn, TAB_GAP_EM, DEFAULT_BLOCK_ORDER,
} from '../../../src/lib/views/itemLayout'
import type { SummaryPart, SummaryView } from '../../../src/lib/views/sectionCatalog'
import type { FullLayout, SummaryLayout } from '../../../shared/types'

const view = (parts: SummaryPart[], sep: SummaryView['sep'] = '—'): SummaryView => ({ parts, sep })

/** The joined line an adapter would draw from the segments. */
const line = (v: SummaryView, layout: SummaryLayout): string =>
  summarySegments(v, layout).map((s) => s.joiner + s.text).join('')

describe('slotsFor', () => {
  it('gives each three-slot layout its order, with the role directly before the org', () => {
    // Where the role sat when it was part of the org slot, so a saved view
    // renders exactly as it did before the role became a slot of its own.
    expect(slotsFor('title-org-date')).toEqual(['title', 'role', 'org', 'date'])
    expect(slotsFor('title-date-org')).toEqual(['title', 'date', 'role', 'org'])
    expect(slotsFor('org-title-date')).toEqual(['role', 'org', 'title', 'date'])
    expect(slotsFor('org-date-title')).toEqual(['role', 'org', 'date', 'title'])
    expect(slotsFor('date-title-org')).toEqual(['date', 'title', 'role', 'org'])
    expect(slotsFor('date-org-title')).toEqual(['date', 'role', 'org', 'title'])
  })

  it('takes a four-slot layout as written', () => {
    expect(slotsFor('date-org-title-role')).toEqual(['date', 'org', 'title', 'role'])
  })

  it('falls back to the default order for a value outside the enum', () => {
    // Stored view JSON is untrusted input; an unknown layout must still render.
    const def = ['title', 'role', 'org', 'date']
    expect(slotsFor('sideways' as SummaryLayout)).toEqual(def)
    expect(slotsFor('title-title-org-date' as SummaryLayout)).toEqual(def)
    expect(slotsFor('toString' as SummaryLayout)).toEqual(def)
    expect(slotsFor('title-role-date' as SummaryLayout)).toEqual(def)
    expect(slotsFor(undefined)).toEqual(def)
  })

  it('labels a layout the way the picker writes it', () => {
    expect(summaryLayoutLabel('date-title-role-org')).toBe('Date → Title → Role → Org')
  })
})

describe('summarySegments', () => {
  const full = view([
    { key: 'title', value: 'Payments platform' },
    { key: 'role', value: 'Tech lead' },
    { key: 'org', value: 'Acme' },
    { key: 'start', value: '2021' },
    { key: 'end', value: '2023' },
  ])

  it('groups the parts into title, role, org and date, in the layout order', () => {
    expect(summarySegments(full, 'title-org-date').map((s) => s.slot))
      .toEqual(['title', 'role', 'org', 'date'])
    expect(summarySegments(full, 'date-org-title').map((s) => s.slot))
      .toEqual(['date', 'role', 'org', 'title'])
    expect(summarySegments(full, 'org-role-date-title').map((s) => s.slot))
      .toEqual(['org', 'role', 'date', 'title'])
  })

  it('leaves out the slots a view hides', () => {
    expect(line(full, 'title-org-date' as SummaryLayout))
      .toBe('Payments platform \u2022 Tech lead \u00b7 Acme \u00b7 2021 \u2013 2023')
    expect(summarySegments(full, 'title-org-date', new Set(['role', 'date'])).map((s) => s.text))
      .toEqual(['Payments platform', 'Acme'])
    expect(summaryColumns([full], 'title-org-date', new Set(['title']))).toEqual(['role', 'org', 'start', 'end'])
  })

  it('reads the same facts in whichever order the layout asks for', () => {
    expect(line(full, 'title-org-date')).toBe('Payments platform • Tech lead · Acme · 2021 – 2023')
    expect(line(full, 'title-date-org')).toBe('Payments platform • 2021 – 2023 · Tech lead · Acme')
    expect(line(full, 'org-title-date')).toBe('Tech lead · Acme · Payments platform · 2021 – 2023')
    expect(line(full, 'date-org-title')).toBe('2021 – 2023 · Tech lead · Acme · Payments platform')
  })

  it('joins a date range with a dash and slots with a middot', () => {
    const [role, org, date] = summarySegments(full, 'org-date-title')
    expect(role.text).toBe('Tech lead')
    expect(org.joiner + org.text).toBe(' \u00b7 Acme')
    expect(date.text).toBe('2021 \u2013 2023')
  })

  it('leaves the first segment without a joiner', () => {
    expect(summarySegments(full, 'title-org-date')[0].joiner).toBe('')
    expect(summarySegments(full, 'date-title-org')[0].joiner).toBe('')
  })

  it('uses the em-dash lead-in only for the segment that follows a leading title', () => {
    expect(summarySegments(full, 'title-org-date').map((s) => s.joiner))
      .toEqual(['', ' \u2022 ', ' \u00b7 ', ' \u00b7 '])
  })

  it('honours the descriptor separator when the title leads', () => {
    const colon = view(full.parts, ':')
    expect(summarySegments(colon, 'title-org-date').map((s) => s.joiner))
      .toEqual(['', ': ', ' \u00b7 ', ' \u00b7 '])
    // The separator is a title lead-in, not a general joiner.
    expect(summarySegments(colon, 'org-title-date').map((s) => s.joiner))
      .toEqual(['', ' \u00b7 ', ' \u00b7 ', ' \u00b7 '])
  })

  it('keeps the middot when the configured layout puts something before the title', () => {
    expect(summarySegments(full, 'date-title-org').map((s) => s.joiner))
      .toEqual(['', ' \u00b7 ', ' \u00b7 ', ' \u00b7 '])
  })

  it('leads with the title anyway when the layout\'s earlier slots are empty', () => {
    // Languages carry no date; a date-first layout must still read
    // "Norwegian — Native", not "· Native".
    const language = view([
      { key: 'title', value: 'Norwegian' },
      { key: 'org', value: 'Native' },
    ])
    expect(line(language, 'date-title-org')).toBe('Norwegian • Native')
  })

  it('drops a slot whose parts are all empty', () => {
    const noOrg = view([
      { key: 'title', value: 'Payments platform' },
      { key: 'role', value: '' },
      { key: 'org', value: '' },
      { key: 'date', value: '2023' },
    ])
    expect(summarySegments(noOrg, 'title-org-date').map((s) => s.slot)).toEqual(['title', 'date'])
    expect(line(noOrg, 'title-org-date')).toBe('Payments platform • 2023')
  })

  it('returns nothing at all for a summary with no values', () => {
    // No segment means no leading title to key the joiners off — the empty
    // case has to survive that lookup rather than throw.
    expect(summarySegments(view([]), 'title-org-date')).toEqual([])
    expect(summarySegments(view([{ key: 'title', value: '' }]), 'date-org-title')).toEqual([])
  })
})

describe('summaryColumns', () => {
  const rows: SummaryView[] = [
    view([
      { key: 'title', value: 'Payments platform' },
      { key: 'role', value: 'Tech lead' },
      { key: 'org', value: 'Acme' },
      { key: 'start', value: '2021' },
      { key: 'end', value: '2023' },
    ]),
    view([
      { key: 'title', value: 'Data mesh' },
      { key: 'date', value: '2020' },
    ]),
  ]

  it('columns every key present across the rows, in slot order', () => {
    expect(summaryColumns(rows, 'title-org-date'))
      .toEqual(['title', 'role', 'org', 'start', 'end', 'date'])
    expect(summaryColumns(rows, 'date-org-title'))
      .toEqual(['start', 'end', 'date', 'role', 'org', 'title'])
  })

  it('omits a key no row fills', () => {
    const titleOnly = [view([
      { key: 'title', value: 'Data mesh' },
      { key: 'role', value: '' },
      { key: 'org', value: '' },
      { key: 'start', value: '' },
      { key: 'end', value: '' },
      { key: 'date', value: '' },
    ])]
    expect(summaryColumns(titleOnly, 'title-org-date')).toEqual(['title'])
  })

  it('has no columns for no rows', () => {
    expect(summaryColumns([], 'title-org-date')).toEqual([])
  })
})

describe('tabulatedColumns', () => {
  it('slips a separator column between adjacent start and end dates', () => {
    expect(tabulatedColumns(['title', 'start', 'end']))
      .toEqual(['title', 'start', 'sep', 'end'])
  })

  it('leaves a start that no end follows alone', () => {
    // Nothing to range against — a dangling dash would read as an open end.
    expect(tabulatedColumns(['title', 'start'])).toEqual(['title', 'start'])
    expect(tabulatedColumns(['start', 'title', 'end'])).toEqual(['start', 'title', 'end'])
    expect(tabulatedColumns(['end', 'start'])).toEqual(['end', 'start'])
  })

  it('passes through columns with no dates', () => {
    expect(tabulatedColumns(['title', 'role', 'org'])).toEqual(['title', 'role', 'org'])
    expect(tabulatedColumns([])).toEqual([])
  })
})

describe('fullItemLayout', () => {
  const item = { meta: ['Acme', 'Tech lead'], date: '2021 – 2023' }

  it('puts the date last for the org-first layouts and first for the date-first ones', () => {
    expect(fullItemLayout(item, 'title-org-date').metaParts)
      .toEqual(['Acme', 'Tech lead', '2021 – 2023'])
    expect(fullItemLayout(item, 'lead-org-date').metaParts)
      .toEqual(['Acme', 'Tech lead', '2021 – 2023'])
    expect(fullItemLayout(item, 'title-date-org').metaParts)
      .toEqual(['2021 – 2023', 'Acme', 'Tech lead'])
    expect(fullItemLayout(item, 'lead-date-org').metaParts)
      .toEqual(['2021 – 2023', 'Acme', 'Tech lead'])
  })

  it('draws the details line above the title only for the lead layouts', () => {
    expect(fullItemLayout(item, 'title-org-date').metaFirst).toBe(false)
    expect(fullItemLayout(item, 'title-date-org').metaFirst).toBe(false)
    expect(fullItemLayout(item, 'lead-org-date').metaFirst).toBe(true)
    expect(fullItemLayout(item, 'lead-date-org').metaFirst).toBe(true)
  })

  it('drops the empty parts rather than rendering a bare separator', () => {
    const sparse = { meta: ['', 'Acme', ''], date: '' }
    expect(fullItemLayout(sparse, 'title-org-date').metaParts).toEqual(['Acme'])
    expect(fullItemLayout(sparse, 'title-date-org').metaParts).toEqual(['Acme'])
    expect(fullItemLayout({ meta: [], date: '' }, 'lead-org-date').metaParts).toEqual([])
  })

  it('falls back to the details-line-last order for a value outside the enum', () => {
    const out = fullItemLayout(item, 'sideways' as FullLayout)
    expect(out.metaParts).toEqual(['Acme', 'Tech lead', '2021 – 2023'])
    expect(out.metaFirst).toBe(false)
  })
})

describe('tabulatedShares', () => {
  const row = (title: string, org: string, start: string, end: string): SummaryView => view([
    { key: 'title', value: title }, { key: 'org', value: org },
    { key: 'start', value: start }, { key: 'end', value: end },
  ])

  it('gives the long text columns the room, not the dates', () => {
    const rows = [
      row('Core banking platform modernisation programme', 'Sparebank 1 SR-Bank ASA', 'Jan 2021', 'Jun 2023'),
      row('Data mesh', 'Gjensidige', 'Mar 2019', 'Present'),
    ]
    const cols = ['title', 'org', 'start', 'sep', 'end'] as const
    const [title, org, start, sep, end] = tabulatedShares(cols, rows)
    expect(title).toBeGreaterThan(org)
    expect(org).toBeGreaterThan(start)
    expect(start).toBeCloseTo(end, 2)
    expect(sep).toBeLessThan(start)
    expect(title + org + start + sep + end).toBeCloseTo(1, 6)
  })

  it('caps one very long entry so it cannot starve the other columns', () => {
    const rows = [row('x'.repeat(400), 'Acme', 'Jan 2021', 'Jun 2023')]
    const [title, org] = tabulatedShares(['title', 'org', 'start', 'end'], rows)
    expect(title).toBeLessThan(0.75)
    expect(org).toBeGreaterThan(0.08)
  })

  it('measures the longest LINE of a multi-line cell', () => {
    const lines = 'Understanding C2\nSpeaking C1\nWriting C1'
    const lang = view([{ key: 'title', value: 'Norwegian' }, { key: 'org', value: lines }])
    const [, org] = tabulatedShares(['title', 'org'], [lang])
    const flatRow = view([{ key: 'title', value: 'Norwegian' }, { key: 'org', value: lines.split('\n').join(' ') }])
    const [, flat] = tabulatedShares(['title', 'org'], [flatRow])
    expect(org).toBeLessThan(flat)
  })
})

// ─── The part-list path (a view that arranged its own parts) ─────────────────

/** A summary whose parts are already in the view's order. */
const ordered = (parts: SummaryPart[], over: Partial<SummaryView> = {}): SummaryView => ({ parts, sep: '—', ordered: true, ...over })
const drawn = (segs: Array<{ joiner: string; text: string }>): string => segs.map((s) => s.joiner + s.text).join('')

describe('blockOrderOf', () => {
  it('is the classic order for an item that orders nothing', () => {
    expect(blockOrderOf({})).toEqual([...DEFAULT_BLOCK_ORDER])
    expect(blockOrderOf({ blockOrder: [] })).toEqual([...DEFAULT_BLOCK_ORDER])
  })

  it('draws the item\'s own order first, then whatever it left out, and drops unknown blocks', () => {
    expect(blockOrderOf({ blockOrder: ['points', 'facts', 'nonsense', 'lead'] }))
      .toEqual(['points', 'facts', 'lead', 'body', 'tags', 'lines', 'links'])
  })

  it('keeps a repeated facts block — each one draws the next fact line', () => {
    expect(blockOrderOf({ blockOrder: ['facts', 'body', 'facts'] }))
      .toEqual(['facts', 'body', 'facts', 'lead', 'points', 'tags', 'lines', 'links'])
  })
})

describe('orderedSegments', () => {
  it('keeps the parts in the order given, one segment each, with their own bold', () => {
    const segs = orderedSegments(ordered([
      { key: 'org', value: 'Acme', part: 'customer', bold: true },
      { key: 'title', value: 'Platform', part: 'name', anchor: true },
    ]))
    expect(segs).toEqual([
      { slot: 'customer', text: 'Acme', bold: true, anchor: false, joiner: '' },
      { slot: 'name', text: 'Platform', bold: false, anchor: true, joiner: ' · ' },
    ])
  })

  it('introduces the second segment with the title separator only when the first is the anchor', () => {
    const parts: SummaryPart[] = [{ key: 'title', value: 'A', anchor: true }, { key: 'org', value: 'B' }, { key: 'role', value: 'C' }]
    expect(drawn(orderedSegments(ordered(parts)))).toBe('A • B · C')
    expect(drawn(orderedSegments(ordered(parts, { sep: ':' })))).toBe('A: B · C')
    expect(drawn(orderedSegments(ordered(parts, { headSep: ' | ' })))).toBe('A | B · C')
    expect(drawn(orderedSegments(ordered([{ key: 'org', value: 'B' }, { key: 'title', value: 'A', anchor: true }])))).toBe('B · A')
  })

  it('joins a date range\'s two ends with a dash, and other parts sharing an origin with a middot', () => {
    expect(drawn(orderedSegments(ordered([
      { key: 'title', value: 'A', anchor: true },
      { key: 'start', value: '2020', part: 'dates' },
      { key: 'end', value: '2022', part: 'dates' },
    ])))).toBe('A • 2020 – 2022')
    expect(drawn(orderedSegments(ordered([
      { key: 'org', value: 'X', part: 'orgs' },
      { key: 'org', value: 'Y', part: 'orgs' },
    ])))).toBe('X · Y')
  })

  it('a part repeated after another part is a new segment, not merged back', () => {
    const segs = orderedSegments(ordered([
      { key: 'org', value: 'X', part: 'a' }, { key: 'role', value: 'R', part: 'b' }, { key: 'org', value: 'Y', part: 'a' },
    ]))
    expect(segs.map((s) => s.text)).toEqual(['X', 'R', 'Y'])
  })

  it('drops an empty segment and an empty end, and the joiners follow what rendered', () => {
    expect(drawn(orderedSegments(ordered([
      { key: 'title', value: '', anchor: true },
      { key: 'start', value: '2020', part: 'dates' },
      { key: 'end', value: '', part: 'dates' },
      { key: 'org', value: 'Acme' },
    ])))).toBe('2020 · Acme')
  })

  it('carries a tab column only when it is not the first', () => {
    const segs = orderedSegments(ordered([{ key: 'title', value: 'A', col: 0 }, { key: 'org', value: 'B', col: 2 }]))
    expect('col' in segs[0]).toBe(false)
    expect(segs[1].col).toBe(2)
  })
})

describe('segmentColumns', () => {
  const parts: SummaryPart[] = [
    { key: 'title', value: 'Name', anchor: true, bold: true },
    { key: 'org', value: 'Client' },
    { key: 'start', value: '2020', part: 'd', col: 1 },
    { key: 'end', value: '2021', part: 'd', col: 1 },
    { key: 'role', value: 'Lead', col: 1 },
  ]

  it('is null for a line without tab stops', () => {
    expect(segmentColumns(ordered(parts), orderedSegments(ordered(parts)))).toBeNull()
    expect(segmentColumns(ordered(parts, { tabCols: 1 }), orderedSegments(ordered(parts)))).toBeNull()
  })

  it('splits at the stops, each column joining its own segments as a line would', () => {
    const v = ordered(parts, { tabCols: 2 })
    const cols = segmentColumns(v, orderedSegments(v))!
    expect(cols.map(drawn)).toEqual(['Name • Client', '2020 – 2021 · Lead'])
  })

  it('a column that opens on a non-anchor uses middots throughout', () => {
    const v = ordered([{ key: 'org', value: 'X' }, { key: 'title', value: 'T', anchor: true }, { key: 'role', value: 'R', col: 1 }], { tabCols: 2 })
    expect(segmentColumns(v, orderedSegments(v))!.map(drawn)).toEqual(['X · T', 'R'])
  })

  it('clamps a column past the last into the last, and a negative one into the first', () => {
    const v = ordered([{ key: 'title', value: 'A', col: -3 }, { key: 'org', value: 'B', col: 9 }], { tabCols: 3 })
    expect(segmentColumns(v, orderedSegments(v))!.map(drawn)).toEqual(['A', '', 'B'])
  })
})

describe('estimateTextWidthEm', () => {
  it('weighs each character by its class', () => {
    expect(estimateTextWidthEm('')).toBe(0)
    expect(estimateTextWidthEm('i')).toBeCloseTo(0.3)
    expect(estimateTextWidthEm(' ')).toBeCloseTo(0.3)
    expect(estimateTextWidthEm('m')).toBeCloseTo(0.85)
    expect(estimateTextWidthEm('W')).toBeCloseTo(0.85)
    expect(estimateTextWidthEm('7')).toBeCloseTo(0.56)
    expect(estimateTextWidthEm('A')).toBeCloseTo(0.68)
    expect(estimateTextWidthEm('a')).toBeCloseTo(0.53)
    expect(estimateTextWidthEm('ø')).toBeCloseTo(0.53)
    expect(estimateTextWidthEm('Ø')).toBeCloseTo(0.68)
    expect(estimateTextWidthEm('Ai7m ')).toBeCloseTo(0.68 + 0.3 + 0.56 + 0.85 + 0.3)
  })

  it('counts an astral character once, and bold a little wider', () => {
    expect(estimateTextWidthEm('\u{1F600}')).toBeCloseTo(0.53)
    expect(estimateTextWidthEm('ab', true)).toBeCloseTo(1.06 * 1.08)
  })
})

describe('tabStopsEm', () => {
  it('is null when no summary has stops', () => {
    expect(tabStopsEm([])).toBeNull()
    expect(tabStopsEm([ordered([{ key: 'title', value: 'A' }])])).toBeNull()
    expect(tabStopsEm([ordered([{ key: 'title', value: 'A' }], { tabCols: 1 })])).toBeNull()
  })

  it('puts each stop past the widest entry of every column before it', () => {
    const rows = [
      ordered([{ key: 'title', value: 'aa', anchor: true }, { key: 'org', value: 'a', col: 1 }, { key: 'role', value: 'x', col: 2 }], { tabCols: 3 }),
      ordered([{ key: 'title', value: 'aaaa', anchor: true }, { key: 'org', value: 'aaaaaa', col: 1 }, { key: 'role', value: 'x', col: 2 }], { tabCols: 3 }),
    ]
    const stops = tabStopsEm(rows)!
    expect(stops).toHaveLength(2)
    expect(stops[0]).toBeCloseTo(4 * 0.53 + TAB_GAP_EM)
    expect(stops[1]).toBeCloseTo(stops[0] + 6 * 0.53 + TAB_GAP_EM)
  })

  it('counts the joiners and the bold inside a column', () => {
    const v = ordered([
      { key: 'title', value: 'aa', anchor: true, bold: true },
      { key: 'org', value: 'a' },
      { key: 'role', value: 'x', col: 1 },
    ], { tabCols: 2 })
    expect(tabStopsEm([v])![0]).toBeCloseTo(2 * 0.53 * 1.08 + estimateTextWidthEm(' • ') + 0.53 + TAB_GAP_EM)
  })

  it('takes the stop count from the summary with the most columns', () => {
    const rows = [
      ordered([{ key: 'title', value: 'a' }], { tabCols: 2 }),
      ordered([{ key: 'title', value: 'a' }, { key: 'org', value: 'b', col: 2 }], { tabCols: 3 }),
    ]
    expect(tabStopsEm(rows)).toHaveLength(2)
  })
})

describe('lineSegments', () => {
  const parts: SummaryPart[] = [{ key: 'org', value: 'Acme' }, { key: 'title', value: 'Platform', anchor: true, bold: true }]

  it('follows the part list for an ordered summary, whatever the slot layout says', () => {
    expect(lineSegments(ordered(parts), 'title-role-org-date').map((s) => s.text)).toEqual(['Acme', 'Platform'])
  })

  it('follows the slot layout otherwise, with the title as the bold anchor', () => {
    const segs = lineSegments(view(parts), 'title-role-org-date')
    expect(segs.map((s) => [s.text, s.bold, s.anchor])).toEqual([['Platform', true, true], ['Acme', false, false]])
  })
})

describe('orderedColumns / gridColumns', () => {
  it('takes the columns in the order the rows carry them, each with its bold', () => {
    const rows = [
      ordered([{ key: 'org', value: 'A', bold: true }, { key: 'title', value: 'T' }]),
      ordered([{ key: 'org', value: 'B' }, { key: 'title', value: 'U', bold: true }]),
    ]
    expect(orderedColumns(rows)).toEqual([{ key: 'org', bold: true }, { key: 'title', bold: false }])
  })

  it('slots a key a later row adds right after the column it follows in that row', () => {
    const rows = [
      ordered([{ key: 'title', value: 'T' }, { key: 'date', value: '2020' }]),
      ordered([{ key: 'title', value: 'U' }, { key: 'org', value: 'O' }, { key: 'date', value: '2021' }]),
    ]
    expect(orderedColumns(rows).map((c) => c.key)).toEqual(['title', 'org', 'date'])
  })

  it('a row whose first key is new puts it first', () => {
    const rows = [
      ordered([{ key: 'title', value: 'T' }]),
      ordered([{ key: 'org', value: 'O' }, { key: 'title', value: 'U' }]),
    ]
    expect(orderedColumns(rows).map((c) => c.key)).toEqual(['org', 'title'])
  })

  it('leaves out a key no row fills', () => {
    expect(orderedColumns([ordered([{ key: 'title', value: 'T' }, { key: 'org', value: '' }])]).map((c) => c.key)).toEqual(['title'])
  })

  it('uses the part list when any row has one, else the slot layout with a bold title', () => {
    const plain = [view([{ key: 'org', value: 'O' }, { key: 'title', value: 'T' }])]
    expect(gridColumns(plain, 'title-role-org-date')).toEqual([{ key: 'title', bold: true }, { key: 'org', bold: false }])
    expect(gridColumns([...plain, ordered([{ key: 'org', value: 'P' }])], 'title-role-org-date').map((c) => c.key)).toEqual(['org', 'title'])
  })
})

describe('isTextColumn', () => {
  it.each([
    ['title', true], ['role', true], ['org', true], ['start', false], ['end', false], ['date', false], ['sep', false],
  ] as const)('%s → %s', (c, out) => { expect(isTextColumn(c)).toBe(out) })
})
