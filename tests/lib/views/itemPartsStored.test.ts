/**
 * A view's stored part, role and group lists, read back: what an imported or
 * older view can carry, and what the resolved list makes an item print.
 */
import { describe, it, expect } from 'vitest'
import {
  normalizeParts, normalizeRoles, normalizeGroups, assignGroups, assignSummaryGroups, groupFor, defaultRoles,
  offeredRoles, roleOf, partsFromRoles, resolveParts, defaultFullParts, quoteParts, quoteChoice, withQuoteChoice,
  buildFull, buildSummary, SECTION_PARTS, type PartLayout, type PartSetting, type PartRole, type ResolvedPart,
} from '../../../src/lib/views/itemParts'
import { DEFAULT_VIEW_STYLE } from '../../../src/lib/views/viewStyle'
import { summaryRows, orderedSegments, lineView } from '../../../src/lib/views/itemLayout'
import type { SectionStyle, ViewStyle } from '../../../shared/types'
import type { SummaryView } from '../../../src/lib/views/sectionCatalog'

const Q = 'recommendations'
const find = <T extends { key: string }>(list: readonly T[], key: string): T => list.find((p) => p.key === key)!
const view = (over: Partial<ViewStyle>): ViewStyle => ({ ...DEFAULT_VIEW_STYLE, ...over })

/** What a summary prints, one string per line. */
const printed = (s: SummaryView): string[] => summaryRows(s).map((r) => (r.kind === 'text'
  ? r.segs.map((x) => x.text).join(r.sep)
  : orderedSegments(lineView(s, r)).map((g) => g.joiner + g.text).join('')))

describe('normalizeParts — the flags of a stored part', () => {
  it('sets bold by default only on a full heading', () => {
    const full = normalizeParts([{ key: 'name', head: true }, { key: 'program' }], 'courses', 'full')!
    expect(full.slice(0, 2)).toEqual([
      { key: 'name', show: true, bold: true, head: true }, { key: 'program', show: true, bold: false, head: false },
    ])
    expect(find(normalizeParts([{ key: 'recommender', head: true }], Q, 'full')!, 'recommender').bold).toBe(false)
  })

  it('appends a part the list does not know hidden, plain and below the fold', () => {
    expect(find(normalizeParts([{ key: 'name' }], 'courses', 'full')!, 'program'))
      .toEqual({ key: 'program', show: false, bold: false, head: false })
  })

  it('keeps an italic choice, except on a description, which has none', () => {
    const out = normalizeParts([{ key: 'program', italic: false }, { key: 'dates', italic: 'yes' }, { key: 'description', italic: true }], 'courses', 'full')!
    expect(find(out, 'program').italic).toBe(false)
    expect(find(out, 'dates')).not.toHaveProperty('italic')
    expect(find(out, 'description')).not.toHaveProperty('italic')
  })

  it('keeps a known group and a line break only where the section has groups', () => {
    const raw = (key: string) => [{ key, group: 'details', br: true }]
    expect(normalizeParts(raw('program'), 'courses', 'full')![0]).toMatchObject({ group: 'details', br: true })
    for (const [section, key] of [[Q, 'relationship'], ['spoken_languages', 'level']]) {
      const p = find(normalizeParts(raw(key), section, 'full')!, key)
      expect(p, section).not.toHaveProperty('group')
      expect(p, section).not.toHaveProperty('br')
    }
    for (const group of ['sideways', 'toString', 5]) {
      expect(normalizeParts([{ key: 'program', group }], 'courses', 'full')![0]).not.toHaveProperty('group')
    }
  })

  it('breaks a line before a summary\u2019s short description, never before a full item\u2019s block', () => {
    expect(normalizeParts([{ key: 'short', br: true }], 'courses', 'summary')![0].br).toBe(true)
    expect(normalizeParts([{ key: 'short', br: true }], 'courses', 'full')![0]).not.toHaveProperty('br')
  })

  it('settles the quotes\u2019 side by the quotes, leaving the name its own', () => {
    const out = normalizeParts([
      { key: 'recommender', head: true, bold: true }, { key: 'description' }, { key: 'relationship', show: false },
    ], Q, 'full')!
    expect(find(out, 'recommender')).toMatchObject({ show: true, head: true, bold: true })
    expect(find(out, 'description')).toMatchObject({ show: true, head: false })
    expect(find(out, 'relationship').show).toBe(false)
  })
})

