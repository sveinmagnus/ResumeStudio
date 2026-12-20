/**
 * How a resume reads to an agent, and how an agent's text becomes stored text.
 *
 * The write half is a security boundary: an agent sends PLAIN text, and the
 * only markup that reaches storage is the `<p>`/`<ul>` built here around
 * escaped text. The read half decides what an agent believes is in a slot — and
 * so whether its next write is an addition or a replacement. mcpOps and
 * mcpPlainFields reach this module through ops.ts; this asserts it directly.
 */
import { describe, it, expect } from 'vitest'
import {
  rev, richToText, storedText, slotText, itemLabel, itemView, itemMatches, MAX_TEXT, MAX_LINE,
} from '../../../server/mcp/digest'

type Rec = Record<string, unknown>

const rich = { key: 'long_description', label: 'Long', prose: true, rich: true }
const plain = { key: 'short_description', label: 'Short', prose: true }
const C0 = String.fromCharCode(0)
const DEL = String.fromCharCode(0x7f)

function value(field: typeof rich | typeof plain, input: unknown): string {
  const r = storedText(field, input)
  if ('error' in r) throw new Error(r.error)
  return r.value
}
function error(field: typeof rich | typeof plain, input: unknown): string {
  const r = storedText(field, input)
  if (!('error' in r)) throw new Error(`accepted as ${r.value}`)
  return r.error
}

describe('rev', () => {
  it('is a short, stable hash: equal values equal, different values not', () => {
    expect(rev('a')).toMatch(/^[0-9a-f]{12}$/)
    expect(rev({ a: 1 })).toBe(rev({ a: 1 }))
    expect(rev('a')).not.toBe(rev('b'))
    expect(rev('')).not.toBe(rev(null))
  })

  it('treats absent and null as the same value', () => {
    expect(rev(undefined)).toBe(rev(null))
  })
})

describe('richToText', () => {
  it('turns blocks into lines and list items into bullets', () => {
    expect(richToText('<p>One</p><p>Two</p>')).toBe('One\nTwo')
    expect(richToText('<ul><li class="x">a</li><li>b</li></ul>')).toBe('- a\n- b')
  })

  it.each(['<br>', '<br/>', '<br />', '<BR>', '<br   />'])('reads %s as a line break', (br) => {
    expect(richToText(`<p>a${br}b</p>`)).toBe('a\nb')
  })

  it('does not take a tag that merely starts with br for a break', () => {
    expect(richToText('<p>a<brx>b</p>')).toBe('ab')
  })

  it('decodes the common entities once, and leaves the rest', () => {
    expect(richToText('<p>&lt;b&gt; &amp; &quot;q&quot; &#39;s&#x27; a&nbsp;b &amp;lt; &copy;</p>')).toBe('<b> & "q" \'s\' a b &lt; &copy;')
  })
})

describe('storedText — a single-line field', () => {
  it('stores one cleaned line, markup and all, as text', () => {
    expect(value(plain, `  A ${C0}&  <b>B</b>${DEL} `)).toBe('A & <b>B</b>')
  })

  it('refuses a second paragraph, bullets, and nothing', () => {
    expect(error(plain, 'a\nb')).toBe('short_description is a single line; send one paragraph')
    expect(error(plain, 'a\r\nb')).toBe('short_description is a single line; send one paragraph')
    expect(error(plain, { bullets: ['a'] })).toBe('short_description is a single line; bullets are not allowed')
    expect(error(plain, '   ')).toBe('text is empty')
    expect(error(plain, { paragraphs: [] })).toBe('text is empty')
  })

  it('accepts one paragraph given explicitly, blank lines dropped', () => {
    expect(value(plain, { paragraphs: ['', ' x '] })).toBe('x')
    expect(value(plain, 'x\n\n')).toBe('x')
  })

  it('caps the line', () => {
    expect(value(plain, 'x'.repeat(MAX_LINE))).toBe('x'.repeat(MAX_LINE))
    expect(error(plain, 'x'.repeat(MAX_LINE + 1))).toBe(`short_description is limited to ${MAX_LINE} characters`)
  })
})

