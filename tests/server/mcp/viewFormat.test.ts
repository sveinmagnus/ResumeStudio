/**
 * How a view looks, setting by setting. A value let through here is stored on
 * the view, listed in the inbox as a change and accepted by a person who has no
 * way to see that the renderer will ignore or misread it. So each refusal is
 * pinned beside the value it lets through, and every value on offer is held
 * against the renderer's own normaliser.
 *
 * tests/server/mcpViewOps.test.ts drives set_view_style end to end, and
 * tests/mcpMirrors.test.ts keeps the font, part and locale lists equal.
 */
import { describe, it, expect } from 'vitest'
import {
  FOOTER_FIELDS, formatDoc, HEADER_FIELDS, HEADER_ROWS, PART_KEYS, PART_ROLE_KEYS, patchFormat, patchHeaderRows,
  readableHeader, SECTION_STYLE_FIELDS, VIEW_STYLE_FIELDS, type FormatField,
} from '../../../server/mcp/viewFormat'
import type { ScalarCtx } from '../../../server/mcp/scalars'
import { withFooterDefaults, withHeaderDefaults } from '../../../src/lib/views/viewHeader'
import { DATE_FORMAT_OPTIONS } from '../../../src/components/editor/views/styleOptions'
import { normalizeDurationSetting } from '../../../src/lib/views/duration'
import { normalizeCountryDisplay } from '../../../src/lib/core/countries'
import {
  bulletGlyph, deriveTokens, dividerSpec, withDefaults,
  normalizeHeadingSeparator, normalizeHighlightsLead, normalizeLinkLead, normalizeNoteAlign, normalizeNotePosition,
  normalizeNoteSpace, normalizeOngoingLabel, normalizeRoleSeparator, normalizeSummaryColumns, normalizeTeamFormat,
} from '../../../src/lib/views/viewStyle'

type Rec = Record<string, unknown>
type Fields = Readonly<Record<string, FormatField>>

const ctx: ScalarCtx = {
  data: {},
  localize: (key, input) => {
    if (typeof input === 'string') return { value: { en: input } }
    if (input && typeof input === 'object') return { value: input as Record<string, string> }
    return { error: `${key}: text` }
  },
}

const TABLES: Record<string, Fields> = {
  style: VIEW_STYLE_FIELDS, section_style: SECTION_STYLE_FIELDS, header: HEADER_FIELDS, footer: FOOTER_FIELDS,
}

function patch(what: string, input: unknown, current: unknown = {}, section: string | null = 'projects'): Rec {
  const r = patchFormat(what, TABLES[what], current, input, ctx, section)
  if ('error' in r) throw new Error(r.error)
  return r.value
}
function refusal(what: string, input: unknown, section: string | null = 'projects'): string {
  const r = patchFormat(what, TABLES[what], {}, input, ctx, section)
  if (!('error' in r)) throw new Error(`accepted ${JSON.stringify(input)} as ${JSON.stringify(r.value)}`)
  return r.error
}
const all = () => Object.entries(TABLES).flatMap(([what, fields]) => Object.entries(fields).map(([key, f]) => ({ what, key, f, summary: key.includes('summary') })))
const ctl = (code: number) => String.fromCharCode(code)
const IMAGE = 'data:image/png;base64,AAAA'

/** What each kind of setting takes, and what it must not. */
const SAMPLES: Record<FormatField['kind'], { good: unknown[]; bad: unknown[] }> = {
  bool: { good: [true, false], bad: ['true', 1, 0] },
  enum: { good: [], bad: ['nope', 'toString', 3] },
  int: { good: [1, 3], bad: [0, 4, 1.5, '2'] },
  text: { good: ['x', ' '], bad: ['', 5, ['x']] },
  color: { good: ['#00b8DE'], bad: ['#00b8D', '#00b8DE0', 'x#00b8DE', '#00b8DG', 'navy', ['#00b8DE'], 5] },
  localized: { good: ['Work', { no: 'Arbeid' }], bad: [5] },
  parts: { good: [[{ key: 'name', group: 'heading' }]], bad: ['name', [], [{ role: 'title', group: 'heading' }]] },
  roles: { good: [[{ role: 'title', group: 'heading' }]], bad: ['title', [], [{ key: 'name', group: 'heading' }]] },
  groups: { good: [[{ id: 'content' }]], bad: ['content', [], [{ id: 'footer' }]] },
  textStyle: { good: [{ size_pt: null, font: 'body' }], bad: ['serif', { size_pt: 12 }, { size_pt: 12, font: 'Comic Sans' }] },
  email: { good: ['a@example.com'], bad: ['a@', 5] },
  line: { good: ['+47 900'], bad: [5] },
  image: { good: [IMAGE], bad: ['https://example.com/a.png', 'data:image/svg+xml;base64,AAAA'] },
}