describe('groups read from an untrusted list', () => {
  it('appends the missing ones in their default order', () => {
    expect(normalizeGroups([{ id: 'content' }])!.map((g) => g.id)).toEqual(['content', 'heading', 'details', 'details2'])
  })

  it('reads an unknown group as none stored', () => {
    expect(groupFor({ group: 'sideways' as never }, false, false)).toBe('details')
    const [p] = assignSummaryGroups([{ head: false, show: true, group: 'sideways' as never }], () => false)
    expect(p).toMatchObject({ group: 'details', head: false })
  })

  it('returns a list of a section without parts as it was, as a copy', () => {
    const parts: ResolvedPart[] = [{ key: 'x', show: true, bold: false, head: false }]
    const out = assignGroups('skill_matrix', parts)
    expect(out).toEqual(parts)
    expect(out).not.toBe(parts)
  })
})

describe('the quote helpers', () => {
  const p = (key: string, show: boolean): PartSetting => ({ key, show, bold: false, head: false })

  it('answer nothing for a section without parts', () => {
    expect(quoteParts('skill_matrix', 'full')).toBeNull()
    expect(quoteChoice('skill_matrix', [])).toBeNull()
    expect(withQuoteChoice('skill_matrix', [p('x', true)], { text: 'both', first: true })).toEqual([p('x', true)])
  })

  it('list the key extract before the testimonial, whichever came first', () => {
    for (const keys of [['short', 'description'], ['description', 'short']]) {
      expect(withQuoteChoice(Q, keys.map((k) => p(k, true)), { text: 'both', first: true }).map((x) => x.key))
        .toEqual(['short', 'description'])
    }
  })
})

describe('resolveParts', () => {
  it('is null for a section without parts, whatever its style says', () => {
    expect(resolveParts('skill_matrix', 'full', { details_first: true }, DEFAULT_VIEW_STYLE, {})).toBeNull()
    expect(resolveParts('toString', 'summary', undefined, DEFAULT_VIEW_STYLE, {})).toBeNull()
  })

  it('keeps the full item\u2019s details switch out of the summary, arranged or not', () => {
    const at = (style: SectionStyle) => resolveParts('courses', 'summary', { ...style, details_first: true }, DEFAULT_VIEW_STYLE, {})!.detailsFirst
    expect(at({})).toBe(false)
    expect(at({ summary_parts: [{ key: 'name', show: true }] })).toBe(false)
    expect(resolveParts('courses', 'full', {}, DEFAULT_VIEW_STYLE, {})!.detailsFirst).toBe(false)
  })

  it('takes the view\u2019s summary order when the caller resolved none', () => {
    const l = resolveParts('courses', 'summary', undefined, view({ summary_layout: 'org-title-date' }), {})!
    expect(l.parts.slice(0, 3).map((x) => x.key)).toEqual(['program', 'name', 'dates'])
  })

  it('reads each detail\u2019s own view-wide list', () => {
    const heads = (mode: 'full' | 'summary', v: ViewStyle) =>
      resolveParts('courses', mode, undefined, v, {})!.parts.filter((x) => x.head).map((x) => x.key)
    const list = [{ role: 'org', show: true, head: true }]
    expect(heads('full', view({ default_full_parts: list }))).toEqual(['program'])
    expect(heads('summary', view({ default_full_parts: list }))).toEqual(['name', 'program', 'dates'])
    expect(heads('summary', view({ default_summary_parts: list }))).toEqual(['program'])
    expect(heads('full', view({ default_summary_parts: list }))).toEqual(['name'])
  })

  it('orders an unarranged summary by the view\u2019s groups, an arranged one by its own', () => {
    const v = view({ default_summary_groups: [{ id: 'details', size: 1 }, { id: 'heading', size: 2 }] })
    const groups = (style: SectionStyle) => resolveParts('courses', 'summary', style, v, {})!.groups!.map((g) => [g.id, g.size])
    expect(groups({})).toEqual([['details', 1], ['heading', 2], ['content', -2]])
    expect(groups({ summary_parts: [{ key: 'name', show: true, head: true }] }))
      .toEqual([['heading', 2], ['details', 1], ['content', -2]])
  })

  it('gives the profile\u2019s summary three groups at a full item\u2019s sizes, More details read as Details', () => {
    const groups = [{ id: 'content' as const }, { id: 'heading' as const }]
    const at = (style: SectionStyle, v = DEFAULT_VIEW_STYLE) => resolveParts('key_qualifications', 'summary', style, v, {})!
    expect(at({}).groups).toEqual([
      { id: 'heading', show: true, size: 0 }, { id: 'details', show: true, size: -2 }, { id: 'content', show: true, size: -1 },
    ])
    const moved = at({ summary_parts: [{ key: 'text', show: true, group: 'details2' }, { key: 'points', show: true }] })
    expect(moved.parts.map((x) => [x.key, x.group])).toEqual([['text', 'details'], ['points', 'content'], ['tagline', 'content']])
    const v = view({ default_summary_groups: groups })
    expect(at({}, v).groups!.map((g) => g.id)).toEqual(['content', 'heading', 'details'])
    expect(at({ summary_parts: [{ key: 'text', show: true }] }, v).groups!.map((g) => g.id)).toEqual(['heading', 'details', 'content'])
    expect(at({ summary_groups: groups, summary_parts: [{ key: 'text', show: true }] }).groups!.map((g) => g.id))
      .toEqual(['content', 'heading', 'details'])
  })
})

