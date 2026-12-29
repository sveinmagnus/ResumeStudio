/**
 * The plain-field validator, kind by kind. Every value an agent proposes for a
 * URL, a category, a number, a country, an id list or a contact passes through
 * `parseScalar`, and what it accepts lands in an export once a person clicks
 * Accept — often without reading the raw value. So each refusal is pinned on
 * its own, beside the value it lets through.
 *
 * mcpPlainFields.test.ts drives the op layer end to end; this is the table
 * underneath it, which the mutation run found almost entirely unasserted
 * (the 'line' kind was not reached at all).
 */
import { describe, it, expect } from 'vitest'
import {
  parseScalar, safeUrl, scalarFieldOf, scalarFieldsOf, SCALAR_FIELDS, MAX_LINE,
  type ScalarField, type ScalarCtx,
} from '../../../server/mcp/scalars'

type Rec = Record<string, unknown>

function ctx(over: Partial<ScalarCtx> = {}): ScalarCtx {
  return {
    data: {
      work_experiences: [{ id: 'w1' }, { id: 'w2' }],
      roles: [{ id: 'r1' }, { id: 'r2' }, null, { id: '' }],
      skills: 'not a list',
    },
    localize: (key, input) => (typeof input === 'string' ? { value: { en: input } } : { error: `${key}: text` }),
    ...over,
  }
}

const field = (kind: ScalarField['kind'], extra: Partial<ScalarField> = {}): ScalarField => ({ key: 'f', label: 'F', kind, ...extra })
const value = (f: ScalarField, input: unknown, c: ScalarCtx = ctx()) => {
  const r = parseScalar(f, input, c)
  if ('error' in r) throw new Error(r.error)
  return r.value
}
const error = (f: ScalarField, input: unknown, c: ScalarCtx = ctx()) => {
  const r = parseScalar(f, input, c)
  if (!('error' in r)) throw new Error(`accepted ${JSON.stringify(input)} as ${JSON.stringify(r.value)}`)
  return r.error
}

describe('the field table', () => {
  it('looks fields up by section and key, and nothing else', () => {
    expect(scalarFieldOf('projects', 'external_url')?.kind).toBe('url')
    expect(scalarFieldOf('projects', 'nope')).toBeNull()
    expect(scalarFieldOf('projects', 7)).toBeNull()
    expect(scalarFieldOf('projects', undefined)).toBeNull()
    expect(scalarFieldsOf('constructor')).toEqual([])
    expect(scalarFieldsOf('toString')).toEqual([])
    expect(scalarFieldsOf('views')).toEqual([])
    expect(scalarFieldOf('references', 'email')?.kind).toBe('email')
  })

  it('stores an empty list (or object, or default) where the type is not nullable', () => {
    const empty = (section: string, key: string) => scalarFieldOf(section, key)!.empty
    expect(empty('projects', 'contacts')).toEqual([])
    expect(empty('work_experiences', 'role_ids')).toEqual([])
    expect(empty('positions', 'role_ids')).toEqual([])
    expect(empty('courses', 'skill_ids')).toEqual([])
    expect(empty('certifications', 'skill_ids')).toEqual([])
    expect(empty('publications', 'co_authors')).toEqual([])
    expect(empty('publications', 'publication_type')).toBe('article')
    expect(empty('key_qualifications', 'competency_ids')).toEqual([])
    expect(empty('spoken_languages', 'cefr')).toEqual({})
    expect(empty('recommendations', 'recommender_name')).toBe('')
    for (const [section, key] of [['resume', 'full_name'], ['resume', 'email'], ['references', 'name'], ['cover_letters', 'name'], ['cover_letters', 'posting']]) {
      expect(empty(section, key), `${section}.${key}`).toBe('')
    }
    for (const fields of Object.values(SCALAR_FIELDS)) {
      for (const f of fields) {
        if (f.kind === 'ids' || f.kind === 'strings' || f.kind === 'contacts') expect(f.empty, f.key).toEqual([])
      }
    }
  })
})

