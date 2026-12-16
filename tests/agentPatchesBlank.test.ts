/**
 * The compare-and-swap reads a blank slot as empty, both ways round: a
 * suggestion made against `<p></p>` still applies after the editor tidied the
 * slot to '' (or removed it), and one made against an empty slot applies over
 * a blank one. Text with words in it is still compared exactly.
 */
import { describe, it, expect } from 'vitest'
import { applyPatches, textOrEmpty, type Patch } from '../shared/agentPatches'

type Rec = Record<string, unknown>
const fill = (before: string): Patch => ({
  kind: 'set_text', section: 'projects', itemId: 'p1', field: 'long_description', locale: 'en', before, after: '<p>New</p>',
})
const store = (slot: Rec | undefined): Rec => ({ projects: [{ id: 'p1', ...(slot ? { long_description: slot } : {}) }] })
const result = (d: Rec) => ((d.projects as Rec[])[0].long_description as Rec).en

describe('textOrEmpty', () => {
  it('reads whitespace and word-less markup as empty, and keeps anything with words', () => {
    for (const s of ['', ' ', '\n', '<p></p>', '<p><br></p>', '<ul><li></li></ul>', '&nbsp;', '<p>&#160;</p>']) expect(textOrEmpty(s), s).toBe('')
    for (const s of ['x', '<p>x</p>', ' a ']) expect(textOrEmpty(s), s).toBe(s)
  })
})

describe('set_text over a blank slot', () => {
  it('applies a suggestion written against <p></p> after the editor cleared the slot', () => {
    for (const now of [store(undefined), store({}), store({ en: '' })]) {
      const r = applyPatches(now, [fill('<p></p>')])
      expect(r.stale).toEqual([])
      expect(result(r.data)).toBe('<p>New</p>')
    }
  })

  it('applies a suggestion written against an empty slot over a blank one', () => {
    const r = applyPatches(store({ en: '<p><br></p>' }), [fill('')])
    expect(r.stale).toEqual([])
    expect(result(r.data)).toBe('<p>New</p>')
  })

  it('is still stale once a person has written words in the slot', () => {
    const r = applyPatches(store({ en: '<p>Mine</p>' }), [fill('')])
    expect(r.stale).toEqual([0])
    expect(result(r.data)).toBe('<p>Mine</p>')
  })
})
