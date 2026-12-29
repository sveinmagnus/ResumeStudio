/**
 * What describe_ops tells an agent. An agent writes a plain field from this
 * text alone, so each kind of value has to say what is accepted, and it has to
 * be what the validator (server/mcp/scalars.ts) accepts.
 * tests/server/mcp.test.ts pins the short list and the description lengths.
 */
import { describe, it, expect } from 'vitest'
import { describeOps, OP_DOCS, OPS_SUMMARY, plainFieldsDoc } from '../../../server/mcp/opDocs'
import { AGENT_SECTIONS } from '../../../server/mcp/fields'
import { SCALAR_FIELDS, scalarFieldOf, scalarFieldsOf } from '../../../server/mcp/scalars'
import { FONT_IDS, HEADER_ROWS, PART_KEYS } from '../../../server/mcp/viewFormat'

/** What the reference says about one field: the text in its brackets. */
function doc(section: string, key: string): string {
  const line = plainFieldsDoc(section)
  const start = line.indexOf(` ${key} (`)
  expect(start, `${section}.${key}`).toBeGreaterThan(-1)
  const rest = line.slice(start + key.length + 3)
  const end = rest.indexOf('); ')
  return end < 0 ? rest.slice(0, -1) : rest.slice(0, end)
}

describe('plainFieldsDoc', () => {
  it('has one line per section with plain fields, or only the section asked for', () => {
    const sections = plainFieldsDoc().split('\n').map((l) => l.trim().split(':')[0])
    expect(sections).toEqual(AGENT_SECTIONS.filter((s) => scalarFieldsOf(s).length))
    expect(sections).not.toContain('skill_categories')
    expect(plainFieldsDoc('courses').split('\n')).toHaveLength(1)
    expect(plainFieldsDoc('skill_categories')).toBe('')
  })

  it('says how to write every field it lists', () => {
    for (const [section, fields] of Object.entries(SCALAR_FIELDS)) {
      for (const f of fields) {
        const text = doc(section, f.key)
        expect(text.length, `${section}.${f.key}`).toBeGreaterThan(3)
        expect(text, `${section}.${f.key}`).not.toContain('undefined')
      }
    }
  })

  it('lists every value an enum takes, and the range of a number', () => {
    const type = scalarFieldOf('work_experiences', 'employment_type')!
    expect(doc('work_experiences', 'employment_type').split('|')).toEqual([...type.values!])
    expect(doc('projects', 'percent_allocated')).toContain('1-100')
    expect(doc('skills', 'proficiency')).toContain('0-5')
    expect(doc('skills', 'experience_offset_years')).toContain('-60 to 60')
  })

  it('says what a link points at, where competency ids come from, and that a project role can be hidden', () => {
    expect(doc('projects', 'work_experience_id')).toContain('work_experiences id')
    expect(doc('courses', 'skill_ids')).toContain('[skills names or ids]')
    expect(doc('key_qualifications', 'competency_ids')).toContain('get_outline')
    expect(doc('projects', 'roles')).toContain('disabled?')
    expect(doc('projects', 'skills')).toContain('[skills names or ids]')
    expect(doc('projects', 'skills')).not.toContain('disabled?')
  })
})

describe('describeOps', () => {
  it('gives an op without tables its signature and its text, and nothing after', () => {
    const d = OP_DOCS.set_starred
    expect(describeOps(['set_starred']).endsWith(`\n\nset_starred {${d.sig}}\n${d.doc}`)).toBe(true)
  })

  it('opens with what holds for every op: the rev, the reason, and where the header is', () => {
    for (const ops of [['link'], ['set_view_style', 'reorder']]) {
      const general = describeOps(ops).split('\n\n')[0]
      for (const rule of [/expect_rev/, /removing needs "why"/, /waits for the user/, /section "resume"/]) expect(general).toMatch(rule)
    }
  })

  it('names every header row and font as a word of its own', () => {
    const lines = describeOps(['set_view_style']).split('\n')
    const rows = lines.find((l) => l.trim().startsWith('fields: ['))!
    const fonts = lines.find((l) => l.startsWith('Font ids:'))!
    for (const key of HEADER_ROWS) expect(rows, key).toMatch(new RegExp(`\\b${key}\\b`))
    for (const id of FONT_IDS) expect(fonts, id).toMatch(new RegExp(`\\b${id}\\b`))
  })

  it('lists the part keys of every section for set_view_style', () => {
    const lines = describeOps(['set_view_style']).split('\n')
    for (const [section, keys] of Object.entries(PART_KEYS)) expect(lines).toContain(`  ${section}: ${keys.join(', ')}`)
  })
})

describe('the reference and what the ops ask for', () => {
  const taking = (word: string) => Object.entries(OP_DOCS).filter(([, d]) => new RegExp(`\\b${word}\\b(?!\\?)`).test(d.sig)).map(([op]) => op).sort()

  it('gives every op its arguments and an explanation, in the short list and in full', () => {
    for (const [op, d] of Object.entries(OP_DOCS)) {
      expect(OPS_SUMMARY, op).toContain(`\n- ${op} {${d.sig}}`)
      expect(describeOps([op]), op).toContain(`\n\n${op} {${d.sig}}\n${d.doc}`)
      for (const text of [d.sig, d.doc]) expect(text, op).toMatch(/\w/)
    }
  })

  it('asks for a reason exactly where the op refuses without one, and for a rev where it always does', () => {
    // An argument the op refuses to go without, left out of its signature, is a call that always fails.
    expect(taking('why')).toEqual(['merge_registry_entries', 'remove_highlight', 'remove_item', 'remove_registry_entry', 'remove_view', 'unlink'])
    expect(taking('expect_rev')).toEqual(['remove_highlight', 'remove_view', 'reorder', 'reorder_highlights', 'set_view_style', 'update_view'])
    for (const op of taking('why')) expect(OP_DOCS[op].doc, op).toContain('Always waits for the user')
  })
})
