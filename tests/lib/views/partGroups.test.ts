import { describe, it, expect } from 'vitest'
import {
  resolveParts, buildFull, buildSummary, SECTION_PARTS, normalizeGroups, defaultGroups, assignGroups,
  normalizeSizeStep, normalizeGroupSep, defaultRoles, type ResolvedGroup, type ResolvedPart, type PartLayout,
} from '../../../src/lib/views/itemParts'
import { assignRoleGroups, moveInGroups, groupRowId } from '../../../src/lib/views/partGroupsEdit'
import { DEFAULT_VIEW_STYLE, deriveTokens, stepPt, resolveSectionStyle, withDefaults } from '../../../src/lib/views/viewStyle'
import { orderedSegments, summaryRows, lineView } from '../../../src/lib/views/itemLayout'
import type { ItemRow } from '../../../src/lib/views/sectionCatalog'
import type { SectionStyle } from '../../../shared/types'

const projectValues = {
  name: 'Payments platform', customer: 'Acme', roles: 'Architect', industries: 'Banking',
  location: 'Norway', team: 'Team of 5', allocation: '80% allocation',
  dates: { range: 'Jan 2022 – Jun 2023', start: 'Jan 2022', end: 'Jun 2023' },
  short: 'Rebuilt settlement', description: '<p>Long</p>',
  highlights: [{ label: '', body: 'Cut time 40%' }], skills: ['Kotlin'],
  link: [{ href: 'https://case.example/', text: 'case.example' }],
}

const resolve = (style: SectionStyle = {}): PartLayout =>
  resolveParts('projects', 'full', style, DEFAULT_VIEW_STYLE, {})!

/** A row's lines as plain strings, for reading what a group prints. */
const text = (r: ItemRow): string => r.kind === 'block' ? `[${r.block}]`
  : r.kind === 'facts' ? r.segs.map((t) => t.text).join(r.sep)
  : r.lines.map((l) => l.map((t) => t.text).join(r.sep)).join(' / ')

const rows = (style: SectionStyle = {}, values: Record<string, unknown> = projectValues) =>
  buildFull('projects', values as never, resolve(style)).rows!

describe('resolving a full item\u2019s groups', () => {
  it('reads an item arranged before groups as heading, details, then content, More details off', () => {
    const l = resolve()
    expect(l.groups!.map((g) => [g.id, g.show])).toEqual([['heading', true], ['details', true], ['details2', false], ['content', true]])
    const groupOf = (k: string) => l.parts.find((p) => p.key === k)!.group
    expect(groupOf('name')).toBe('heading')
    expect(groupOf('customer')).toBe('details')
    expect(groupOf('dates')).toBe('details')
    expect(groupOf('description')).toBe('content')
  })

  it('puts the details first when the old switch did', () => {
    expect(resolve({ details_first: true }).groups!.map((g) => g.id)).toEqual(['details', 'heading', 'details2', 'content'])
  })

  it('reads a fact the view placed after a shown block as a content line, as it printed', () => {
    const l = resolve({ full_parts: [
      { key: 'name', show: true, head: true }, { key: 'customer', show: true },
      { key: 'description', show: true }, { key: 'team', show: true },
    ] })
    expect(l.parts.find((p) => p.key === 'team')!.group).toBe('content')
  })

  it('keeps a block in the details group it was moved to, never in the heading', () => {
    const groupOf = (group: 'heading' | 'details' | 'details2') =>
      resolve({ full_parts: [{ key: 'name', show: true, head: true }, { key: 'description', show: true, group }] })
        .parts.find((p) => p.key === 'description')!.group
    expect(groupOf('details')).toBe('details')
    expect(groupOf('details2')).toBe('details2')
    expect(groupOf('heading')).toBe('content')
  })

  it('groups no quote and no full language line', () => {
    expect(resolveParts('recommendations', 'summary', {}, DEFAULT_VIEW_STYLE, {})!.groups).toBeUndefined()
    expect(resolveParts('recommendations', 'full', {}, DEFAULT_VIEW_STYLE, {})!.groups).toBeUndefined()
    expect(resolveParts('spoken_languages', 'full', {}, DEFAULT_VIEW_STYLE, {})!.groups).toBeUndefined()
  })

  it('takes the view\u2019s group order for a section it has not arranged, and its own once it has', () => {
    const view = { ...DEFAULT_VIEW_STYLE, default_full_groups: [{ id: 'content' as const }] }
    expect(resolveParts('projects', 'full', {}, view, {})!.groups![0].id).toBe('content')
    const own = resolveParts('projects', 'full', { full_parts: [{ key: 'name', show: true, head: true }] }, view, {})!
    expect(own.groups![0].id).toBe('heading')
  })
})