describe('what a person and an agent are offered', () => {
  it('names every field, no two of a section alike: the inbox heads the change with it', () => {
    for (const [section, fields] of Object.entries(SCALAR_FIELDS)) {
      for (const f of fields) expect(f.label, `${section}.${f.key}`).toMatch(/\w/)
      expect(new Set(fields.map((f) => f.label)).size, section).toBe(fields.length)
    }
  })

  it('can leave any kind of item out of the exports, as the editor can', () => {
    // A reference has its own switch, and the rest of these are never items in an export.
    const without = ['resume', 'references', 'cover_letters', 'skill_categories']
    for (const section of Object.keys(SCALAR_FIELDS)) {
      expect(scalarFieldOf(section, 'disabled')?.kind, section).toBe(without.includes(section) ? undefined : 'bool')
    }
    expect(scalarFieldOf('references', 'include_in_exports')?.kind).toBe('bool')
  })
})

describe('safeUrl', () => {
  it.each([
    ['https://example.com/a?b=1', 'https://example.com/a?b=1'],
    ['  http://example.com  ', 'http://example.com/'],
    ['HTTPS://EXAMPLE.COM', 'https://example.com/'],
  ])('accepts %j as %j', (input, out) => { expect(safeUrl(input)).toBe(out) })

  it.each([null, ''])('reads %j as no URL', (input) => { expect(safeUrl(input)).toBeNull() })

  it.each([
    'javascript:alert(1)', 'data:text/html,x', 'ftp://example.com', 'file:///etc/passwd', 'mailto:a@b.c',
    'example.com', 'not a url', 42, {}, [],
  ])('refuses %j', (input) => { expect(safeUrl(input)).toBeUndefined() })

  it('refuses anything over 2000 characters', () => {
    const base = 'https://example.com/'
    expect(safeUrl(base + 'a'.repeat(2000 - base.length))).toBe(base + 'a'.repeat(2000 - base.length))
    expect(safeUrl(base + 'a'.repeat(2001 - base.length))).toBeUndefined()
  })
})

describe('line', () => {
  const f = field('line')
  it('collapses whitespace onto one line', () => { expect(value(f, '  a \n\t b  ')).toBe('a b') })
  it('reads null, empty and blank as empty', () => {
    expect(value(f, null)).toBeNull()
    expect(value(f, '')).toBeNull()
    expect(value(f, '   ')).toBeNull()
    expect(value(field('line', { empty: '' }), null)).toBe('')
  })
  it('caps the length after collapsing', () => {
    expect(value(f, 'x'.repeat(MAX_LINE))).toBe('x'.repeat(MAX_LINE))
    expect(value(f, `${'x'.repeat(MAX_LINE)}   `)).toBe('x'.repeat(MAX_LINE))
    expect(error(f, 'x'.repeat(MAX_LINE + 1))).toBe(`f: at most ${MAX_LINE} characters`)
  })
  it('refuses a non-string', () => {
    expect(error(f, 5)).toBe('f: text or null')
    expect(error(f, ['a'])).toBe('f: text or null')
  })
})

describe('control characters', () => {
  // A NUL in a header value is written into the Word file as it stands; the
  // prose reader already drops these, the plain fields did not.
  const ctl = (code: number) => String.fromCharCode(code)

  it('drops them from a one-line value, keeping the text around them', () => {
    expect(value(field('line'), `+47 ${ctl(0)}123${ctl(7)} 45${ctl(127)}`)).toBe('+47 123 45')
    expect(value(field('line'), `a${ctl(9)}b${ctl(10)}c`)).toBe('a b c')
    expect(value(field('line', { empty: '' }), ctl(0))).toBe('')
  })

  it('drops them from notes, keeping line breaks and tabs', () => {
    expect(value(field('notes'), `one${ctl(0)}${ctl(10)}two${ctl(9)}three${ctl(27)}`)).toBe(`one${ctl(10)}two${ctl(9)}three`)
  })
})

