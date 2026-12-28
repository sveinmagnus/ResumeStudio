import { describe, it, expect } from 'vitest'
import { DEFAULT_RESUME_NAME, followedName, followsPerson, nameFromPerson } from '../../shared/resumeName'

describe('resumeName', () => {
  it('turns the person into a record name: trimmed, inner whitespace collapsed', () => {
    expect(nameFromPerson('  Kari   Nordmann ')).toBe('Kari Nordmann')
    expect(nameFromPerson('   ')).toBe('')
  })

  it('follows the person while the record still has the default or a blank name', () => {
    expect(followsPerson(DEFAULT_RESUME_NAME, '')).toBe(true)
    expect(followsPerson('', 'Kari')).toBe(true)
  })

  it('reads past stray spaces around the stored name', () => {
    expect(followsPerson('   ', 'Kari')).toBe(true)
    expect(followsPerson(` ${DEFAULT_RESUME_NAME} `, '')).toBe(true)
    expect(followsPerson(' Kari Nordmann ', 'Kari Nordmann')).toBe(true)
  })

  it('keeps following once it has taken the person\'s name, so a corrected spelling carries over', () => {
    expect(followsPerson('Kari Nordmann', 'Kari  Nordmann')).toBe(true)
  })

  it('never touches a name someone chose', () => {
    expect(followsPerson('Kari — bank pitches', 'Kari Nordmann')).toBe(false)
    expect(followsPerson('Imported CV', '')).toBe(false)
  })

  it('followedName: the name a save leaves, or null to keep the stored one', () => {
    expect(followedName(DEFAULT_RESUME_NAME, '', ' Kari  Nordmann')).toBe('Kari Nordmann')
    expect(followedName('Kari', 'Kari', 'Kari N')).toBe('Kari N')
    expect(followedName('Kari', 'Kari', 'Kari')).toBeNull()
    expect(followedName('Kari', 'Kari', '   ')).toBeNull()
    expect(followedName('Bank pitches', 'Kari', 'Kari N')).toBeNull()
    expect(followedName(DEFAULT_RESUME_NAME, undefined, 42)).toBeNull()
  })
})