describe('normalising stored groups', () => {
  it('keeps known groups once each, appends the missing ones, and settles show and size', () => {
    const g = normalizeGroups([
      { id: 'content', size: 2 }, { id: 'content' }, { id: 'toString' }, { id: 'details2' }, null, { id: 'heading', show: false, size: 9 },
    ])!
    expect(g.map((x) => x.id)).toEqual(['content', 'details2', 'heading', 'details'])
    expect(g[0]).toMatchObject({ show: true, size: 2 })
    // More details is on only when it says so.
    expect(g[1].show).toBe(false)
    // An out-of-range size falls back to the group's default.
    expect(g[2]).toMatchObject({ show: false, size: 0 })
  })

  it('is null for nothing usable', () => {
    expect(normalizeGroups(undefined)).toBeNull()
    expect(normalizeGroups([{ id: 'x' }])).toBeNull()
  })

  it('cleans a separator and drops one on Content', () => {
    expect(normalizeGroupSep(' |\u0000\n ')).toBe(' | ')
    expect(normalizeGroupSep('x'.repeat(40))).toHaveLength(12)
    expect(normalizeGroups([{ id: 'content', sep: ' | ' }])![0].sep).toBeUndefined()
  })

  it('takes only the five size steps', () => {
    expect([-2, -1, 0, 1, 2].map(normalizeSizeStep)).toEqual([-2, -1, 0, 1, 2])
    expect([3, -3, 0.5, '1', null].map(normalizeSizeStep)).toEqual([undefined, undefined, undefined, undefined, undefined])
  })
})

