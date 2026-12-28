import { describe, it, expect } from 'vitest'
import {
  SECTION_PARTS, normalizeParts, defaultFullParts, defaultSummaryParts, resolveParts,
  buildFull, buildSummary, sectionParts, type PartLayout,
  PART_ROLES, roleOf, normalizeRoles, defaultRoles, quoteChoice, withQuoteChoice, quoteParts,
} from '../../../src/lib/views/itemParts'
import { DEFAULT_VIEW_STYLE } from '../../../src/lib/views/viewStyle'
import { orderedSegments, summaryRows, lineView } from '../../../src/lib/views/itemLayout'
import type { ItemView, SummaryView } from '../../../src/lib/views/sectionCatalog'

const layout = (parts: Array<[string, { show?: boolean; bold?: boolean; head?: boolean }?]>, detailsFirst = false): PartLayout => ({
  parts: parts.map(([key, o = {}]) => ({ key, show: o.show ?? true, bold: !!o.bold, head: !!o.head })),
  detailsFirst,
})

type PartChoice = Array<[string, { show?: boolean; bold?: boolean; head?: boolean }?]>
/** The same list as a view stores it, resolved with its groups: what buildFull draws rows from. */
const grouped = (key: string, parts: PartChoice, detailsFirst = false): PartLayout => resolveParts(key, 'full', {
  full_parts: parts.map(([k, o = {}]) => ({ key: k, show: o.show ?? true, bold: !!o.bold, head: !!o.head })),
  ...(detailsFirst ? { details_first: true } : {}),
}, undefined, {})!
/** An item's rows as they print, one string a row; a bold run is starred. */
const drawn = (v: ItemView): string[] => (v.rows ?? []).map((r) => {
  const run = (t: { text: string; bold: boolean }) => (t.bold ? `*${t.text}*` : t.text)
  if (r.kind === 'block') return `block:${r.block}`
  if (r.kind === 'facts') return `facts:${r.segs.map(run).join('|')}`
  return `${r.kind}:${r.lines.map((l) => l.map(run).join('|')).join(' / ')}`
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
    expect(v.title).toBe('Acme • Payments platform')
    expect(v.meta).toEqual(['Architect'])
    expect(v.date).toBe('Jan 2022 – Jun 2023')
  })

  it('promotes the next anchor candidate when the first is empty, never a hidden one', () => {
    const l = layout([['name', { head: true }], ['customer'], ['roles'], ['dates']])
    const v = buildFull('projects', { ...projectValues, name: '' }, l)
    expect(v.title).toBe('Acme')
    expect(v.meta).toEqual(['Architect'])
    const hiddenClient = layout([['name', { head: true }], ['customer', { show: false }], ['roles'], ['dates']])
    // Nothing left to name it by: the localized stand-in the descriptor passes.
    expect(buildFull('projects', { ...projectValues, name: '' }, hiddenClient, { untitled: 'Uten tittel' }).title).toBe('Uten tittel')
    expect(buildFull('projects', { ...projectValues, name: '' }, hiddenClient).title).toBe('')
    // With the name hidden the heading would be empty; the next shown anchor
    // candidate leads instead (and leaves the details line).
    const hiddenName = layout([['name', { head: true, show: false }], ['customer'], ['dates']])
    const v2 = buildFull('projects', projectValues, hiddenName)
    expect(v2.title).toBe('Acme')
    expect(v2.meta).toEqual([])
  })

  it('carries the date at either end of the details line, and inline in the middle', () => {
    const first = buildFull('projects', projectValues, layout([['name', { head: true }], ['dates'], ['customer'], ['roles']]))
    expect(first.date).toBe('Jan 2022 – Jun 2023')
    const middle = buildFull('projects', projectValues, layout([['name', { head: true }], ['customer'], ['dates'], ['roles']]))
    expect(middle.date).toBe('')
    expect(middle.meta).toEqual(['Acme', 'Jan 2022 – Jun 2023', 'Architect'])
    // What prints: the details line in the list's own order, wherever the date sits.
    const details = (parts: PartChoice) => drawn(buildFull('projects', projectValues, grouped('projects', parts)))[1]
    expect(details([['name', { head: true }], ['dates'], ['customer'], ['roles']])).toBe('details:Jan 2022 – Jun 2023|Acme|Architect')
    expect(details([['name', { head: true }], ['customer'], ['roles'], ['dates']])).toBe('details:Acme|Architect|Jan 2022 – Jun 2023')
    expect(details([['name', { head: true }], ['customer'], ['dates'], ['roles']])).toBe('details:Acme|Jan 2022 – Jun 2023|Architect')
  })

  it('keeps each part’s bold, and the blocks in list order', () => {
    const parts: PartChoice = [
      ['name', { head: true }], ['customer', { bold: true }], ['roles'], ['dates', { bold: true }],
      ['skills'], ['highlights'], ['description'], ['link'],
    ]
    const v = buildFull('projects', projectValues, layout(parts))
    expect(v.meta).toEqual(['Acme', 'Architect'])
    expect(v.metaBold).toEqual([true, false])
    expect(drawn(buildFull('projects', projectValues, grouped('projects', parts)))).toEqual([
      'heading:Payments platform', 'details:*Acme*|Architect|*Jan 2022 – Jun 2023*',
      'block:tags', 'block:points', 'block:body', 'block:links',
    ])
    expect(v.tags).toEqual(['Kotlin'])
    expect(v.links).toHaveLength(1)
  })

  it('leaves a hidden part out entirely', () => {
    const v = buildFull('projects', projectValues, layout([['name', { head: true }], ['customer', { show: false }], ['skills', { show: false }]]))
    expect(v.meta).toEqual([])
    expect(v.tags).toEqual([])
  })

  it('draws the details line first when asked', () => {
    const course = (detailsFirst: boolean) => drawn(buildFull('courses', { name: 'K8s', program: 'CNCF' }, grouped('courses', [['name', { head: true }], ['program']], detailsFirst)))
    expect(course(true)).toEqual(['details:CNCF', 'heading:K8s'])
    expect(course(false)).toEqual(['heading:K8s', 'details:CNCF'])
  })

  it('glues a part only to the part it belongs to', () => {
    const certs = layout([['name', { head: true }], ['organiser'], ['date'], ['expiry']])
    expect(buildFull('certifications', { name: 'AWS', organiser: 'Amazon', date: 'Jan 2024', expiry: '(expires Jan 2027)' }, certs).date)
      .toBe('Jan 2024 (expires Jan 2027)')
  })
})