describe('every setting takes its own kind of value and nothing else', () => {
  it.each(all().map(({ what, key, f }) => [what, key, f] as const))('%s.%s', (what, key, f) => {
    const { good, bad } = SAMPLES[f.kind]
    const taken = [...good, ...(f.kind === 'enum' ? f.values! : [])]
    expect(taken.length).toBeGreaterThan(0)
    // A blank choice would draw as the default while the default's own name was refused.
    for (const v of f.values ?? []) expect(v).toMatch(/^[a-z][a-z0-9_-]*$/)
    for (const v of taken) expect(patch(what, { [key]: v }), JSON.stringify(v)).toHaveProperty(key)
    for (const v of bad) expect(refusal(what, { [key]: v }), JSON.stringify(v)).toContain(`${what}.${key}`)
  })

  it('stores a plain value exactly as it was sent', () => {
    expect(patch('style', { density: 'compact', accent_color: '#00B8DE', section_icons: true, summary_columns: 2, role_separator: ' / ' }))
      .toEqual({ density: 'compact', accent_color: '#00B8DE', section_icons: true, summary_columns: 2, role_separator: ' / ' })
  })
})

describe('what is offered is what the renderer draws', () => {
  // A value on offer that the render boundary does not know is accepted, listed
  // in the inbox, and then drawn as the default.
  it('header and footer choices', () => {
    for (const key of ['photo_placement', 'photo_shape', 'logo_placement'] as const) {
      expect(HEADER_FIELDS[key].values!.length, key).toBeGreaterThan(2)
      for (const v of HEADER_FIELDS[key].values!) expect(withHeaderDefaults({ [key]: v })[key], key).toBe(v)
    }
    for (const key of ['separator', 'copyright', 'note_placement'] as const) {
      expect(FOOTER_FIELDS[key].values!.length, key).toBeGreaterThan(3)
      for (const v of FOOTER_FIELDS[key].values!) expect(withFooterDefaults({ [key]: v })[key], key).toBe(v)
    }
  })

  it('a section note\'s place, alignment and spacing, and the column counts', () => {
    const drawn: Array<[FormatField, (v: unknown) => unknown]> = [
      [SECTION_STYLE_FIELDS.note_position, normalizeNotePosition],
      [SECTION_STYLE_FIELDS.note_align, normalizeNoteAlign],
      [SECTION_STYLE_FIELDS.note_space, normalizeNoteSpace],
    ]
    for (const [f, normalize] of drawn) {
      expect(f.values).toHaveLength(3)
      for (const v of f.values!) expect(normalize(v)).toBe(v)
    }
    for (const f of [VIEW_STYLE_FIELDS.summary_columns, SECTION_STYLE_FIELDS.summary_columns]) {
      for (let n = f.min!; n <= f.max!; n++) expect(normalizeSummaryColumns(n)).toBe(n)
      expect(normalizeSummaryColumns(f.max! + 1)).toBe(1)
    }
  })

  it('every density, size, margin, divider and bullet draws differently, and the rest are the editor\'s own', () => {
    // An unknown value draws as the default, so it would draw the same as one of the others.
    const distinct = (f: FormatField, count: number, draw: (v: never) => unknown) => {
      expect(f.values).toHaveLength(count)
      expect(new Set(f.values!.map((v) => JSON.stringify(draw(v as never)))).size, f.values!.join()).toBe(count)
    }
    distinct(VIEW_STYLE_FIELDS.density, 3, (density) => deriveTokens(withDefaults({ density })))
    distinct(VIEW_STYLE_FIELDS.body_size, 3, (body_size) => deriveTokens(withDefaults({ body_size })))
    distinct(VIEW_STYLE_FIELDS.page_margin, 3, (page_margin) => deriveTokens(withDefaults({ page_margin })))
    distinct(VIEW_STYLE_FIELDS.divider_style, 7, (divider_style) => dividerSpec({ item_divider: true, divider_style }, '002E6E'))
    distinct(VIEW_STYLE_FIELDS.bullet_style, 4, (bullet_style) => bulletGlyph({ item_bullets: true, bullet_style }))
    distinct(SECTION_STYLE_FIELDS.duration, 4, normalizeDurationSetting)
    distinct(SECTION_STYLE_FIELDS.country_display, 2, normalizeCountryDisplay)
    expect(VIEW_STYLE_FIELDS.date_format.values).toEqual(DATE_FORMAT_OPTIONS.map(([v]) => v))
    expect(VIEW_STYLE_FIELDS.tag_style.values).toEqual(['chips', 'inline'])
    for (const key of ['heading_font', 'body_font'] as const) expect(VIEW_STYLE_FIELDS[key].values).toContain('inherit')
  })

  it('takes a wording as long as the renderer prints whole, and no longer', () => {
    const drawn: Array<[string, string, (v: unknown) => unknown]> = [
      ['style', 'ongoing_label', normalizeOngoingLabel], ['style', 'role_separator', normalizeRoleSeparator],
      ['style', 'heading_separator', normalizeHeadingSeparator], ['section_style', 'ongoing_label', normalizeOngoingLabel],
      ['section_style', 'role_separator', normalizeRoleSeparator], ['section_style', 'heading_separator', normalizeHeadingSeparator],
      ['section_style', 'team_format', normalizeTeamFormat], ['section_style', 'link_lead', normalizeLinkLead],
      ['section_style', 'highlights_lead', normalizeHighlightsLead],
    ]
    for (const [what, key, normalize] of drawn) {
      const longest = 'x'.repeat(TABLES[what][key].max!)
      expect(patch(what, { [key]: longest }), key).toEqual({ [key]: longest })
      expect(normalize(longest), key).toBe(longest)
      expect(refusal(what, { [key]: `${longest}x` }), key).toMatch(/text of 1-\d+ characters/)
      expect(normalize(`${longest}x`), key).toBe(longest)
    }
  })
})