describe('the rows of a grouped full item', () => {
  it('draws today\u2019s item for a view that never arranged groups', () => {
    const r = rows()
    expect(r.slice(0, 2).map(text)).toEqual(['Payments platform', 'Acme · Architect · Banking · Jan 2022 – Jun 2023'])
    expect(r[0]).toMatchObject({ kind: 'heading', size: 0 })
    expect(r[1]).toMatchObject({ kind: 'details', size: -2 })
    expect(r.slice(2).every((x) => x.kind === 'block' && x.size === -1)).toBe(true)
  })

  it('starts a new line of the same group at a part set to break', () => {
    const l = resolve()
    const style: SectionStyle = { full_parts: l.parts.map((p) => ({ ...p, ...(p.key === 'dates' ? { br: true } : {}) })) }
    const details = rows(style).find((r) => r.kind === 'details')!
    expect(text(details)).toBe('Acme · Architect · Banking / Jan 2022 – Jun 2023')
  })

  it('splits the heading over two lines, and keeps it one heading row', () => {
    const l = resolve()
    const style: SectionStyle = {
      full_parts: l.parts.map((p) => (p.key === 'customer' ? { ...p, group: 'heading', head: true, bold: true, br: true } : p)),
    }
    const headings = rows(style).filter((r) => r.kind === 'heading')
    expect(headings).toHaveLength(1)
    expect(text(headings[0])).toBe('Payments platform / Acme')
  })

  it('draws More details once it is shown, in its own row and with the details look', () => {
    const l = resolve()
    const style: SectionStyle = {
      full_parts: l.parts.map((p) => (p.key === 'industries' ? { ...p, show: true, group: 'details2' } : p)),
      full_groups: [{ id: 'heading' }, { id: 'details' }, { id: 'details2', show: true }, { id: 'content' }],
    }
    const second = rows(style).find((r) => r.kind === 'details' && r.second)!
    expect(text(second)).toBe('Banking')
    expect(second.size).toBe(-2)
  })

  it('draws the groups in the view\u2019s order, and nothing of a hidden one', () => {
    const style: SectionStyle = { full_groups: [{ id: 'details' }, { id: 'content' }, { id: 'heading', show: false }] }
    const r = rows(style)
    expect(r[0].kind).toBe('details')
    expect(r.some((x) => x.kind === 'heading')).toBe(false)
    expect(r[1]).toMatchObject({ kind: 'block', block: 'body' })
  })

  it('carries each group\u2019s separator and size', () => {
    const style: SectionStyle = { full_groups: [{ id: 'heading' }, { id: 'details', sep: ' | ', size: -1 }, { id: 'content', size: 1 }] }
    const r = rows(style)
    expect(text(r[1])).toBe('Acme | Architect | Banking | Jan 2022 – Jun 2023')
    expect(r[1].size).toBe(-1)
    expect(r.filter((x) => x.kind === 'block').every((x) => x.size === 1)).toBe(true)
  })

  it('leaves the heading empty-handed only when the view hid it: an empty one takes the anchor', () => {
    const r = rows({}, { ...projectValues, name: '' })
    expect(text(r.find((x) => x.kind === 'heading')!)).toBe('Acme')
  })
})

describe('a heading with nothing to say', () => {
  // The client is the heading and the project name a detail: every fact off
  // the heading is italic, so the name that stands in must not bring that along.
  const l = resolve()
  const clientLeads: SectionStyle = {
    full_parts: l.parts.map((p) => (p.key === 'customer' ? { ...p, group: 'heading', head: true, bold: true, italic: false }
      : p.key === 'name' ? { ...p, group: 'details', head: false, bold: false, italic: true } : p)),
  }

  it('prints the stand-in as every other heading is printed: bold and upright', () => {
    const withClient = rows(clientLeads).find((r) => r.kind === 'heading')!
    expect(text(withClient)).toBe('Acme')
    const without = rows(clientLeads, { ...projectValues, customer: '' }).find((r) => r.kind === 'heading')!
    expect(text(without)).toBe('Payments platform')
    const run = without.kind === 'heading' ? without.lines[0][0] : null
    expect(run?.bold).toBe(true)
    expect(run?.italic ?? false).toBe(false)
  })

  it('takes the stand-in out of the details it came from', () => {
    const r = rows(clientLeads, { ...projectValues, customer: '' })
    expect(text(r.find((x) => x.kind === 'details')!)).not.toContain('Payments platform')
  })
})

