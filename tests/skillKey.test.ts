import { describe, it, expect } from 'vitest'
import { skillKey, normalizeKey, distinctSkillKey } from '../shared/skillKey'

/**
 * The key both the editor and the server's registry promotion intern on. If it
 * changes, one skill splits across two canonical entries, so every rule is
 * pinned against a table: case, punctuation, diacritics, version tokens and
 * the "js" alias. [name, normalizeKey, skillKey].
 */
const TABLE: ReadonlyArray<readonly [string, string, string]> = [
  ['React', 'react', 'react'], ['React.js', 'react js', 'react'], ['react', 'react', 'react'],
  ['Node.js', 'node js', 'node'], ['Node', 'node', 'node'],
  ['Spring', 'spring', 'spring'], ['Spring Boot', 'spring boot', 'spring boot'],
  ['Java', 'java', 'java'], ['JavaScript', 'javascript', 'javascript'],
  ['C#', 'c', 'c'], ['C++', 'c', 'c'], ['.NET', 'net', 'net'], ['ASP.NET Core', 'asp net core', 'asp net core'],
  ['Amazon Web Services', 'amazon web services', 'amazon web services'], ['AWS', 'aws', 'aws'], ['CI/CD', 'ci cd', 'ci cd'],
  ['Prosjektledelse', 'prosjektledelse', 'prosjektledelse'],
  ['Løsningsarkitektur', 'l sningsarkitektur', 'l sningsarkitektur'],
  ['Über-Skill', 'uber skill', 'uber skill'],
  ['Angular 18', 'angular', 'angular'], ['Vue 3', 'vue', 'vue'], ['Python 3.11', 'python', 'python'],
  ['v2.0 tooling', 'tooling', 'tooling'],
  ['   Messy   Spacing  ', 'messy spacing', 'messy spacing'], ['ALL CAPS THING', 'all caps thing', 'all caps thing'],
  ['', '', ''],
]

describe('shared skill key', () => {
  it.each(TABLE)('%j → normalizeKey %j, skillKey %j', (name, norm, key) => {
    expect(normalizeKey(name)).toBe(norm)
    expect(skillKey(name)).toBe(key)
  })

  it('does not merge different skills sharing a head word', () => {
    expect(skillKey('Spring')).not.toBe(skillKey('Spring Boot'))
  })
})

describe('distinctSkillKey: telling names apart inside one resume', () => {
  it.each([
    ['React', 'React.js'], ['Node', 'node.js'], ['Angular', 'Angular 18'], ['Über-Skill', 'uber skill'],
    ['  Messy   Spacing ', 'messy spacing'], ['C#', 'c#'], ['C++', 'C++ '], ['Løsningsarkitektur', 'LØSNINGSARKITEKTUR'],
  ])('%j and %j are one skill', (a, b) => {
    expect(distinctSkillKey(a)).toBe(distinctSkillKey(b))
  })

  it.each([
    ['C', 'C#'], ['C', 'C++'], ['C#', 'C++'], ['F', 'F#'], ['Java', 'JavaScript'], ['Spring', 'Spring Boot'],
    ['Løsningsarkitektur', 'Lesningsarkitektur'], ['Керування', 'Тестування'], ['API', 'Керування API'],
  ])('%j and %j stay two skills', (a, b) => {
    expect(distinctSkillKey(a)).not.toBe(distinctSkillKey(b))
  })

  it.each(['Керування', '数据库', 'C#', 'A+', 'Ærlig', '5G'])('%j has a key', (name) => {
    expect(distinctSkillKey(name)).not.toBe('')
  })

  it('is the registry key for every name that key can represent', () => {
    for (const name of ['React.js', 'ASP.NET Core', 'CI/CD', 'Python 3.11', 'Über-Skill']) {
      expect(distinctSkillKey(name)).toBe(skillKey(name))
    }
  })

  it.each(['', '   ', '123', '#', '++', 'v2.0'])('%j has nothing to match on', (name) => {
    expect(distinctSkillKey(name)).toBe('')
  })

  it('reads a + or # as part of a name only when it is attached to one', () => {
    expect(distinctSkillKey('React + Redux')).toBe(skillKey('React Redux'))
    expect(distinctSkillKey('#kubernetes')).toBe(skillKey('kubernetes'))
  })
})
