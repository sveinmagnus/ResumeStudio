import { describe, it, expect } from 'vitest'
import { skillKey, normalizeKey } from '../shared/skillKey'
import { skillKey as clientSkillKey } from '../src/lib/ai/skillExtract'
import { normalizeKey as clientNormalizeKey } from '../src/lib/skills/skillMatch'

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

  it('is the function the client modules export, not a copy', () => {
    expect(clientSkillKey).toBe(skillKey)
    expect(clientNormalizeKey).toBe(normalizeKey)
  })

  it('does not merge different skills sharing a head word', () => {
    expect(skillKey('Spring')).not.toBe(skillKey('Spring Boot'))
  })
})