describe('moving in the grouped list', () => {
  const l = resolve()
  const groups = l.groups!
  const block = (k: string) => ['short', 'description', 'highlights', 'skills', 'link', 'contact', 'other_contacts'].includes(k)
  const move = (a: string, o: string, gs: ResolvedGroup[] = groups) => moveInGroups(l.parts, gs, a, o, block)

  it('a drop that moves nothing stores nothing', () => {
    // The first part of the first group, dragged up onto its own group's header.
    const first = l.parts.find((p) => p.group === groups[0].id)!
    expect(move(first.key, groupRowId(groups[0].id))).toBeNull()
  })

  it('refuses a drop on itself, or one that names something not in the list', () => {
    expect(move('customer', 'customer')).toBeNull()
    expect(move('customer', 'nope')).toBeNull()
    expect(move('nope', 'customer')).toBeNull()
    // The very first row is a real position: index 0 is not "not found".
    expect(move('customer', groupRowId(groups[0].id))).not.toBeNull()
  })

  it('moves the first group like any other, and a group dropped inside itself stays', () => {
    const first = groups[0].id
    const m = move(groupRowId(first), 'customer')!
    expect(m.groups.map((g) => g.id).indexOf(first)).toBe(1)
    expect(m.entries).toEqual(l.parts)
    expect(move(groupRowId('details'), 'customer')).toBeNull()
  })

  it('turns on only the group the part landed in', () => {
    const hidden = groups.map((g) => (g.id === 'details2' || g.id === 'content' ? { ...g, show: false } : g))
    const m = move('industries', groupRowId('details2'), hidden)!
    expect(m.groups.map((g) => [g.id, g.show])).toEqual([['heading', true], ['details', true], ['details2', true], ['content', false]])
    // A move inside a shown group leaves every group as it was.
    const within = move('dates', 'customer')!
    expect(within.groups).toEqual(groups)
    expect(within.entries.map((p) => p.key).indexOf('dates')).toBeLessThan(within.entries.map((p) => p.key).indexOf('customer'))
  })

  it('a drop that only turns a hidden group on is still a change', () => {
    const hidden = groups.map((g) => (g.id === 'details2' ? { ...g, show: false } : g))
    const m = move('industries', groupRowId('details2'), hidden)
    expect(m?.groups.find((g) => g.id === 'details2')!.show).toBe(true)
  })

  it('moves a group and its parts together', () => {
    const m = move(groupRowId('details'), groupRowId('heading'))!
    expect(m.groups.map((g) => g.id)).toEqual(['details', 'heading', 'details2', 'content'])
    expect(m.entries.find((p) => p.key === 'customer')!.group).toBe('details')
  })

  it('moves a part into another group: into the heading bold, out of it plain', () => {
    const into = move('customer', 'name')!.entries.find((p) => p.key === 'customer')!
    expect(into).toMatchObject({ group: 'heading', head: true, bold: true })
    const out = move('name', 'customer')!.entries.find((p) => p.key === 'name')!
    expect(out).toMatchObject({ group: 'details', head: false, bold: false })
  })

  it('takes every kind of part out of Content into either details group, and refuses a block in the heading', () => {
    for (const key of ['short', 'description', 'highlights', 'skills', 'link', 'contact']) {
      expect(move(key, 'customer')!.entries.find((p) => p.key === key), key).toMatchObject({ group: 'details', italic: false })
      expect(move(key, groupRowId('details2'))!.entries.find((p) => p.key === key)!.group, key).toBe('details2')
      expect(move(key, 'name'), key).toBeNull()
    }
  })

  it('puts a part dragged up onto a header in the group above, unless the group is empty', () => {
    expect(move('dates', groupRowId('details'))!.entries.find((p) => p.key === 'dates')!.group).toBe('heading')
    const filled = move('description', groupRowId('details2'))!
    const again = moveInGroups(filled.entries, filled.groups, 'skills', groupRowId('details2'), block)!
    expect(again.entries.find((p) => p.key === 'skills')!.group).toBe('details')
  })

  it('turns a hidden group on when a part lands in it', () => {
    const m = move('industries', groupRowId('details2'))!
    expect(m.entries.find((p) => p.key === 'industries')!.group).toBe('details2')
    expect(m.groups.find((g) => g.id === 'details2')!.show).toBe(true)
  })

  it('changes nothing for a drop on itself or an unknown id', () => {
    expect(move('name', 'name')).toBeNull()
    expect(move('name', 'nope')).toBeNull()
  })
})