describe('the view-wide list, by role', () => {
  const blank = (role: PartRole) => ({ role, show: true, bold: false, head: false })
  const heading = (role: PartRole, bold = false) => ({ role, show: true, bold, head: true })

  it('gives every kind of part its role', () => {
    const role = (section: string, key: string) => roleOf(find(SECTION_PARTS[section].parts, key))
    expect(['name', 'customer', 'roles', 'dates', 'team', 'short', 'description', 'highlights', 'skills', 'contact', 'link']
      .map((k) => role('projects', k)))
      .toEqual(['title', 'org', 'role', 'date', 'other', 'short', 'body', 'points', 'tags', 'lines', 'links'])
  })

  it('offers a summary the facts and the short description, a full item every role', () => {
    expect(offeredRoles('summary').map((r) => r.role)).toEqual(['title', 'org', 'role', 'date', 'other', 'short'])
    expect(offeredRoles('full').filter((r) => r.block).map((r) => r.role)).toEqual(['short', 'body', 'points', 'tags', 'lines', 'links'])
  })

  it('starts from a bold title, everything shown, before anyone arranged it or without a view', () => {
    expect(defaultRoles('summary', undefined)).toEqual([
      heading('title', true), heading('role'), heading('org'), heading('date'), blank('other'), blank('short'),
    ])
    expect(defaultRoles('full', undefined)).toEqual([
      heading('title', true), blank('org'), blank('role'), blank('other'), blank('date'),
      blank('short'), blank('body'), blank('points'), blank('tags'), blank('lines'), blank('links'),
    ])
  })

  it('drops junk, and is null when nothing is left', () => {
    expect(normalizeRoles([null, 'title', 7, {}, { role: 4 }, { role: 'nope' }], 'full')).toBeNull()
    expect(normalizeRoles([], 'summary')).toBeNull()
    const out = normalizeRoles([null, { role: 'org' }, { role: 'org', show: false }], 'full')!
    expect(out.filter((r) => r.role === 'org')).toEqual([blank('org')])
  })

  it('sets bold by default only on a full heading, and appends a missing role shown and plain', () => {
    const raw = [{ role: 'title', head: true }, { role: 'org' }, { role: 'date', head: true, bold: false }, { role: 'role', bold: true }]
    expect(normalizeRoles(raw, 'full')!.slice(0, 5)).toEqual([
      heading('title', true), blank('org'), heading('date'), { ...blank('role'), bold: true }, blank('other'),
    ])
    expect(normalizeRoles(raw, 'summary')!.slice(0, 2)).toEqual([heading('title'), blank('org')])
  })

  it('keeps italic, group and line break where they can apply, and nothing invented', () => {
    const at = (r: object, mode: 'full' | 'summary') => normalizeRoles([r], mode)![0]
    expect(at({ role: 'org', italic: false, group: 'content', br: true }, 'full'))
      .toEqual({ ...blank('org'), italic: false, group: 'content', br: true })
    expect(at({ role: 'org', italic: 'yes', group: 'toString', br: 1 }, 'full')).toEqual(blank('org'))
    expect(at({ role: 'org', group: 3 }, 'full')).toEqual(blank('org'))
    expect(at({ role: 'body', italic: true, br: true }, 'full')).toEqual(blank('body'))
    expect(at({ role: 'short', head: true, br: true }, 'full')).toEqual(blank('short'))
    expect(at({ role: 'short', head: true, br: true }, 'summary')).toEqual({ ...heading('short'), br: true })
  })

  it('hands each part its role\u2019s look, and leaves a description plain', () => {
    const l = partsFromRoles('courses', 'full', [
      { ...blank('org'), italic: false, group: 'content', br: true }, { ...blank('body'), italic: true },
    ], defaultFullParts('courses')!)!
    expect(l.parts[0]).toEqual({ key: 'program', show: true, bold: false, head: false, italic: false, group: 'content', br: true })
    expect(l.parts[1]).toEqual({ key: 'description', show: true, bold: false, head: false })
    // Parts no role spoke for keep the section's own place, after the rest.
    expect(l.parts.slice(2).map((x) => x.key)).toEqual(['name', 'dates', 'short'])
    expect(partsFromRoles('skill_matrix', 'full', [], { parts: [], detailsFirst: false })).toBeNull()
  })

  it('trails a summary\u2019s line with the short description when its role is in the heading', () => {
    const l = resolveParts('courses', 'summary', undefined, view({
      default_summary_parts: [{ role: 'title', show: true, head: true }, { role: 'short', show: true, head: true }],
    }), {})!
    expect(l.parts.filter((x) => x.head).map((x) => x.key)).toEqual(['name', 'short'])
  })

  it('never moves a testimonial off its side of the name, nor gives a quote groups', () => {
    const l = resolveParts(Q, 'full', undefined, view({
      default_full_parts: [{ role: 'title', show: true }, { role: 'body', show: true, group: 'details' }, { role: 'date', show: true, group: 'content', br: true }],
    }), {})!
    expect(find(l.parts, 'description')).toEqual({ key: 'description', show: true, bold: false, head: true })
    expect(find(l.parts, 'date')).toEqual({ key: 'date', show: true, bold: false, head: false })
  })
})