describe('storedText — a rich field', () => {
  it('builds escaped paragraphs from lines, whichever newline they use', () => {
    expect(value(rich, 'a < b\r\nc & "d"\rE')).toBe('<p>a &lt; b</p><p>c &amp; &quot;d&quot;</p><p>E</p>')
  })

  it('never lets markup through', () => {
    expect(value(rich, '<script>alert(1)</script>')).toBe('<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>')
    expect(value(rich, { bullets: ['<img src=x onerror=1>'] })).toBe('<ul><li>&lt;img src=x onerror=1&gt;</li></ul>')
  })

  it('takes explicit paragraphs or bullets, dropping blank entries', () => {
    expect(value(rich, { paragraphs: ['a', '  ', 'b'] })).toBe('<p>a</p><p>b</p>')
    expect(value(rich, { bullets: ['a', '', 'b'] })).toBe('<ul><li>a</li><li>b</li></ul>')
    // Paragraphs win when an object carries both.
    expect(value(rich, { paragraphs: ['p'], bullets: ['b'] })).toBe('<p>p</p>')
  })

  it('refuses an empty result', () => {
    expect(error(rich, '')).toBe('text is empty')
    expect(error(rich, { bullets: ['', ' '] })).toBe('text is empty')
    expect(error(rich, { paragraphs: [] })).toBe('text is empty')
  })

  it('refuses a list that is not one, has a non-string entry, or is over 60', () => {
    const shape = 'text must be a string, {paragraphs: string[]} or {bullets: string[]}'
    expect(error(rich, { paragraphs: 'a' })).toBe(shape)
    expect(error(rich, { bullets: ['a', 1] })).toBe(shape)
    expect(value(rich, { bullets: Array.from({ length: 60 }, () => 'x') })).toMatch(/^<ul>/)
    expect(error(rich, { bullets: Array.from({ length: 61 }, () => 'x') })).toBe(shape)
  })

  it.each([42, null, undefined, ['a'], {}, { text: 'a' }])('refuses %j', (input) => {
    expect(error(rich, input)).toBe('text must be a string, {paragraphs: string[]} or {bullets: string[]}')
  })

  it('caps the stored HTML, markup included', () => {
    const fits = 'x'.repeat(MAX_TEXT - '<p></p>'.length)
    expect(value(rich, fits)).toHaveLength(MAX_TEXT)
    expect(error(rich, `${fits}x`)).toBe(`long_description is limited to ${MAX_TEXT} characters`)
  })
})

describe('slotText', () => {
  it('flattens a rich slot, passes a plain one, and reads anything else as empty', () => {
    expect(slotText(rich, '<p>a</p><p>b</p>')).toBe('a\nb')
    expect(slotText(plain, '<b>a</b>')).toBe('<b>a</b>')
    expect(slotText(rich, undefined)).toBe('')
    expect(slotText(plain, 5)).toBe('')
  })
})

describe('itemLabel', () => {
  it('is the first identity value, in the asked locale first', () => {
    expect(itemLabel('projects', { id: 'p', customer: { en: 'Acme', no: 'Acme AS' } }, 'no')).toBe('Acme AS')
    expect(itemLabel('projects', { id: 'p', customer: { en: '', no: 'Acme AS' } }, 'en')).toBe('Acme AS')
  })

  it('skips an empty identity field for prose, and falls back to the id only with no text at all', () => {
    expect(itemLabel('projects', { id: 'p', customer: {}, long_description: { en: '<p>Prose</p>' } }, 'en')).toBe('Prose')
    expect(itemLabel('projects', { id: 'p', customer: {}, long_description: {} }, 'en')).toBe('p')
    expect(itemLabel('projects', { customer: 'not localized' }, 'en')).toBe('')
  })
})