describe('the view-wide role list\u2019s groups', () => {
  it('reads the old fold the way a section\u2019s is read', () => {
    const roles = assignRoleGroups(defaultRoles('full', DEFAULT_VIEW_STYLE))
    expect(roles.find((r) => r.role === 'title')!.group).toBe('heading')
    expect(roles.find((r) => r.role === 'org')!.group).toBe('details')
    expect(roles.find((r) => r.role === 'body')!.group).toBe('content')
  })

  it('gives each role the look of its group unless the view set one', () => {
    const roles = assignRoleGroups([
      { role: 'title', show: true, bold: true, head: true },
      { role: 'org', show: true, bold: false, head: false },
      { role: 'date', show: true, bold: false, head: false, italic: false },
      { role: 'body', show: true, bold: false, head: false },
      { role: 'other', show: true, bold: false, head: false },
    ])
    const look = (r: string) => { const x = roles.find((y) => y.role === r)!; return [x.group, x.head, x.italic] }
    // A heading is upright, a fact italic, a block upright; a stored choice stands.
    expect(look('title')).toEqual(['heading', true, false])
    expect(look('org')).toEqual(['details', false, true])
    expect(look('date')).toEqual(['details', false, false])
    expect(look('body')).toEqual(['content', false, false])
    // A fact listed after a shown block is a content line, as it printed.
    expect(look('other')).toEqual(['content', false, true])
  })

  it('a hidden block does not push the facts after it into Content', () => {
    const roles = assignRoleGroups([
      { role: 'title', show: true, bold: true, head: true },
      { role: 'body', show: false, bold: false, head: false },
      { role: 'org', show: true, bold: false, head: false },
    ])
    expect(roles.find((r) => r.role === 'org')!.group).toBe('details')
  })

  it('keeps a line break on a fact and drops one stored on a block', () => {
    const roles = assignRoleGroups([
      { role: 'title', show: true, bold: true, head: true },
      { role: 'org', show: true, bold: false, head: false, br: true },
      { role: 'body', show: true, bold: false, head: false, br: true },
    ])
    expect(roles.find((r) => r.role === 'org')!.br).toBe(true)
    expect(roles.find((r) => r.role === 'body')).not.toHaveProperty('br')
    expect(roles.find((r) => r.role === 'title')).not.toHaveProperty('br')
  })

  it('in a summary, puts facts on line two only when one besides the optional ones is shown', () => {
    const base = defaultRoles('summary', DEFAULT_VIEW_STYLE)
    const only = (shown: readonly string[]) => assignRoleGroups(base.map((r) => (r.head ? r : { ...r, show: shown.includes(r.role) })), 'summary')
    const groupOf = (roles: ReturnType<typeof only>, r: string) => roles.find((x) => x.role === r)!.group
    expect(groupOf(only(['other', 'short']), 'short')).toBe(groupOf(assignRoleGroups(base, 'summary'), 'short'))
    expect(only([]).every((r) => r.group !== undefined)).toBe(true)
  })

  it('carries a stored group and break into the sections that take the role list', () => {
    const view = {
      ...DEFAULT_VIEW_STYLE,
      default_full_parts: [
        { role: 'title', show: true, head: true }, { role: 'org', show: true, group: 'heading' as const, br: true },
      ],
    }
    const l = resolveParts('projects', 'full', {}, view, {})!
    expect(l.parts.find((p) => p.key === 'customer')).toMatchObject({ group: 'heading', br: true })
  })
})

describe('assignGroups', () => {
  it('drops a break on a block and keeps head in step with the group', () => {
    const parts: ResolvedPart[] = [
      { key: 'name', show: true, bold: true, head: false, group: 'heading' },
      { key: 'description', show: true, bold: false, head: false, br: true },
    ]
    const out = assignGroups('projects', parts)
    expect(out[0].head).toBe(true)
    expect(out[1]).not.toHaveProperty('br')
  })
})