describe('notes', () => {
  const f = field('notes')
  it('keeps line breaks, normalising CR and CRLF', () => {
    expect(value(f, '  a\r\nb\rc\n  d  ')).toBe('a\nb\nc\n  d')
  })
  it('reads null, empty and blank as empty, and refuses a non-string', () => {
    expect(value(f, null)).toBeNull()
    expect(value(f, '')).toBeNull()
    expect(value(f, ' \n ')).toBeNull()
    expect(error(f, 1)).toBe('f: text or null')
  })
  it('caps at 4000 characters', () => {
    expect(value(f, 'x'.repeat(4000))).toBe('x'.repeat(4000))
    expect(error(f, 'x'.repeat(4001))).toBe('f: at most 4000 characters')
  })
})

describe('url', () => {
  const f = field('url')
  it('stores a normalised http(s) URL, and null for none', () => {
    expect(value(f, 'https://example.com')).toBe('https://example.com/')
    expect(value(f, null)).toBeNull()
    expect(value(f, '')).toBeNull()
  })
  it('refuses any other scheme', () => {
    expect(error(f, 'javascript:alert(1)')).toBe('f: an http(s) URL or null')
  })
})

describe('enum', () => {
  const f = field('enum', { values: ['a', 'b'] })
  it('accepts a listed value exactly', () => {
    expect(value(f, 'a')).toBe('a')
    expect(value(f, null)).toBeNull()
    expect(value(f, '')).toBeNull()
    expect(value(field('enum', { values: ['a'], empty: 'a' }), null)).toBe('a')
  })
  it.each(['A', ' a', 'c', 1, true])('refuses %j', (input) => {
    expect(error(f, input)).toBe('f: one of a, b or null')
  })
  it('refuses everything when the field lists no values', () => {
    expect(error(field('enum'), 'a')).toMatch(/^f: one of/)
  })
})

describe('bool', () => {
  const f = field('bool')
  it('takes a real boolean only', () => {
    expect(value(f, true)).toBe(true)
    expect(value(f, false)).toBe(false)
    for (const bad of [null, 'true', 1, 0]) expect(error(f, bad)).toBe('f: true or false')
  })
})

describe('int', () => {
  const f = field('int', { min: 1, max: 100 })
  it('takes a whole number inside the inclusive range, or null', () => {
    expect(value(f, 1)).toBe(1)
    expect(value(f, 100)).toBe(100)
    expect(value(f, null)).toBeNull()
  })
  it.each([0, 101, 1.5, '5', NaN, Infinity, undefined])('refuses %j', (input) => {
    expect(error(f, input)).toBe('f: a whole number 1-100 or null')
  })
  it('defaults the minimum to zero', () => {
    const g = field('int', { max: 5 })
    expect(value(g, 0)).toBe(0)
    expect(error(g, -1)).toBe('f: a whole number 0-5 or null')
  })
  it('has no ceiling but the safe-integer one when none is given', () => {
    expect(value(field('int'), Number.MAX_SAFE_INTEGER)).toBe(Number.MAX_SAFE_INTEGER)
  })
})

describe('country', () => {
  const f = field('country')
  it('upper-cases a two-letter code, and accepts MULTI', () => {
    expect(value(f, ' no ')).toBe('NO')
    expect(value(f, 'multi')).toBe('MULTI')
    expect(value(f, null)).toBeNull()
    expect(value(f, '')).toBeNull()
  })
  it.each(['N', 'NOR', 'N0', 'Norway', 'ØS', 5, {}])('refuses %j', (input) => {
    expect(error(f, input)).toMatch(/^f: an ISO 3166 two-letter code/)
  })
})

describe('ref', () => {
  const f = field('ref', { target: 'work_experiences' })
  it('takes the id of an existing item, or null', () => {
    expect(value(f, 'w2')).toBe('w2')
    expect(value(f, null)).toBeNull()
    expect(value(f, '')).toBeNull()
  })
  it('refuses an unknown id and a non-string', () => {
    expect(error(f, 'w9')).toBe('f: the id of an existing work_experiences item, or null')
    expect(error(f, 1)).toBe('f: the id of an existing work_experiences item, or null')
  })
  it('refuses everything when the target section is not a list', () => {
    expect(error(field('ref', { target: 'skills' }), 's1')).toMatch(/existing skills item/)
  })
})