const layout = (parts: Array<[string, Partial<ResolvedPart>?]>): PartLayout => ({
  parts: parts.map(([key, o = {}]) => ({ key, show: true, bold: false, head: false, ...o })), detailsFirst: false,
})
const arranged = (section: string, parts: Array<[string, Partial<ResolvedPart>?]>, style: SectionStyle = {}): PartLayout =>
  resolveParts(section, 'full', { ...style, full_parts: layout(parts).parts }, undefined, {})!

describe('buildFull — a quote', () => {
  const values = {
    recommender: 'Jane', title_company: 'CTO, Acme', relationship: '(client)', date: 'May 2024',
    short: 'Rare talent.', description: '<p>Long praise</p>',
  }

  it('keeps the quoted texts out of the name line in either detail', () => {
    const l = layout([['short', { head: true }], ['description', { head: true }], ['recommender', { head: true }]])
    for (const mode of ['full', 'summary'] as const) {
      const v = buildFull(Q, values, l, {}, undefined, mode)
      expect(v).toMatchObject({ attribution: 'Jane', plainBody: 'Rare talent.', body: '<p>Long praise</p>', quoteFirst: true })
    }
  })

  it('carries the weight and slant of each fact on the name line', () => {
    const v = buildFull(Q, values, layout([
      ['description'], ['recommender', { head: true, bold: true }], ['date', { bold: true }], ['relationship', { italic: true }],
    ]))
    expect(v.attributionSegs).toEqual([{ text: 'Jane', bold: true }])
    expect(v.attributionMeta).toEqual(['May 2024', '(client)'])
    expect(v.attributionMetaBold).toEqual([true, false])
    expect(v.attributionMetaItalic).toEqual([false, true])
    expect(buildFull(Q, values, layout([['description'], ['date']]))).not.toHaveProperty('attributionMetaItalic')
  })

  it('quotes the testimonial when the chosen key extract is empty, on the chosen side of the name', () => {
    const at = (head: boolean) => buildFull(Q, { ...values, short: '' }, layout([
      ['recommender', { head: true }], ['description', { show: false, head: !head }], ['short', { head }],
    ]), {}, undefined, 'summary')
    for (const head of [true, false]) {
      expect(at(head)).toMatchObject({ plainBody: '', body: '<p>Long praise</p>', quoteFirst: head })
    }
  })

  it('prints a name with nothing quoted when the item holds neither text', () => {
    const v = buildFull(Q, { recommender: 'Jane' }, layout([['recommender', { head: true }]]))
    expect(v).toMatchObject({ attribution: 'Jane', plainBody: '', body: '', quoteFirst: false })
  })
})