describe('size steps in points', () => {
  it('steps one point from the body size, a heading from the item-heading size, never under 7 pt', () => {
    const t = deriveTokens(DEFAULT_VIEW_STYLE)
    expect(stepPt(t, 0)).toBe(t.bodyFontSizePt)
    expect(stepPt(t, -1)).toBe(t.bodyFontSizePt - 1)
    expect(stepPt(t, 0, true)).toBe(t.h3Pt)
    expect(stepPt({ bodyFontSizePt: 8, h3Pt: 9 }, -2)).toBe(7)
  })

  it('sizes a summary\u2019s groups from the line sizes stored before them: the section\u2019s, else the view\u2019s, else one and two steps down', () => {
    const sizes = (view: Parameters<typeof withDefaults>[0], style: SectionStyle) =>
      resolveSectionStyle(withDefaults(view), style, 'projects').summary_parts!.groups!.map((g) => g.size)
    expect(sizes({}, {})).toEqual([-1, -2, -2])
    const view = { default_summary_sizes: { line1: 0 as const } }
    expect(sizes(view, { summary_sizes: { line2: 1 } })).toEqual([0, 1, 1])
    expect(sizes(view, { summary_sizes: { line2: 7 as never } })).toEqual([0, -2, -2])
    // A size chosen on the view's groups reaches an arranged section; the section's own still wins.
    const grouped = { default_summary_groups: [{ id: 'heading' as const, size: 2 as const }] }
    const arranged: SectionStyle = { summary_parts: [{ key: 'name', show: true, head: true }] }
    expect(sizes(grouped, arranged)).toEqual([2, -2, -2])
    expect(sizes(grouped, { ...arranged, summary_sizes: { line1: 0 } })).toEqual([0, -2, -2])
  })
})

describe('defaultGroups', () => {
  it('is today\u2019s two layouts', () => {
    expect(defaultGroups(false).map((g) => g.id)).toEqual(['heading', 'details', 'details2', 'content'])
    expect(defaultGroups(true).map((g) => g.id)).toEqual(['details', 'heading', 'details2', 'content'])
  })
})

describe('italic on a full item\u2019s parts', () => {
  it('sets the facts off the heading italic by default, the heading upright, a block plain', () => {
    const l = resolve()
    const look = (k: string) => l.parts.find((p) => p.key === k)!.italic
    expect(look('name')).toBe(false)
    expect(look('customer')).toBe(true)
    expect(look('dates')).toBe(true)
    expect(look('description')).toBe(false)
  })

  it('keeps a details part the view set upright', () => {
    const style: SectionStyle = { full_parts: resolve().parts.map((p) => (p.key === 'customer' ? { ...p, italic: false } : p)) }
    const details = rows(style).find((r) => r.kind === 'details')!
    if (details.kind !== 'details') throw new Error('details')
    expect(details.lines[0].find((t) => t.text === 'Acme')!.italic).toBeUndefined()
    expect(details.lines[0].find((t) => t.text === 'Architect')!.italic).toBe(true)
  })

  it('carries a block part\u2019s bold and italic, never the description\u2019s', () => {
    const style: SectionStyle = {
      full_parts: resolve().parts.map((p) => (p.key === 'skills' ? { ...p, bold: true, italic: true }
        : p.key === 'description' ? { ...p, italic: true } : p)),
    }
    const v = buildFull('projects', projectValues as never, resolve(style))
    expect(v.blockLook?.tags).toEqual({ bold: true, italic: true })
    expect(resolve(style).parts.find((p) => p.key === 'description')!.italic).toBe(false)
  })

  it('takes the heading\u2019s upright look into the heading and the facts\u2019 italic out of it', () => {
    const l = resolve()
    const into = moveInGroups(l.parts, l.groups!, 'customer', 'name', () => false)!.entries.find((p) => p.key === 'customer')!
    expect(into.italic).toBe(false)
    const out = moveInGroups(l.parts, l.groups!, 'name', 'customer', () => false)!.entries.find((p) => p.key === 'name')!
    expect(out.italic).toBe(true)
  })
})