describe('buildFull — the heading’s weight and facts between blocks', () => {
  it('gives each part of the heading its own weight', () => {
    const heading = (customerBold: boolean) => buildFull('projects', projectValues,
      grouped('projects', [['customer', { head: true, bold: customerBold }], ['name', { head: true, bold: true }]]))
    expect(drawn(heading(true))).toEqual(['heading:*Acme*|*Payments platform*'])
    const mixed = heading(false)
    expect(mixed.title).toBe('Acme • Payments platform')
    expect(drawn(mixed)).toEqual(['heading:Acme|*Payments platform*'])
  })

  it('gives facts after a block a line of their own there, sharing it when consecutive', () => {
    const parts: PartChoice = [
      ['name', { head: true }], ['customer'], ['description'], ['team'], ['allocation', { bold: true }], ['skills'], ['dates'],
    ]
    const v = buildFull('projects', projectValues, layout(parts))
    expect(v.meta).toEqual(['Acme'])
    expect(v.date).toBe('')
    expect(drawn(buildFull('projects', projectValues, grouped('projects', parts)))).toEqual([
      'heading:Payments platform', 'details:Acme', 'block:body',
      'facts:Team of 5|*80% allocation*', 'block:tags', 'facts:Jan 2022 – Jun 2023',
    ])
  })

  it('keeps the facts on either side of a hidden or empty block together in meta', () => {
    const v = buildFull('projects', { ...projectValues, description: '', short: '' }, layout([
      ['name', { head: true }], ['customer'], ['description'], ['highlights', { show: false }], ['roles'],
    ]))
    expect(v.meta).toEqual(['Acme', 'Architect'])
  })
})

