import { describe, it, expect } from 'vitest'
import {
  SECTION_PARTS, normalizeParts, defaultFullParts, defaultSummaryParts, resolveParts,
  buildFull, buildSummary, sectionParts, type PartLayout,
} from '../src/lib/itemParts'
import { DEFAULT_VIEW_STYLE } from '../src/lib/viewStyle'

const layout = (parts: Array<[string, { show?: boolean; bold?: boolean; head?: boolean }?]>, detailsFirst = false): PartLayout => ({
  parts: parts.map(([key, o = {}]) => ({ key, show: o.show ?? true, bold: !!o.bold, head: !!o.head })),
  detailsFirst,
})

const projectValues = {
  name: 'Payments platform', customer: 'Acme', roles: 'Architect', industries: 'Banking',
  location: 'Norway', team: 'Team of 5', allocation: '80% allocation',
  dates: { range: 'Jan 2022 – Jun 2023', start: 'Jan 2022', end: 'Jun 2023' },
  short: 'Rebuilt settlement', description: '<p>Long</p>',
  highlights: [{ label: '', body: 'Cut time 40%' }], skills: ['Kotlin'],
  link: [{ href: 'https://case.example/', text: 'case.example' }],
}

describe('the part declarations', () => {
  it('declare every part once per section, and never a block in the heading', () => {
    for (const [key, sp] of Object.entries(SECTION_PARTS)) {
      const keys = sp.parts.map((p) => p.key)
      expect(new Set(keys).size, key).toBe(keys.length)
      for (const p of sp.parts) if (p.head) expect(p.kind, `${key}.${p.key}`).toBe('inline')
    }
  })

  it('reads an inherited key as no section, not a function', () => {
    expect(sectionParts('toString')).toBeNull()
    expect(sectionParts('skill_matrix')).toBeNull()
  })
})

describe('normalizeParts — a stored list is untrusted', () => {
  it('drops unknown keys, inherited names, repeats and junk entries', () => {
    const out = normalizeParts([
      { key: 'program', show: true, head: true }, { key: 'evil' }, { key: 'program', show: false },
      { key: 'constructor' }, 'junk', null,
    ], 'courses', 'full')!
    expect(out[0]).toEqual({ key: 'program', show: true, bold: true, head: true })
    expect(out.map((p) => p.key)).not.toContain('evil')
    expect(out.map((p) => p.key)).not.toContain('constructor')
    expect(out.filter((p) => p.key === 'program')).toHaveLength(1)
  })

  it('keeps a known part and appends the rest hidden and below the fold', () => {
    const out = normalizeParts([{ key: 'program', show: true, head: true, bold: true }], 'courses', 'full')!
    expect(out[0]).toEqual({ key: 'program', show: true, bold: true, head: true })
    const rest = out.slice(1)
    expect(rest.map((p) => p.key)).toEqual(['name', 'dates', 'short', 'description'])
    expect(rest.every((p) => !p.show && !p.head)).toBe(true)
  })

  it('keeps a heading part bold unless it was stored un-bolded', () => {
    const out = normalizeParts([
      { key: 'name', show: true, head: true }, { key: 'program', show: true, head: true, bold: false },
    ], 'courses', 'full')!
    expect(out[0].bold).toBe(true)
    expect(out[1].bold).toBe(false)
    expect(normalizeParts([{ key: 'name', show: true, head: true }], 'courses', 'summary')![0].bold).toBe(false)
  })

  it('never lets a block above the fold', () => {
    const out = normalizeParts([{ key: 'description', show: true, head: true }], 'courses', 'full')!
    expect(out[0].head).toBe(false)
  })

  it('answers null for nothing usable, so the default applies', () => {
    expect(normalizeParts(undefined, 'courses', 'full')).toBeNull()
    expect(normalizeParts([{ key: 'nope' }], 'courses', 'full')).toBeNull()
    expect(normalizeParts([{ key: 'name' }], 'skill_matrix', 'full')).toBeNull()
  })

  it('offers only summary-capable parts in summary mode', () => {
    const out = normalizeParts([{ key: 'description', show: true }], 'courses', 'summary')
    expect(out).toBeNull()
  })
})

