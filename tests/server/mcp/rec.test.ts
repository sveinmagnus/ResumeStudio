/** The helpers every MCP module reads untrusted JSON through. */
import { describe, it, expect } from 'vitest'
import { isRec, items, str, why } from '../../../server/mcp/rec'

describe('isRec', () => {
  it('takes a plain object and nothing else', () => {
    expect(isRec({})).toBe(true)
    for (const v of [null, undefined, 'text', 1, true, [], [{}]]) expect(isRec(v), JSON.stringify(v)).toBe(false)
  })
})

describe('items', () => {
  it('reads a list without its damaged entries, and the header as one item', () => {
    expect(items({ projects: [{ id: 'p1' }, null, 'x', ['y'], { id: 'p2' }] }, 'projects')).toEqual([{ id: 'p1' }, { id: 'p2' }])
    expect(items({ resume: { id: 'me' } }, 'resume')).toEqual([{ id: 'me' }])
  })

  it('reads a missing or malformed section as empty', () => {
    expect(items({}, 'projects')).toEqual([])
    expect(items({ projects: 'p1' }, 'projects')).toEqual([])
  })
})

describe('str and why', () => {
  it('reads anything but text as empty', () => {
    expect([str('a'), str(5), str(null)]).toEqual(['a', '', ''])
    expect(why({ why: 5 })).toBe('')
  })

  it('flattens a reason to one trimmed line of at most 400 characters', () => {
    expect(why({ why: '  Listed \n\n twice ' })).toBe('Listed twice')
    expect(why({ why: 'x'.repeat(500) })).toBe('x'.repeat(400))
  })
})