describe('buildFull — a missing description', () => {
  it('prints the short description in its place when the view does not print that too', () => {
    const v = buildFull('courses', { name: 'K8s', short: 'Two days of cluster ops' }, layout([
      ['name', { head: true }], ['description'],
    ]))
    expect(v.body).toBe('<p>Two days of cluster ops</p>')
  })

  it('leaves the body empty when the short description prints on its own', () => {
    const v = buildFull('courses', { name: 'K8s', short: 'Two days' }, layout([
      ['name', { head: true }], ['short'], ['description'],
    ]))
    expect(v.body).toBe('')
    expect(v.plainBody).toBe('Two days')
  })

  it('never fills a description the view hid', () => {
    const v = buildFull('courses', { name: 'K8s', short: 'Two days' }, layout([
      ['name', { head: true }], ['description', { show: false }],
    ]))
    expect(v.body).toBe('')
  })

  it('escapes the short text it promotes', () => {
    const v = buildFull('courses', { name: 'K8s', short: '<b>x</b> & y' }, layout([
      ['name', { head: true }], ['description'],
    ]))
    expect(v.body).toBe('<p>&lt;b&gt;x&lt;/b&gt; &amp; y</p>')
  })
})

/** What a summary prints, one string per line. */
const summaryText = (s: SummaryView): string[] => summaryRows(s).map((r) => r.kind === 'text'
  ? r.segs.map((x) => x.text).join(r.sep)
  : orderedSegments(lineView(s, r)).map((g) => g.joiner + g.text).join(''))

const textRuns = (s: SummaryView) => summaryRows(s).flatMap((r) => (r.kind === 'text' ? r.segs : []))

describe('buildSummary', () => {
  it('orders the line, introduces the second segment only after the anchor, and puts the rest below', () => {
    const s = buildSummary('projects', projectValues, layout([
      ['name', { head: true, bold: true }], ['customer', { head: true }], ['dates', { head: true }],
      ['short'], ['industries'],
    ]), false)
    expect(s.parts.map((p) => p.key)).toEqual(['title', 'org', 'start', 'end'])
    expect(s.parts[0]).toMatchObject({ anchor: true, bold: true })
    expect(summaryText(s)).toEqual(['Payments platform • Acme · Jan 2022 – Jun 2023', 'Rebuilt settlement · Banking'])
  })

  it('trails the short description on the line when it is above the fold', () => {
    const s = buildSummary('projects', projectValues, layout([['name', { head: true }], ['short', { head: true }]]), false)
    expect(summaryText(s)).toEqual(['Payments platform • Rebuilt settlement'])
  })

  it('makes every shown part a column in a grid, the short description included', () => {
    const s = buildSummary('projects', projectValues, layout([['name', { head: true }], ['short'], ['industries']]), true)
    expect(s.parts.map((p) => p.key)).toEqual(['title', 'short', 'industries'])
    expect(s.parts.find((p) => p.key === 'short')?.value).toBe(projectValues.short)
    expect(s.rows).toBeUndefined()
  })

  it('puts a line-one short description after line one in the grid, and leaves a hidden one out', () => {
    const head = buildSummary('projects', projectValues, layout([['name', { head: true }], ['short', { head: true }], ['industries']]), true)
    expect(head.parts.map((p) => p.key)).toEqual(['title', 'short', 'industries'])
    const hidden = buildSummary('projects', projectValues, layout([['name', { head: true }], ['short', { show: false }], ['industries']]), true)
    expect(hidden.parts.map((p) => p.key)).toEqual(['title', 'industries'])
  })

  it('gives a promoted stand-in the anchor’s slot', () => {
    const s = buildSummary('work_experiences', { employer: 'BigCo', title: '' }, layout([['title', { head: true }], ['employer', { head: true }]]), false)
    expect(s.parts).toEqual([expect.objectContaining({ key: 'title', value: 'BigCo', anchor: true })])
  })
})