describe('the default lists reproduce the older settings', () => {
  it('full: optional groups off, dates last, heading = the declared head', () => {
    const l = defaultFullParts('projects')!
    expect(l.parts.filter((p) => p.head).map((p) => p.key)).toEqual(['name'])
    expect(l.parts.find((p) => p.key === 'team')!.show).toBe(false)
    expect(l.parts.find((p) => p.key === 'customer')!.show).toBe(true)
    const withMetrics = defaultFullParts('projects', { extras: new Set(['metrics']) })!
    expect(withMetrics.parts.find((p) => p.key === 'team')!.show).toBe(true)
  })

  it('full: the old "date before org" layout moves the date to the front of the details', () => {
    const l = defaultFullParts('courses', { datePosition: 'title-date-org' })!
    const below = l.parts.filter((p) => !p.head && p.key !== 'short' && p.key !== 'description')
    expect(below.map((p) => p.key)).toEqual(['dates', 'program'])
    expect(defaultFullParts('courses', { datePosition: 'lead-org-date' })!.detailsFirst).toBe(true)
  })

  it('full: hide dates hides the date part', () => {
    expect(defaultFullParts('courses', { hideDates: true })!.parts.find((p) => p.key === 'dates')!.show).toBe(false)
  })

  it('summary: the slot order, bold and hidden slots, and the short description where it was', () => {
    const l = defaultSummaryParts('projects', {
      summaryLayout: 'date-title-org', boldSlots: new Set(['title', 'date']),
      hiddenSlots: new Set(['role']), shortDescLine: 'inline',
    })!
    const head = l.parts.filter((p) => p.head)
    expect(head.map((p) => p.key)).toEqual(['dates', 'name', 'roles', 'customer', 'short'])
    expect(head.find((p) => p.key === 'roles')!.show).toBe(false)
    expect(head.filter((p) => p.bold).map((p) => p.key)).toEqual(['dates', 'name'])
    expect(defaultSummaryParts('projects', { shortDescLine: 'off' })!.parts.find((p) => p.key === 'short')!.show).toBe(false)
  })
})

describe('resolveParts', () => {
  it('prefers the stored list and its details switch', () => {
    const l = resolveParts('courses', 'full', {
      full_parts: [{ key: 'program', show: true, head: true }], details_first: true,
    }, DEFAULT_VIEW_STYLE, {})!
    expect(l.parts[0].key).toBe('program')
    expect(l.detailsFirst).toBe(true)
  })

  it('honours the details switch before the list is arranged', () => {
    expect(resolveParts('courses', 'full', { details_first: true }, DEFAULT_VIEW_STYLE, {})!.detailsFirst).toBe(true)
  })
})

describe('buildFull', () => {
  it('builds the heading from every part above the fold', () => {
    const v = buildFull('projects', projectValues, layout([
      ['customer', { head: true }], ['name', { head: true }], ['roles'], ['dates'], ['description'],
    ]))
    expect(v.title).toBe('Acme — Payments platform')
    expect(v.meta).toEqual(['Architect'])
    expect(v.date).toBe('Jan 2022 – Jun 2023')
  })

  it('promotes the next anchor candidate when the first is empty, never a hidden one', () => {
    const l = layout([['name', { head: true }], ['customer'], ['roles'], ['dates']])
    const v = buildFull('projects', { ...projectValues, name: '' }, l)
    expect(v.title).toBe('Acme')
    expect(v.meta).toEqual(['Architect'])
    const hiddenClient = layout([['name', { head: true }], ['customer', { show: false }], ['roles'], ['dates']])
    expect(buildFull('projects', { ...projectValues, name: '' }, hiddenClient).title).toBe('Untitled project')
    const hiddenName = layout([['name', { head: true, show: false }], ['customer'], ['dates']])
    expect(buildFull('projects', projectValues, hiddenName).title).toBe('')
  })

  it('carries the date at either end of the details line, and inline in the middle', () => {
    const first = buildFull('projects', projectValues, layout([['name', { head: true }], ['dates'], ['customer'], ['roles']]))
    expect(first.date).toBe('Jan 2022 – Jun 2023')
    expect(first.dateFirst).toBe(true)
    const middle = buildFull('projects', projectValues, layout([['name', { head: true }], ['customer'], ['dates'], ['roles']]))
    expect(middle.date).toBe('')
    expect(middle.meta).toEqual(['Acme', 'Jan 2022 – Jun 2023', 'Architect'])
  })

  it('keeps each part’s bold, and the blocks in list order', () => {
    const v = buildFull('projects', projectValues, layout([
      ['name', { head: true }], ['customer', { bold: true }], ['roles'], ['dates', { bold: true }],
      ['skills'], ['highlights'], ['description'], ['link'],
    ]))
    expect(v.meta).toEqual(['Acme', 'Architect'])
    expect(v.metaBold).toEqual([true, false])
    expect(v.dateBold).toBe(true)
    expect(v.blockOrder).toEqual(['tags', 'points', 'body', 'links'])
    expect(v.tags).toEqual(['Kotlin'])
    expect(v.links).toHaveLength(1)
  })

  it('leaves a hidden part out entirely', () => {
    const v = buildFull('projects', projectValues, layout([['name', { head: true }], ['customer', { show: false }], ['skills', { show: false }]]))
    expect(v.meta).toEqual([])
    expect(v.tags).toEqual([])
  })

  it('draws the details line first when asked', () => {
    expect(buildFull('courses', { name: 'K8s', program: 'CNCF' }, layout([['name', { head: true }], ['program']], true)).metaFirst).toBe(true)
  })

  it('glues a part only to the part it belongs to', () => {
    const certs = layout([['name', { head: true }], ['organiser'], ['date'], ['expiry']])
    expect(buildFull('certifications', { name: 'AWS', organiser: 'Amazon', date: 'Jan 2024', expiry: '(expires Jan 2027)' }, certs).date)
      .toBe('Jan 2024 (expires Jan 2027)')
  })
})