describe('buildFull — blocks', () => {
  const values = {
    name: 'P', customer: 'Acme', roles: 'Architect', short: 'Short', highlights: [{ label: '', body: 'x' }],
    skills: ['Go'], contact: 'Contact: Kari', other_contacts: ['Contact: Ola', 'Contact: Per'],
  }

  it('records the emphasis the view gave each block, and none for a plain one', () => {
    const at = (o: Partial<ResolvedPart>) => buildFull('projects', values, arranged('projects', [
      ['name', { head: true }], ['short', o], ['highlights', o], ['skills', o],
    ])).blockLook
    expect(at({ bold: true })).toEqual({ lead: { bold: true }, points: { bold: true }, tags: { bold: true } })
    expect(at({ italic: true })?.lead).toEqual({ bold: false, italic: true })
    expect(at({})).toBeUndefined()
  })

  it('lines each detail line up with its own part\u2019s emphasis', () => {
    const at = (contact: Partial<ResolvedPart>, others: Partial<ResolvedPart>) => buildFull('projects', values,
      arranged('projects', [['name', { head: true }], ['contact', contact], ['other_contacts', others]]))
    expect(at({}, { bold: true }).lineLooks).toEqual([null, { bold: true }, { bold: true }])
    expect(at({ italic: true }, {}).lineLooks).toEqual([{ bold: false, italic: true }, null, null])
    expect(at({}, {}).lineLooks).toBeUndefined()
    expect(at({}, { bold: true }).blockLook).toBeUndefined()
  })

  it('draws neighbouring detail lines as one block, and splits them at a block between', () => {
    const lines = (parts: Array<[string, Partial<ResolvedPart>?]>) => buildFull('projects', values,
      arranged('projects', [['name', { head: true }], ...parts])).rows!.filter((r) => r.kind === 'block')
    const block = { kind: 'block', group: 'content', size: -1, small: -2 }
    expect(lines([['contact'], ['other_contacts']])).toEqual([{ ...block, block: 'lines', lines: [0, 3] }])
    expect(lines([['contact'], ['skills'], ['other_contacts']])).toEqual([
      { ...block, block: 'lines', lines: [0, 1] }, { ...block, block: 'tags' }, { ...block, block: 'lines', lines: [1, 3] },
    ])
  })

  it('draws no block for an empty list', () => {
    const v = buildFull('projects', { ...values, skills: [], highlights: [] }, arranged('projects', [['name', { head: true }], ['skills'], ['highlights']]))
    expect(v.rows!.map((r) => r.kind)).toEqual(['heading'])
  })

  it('leaves the body empty when the short description is only whitespace', () => {
    expect(buildFull('courses', { name: 'K8s', short: '  \n ' }, layout([['name', { head: true }], ['description']])).body).toBe('')
  })

  it('joins the heading with the view\u2019s separator and the details with a dot', () => {
    const l = arranged('projects', [['name', { head: true }], ['customer', { head: true }], ['roles']])
    expect(buildFull('projects', values, l, {}, ' | ').rows).toMatchObject([{ kind: 'heading', sep: ' | ' }, { kind: 'details', sep: ' · ' }])
  })

  it('fills an empty heading from the anchor chain, not from whichever fact stands first', () => {
    const l = arranged('projects', [['customer', { head: true }], ['roles'], ['name']])
    expect(buildFull('projects', { name: 'P', roles: 'Architect' }, l).title).toBe('P')
  })
})

describe('buildFull — a language\u2019s line', () => {
  const l = layout([['name', { head: true }], ['level', { bold: true }], ['cefr']])

  it('keeps one Europass value on the line, and drops several below it', () => {
    const one = buildFull('spoken_languages', { name: 'French', level: 'Good', cefr: 'B2' }, l)
    expect(one).toMatchObject({ title: 'French', meta: ['Good', 'B2'], metaBold: [true, false], extraLines: [] })
    const split = buildFull('spoken_languages', { name: 'French', level: 'Good', cefr: ['Reading: C1', 'Writing: B1'] }, l)
    expect(split).toMatchObject({ meta: ['Good'], metaBold: [true], extraLines: ['Reading: C1', 'Writing: B1'] })
  })
})