describe('text settings', () => {
  it('refuses a control character and keeps the characters beside them', () => {
    for (const code of [0, 0x0a, 0x1f, 0x7f, 0x80, 0x9f]) {
      expect(refusal('style', { role_separator: `a${ctl(code)}b` }), String(code)).toContain('one line of plain text')
    }
    for (const code of [0x20, 0x7e, 0xa0, 0x2022]) {
      const v = `a${ctl(code)}b`
      expect(patch('style', { role_separator: v }), String(code)).toEqual({ role_separator: v })
    }
  })
})

describe('an arranged part list', () => {
  const parts = (list: unknown, key = 'full_parts', section: string | null = 'spoken_languages') => patch('section_style', { [key]: list }, {}, section)[key]
  const refused = (list: unknown, key = 'full_parts', section: string | null = 'spoken_languages') => refusal('section_style', { [key]: list }, section)

  it('keeps the order and flags given, and stores what it leaves out as hidden', () => {
    expect(parts([{ key: 'cefr', group: 'details', bold: true, italic: false, br: true, tab: true }, { key: 'name', group: 'heading', show: false }])).toEqual([
      { key: 'cefr', show: true, group: 'details', head: false, bold: true, italic: false, br: true, tab: true },
      { key: 'name', show: false, group: 'heading', head: true },
      { key: 'level', show: false, group: 'content', head: false },
    ])
  })

  it('takes every part of the section at once, adding none', () => {
    const every = PART_KEYS.spoken_languages.map((key) => ({ key, group: 'content' }))
    expect((parts(every) as Rec[]).map((p) => [p.key, p.show])).toEqual(PART_KEYS.spoken_languages.map((k) => [k, true]))
  })

  it('refuses a part listed twice, one of another section, one without a group, and a flag that is not true or false', () => {
    expect(refused([{ key: 'name', group: 'heading' }, { key: 'name', group: 'content' }])).toMatch(/name is listed twice/)
    expect(refused([{ key: 'employer', group: 'heading' }])).toMatch(/key is one of name, level, cefr/)
    expect(refused([null])).toMatch(/key is one of name, level, cefr/)
    expect(refused([{ key: 'name' }])).toMatch(/needs a group/)
    expect(refused([{ key: 'name', group: 'sidebar' }])).toMatch(/needs a group/)
    for (const flag of ['show', 'bold', 'italic', 'br', 'tab']) {
      expect(refused([{ key: 'name', group: 'heading', [flag]: 'yes' }]), flag).toContain(`${flag} is true or false`)
    }
  })

  it('reads promoted projects as projects, and refuses a section with nothing to arrange', () => {
    const keys = (section: string) => (parts([{ key: 'customer', group: 'heading' }], 'full_parts', section) as Rec[]).map((p) => p.key).sort()
    expect(keys('promoted_projects')).toEqual([...PART_KEYS.projects].sort())
    expect(keys('projects')).toEqual([...PART_KEYS.projects].sort())
    for (const section of ['skill_matrix', 'toString', null]) {
      expect(refused([{ key: 'name', group: 'heading' }], 'full_parts', section)).toMatch(/has no parts to arrange/)
    }
  })

  it('arranges the view-wide list by role, hiding the roles left out', () => {
    const list = patch('style', { default_full_parts: [{ role: 'date', group: 'details' }] }).default_full_parts as Rec[]
    expect(list[0]).toEqual({ role: 'date', show: true, group: 'details', head: false })
    expect(list.slice(1)).toEqual(PART_ROLE_KEYS.filter((r) => r !== 'date').map((role) => ({ role, show: false, group: 'content', head: false })))
  })
})

