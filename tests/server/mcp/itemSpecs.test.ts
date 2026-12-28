/** What a new item starts as, and which dates it may be given. */
import { describe, it, expect } from 'vitest'
import { emptyItemOf, ITEM_SPECS, itemSpecOf } from '../../../server/mcp/itemSpecs'
import { dateFieldsOf } from '../../../server/mcp/fields'

describe('item specs', () => {
  it('a new item takes the same dates set_dates may change later', () => {
    for (const [section, spec] of Object.entries(ITEM_SPECS)) expect(spec.dates, section).toEqual(dateFieldsOf(section))
  })

  it('starts a cover letter blank, linked to no view, and stamped when it is built', () => {
    const letter = emptyItemOf(itemSpecOf('cover_letters')!)
    expect(letter).toMatchObject({ name: '', posting: '', view_id: null, place_dated: null, body: {} })
    expect(Date.parse(String(letter.created_at))).not.toBeNaN()
    expect(letter.updated_at).toBe(letter.created_at)
  })

  it('leaves the id to the caller, and shares nothing between two items', () => {
    for (const [section, spec] of Object.entries(ITEM_SPECS)) expect(emptyItemOf(spec), section).not.toHaveProperty('id')
    const [a, b] = [emptyItemOf(ITEM_SPECS.projects), emptyItemOf(ITEM_SPECS.projects)]
    expect(a.highlights).not.toBe(b.highlights)
  })

  it('knows no section beyond its own', () => {
    for (const section of ['resume', 'views', 'toString']) expect(itemSpecOf(section)).toBeNull()
  })
})