describe('buildSummary — the pieces a target draws', () => {
  const head = { head: true }

  it('marks the anchor alone, and introduces a trailing short description with the title separator', () => {
    const s = buildSummary('courses', { name: 'K8s', program: 'CNCF', short: 'Two days' }, layout([['name', head], ['program', head], ['short', head]]), false)
    expect(s.parts.map((p) => !!p.anchor)).toEqual([true, false, false])
    expect(s.parts.map((p) => !!p.trail)).toEqual([false, false, true])
    expect(printed(s)).toEqual(['K8s • CNCF • Two days'])
    expect(s.tabCols).toBeUndefined()
  })

  it('does not trail the short description in a grid, where it is a column', () => {
    const s = buildSummary('courses', { name: 'K8s', short: 'Two days' }, layout([['name', head], ['short', head]]), true)
    expect(s.parts[1]).not.toHaveProperty('trail')
  })

  it('keeps a showcase\u2019s skills as a list beside their text, and no list on a name', () => {
    const s = buildSummary('technology_categories', { name: 'Cloud', skills: ['AWS', 'GCP'] }, layout([['name', head], ['skills', head]]), false)
    expect(s.parts[1]).toMatchObject({ value: 'AWS, GCP', list: ['AWS', 'GCP'] })
    expect(s.parts[0]).not.toHaveProperty('list')
    expect(printed(s)).toEqual(['Cloud: AWS, GCP'])
  })

  it('never promotes a fact over a name the view hid', () => {
    const s = buildSummary('projects', { roles: 'Architect', customer: 'Acme' }, layout([['name', { head: true, show: false }], ['roles', head], ['customer', head]]), false, undefined, 'Untitled')
    expect(printed(s)).toEqual(['Architect · Acme'])
  })

  it('columns only the end of a range that is there', () => {
    const keys = (start: string, end: string) => buildSummary('courses', { name: 'K8s', dates: { range: 'x', start, end } }, layout([['name', head], ['dates', head]]), true)
      .parts.map((p) => [p.key, p.value])
    expect(keys('2020', '')).toEqual([['title', 'K8s'], ['start', '2020']])
    expect(keys('', '2021')).toEqual([['title', 'K8s'], ['end', '2021']])
    expect(keys('', '')).toEqual([['title', 'K8s'], ['date', 'x']])
  })

  it('opens no column for a hidden part\u2019s tab stop', () => {
    const cols = (show: boolean) => {
      const s = buildSummary('courses', { name: 'K8s', program: 'CNCF', dates: { range: '2020', start: '2020', end: '' } },
        layout([['dates', { head: true, tab: true }], ['program', { head: true, show, tab: true }], ['name', head]]), false)
      return [s.tabCols, s.parts.find((p) => p.key === 'title')!.col]
    }
    expect(cols(true)).toEqual([3, 2])
    expect(cols(false)).toEqual([2, 1])
  })

  it('prints nothing of a hidden heading, its tab columns included', () => {
    const l = resolveParts('courses', 'summary', {
      summary_parts: [{ key: 'name', show: true, head: true, tab: true }, { key: 'program', show: true, head: true }, { key: 'short', show: true }],
      summary_groups: [{ id: 'heading', show: false }],
    }, undefined, {})!
    const s = buildSummary('courses', { name: 'K8s', program: 'CNCF', short: 'Two days' }, l, false)
    expect(printed(s)).toEqual(['Two days'])
    expect(s.parts).toEqual([])
    expect(s.tabCols).toBeUndefined()
  })

  it('gives a short description in Content a line of its own, and the facts there one line', () => {
    const at = (show: boolean) => {
      const c = { group: 'content' as const }
      const l = resolveParts('projects', 'summary', { summary_parts: layout([
        ['name', { head: true, group: 'heading' }], ['industries', c], ['short', { ...c, show }], ['location', c], ['team', c],
      ]).parts }, undefined, {})!
      return printed(buildSummary('projects', { name: 'P', industries: 'Banking', short: 'Short', location: 'Norway', team: 'Team of 5' }, l, false))
    }
    expect(at(true)).toEqual(['P', 'Banking', 'Short', 'Norway · Team of 5'])
    expect(at(false)).toEqual(['P', 'Banking · Norway · Team of 5'])
  })
})