describe('buildFull — the heading’s weight and facts between blocks', () => {
  it('carries the heading’s parts only when one of them is plain', () => {
    const bold = buildFull('projects', projectValues, layout([['customer', { head: true, bold: true }], ['name', { head: true, bold: true }]]))
    expect(bold.titleSegs).toBeUndefined()
    const mixed = buildFull('projects', projectValues, layout([['customer', { head: true, bold: false }], ['name', { head: true, bold: true }]]))
    expect(mixed.title).toBe('Acme — Payments platform')
    expect(mixed.titleSegs).toEqual([{ text: 'Acme', bold: false }, { text: 'Payments platform', bold: true }])
  })

  it('gives facts after a block a line of their own there, sharing it when consecutive', () => {
    const v = buildFull('projects', projectValues, layout([
      ['name', { head: true }], ['customer'], ['description'], ['team'], ['allocation', { bold: true }], ['skills'], ['dates'],
    ]))
    expect(v.meta).toEqual(['Acme'])
    expect(v.date).toBe('')
    expect(v.blockOrder).toEqual(['body', 'facts', 'tags', 'facts'])
    expect(v.factLines).toEqual([
      [{ text: 'Team of 5', bold: false }, { text: '80% allocation', bold: true }],
      [{ text: 'Jan 2022 – Jun 2023', bold: false }],
    ])
  })

  it('does not split the details line on a hidden or empty block', () => {
    const v = buildFull('projects', { ...projectValues, description: '' }, layout([
      ['name', { head: true }], ['customer'], ['description'], ['highlights', { show: false }], ['roles'],
    ]))
    expect(v.meta).toEqual(['Acme', 'Architect'])
    expect(v.factLines).toBeUndefined()
  })
})

describe('buildSummary', () => {
  it('orders the line, introduces the second segment only after the anchor, and puts the rest below', () => {
    const s = buildSummary('projects', projectValues, layout([
      ['name', { head: true, bold: true }], ['customer', { head: true }], ['dates', { head: true }],
      ['short'], ['industries'],
    ]), false)
    expect(s.ordered).toBe(true)
    expect(s.parts.map((p) => p.key)).toEqual(['title', 'org', 'start', 'end'])
    expect(s.parts[0]).toMatchObject({ anchor: true, bold: true })
    expect(s.below).toBe('Rebuilt settlement · Banking')
    expect(s.trail).toBe('')
  })

  it('trails the short description on the line when it is above the fold', () => {
    const s = buildSummary('projects', projectValues, layout([['name', { head: true }], ['short', { head: true }]]), false)
    expect(s.trail).toBe('Rebuilt settlement')
    expect(s.below).toBe('')
  })

  it('makes every shown inline part a column in a grid, and drops the short description', () => {
    const s = buildSummary('projects', projectValues, layout([['name', { head: true }], ['short'], ['industries']]), true)
    expect(s.parts.map((p) => p.key)).toEqual(['title', 'industries'])
    expect(s.below).toBe('')
  })

  it('gives a promoted stand-in the anchor’s slot', () => {
    const s = buildSummary('work_experiences', { employer: 'BigCo', title: '' }, layout([['title', { head: true }], ['employer', { head: true }]]), false)
    expect(s.parts).toEqual([expect.objectContaining({ key: 'title', value: 'BigCo', anchor: true })])
  })
})