describe('itemView', () => {
  const project: Rec = {
    id: 'p1', customer: { en: 'Acme', no: '' }, long_description: { en: '<p>Built &amp; ran</p>' },
    highlights: [{ en: 'One', no: 'En' }, 'junk'],
    starred: false, start: { year: 2020, month: 1 },
    external_url: 'https://acme.example/', team_size: null,
    skills: [{ name: { en: 'Go' } }, { name: { no: 'Rust' } }, { name: {} }, null],
    roles: 'not a list',
  }

  it('shows raw slots per locale, never a fallback, with each slot\'s rev', () => {
    const v = itemView('projects', project, ['en', 'no'], { primary: 'en' })
    const fields = v.fields as Rec
    expect(fields.customer).toEqual({ en: { text: 'Acme', rev: rev('Acme') }, no: { text: '', rev: rev('') } })
    expect((fields.long_description as Rec).en).toEqual({ text: 'Built & ran', rev: rev('<p>Built &amp; ran</p>') })
    expect(fields.highlights).toEqual([
      { en: { text: 'One', rev: rev('One') }, no: { text: 'En', rev: rev('En') } },
      { en: { text: '', rev: rev('') }, no: { text: '', rev: rev('') } },
    ])
  })

  it('carries the identity, the item rev, the star, the dates and the links', () => {
    const v = itemView('projects', project, ['en'], { primary: 'en' })
    expect(v).toMatchObject({ id: 'p1', label: 'Acme', rev: rev(project), starred: false, start: { year: 2020, month: 1 }, end: null })
    expect('disabled' in v).toBe(false)
    expect(v.skills).toEqual(['Go', 'Rust'])
    expect(v.roles).toEqual([])
    expect(v.industries).toEqual([])
    expect(itemView('projects', { ...project, disabled: true }, ['en']).disabled).toBe(true)
    expect('starred' in itemView('projects', { id: 'x', starred: 'yes' }, ['en'])).toBe(false)
  })

  it('lists every plain field, an unset one as null, with the rev to echo', () => {
    const values = itemView('projects', project, ['en']).values as Rec
    expect(values.external_url).toEqual({ value: 'https://acme.example/', rev: rev('https://acme.example/') })
    expect(values.team_size).toEqual({ value: null, rev: rev(null) })
    expect(values.percent_allocated).toEqual({ value: null, rev: rev(null) })
  })

  it('leaves internal notes out when the read has stripped them, and shows them as null when merely unset', () => {
    const stripped = itemView('projects', { id: 'p' }, ['en']).values as Rec
    expect('internal_notes' in stripped).toBe(false)
    const unset = itemView('projects', { id: 'p', internal_notes: null }, ['en']).values as Rec
    expect(unset.internal_notes).toEqual({ value: null, rev: rev(null) })
  })

  it('narrows text and plain fields to the ones asked for', () => {
    const v = itemView('projects', project, ['en'], { primary: 'en', fields: ['customer', 'team_size'] })
    expect(Object.keys(v.fields as Rec)).toEqual(['customer'])
    expect(Object.keys(v.values as Rec)).toEqual(['team_size'])
    const none = itemView('projects', project, ['en'], { primary: 'en', fields: ['customer'] })
    expect('values' in none).toBe(false)
  })

  it('has no link lists outside projects, and no values for a section without plain fields', () => {
    const v = itemView('honor_awards', { id: 'h', name: { en: 'Prize' } }, ['en'])
    expect('skills' in v).toBe(false)
    expect(Object.keys(v.values as Rec)).toEqual(['disabled'])
    expect(v.date).toBeNull()
    expect('values' in itemView('skill_categories', { id: 'c', name: { en: 'Cloud' } }, ['en'])).toBe(false)
  })
})

describe('itemMatches', () => {
  const project: Rec = {
    id: 'p1', customer: { en: 'Acme' }, long_description: { en: '<p>Built the &amp;Platform</p>' },
    highlights: [{ no: 'Raskere leveranser' }], internal_notes: 'Secret CLIENT note',
    skills: [{ name: { en: 'Kubernetes' } }], roles: [{ name: { no: 'Arkitekt' } }], industries: 'x',
  }

  it('names every field the query appears in, case-insensitively', () => {
    expect(itemMatches('projects', project, 'ACME')).toEqual(['customer'])
    expect(itemMatches('projects', project, '&platform')).toEqual(['long_description'])
    expect(itemMatches('projects', project, 'leveranser')).toEqual(['highlights'])
    expect(itemMatches('projects', project, 'client')).toEqual(['internal_notes'])
    expect(itemMatches('projects', project, 'kubernetes')).toEqual(['skills'])
    expect(itemMatches('projects', project, 'arkitekt')).toEqual(['roles'])
    expect(itemMatches('projects', project, 'nothing like it')).toEqual([])
  })

  it('searches the rendered text of a rich field, not its markup', () => {
    expect(itemMatches('projects', project, '<p>')).toEqual([])
  })

  it('searches a list of names, and not a scalar that is not text', () => {
    const pub: Rec = { id: 'x', co_authors: ['Ada Lovelace', 5], url: 'https://ada.example/' }
    expect(itemMatches('publications', pub, 'lovelace')).toEqual(['co_authors'])
    expect(itemMatches('publications', pub, 'ada.example')).toEqual(['url'])
    expect(itemMatches('projects', { id: 'y', team_size: 12 }, '12')).toEqual([])
  })

  it('looks at link names only on projects', () => {
    expect(itemMatches('courses', { id: 'c', skills: [{ name: { en: 'Go' } }] }, 'go')).toEqual([])
  })
})
