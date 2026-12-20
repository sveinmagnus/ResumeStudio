import { describe, it, expect } from 'vitest'
import { DEFAULT_RESUME_NAME, followsPerson, nameFromPerson } from '../../../src/lib/core/resumeName'

describe('resumeName', () => {
  it('turns the person into a record name: trimmed, inner whitespace collapsed', () => {
    expect(nameFromPerson('  Kari   Nordmann ')).toBe('Kari Nordmann')
    expect(nameFromPerson('   ')).toBe('')
  })

  it('follows the person while the record still has the default or a blank name', () => {
    expect(followsPerson(DEFAULT_RESUME_NAME, '')).toBe(true)
    expect(followsPerson('', 'Kari')).toBe(true)
  })

  it('keeps following once it has taken the person\'s name, so a corrected spelling carries over', () => {
    expect(followsPerson('Kari Nordmann', 'Kari  Nordmann')).toBe(true)
  })

  it('never touches a name someone chose', () => {
    expect(followsPerson('Kari — bank pitches', 'Kari Nordmann')).toBe(false)
    expect(followsPerson('Imported CV', '')).toBe(false)
  })
})
