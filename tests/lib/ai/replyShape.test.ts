import { describe, it, expect } from 'vitest'
import { replyArray, replyObject } from '../../../src/lib/ai/replyShape'

class AssistError extends Error {}

describe('replyShape — the opening checks of every assist validator', () => {
  it('passes an object through and refuses anything else with the assist\'s own error', () => {
    const json = { findings: [] }
    expect(replyObject(json, AssistError)).toBe(json)
    for (const bad of [null, undefined, 'text', 42, true]) {
      expect(() => replyObject(bad, AssistError)).toThrow(AssistError)
      expect(() => replyObject(bad, AssistError)).toThrow('The reply was not a JSON object.')
    }
  })

  it('returns the named array, and words a missing one in the tense the assist uses', () => {
    expect(replyArray({ items: [1, 2] }, 'items', AssistError)).toEqual([1, 2])
    expect(() => replyArray({ items: 'no' }, 'items', AssistError)).toThrow('The reply had no "items" array.')
    expect(() => replyArray({}, 'items', AssistError, 'has')).toThrow('The reply has no "items" array.')
    expect(() => replyArray(null, 'items', AssistError)).toThrow('The reply was not a JSON object.')
  })
})