describe('groups', () => {
  const groups = (list: unknown) => patch('section_style', { full_groups: list }).full_groups
  const refused = (list: unknown) => refusal('section_style', { full_groups: list })

  it('keeps the order, and only the settings given', () => {
    expect(groups([{ id: 'content' }, { id: 'heading', show: false, sep: ' · ', size: 1 }, { id: 'details2', show: true }])).toEqual([
      { id: 'content' }, { id: 'heading', show: false, sep: ' · ', size: 1 }, { id: 'details2', show: true },
    ])
    for (const size of [-2, -1, 0, 1, 2]) expect(groups([{ id: 'details', size }])).toEqual([{ id: 'details', size }])
    expect(groups([{ id: 'details', sep: 'x'.repeat(12) }])).toEqual([{ id: 'details', sep: 'x'.repeat(12) }])
  })

  it.each([
    ['an entry that is not an object', [null]],
    ['a group listed twice', [{ id: 'heading' }, { id: 'heading' }]],
    ['show that is not true or false', [{ id: 'heading', show: 'no' }]],
    ['a separator past 12 characters', [{ id: 'heading', sep: 'x'.repeat(13) }]],
    ['an empty separator', [{ id: 'heading', sep: '' }]],
    ['a size step past 2', [{ id: 'heading', size: 3 }]],
    ['a size step below -2', [{ id: 'heading', size: -3 }]],
    ['a size as text', [{ id: 'heading', size: '1' }]],
  ])('refuses %s', (_name, list) => { expect(refused(list)).toContain('section_style.full_groups') })
})

describe('a summary has no second details group', () => {
  const lists = all().filter(({ f }) => f.kind === 'parts' || f.kind === 'roles' || f.kind === 'groups')

  it.each(lists.map(({ what, key, f, summary }) => [what, key, f.kind, summary] as const))('%s.%s', (what, key, kind, summary) => {
    const value = (group: string) => (kind === 'groups' ? [{ id: group }] : [{ [kind === 'roles' ? 'role' : 'key']: kind === 'roles' ? 'title' : 'name', group }])
    for (const g of ['heading', 'details', 'content']) expect(patch(what, { [key]: value(g) })).toHaveProperty(key)
    if (summary) expect(refusal(what, { [key]: value('details2') })).not.toContain('details2')
    else expect(patch(what, { [key]: value('details2') })).toHaveProperty(key)
  })
})