describe('ids', () => {
  const f = field('ids', { target: 'roles', empty: [] })
  it('takes known ids once each, in order', () => {
    expect(value(f, ['r2', 'r1', 'r2'])).toEqual(['r2', 'r1'])
    expect(value(f, [])).toEqual([])
    expect(value(f, null)).toEqual([])
  })
  it('refuses an unknown id, an empty one, or a non-string', () => {
    expect(error(f, ['r1', 'r9'])).toBe('f: "r9" is not an existing roles id')
    expect(error(f, [''])).toBe('f: "" is not an existing roles id')
    expect(error(f, [1])).toBe('f: 1 is not an existing roles id')
  })
  it('refuses a non-list and a list over 200', () => {
    expect(error(f, 'r1')).toBe('f: a list (max 200) of roles ids')
    const big = { roles: Array.from({ length: 201 }, (_, i) => ({ id: `r${i}` })) }
    const ids = big.roles.map((r) => r.id)
    expect(value(f, ids.slice(0, 200), ctx({ data: big }))).toHaveLength(200)
    expect(error(f, ids, ctx({ data: big }))).toBe('f: a list (max 200) of roles ids')
  })
})

describe('strings', () => {
  const f = field('strings', { empty: [] })
  it('collapses each entry onto one line, drops blanks and repeats', () => {
    expect(value(f, [' Ada  Lovelace ', '', '  ', 'Ada Lovelace', 'Grace'])).toEqual(['Ada Lovelace', 'Grace'])
    expect(value(f, null)).toEqual([])
  })
  it('refuses a non-list, a non-string entry, a long entry, and a list over 50', () => {
    expect(error(f, 'Ada')).toBe('f: a list (max 50) of names')
    expect(error(f, ['Ada', 3])).toBe('f: every entry must be text')
    expect(value(f, ['x'.repeat(MAX_LINE)])).toEqual(['x'.repeat(MAX_LINE)])
    expect(error(f, ['x'.repeat(MAX_LINE + 1)])).toBe(`f: each entry at most ${MAX_LINE} characters`)
    expect(value(f, Array.from({ length: 50 }, (_, i) => `n${i}`))).toHaveLength(50)
    expect(error(f, Array.from({ length: 51 }, (_, i) => `n${i}`))).toBe('f: a list (max 50) of names')
  })
})