describe('a block in a details group', () => {
  it('draws on lines of its own at the group\u2019s size, between the facts around it', () => {
    const l = resolve()
    const order = ['name', 'customer', 'description', 'dates']
    const style: SectionStyle = {
      full_parts: order.map((k) => ({ ...l.parts.find((p) => p.key === k)!, group: k === 'name' ? 'heading' as const : 'details' as const })),
      full_groups: [{ id: 'heading' }, { id: 'details', size: -1 }, { id: 'content' }],
    }
    const r = rows(style)
    expect(r.map(text)).toEqual(['Payments platform', 'Acme', '[body]', 'Jan 2022 – Jun 2023'])
    expect(r[2]).toMatchObject({ kind: 'block', group: 'details', size: -1, small: -1 })
  })

  it('draws each part\u2019s own detail lines where that part sits', () => {
    const values = { name: 'Kari', email: 'kari@example.com', phone: '12345678' }
    const style: SectionStyle = { full_parts: [
      { key: 'name', show: true, head: true, group: 'heading' },
      { key: 'phone', show: true, group: 'details' }, { key: 'email', show: true, group: 'content' },
    ] }
    const v = buildFull('references', values, resolveParts('references', 'full', style, DEFAULT_VIEW_STYLE, {})!)
    const drawn = v.rows!.flatMap((r) => (r.kind === 'block' && r.lines ? [[r.group, ...v.extraLines.slice(...r.lines)]] : []))
    expect(drawn).toEqual([['details', '12345678'], ['content', 'kari@example.com']])
  })
})