describe('the header\'s name and title', () => {
  it('takes a size of 6 to 72 points or automatic, and a font by id', () => {
    for (const size_pt of [6, 72, 11.5, null]) {
      expect(patch('header', { name_style: { size_pt, font: 'serif', extra: 1 } })).toEqual({ name_style: { size_pt, font: 'serif' } })
    }
    for (const size_pt of [5.9, 73, '12', undefined, NaN]) {
      expect(refusal('header', { title_style: { size_pt, font: 'serif' } }), String(size_pt)).toMatch(/6-72 or null/)
    }
  })
})

describe('merging into what is stored', () => {
  it('changes the keys given, leaves the rest, and does not touch the stored object', () => {
    const stored = { density: 'normal', tabulate: true }
    expect(patch('style', { density: 'compact' }, stored)).toEqual({ density: 'compact', tabulate: true })
    expect(stored).toEqual({ density: 'normal', tabulate: true })
    expect(patch('style', { density: 'compact' }, 'damaged')).toEqual({ density: 'compact' })
  })

  it('merges a text by language, over nothing or something', () => {
    expect(patch('section_style', { heading_text: { no: 'Arbeid' } }, { heading_text: { en: 'Work', no: 'Jobb' } })).toEqual({ heading_text: { en: 'Work', no: 'Arbeid' } })
    expect(patch('footer', { note: { no: 'Fortrolig' } }, { note: null })).toEqual({ note: { no: 'Fortrolig' } })
  })

  it('null puts a setting back to its default, in the shape each object stores that', () => {
    expect(patch('style', { density: null }, { density: 'compact', tabulate: true })).toEqual({ tabulate: true })
    expect(patch('section_style', { heading_text: null }, { heading_text: { en: 'Work' } })).toEqual({})
    const header = { email_override: 'a@b.no', phone_override: '1', photo_override: IMAGE, logo_override: IMAGE, photo_shape: 'circle' }
    expect(patch('header', Object.fromEntries(Object.keys(header).map((k) => [k, null])), header))
      .toEqual({ email_override: null, phone_override: null, photo_override: null, logo_override: null })
    expect(patch('footer', { note: null, copyright_custom: null, separator: null }, { note: { en: 'x' }, copyright_custom: { en: 'y' }, separator: 'line' }))
      .toEqual({ note: {}, copyright_custom: {} })
  })

  it('refuses nothing at all, and a setting that does not exist, naming the ones that do', () => {
    for (const input of [null, 'compact', [], {}]) expect(refusal('style', input)).toMatch(/^style: an object with any of density, body_size/)
    expect(refusal('style', { constructor: null })).toMatch(/^style has no setting "constructor"; one of density/)
    expect(refusal('style', { density: 'compact', nope: 1 })).toMatch(/no setting "nope"/)
  })
})

describe('header rows', () => {
  const row = (key: string, sort_order: unknown, over: Rec = {}): Rec => ({ key, show: true, label: {}, same_line: false, sort_order, ...over })
  const rows = (current: unknown, input: unknown): Rec[] => {
    const r = patchHeaderRows(current, input, ctx)
    if ('error' in r) throw new Error(r.error)
    return r.value
  }
  const keys = (list: Rec[]) => list.map((r) => r.key)

  it('puts the listed rows in the places they hold, in the order given', () => {
    const stored = [row('location', 2), row('phone', 0), row('email', 1)]
    const out = rows(stored, [{ key: 'location' }, { key: 'phone', show: false }])
    expect(keys(out)).toEqual(['location', 'email', 'phone'])
    expect(out.map((r) => r.sort_order)).toEqual([0, 1, 2])
    expect(out[2].show).toBe(false)
    expect(keys(stored)).toEqual(['location', 'phone', 'email'])
  })

  it('reads a row without a place as first, and past entries that are not rows', () => {
    expect(keys(rows([null, row('email', 1), 'x', row('phone', undefined)], [{ key: 'email', show: false }]))).toEqual(['phone', 'email'])
    expect(keys(rows('damaged', [{ key: 'phone' }])).sort()).toEqual([...HEADER_ROWS].sort())
  })

  it('adds a row the view does not have yet, shown on its own line', () => {
    expect(rows([row('phone', 0)], [{ key: 'linkedin' }])).toEqual([row('phone', 0), row('linkedin', 1)])
    expect(rows([row('phone', 0)], [{ key: 'linkedin', show: false, same_line: true }])[1]).toEqual(row('linkedin', 1, { show: false, same_line: true }))
  })

  it('merges a label by language with the space that goes before its value, and keeps a blanked one blank', () => {
    const stored = [row('phone', 0, { label: { en: 'Phone: ', no: 'Telefon: ' } })]
    expect(rows(stored, [{ key: 'phone', label: { no: 'Tlf:' } }])[0].label).toEqual({ en: 'Phone: ', no: 'Tlf: ' })
    expect(rows(stored, [{ key: 'phone', label: { en: '' } }])[0].label).toEqual({ en: '', no: 'Telefon: ' })
    expect(rows(stored, [{ key: 'phone', show: true }])[0].label).toEqual({ en: 'Phone: ', no: 'Telefon: ' })
    expect(rows([row('phone', 0, { label: 'x' })], [{ key: 'phone', label: 'Tel' }])[0].label).toEqual({ en: 'Tel ' })
  })

  it.each([
    ['nothing', []], ['no list', 'phone'], ['an entry that is not an object', [null]], ['an unknown row', [{ key: 'salary' }]],
    ['a row listed twice', [{ key: 'phone' }, { key: 'phone' }]], ['show as text', [{ key: 'phone', show: 'no' }]],
    ['same_line as a number', [{ key: 'phone', same_line: 1 }]], ['a label that is not text', [{ key: 'phone', label: 5 }]],
  ])('refuses %s', (_name, input) => {
    expect(patchHeaderRows([row('phone', 0)], input, ctx)).toEqual({ error: expect.stringContaining('header.fields') })
  })
})

