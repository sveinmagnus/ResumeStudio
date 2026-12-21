import { describe, it, expect } from 'vitest'
import {
  resolveParts, buildFull, normalizeGroups, defaultGroups, assignGroups,
  normalizeSizeStep, normalizeGroupSep, defaultRoles, type ResolvedGroup, type ResolvedPart, type PartLayout,
} from '../../../src/lib/views/itemParts'
import { assignRoleGroups, moveInGroups, groupRowId } from '../../../src/lib/views/partGroupsEdit'
import { DEFAULT_VIEW_STYLE, deriveTokens, stepPt, resolveSectionStyle, withDefaults } from '../../../src/lib/views/viewStyle'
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

  it('never lets a block out of Content, whatever was stored', () => {
    const l = resolve({ full_parts: [{ key: 'name', show: true, head: true }, { key: 'description', show: true, group: 'heading' }] })
    expect(l.parts.find((p) => p.key === 'description')!.group).toBe('content')
  })

  it('is grouped only for a full item of the default shape', () => {
    expect(resolveParts('projects', 'summary', {}, DEFAULT_VIEW_STYLE, {})!.groups).toBeUndefined()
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

describe('moving in the grouped list', () => {
  const l = resolve()
  const groups = l.groups!
  const block = (k: string) => ['short', 'description', 'highlights', 'skills', 'link', 'contact', 'other_contacts'].includes(k)
  const move = (a: string, o: string, gs: ResolvedGroup[] = groups) => moveInGroups(l.parts, gs, a, o, block)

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

  it('refuses a block outside Content', () => {
    expect(move('description', 'customer')).toBeNull()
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

  it('resolves a summary\u2019s two line sizes: the section\u2019s, else the view\u2019s, else one and two steps down', () => {
    expect(resolveSectionStyle(withDefaults({}), {}, 'projects').summary_sizes).toEqual({ line1: -1, line2: -2 })
    const view = withDefaults({ default_summary_sizes: { line1: 0 } })
    expect(resolveSectionStyle(view, { summary_sizes: { line2: 1 } }, 'projects').summary_sizes).toEqual({ line1: 0, line2: 1 })
    expect(resolveSectionStyle(view, { summary_sizes: { line2: 7 as never } }, 'projects').summary_sizes.line2).toBe(-2)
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