describe('the view-wide default, by role', () => {
  const orgFirst = [
    { role: 'org', show: true, head: true }, { role: 'title', show: true },
    { role: 'date', show: true }, { role: 'body', show: true },
  ]

  it('maps every part to a role every section shares', () => {
    for (const sp of Object.values(SECTION_PARTS)) {
      for (const d of sp.parts) expect(PART_ROLES.map((r) => r.role)).toContain(roleOf(d))
    }
  })

  it('drops unknown roles and appends the missing ones shown, below the fold', () => {
    const out = normalizeRoles([{ role: 'org', show: true, head: true }, { role: 'toString' }, { role: 'body', head: true }], 'full')!
    expect(out[0]).toEqual({ role: 'org', show: true, bold: true, head: true })
    expect(out.find((r) => r.role === 'body')!.head).toBe(false)
    expect(out.map((r) => r.role)).not.toContain('toString')
    expect(out).toHaveLength(PART_ROLES.length)
    expect(normalizeRoles('junk', 'full')).toBeNull()
  })

  it('derives the starting role list from the old view-wide layouts', () => {
    expect(defaultRoles('summary', { ...DEFAULT_VIEW_STYLE, summary_layout: 'org-title-date' }).slice(0, 4).map((r) => r.role))
      .toEqual(['role', 'org', 'title', 'date'])
    const full = defaultRoles('full', { ...DEFAULT_VIEW_STYLE, date_position: 'title-date-org' })
    expect(full.filter((r) => r.head).map((r) => r.role)).toEqual(['title'])
    expect(full.map((r) => r.role).indexOf('date')).toBeLessThan(full.map((r) => r.role).indexOf('org'))
  })

  it('puts each section’s own organisation in the heading', () => {
    const view = { ...DEFAULT_VIEW_STYLE, default_full_parts: orgFirst }
    const head = (key: string) => resolveParts(key, 'full', undefined, view, {})!.parts.filter((p) => p.head).map((p) => p.key)
    expect(head('projects')).toEqual(['customer'])
    expect(head('educations')).toEqual(['school'])
    expect(head('work_experiences')).toEqual(['employer'])
    expect(head('courses')).toEqual(['program'])
  })

  it('never switches on an optional fact the section keeps off, but hides a hidden role everywhere', () => {
    const view = { ...DEFAULT_VIEW_STYLE, default_full_parts: [...orgFirst, { role: 'other', show: true }] }
    const shown = (legacy = {}) => new Set(resolveParts('projects', 'full', undefined, view, legacy)!.parts.filter((p) => p.show).map((p) => p.key))
    expect(shown().has('team')).toBe(false)
    expect(shown({ extras: new Set(['metrics']) }).has('team')).toBe(true)
    const hiddenDates = { ...DEFAULT_VIEW_STYLE, default_full_parts: [...orgFirst.filter((r) => r.role !== 'date'), { role: 'date', show: false }] }
    expect(resolveParts('courses', 'full', undefined, hiddenDates, {})!.parts.find((p) => p.key === 'dates')!.show).toBe(false)
  })

  it('yields to a section’s own list', () => {
    const view = { ...DEFAULT_VIEW_STYLE, default_full_parts: orgFirst }
    const l = resolveParts('courses', 'full', { full_parts: [{ key: 'name', show: true, head: true }] }, view, {})!
    expect(l.parts[0]).toMatchObject({ key: 'name', head: true })
  })

  it('carries the view-wide details switch unless the section sets its own', () => {
    const view = { ...DEFAULT_VIEW_STYLE, default_full_parts: orgFirst, default_details_first: true }
    expect(resolveParts('courses', 'full', undefined, view, {})!.detailsFirst).toBe(true)
    expect(resolveParts('courses', 'full', { details_first: false }, view, {})!.detailsFirst).toBe(false)
  })

  it('fills an empty heading with the first anchor candidate that has a value', () => {
    const l = layout([['customer', { head: true }], ['name'], ['dates']])
    const v = buildFull('projects', { ...projectValues, customer: '' }, l)
    expect(v.title).toBe('Payments platform')
    expect(v.meta).toEqual([])
  })
})