describe('a summary\u2019s groups', () => {
  const summary = (style: SectionStyle = {}, key = 'projects', values: object = projectValues, view = DEFAULT_VIEW_STYLE) =>
    buildSummary(key, values as never, resolveParts(key, 'summary', style, view, {})!, false)
  const lines = (...args: Parameters<typeof summary>) => {
    const s = summary(...args)
    return summaryRows(s).map((r) => r.kind === 'text' ? r.segs.map((x) => x.text).join(r.sep)
      : orderedSegments(lineView(s, r)).map((g) => g.joiner + g.text).join(''))
  }
  const part = (key: string, group: 'heading' | 'details' | 'content', more: object = {}) => ({ key, show: true, group, ...more })

  it('gives every section drawn as lines or as an item the three groups, never More details', () => {
    for (const [key, sp] of Object.entries(SECTION_PARTS)) {
      if (sp.shape === 'quote') continue
      const view = { ...DEFAULT_VIEW_STYLE, default_summary_groups: [{ id: 'details2' as const, show: true }, { id: 'heading' as const }] }
      for (const v of [DEFAULT_VIEW_STYLE, view]) {
        const l = resolveParts(key, 'summary', {}, v, {})!
        expect(l.groups!.map((g) => g.id), key).toEqual(['heading', 'details', 'content'])
        expect(l.parts.every((p) => p.group && p.group !== 'details2'), key).toBe(true)
      }
    }
  })

  it('reads line one as the Heading and a lone short description as the Content', () => {
    const l = resolveParts('projects', 'summary', {}, DEFAULT_VIEW_STYLE, {})!
    const groupOf = (k: string) => l.parts.find((p) => p.key === k)!.group
    expect([groupOf('name'), groupOf('dates'), groupOf('industries'), groupOf('short')]).toEqual(['heading', 'heading', 'details', 'content'])
  })

  it('keeps a line two of facts and a short description one line, as it printed', () => {
    const parts = [{ key: 'name', show: true, head: true }, { key: 'industries', show: true }, { key: 'short', show: true }]
    expect(lines({ summary_parts: parts })).toEqual(['Payments platform', 'Rebuilt settlement · Banking'])
  })

  it('draws the groups in the view\u2019s order, each with its separator and size, and nothing of a hidden one', () => {
    const style: SectionStyle = {
      summary_parts: [part('name', 'heading'), part('customer', 'heading'), part('roles', 'heading'), part('industries', 'details'), part('dates', 'details'), part('short', 'content')],
      summary_groups: [{ id: 'details', sep: ' / ', size: 1 }, { id: 'heading', sep: ' | ' }, { id: 'content', show: false }],
    }
    expect(lines(style)).toEqual(['Banking / Jan 2022 – Jun 2023', 'Payments platform | Acme | Architect'])
    expect(summaryRows(summary(style)).map((r) => r.size)).toEqual([1, -1])
  })

  it('breaks a line in any group, and gives a short description in Content a line of its own', () => {
    expect(lines({ summary_parts: [
      part('name', 'heading'), part('customer', 'heading', { br: true }),
      part('industries', 'details'), part('dates', 'details', { br: true }),
      part('roles', 'content'), part('short', 'content'), part('team', 'content'),
    ] })).toEqual(['Payments platform', 'Acme', 'Banking', 'Jan 2022 – Jun 2023', 'Architect', 'Rebuilt settlement', 'Team of 5'])
  })

  it('prints a short description where the Heading lists it', () => {
    expect(lines({ summary_parts: [part('name', 'heading'), part('short', 'heading'), part('customer', 'heading')] }))
      .toEqual(['Payments platform • Rebuilt settlement · Acme'])
  })

  it('keeps tab stops on the heading\u2019s first line only', () => {
    const s = summary({ summary_parts: [
      part('name', 'heading', { head: true, tab: true }), part('customer', 'heading', { head: true }),
      part('dates', 'heading', { head: true, br: true, tab: true }), part('roles', 'heading', { head: true }),
    ] })
    expect(s.tabCols).toBe(2)
    expect(summaryRows(s).map((r) => (r.kind === 'line' ? r.tabCols : null))).toEqual([2, undefined])
  })

  it('moves a part without changing its weight, and any part into the Heading', () => {
    const l = resolveParts('projects', 'summary', {}, DEFAULT_VIEW_STYLE, {})!
    const m = moveInGroups(l.parts, l.groups!, 'short', 'customer', () => false, true)!
    expect(m.entries.find((p) => p.key === 'short')).toMatchObject({ group: 'heading', head: true, bold: false })
    const out = moveInGroups(l.parts, l.groups!, 'name', 'industries', () => false, true)!
    expect(out.entries.find((p) => p.key === 'name')).toMatchObject({ group: 'details', head: false, bold: true })
  })

  it('draws the profile\u2019s Summary as a full item in its three groups', () => {
    const style: SectionStyle = {
      summary_parts: [part('text', 'details'), part('tagline', 'heading')],
      summary_groups: [{ id: 'details' }, { id: 'heading' }],
    }
    const l = resolveParts('key_qualifications', 'summary', style, DEFAULT_VIEW_STYLE, {})!
    const v = buildFull('key_qualifications', { tagline: 'Architect', text: '<p>P</p>', points: [] }, l, {}, ' • ', 'summary')
    expect(v.rows!.map(text)).toEqual(['[body]', 'Architect'])
  })

  it('keeps a showcase\u2019s skills on its line, stored, and under a view-wide role list that has no skills', () => {
    const values = { name: 'Languages', skills: ['Go', 'TypeScript'] }
    const stored = [{ key: 'name', show: true, head: true }, { key: 'skills', show: true, head: true }]
    expect(lines({ summary_parts: stored }, 'technology_categories', values)).toEqual(['Languages: Go, TypeScript'])
    const view = { ...DEFAULT_VIEW_STYLE, default_summary_parts: [{ role: 'title', show: true, head: true }] }
    expect(lines({}, 'technology_categories', values, view)).toEqual(['Languages: Go, TypeScript'])
  })

  it('reads the view-wide role list the same way', () => {
    const roles = assignRoleGroups(defaultRoles('summary', DEFAULT_VIEW_STYLE), 'summary')
    const groupOf = (r: string) => roles.find((x) => x.role === r)!.group
    expect([groupOf('title'), groupOf('other'), groupOf('short')]).toEqual(['heading', 'details', 'content'])
  })
})