describe('what describe_ops says about a setting', () => {
  const doc = (f: FormatField) => formatDoc({ k: f })

  it('has one line per setting, by name', () => {
    for (const fields of Object.values(TABLES)) {
      expect(formatDoc(fields).split('\n').map((l) => l.trim().split(':')[0])).toEqual(Object.keys(fields))
    }
  })

  it('states exactly the values, range or length the validator takes', () => {
    for (const { f, key } of all()) {
      if (f.kind === 'enum') expect(doc(f), key).toBe(`  k: ${f.values!.join('|')}`)
      if (f.kind === 'int') expect(doc(f), key).toBe(`  k: ${f.min}-${f.max}`)
      if (f.kind === 'text') expect(doc(f), key).toBe(`  k: text, max ${f.max}`)
      if (f.kind === 'bool') expect(doc(f), key).toBe('  k: true|false')
    }
  })

  it('gives the shape of a structured value', () => {
    const shape: Array<[FormatField['kind'], string[]]> = [
      ['color', ['#RRGGBB']], ['localized', ['{locale: text}']], ['parts', ['key', 'group', 'hidden']],
      ['roles', ['role', ...PART_ROLE_KEYS, 'hidden']], ['groups', ['id', 'sep?', '-2 to 2']],
      ['textStyle', ['size_pt', '6-72', '"body"']], ['image', ['data:image/', 'base64']], ['email', ['email address']],
    ]
    for (const [kind, words] of shape) for (const w of words) expect(doc({ kind }), kind).toContain(w)
    for (const role of PART_ROLE_KEYS) expect(doc({ kind: 'roles' }), role).toMatch(new RegExp(`\\b${role}\\b`))
    expect(doc({ kind: 'line' })).toBe('  k: text')
    expect(new Set(shape.map(([kind]) => doc({ kind }))).size).toBe(shape.length)
  })
})

describe('reading a header back', () => {
  it('names a picture instead of returning it, and gives the rest as stored', () => {
    const header = { separator: ' | ', email_override: 'a@b.no', photo_override: IMAGE, logo_override: IMAGE }
    expect(readableHeader(header)).toEqual({ separator: ' | ', email_override: 'a@b.no', photo_override: '(image)', logo_override: '(image)' })
    expect(header.photo_override).toBe(IMAGE)
  })

  it('claims no picture where there is none, and answers null without a header', () => {
    expect(readableHeader({ photo_override: null, logo_override: '' })).toEqual({ photo_override: null, logo_override: '' })
    expect(readableHeader({})).toEqual({})
    for (const none of [null, undefined, 'x']) expect(readableHeader(none)).toBeNull()
  })
})