describe('bold beside and below the fold (summary)', () => {
  const kc = { title: 'Architecture', short: 'Short one', description: '<p>x</p>' }

  it('keeps a key competency title bold when it moves below the fold with the description', () => {
    const s = buildSummary('key_competencies', kc, layout([
      ['title', { bold: true }], ['short'], ['description', { show: false }],
    ]), false)
    expect(summaryText(s)).toEqual(['Short one · Architecture'])
    expect(textRuns(s)).toEqual([{ text: 'Short one', bold: false }, { text: 'Architecture', bold: true }])
  })

  it('leaves line two one plain run when nothing on it is bold', () => {
    const s = buildSummary('key_competencies', kc, layout([['title', { head: true, bold: true }], ['short']]), false)
    expect(textRuns(s)).toEqual([{ text: 'Short one', bold: false }])
  })

  it('keeps a bold short description bold where it trails line one', () => {
    const s = buildSummary('key_competencies', kc, layout([['title', { head: true }], ['short', { head: true, bold: true }]]), false)
    expect(orderedSegments(s)[1]).toMatchObject({ text: 'Short one', bold: true, joiner: ' • ' })
  })

  it('carries the bold of every section, not only key competencies', () => {
    for (const [key, sp] of Object.entries(SECTION_PARTS)) {
      const inline = sp.parts.filter((p) => p.kind === 'inline' && p.summary !== false)
      if (inline.length < 2) continue
      const values = Object.fromEntries(inline.map((p) => [p.key, `v-${p.key}`]))
      const [first, second] = inline
      const s = buildSummary(key, values, layout([[first.key, { head: true }], [second.key, { bold: true }]]), false)
      const run = textRuns(s).find((r) => r.text === `v-${second.key}`)
      expect(run?.bold, key).toBe(true)
    }
  })

  it('keeps a summary short description on line one when the stored list puts it there', () => {
    const raw = [{ key: 'title', show: true, head: true }, { key: 'short', show: true, head: true }]
    const summary = normalizeParts(raw, 'key_competencies', 'summary')!
    expect(summary.find((p) => p.key === 'short')?.head).toBe(true)
    // A full item's heading still takes no block.
    const full = normalizeParts([{ key: 'title', show: true, head: true }, { key: 'description', show: true, head: true }], 'key_competencies', 'full')!
    expect(full.find((p) => p.key === 'description')?.head).toBe(false)
  })
})