describe('cefr', () => {
  const f = field('cefr', { empty: {} })
  it('takes a level per known category, skipping nulls', () => {
    expect(value(f, { listening: 'C2', writing: null, reading: 'A1' })).toEqual({ listening: 'C2', reading: 'A1' })
    expect(value(f, {})).toEqual({})
    expect(value(f, null)).toEqual({})
  })
  it('refuses a non-object, an unknown category, and an unknown level', () => {
    for (const bad of ['C2', ['C2'], 5]) expect(error(f, bad)).toMatch(/^f: \{listening, reading/)
    expect(error(f, { speaking: 'B1' })).toMatch(/^f: unknown category "speaking"/)
    expect(error(f, { listening: 'c2' })).toBe('f.listening: one of A1, A2, B1, B2, C1, C2')
    expect(error(f, { listening: 2 })).toBe('f.listening: one of A1, A2, B1, B2, C1, C2')
  })
})

describe('contacts', () => {
  const f = field('contacts', { empty: [] })
  const one = (over: Rec = {}) => ({ name: 'Kari', ...over })

  it('builds each contact, with a fresh id', () => {
    const [c] = value(f, [one({ role: 'CTO', phone: ' +47  123 ', email: ' kari@example.com ', primary: true })]) as Rec[]
    expect(c).toEqual({ id: expect.any(String), name: 'Kari', role: { en: 'CTO' }, phone: '+47 123', email: 'kari@example.com', primary: true })
    const [d] = value(f, [one()]) as Rec[]
    expect(d).toEqual({ id: expect.any(String), name: 'Kari', role: {}, phone: null, email: null, primary: false })
    expect(value(f, null)).toEqual([])
    expect(value(f, [])).toEqual([])
  })

  it('keeps the id of the contact already at that position, so an edit is not a new person', () => {
    const current = { contacts: [{ id: 'keep-0' }, { id: 7 }] }
    const out = value(f, [one(), one({ name: 'Ola' }), one({ name: 'Per' })], ctx({ current })) as Rec[]
    expect(out[0].id).toBe('keep-0')
    expect(out[1].id).not.toBe(7)
    expect(typeof out[1].id).toBe('string')
    expect(out[2].id).not.toBe('keep-0')
    expect(typeof (value(f, [one()], ctx({ current: 'x' })) as Rec[])[0].id).toBe('string')
    expect(typeof (value(f, [one()], ctx({ current: { contacts: 'x' } })) as Rec[])[0].id).toBe('string')
  })

  it('reads blank optional parts as absent', () => {
    for (const blank of ['', null]) {
      expect(value(f, [one({ role: blank, phone: blank, email: blank })]))
        .toEqual([{ id: expect.any(String), name: 'Kari', role: {}, phone: null, email: null, primary: false }])
    }
  })

  it.each([
    ['a non-list', 'Kari', 'f: a list (max 20) of {name, role?, phone?, email?, primary?}'],
    ['a list over 20', Array.from({ length: 21 }, () => ({ name: 'x' })), 'f: a list (max 20) of {name, role?, phone?, email?, primary?}'],
    ['a non-object entry', ['Kari'], 'f[0]: an object {name, role?, phone?, email?, primary?}'],
    ['an array entry', [[]], 'f[0]: an object {name, role?, phone?, email?, primary?}'],
    ['no name', [{}], 'f[0].name: 1-200 characters'],
    ['a blank name', [{ name: '   ' }], 'f[0].name: 1-200 characters'],
    ['a name over 200', [{ name: 'x'.repeat(201) }], 'f[0].name: 1-200 characters'],
    ['a phone over 60', [{ name: 'K', phone: '1'.repeat(61) }], 'f[0].phone: text (max 60) or null'],
    ['a numeric phone', [{ name: 'K', phone: 123 }], 'f[0].phone: text (max 60) or null'],
    ['a phone as a list', [{ name: 'K', phone: [] }], 'f[0].phone: text (max 60) or null'],
    ['an email as a list', [{ name: 'K', email: ['kari@example.com'] }], 'f[0].email: an email address or null'],
    ['a malformed email', [{ name: 'K', email: 'kari@' }], 'f[0].email: an email address or null'],
    ['an email with a space', [{ name: 'K', email: 'ka ri@example.com' }], 'f[0].email: an email address or null'],
    ['an email over 254', [{ name: 'K', email: `${'a'.repeat(250)}@x.no` }], 'f[0].email: an email address or null'],
    ['a non-boolean primary', [{ name: 'K', primary: 'yes' }], 'f[0].primary: true or false'],
    ['two primaries', [{ name: 'K', primary: true }, { name: 'O', primary: true }], 'f: at most one contact may be primary'],
  ])('refuses %s', (_label, input, message) => {
    expect(error(f, input)).toBe(message)
  })

  it('takes the limits themselves', () => {
    expect(value(f, Array.from({ length: 20 }, () => ({ name: 'x' })))).toHaveLength(20)
    expect(value(f, [{ name: 'x'.repeat(200), phone: '1'.repeat(60) }])).toHaveLength(1)
  })

  it('passes a role through the localized reader, and its refusal back out', () => {
    expect(error(f, [one({ role: 5 })])).toBe('f[0].role: text')
  })

  it('names the entry it refuses', () => {
    expect(error(f, [one(), { name: '' }])).toBe('f[1].name: 1-200 characters')
  })
})

describe('email', () => {
  const f = field('email')
  it('takes one address, trimmed, or null', () => {
    expect(value(f, ' kari@example.com ')).toBe('kari@example.com')
    expect(value(f, null)).toBeNull()
    expect(value(field('email', { empty: '' }), '')).toBe('')
  })
  it.each(['kari', 'kari@', '@example.com', 'kari@example', 'ka ri@example.com', 'x kari@example.com', 'kari@example.com x', 'a@b.no c@d.no', 5, {}])('refuses %j', (input) => {
    expect(error(f, input)).toBe('f: an email address or null')
  })
  it('caps the address at 254 characters, for a contact too', () => {
    const domain = '@example.com'
    const longest = 'a'.repeat(254 - domain.length) + domain
    expect(value(f, longest)).toBe(longest)
    expect(error(f, `a${longest}`)).toBe('f: an email address or null')
    const contacts = field('contacts')
    expect(value(contacts, [{ name: 'Kari', email: longest }])).toMatchObject([{ email: longest }])
    expect(error(contacts, [{ name: 'Kari', email: 'kari@example.com x' }])).toBe('f[0].email: an email address or null')
  })
})

describe('number', () => {
  const f = field('number', { min: -60, max: 60, empty: 0 })
  it('takes the inclusive range with decimals, rounded to two, and an empty value as the field stores it', () => {
    expect(value(f, -60)).toBe(-60)
    expect(value(f, 60)).toBe(60)
    expect(value(f, 1.236)).toBe(1.24)
    expect(value(f, null)).toBe(0)
  })
  it.each([-60.1, 60.1, NaN, Infinity, '5', undefined, [5]])('refuses %j', (input) => {
    expect(error(f, input)).toBe('f: a number -60 to 60 (decimals allowed) or null')
  })
  it('starts at zero where the field names no minimum, and has no ceiling where it names none', () => {
    const g = field('number', { max: 5 })
    expect(value(g, 0)).toBe(0)
    expect(error(g, -0.5)).toBe('f: a number 0 to 5 (decimals allowed) or null')
    expect(value(field('number'), 1e9)).toBe(1e9)
  })
})

describe('date', () => {
  const f = field('date')
  it('takes a day of the calendar, trimmed, or null', () => {
    expect(value(f, ' 1980-02-29 ')).toBe('1980-02-29')
    expect(value(f, null)).toBeNull()
    expect(value(f, '')).toBeNull()
  })
  // The engine reads 31 February as 2 March, so a day that does not exist passed for a date of birth.
  it.each([
    '1980-02-31', '1981-02-29', '1980-04-31', '1980-13-01', '1980-00-10', '1980-1-1', '80-01-01', 'x1980-01-01',
    '1980-01-01T10:00', '1 May 1980', 19800101, {},
    // Each of these reads back as written, so only the shape tells them from a day.
    '1980', '1980-05', '1980-01-01T00:00:00.000Z', '+012026-01-01',
  ])('refuses %j', (input) => {
    expect(error(f, input)).toBe('f: a date "YYYY-MM-DD" or null')
  })
})

describe('image', () => {
  const f = field('image')
  const url = (type: string, data = 'AAAA') => `data:image/${type};base64,${data}`
  it('takes a base64 PNG, JPEG, WebP or GIF, or null', () => {
    for (const type of ['png', 'jpeg', 'webp', 'gif']) expect(value(f, url(type))).toBe(url(type))
    expect(value(f, url('png', 'AA+/Ag=='))).toBe(url('png', 'AA+/Ag=='))
    expect(value(f, null)).toBeNull()
    expect(value(f, '')).toBeNull()
  })
  it.each([
    [url('svg+xml')], ['https://example.com/a.png'], [` ${url('png')}`], [`${url('png')}" onerror="x`], [url('png', '')],
    ['data:image/png,AAAA'], [5], [[url('png')]],
  ])('refuses %j', (input) => {
    expect(error(f, input)).toMatch(/^f: a base64 data URL of a PNG, JPEG, WebP or GIF image \(at most 1\.5 MB as text\)/)
  })
  it('caps the picture under what one call may carry', () => {
    const longest = url('png', 'A'.repeat(1_500_000 - url('png', '').length))
    expect(value(f, longest) === longest).toBe(true)
    expect(error(f, `${longest}A`)).toMatch(/at most 1\.5 MB/)
  })
})

describe('links', () => {
  it('are refused here: only the op layer turns names into registry entries', () => {
    expect(error(field('links', { target: 'skills' }), ['Go'])).toBe('f: a list of skills names or ids')
  })
  it('are stored as an empty list on a project, never null', () => {
    for (const key of ['skills', 'roles', 'industries']) expect(scalarFieldOf('projects', key)!.empty, key).toEqual([])
  })
})