describe('a quote section always quotes something, from either side of the name', () => {
  const quoteKey = 'recommendations'

  it('keeps a stored testimonial above the name', () => {
    // Re-reading a stored list stripped "above the fold" from every block, the
    // testimonial included, so once moved below the name it could not return.
    const out = normalizeParts([
      { key: 'description', show: true, head: true },
      { key: 'recommender', show: true, head: true },
    ], quoteKey, 'full')!
    expect(out.find((p) => p.key === 'description')).toMatchObject({ show: true, head: true })
  })

  it('shows the detail’s own text when a stored list hides every quote', () => {
    const full = normalizeParts([{ key: 'description', show: false }, { key: 'short', show: false }], quoteKey, 'full')!
    expect(full.filter((p) => p.show).map((p) => p.key)).toContain('description')
    const summary = normalizeParts([{ key: 'description', show: false }, { key: 'short', show: false }], quoteKey, 'summary')!
    expect(summary.filter((p) => p.show).map((p) => p.key)).toContain('short')
  })

  it('puts both quoted texts on the same side of the name', () => {
    const out = normalizeParts([
      { key: 'short', show: true, head: true },
      { key: 'description', show: true },
    ], quoteKey, 'full')!
    expect(out.filter((p) => p.key === 'short' || p.key === 'description').map((p) => p.head)).toEqual([true, true])
  })

  it('reads and writes the two choices through the part list', () => {
    const layout = defaultFullParts(quoteKey)!
    expect(quoteChoice(quoteKey, layout.parts)).toEqual({ text: 'body', first: true })
    const both = withQuoteChoice(quoteKey, layout.parts, { text: 'both', first: false })
    expect(quoteChoice(quoteKey, both)).toEqual({ text: 'both', first: false })
    expect(both.slice(0, 2).map((p) => p.key)).toEqual(['short', 'description'])
    expect(quoteChoice('projects', layout.parts)).toBeNull()
  })

  it('quotes the other text when the chosen one is empty on an item, in the chosen place', () => {
    const layout = defaultFullParts(quoteKey)!
    const view = buildFull(quoteKey, { recommender: 'Jane', short: 'A rare talent.', description: '' }, layout)
    expect(view.plainBody).toBe('A rare talent.')
    expect(view.quoteFirst).toBe(true)
  })
})

describe('the quote of a recommendation — each helper on its own', () => {
  const Q = 'recommendations'
  const p = (key: string, show: boolean, head = false, bold = false) => ({ key, show, head, bold })

  it('quoteParts offers the testimonial and the key extract, in both details, and nothing elsewhere', () => {
    for (const mode of ['full', 'summary'] as const) {
      const q = quoteParts(Q, mode)!
      expect(q.body?.key).toBe('description')
      expect(q.lead?.key).toBe('short')
    }
    expect(quoteParts('projects', 'full')).toBeNull()
  })

  it('quoteChoice reads which text is quoted, and the side from the first quote shown', () => {
    expect(quoteChoice(Q, [p('recommender', true, true), p('short', true, false), p('description', false, true)]))
      .toEqual({ text: 'lead', first: false })
    expect(quoteChoice(Q, [p('description', true, true), p('short', false)])).toEqual({ text: 'body', first: true })
  })

  it('quoteChoice with no quote shown still reads the side the quotes sit on', () => {
    expect(quoteChoice(Q, [p('recommender', true), p('short', false, true), p('description', false, true)]))
      .toEqual({ text: 'body', first: true })
    expect(quoteChoice(Q, [p('recommender', true, true)])).toEqual({ text: 'body', first: false })
  })

  it('withQuoteChoice shows only the chosen text, on the chosen side, never bold, quotes first', () => {
    const parts = [p('recommender', true, true, true), p('description', true, false, true), p('short', false)]
    expect(withQuoteChoice(Q, parts, { text: 'lead', first: true })).toEqual([
      p('short', true, true, false), p('description', false, true, false), p('recommender', true, true, true),
    ])
    expect(withQuoteChoice(Q, parts, { text: 'body', first: false }).slice(0, 2)).toEqual([
      p('short', false, false, false), p('description', true, false, false),
    ])
  })

  it('withQuoteChoice leaves another section\'s list as it was, as a copy', () => {
    const parts = [p('customer', true, true)]
    const out = withQuoteChoice('projects', parts, { text: 'lead', first: false })
    expect(out).toEqual(parts)
    expect(out).not.toBe(parts)
  })

  it('a stored list keeps the quote it shows, and puts every quote on that quote\'s side, unbolded', () => {
    const full = normalizeParts([
      { key: 'short', show: true, head: false, bold: true },
      { key: 'description', show: false, head: true },
    ], Q, 'full')!
    expect(full.find((x) => x.key === 'short')).toMatchObject({ show: true, head: false, bold: false })
    expect(full.find((x) => x.key === 'description')).toMatchObject({ show: false, head: false, bold: false })
  })
})
