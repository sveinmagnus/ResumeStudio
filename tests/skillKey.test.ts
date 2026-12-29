import { describe, it, expect } from 'vitest'
import {
  skillKey, nameKey, normalizeKey, registryKey, registryKeyOf, linkedByLegacyKeyOnly,
} from '../shared/skillKey'

/**
 * The key both the editor and the server's registry intern on, and the one the
 * server stores. If it changes, one skill splits across two canonical entries
 * and every stored key has to be brought along, so each rule is pinned against
 * a table: case, punctuation, diacritics, version tokens, the "js" alias, and
 * what keeps C, C# and C++ apart. [name, nameKey, skillKey].
 */
const TABLE: ReadonlyArray<readonly [string, string, string]> = [
  ['React', 'react', 'react'], ['React.js', 'react js', 'react'], ['react', 'react', 'react'],
  ['Node.js', 'node js', 'node'], ['Node', 'node', 'node'], ['JS', 'js', 'js'],
  ['Spring', 'spring', 'spring'], ['Spring Boot', 'spring boot', 'spring boot'],
  ['Java', 'java', 'java'], ['JavaScript', 'javascript', 'javascript'],
  ['C', 'c', 'c'], ['C#', 'c#', 'c#'], ['C++', 'c++', 'c++'], ['F#', 'f#', 'f#'], ['A+', 'a+', 'a+'],
  ['C# 12', 'c#', 'c#'], ['Objective-C++', 'objective c++', 'objective c++'], ['c#', 'c#', 'c#'],
  ['React + Redux', 'react redux', 'react redux'], ['#kubernetes', 'kubernetes', 'kubernetes'],
  ['C# + .NET', 'c# net', 'c# net'], ['++', '', ''], ['#', '', ''],
  ['.NET', 'net', 'net'], ['ASP.NET Core', 'asp net core', 'asp net core'],
  ['Amazon Web Services', 'amazon web services', 'amazon web services'], ['AWS', 'aws', 'aws'], ['CI/CD', 'ci cd', 'ci cd'],
  ['Prosjektledelse', 'prosjektledelse', 'prosjektledelse'],
  ['Løsningsarkitektur', 'løsningsarkitektur', 'løsningsarkitektur'], ['LØSNINGSARKITEKTUR', 'løsningsarkitektur', 'løsningsarkitektur'],
  ['Ærlig', 'ærlig', 'ærlig'], ['Åpen kildekode', 'apen kildekode', 'apen kildekode'],
  ['Über-Skill', 'uber skill', 'uber skill'],
  ['Керування API', 'керування api', 'керування api'], ['数据库', '数据库', '数据库'],
  ['Angular 18', 'angular', 'angular'], ['Vue 3', 'vue', 'vue'], ['Python 3.11', 'python', 'python'],
  ['v2.0 tooling', 'tooling', 'tooling'], ['5G', '5g', '5g'],
  ['   Messy   Spacing  ', 'messy spacing', 'messy spacing'], ['ALL CAPS THING', 'all caps thing', 'all caps thing'],
  ['', '', ''], ['   ', '', ''], ['123', '', ''], ['v2.0', '', ''],
]

describe('shared skill key', () => {
  it.each(TABLE)('%j → nameKey %j, skillKey %j', (name, plain, key) => {
    expect(nameKey(name)).toBe(plain)
    expect(skillKey(name)).toBe(key)
  })

  it.each([
    ['C', 'C#'], ['C', 'C++'], ['C#', 'C++'], ['F', 'F#'], ['Java', 'JavaScript'], ['Spring', 'Spring Boot'],
    ['Løsningsarkitektur', 'Lesningsarkitektur'], ['Керування', 'Тестування'], ['API', 'Керування API'],
    ['Bø', 'B'],
  ])('%j and %j stay two skills', (a, b) => {
    expect(skillKey(a)).not.toBe(skillKey(b))
  })

  it('keeps the marks a script writes its vowels with', () => {
    expect(skillKey('हिन्दी')).not.toBe(skillKey('हनद'))
    expect(skillKey('हिन्दी')).not.toContain(' ')
  })
})

/** The taxonomy match is built on these tokens, so they do not move with the registry key. */
describe('normalizeKey: the a–z tokens the taxonomy match reads', () => {
  it.each([
    ['React.js', 'react js'], ['C#', 'c'], ['C++', 'c'], ['Løsningsarkitektur', 'l sningsarkitektur'],
    ['Über-Skill', 'uber skill'], ['Python 3.11', 'python'], ['Керування', ''], ['', ''],
  ])('%j → %j', (name, key) => {
    expect(normalizeKey(name)).toBe(key)
  })
})

describe('registryKey: the key an instance registry entry is stored under', () => {
  it('drops a trailing js for a skill only', () => {
    expect(registryKey('skill', 'React.js')).toBe('react')
    expect(registryKey('role', 'Foo js')).toBe('foo js')
    expect(registryKey('industry', 'Olje & gass')).toBe('olje gass')
    expect(registryKey('category', 'Språk')).toBe('sprak')
  })

  it('matches a name with no tokens on its own text, so such names do not share one key', () => {
    expect(registryKey('skill', '365')).toBe('365')
    expect(registryKey('skill', ' V2.0 ')).toBe('v2.0')
    expect(registryKey('skill', '++')).toBe('++')
    expect(registryKey('skill', '365')).not.toBe(registryKey('skill', '2024'))
    expect(registryKey('skill', '   ')).toBe('')
  })

  it('reads the first locale that has tokens, and only then a name without any', () => {
    expect(registryKeyOf('skill', { no: '', en: 'Cloud ops' })).toBe('cloud ops')
    expect(registryKeyOf('skill', { no: '365', en: 'Microsoft 365' })).toBe('microsoft')
    expect(registryKeyOf('skill', { no: '  ', en: '365' })).toBe('365')
    expect(registryKeyOf('skill', { uk: 'Керування', en: 'Management' })).toBe('керування')
    expect(registryKeyOf('role', {})).toBe('')
    expect(registryKeyOf('role', null)).toBe('')
    expect(registryKeyOf('role', { en: undefined })).toBe('')
  })
})

describe('linkedByLegacyKeyOnly: a link only the old key explains', () => {
  it.each([
    ['skill', { en: 'C++' }, { en: 'C#' }],
    ['skill', { en: 'C' }, { en: 'C#', no: 'C#' }],
    ['skill', { en: 'API Керування' }, { en: 'API Тестування' }],
    ['role', { no: 'Bø' }, { no: 'B' }],
    ['skill', { en: 'Node.js++' }, { en: 'Node' }],
  ] as const)('%s %j ↔ %j was joined by it', (kind, a, b) => {
    expect(linkedByLegacyKeyOnly(kind, a, b)).toBe(true)
    expect(linkedByLegacyKeyOnly(kind, b, a)).toBe(true)
  })

  it.each([
    ['skill', { en: 'C#' }, { en: 'c#' }],
    ['skill', { en: 'React.js' }, { en: 'React' }],
    ['skill', { en: 'Go' }, { en: 'Golang' }],
    ['skill', { en: 'Kubernetes' }, { en: 'K8s' }],
    ['skill', { en: 'C' }, { no: 'C++', en: 'C' }],
    ['skill', { no: 'Skydrift', en: 'Cloud ops' }, { en: 'Cloud ops', no: 'Skydrift' }],
    ['role', { no: 'Løsningsarkitekt' }, { no: 'Løsningsarkitekt', en: 'Solution architect' }],
    ['skill', { uk: 'Керування' }, { uk: 'Тестування' }],
    ['skill', { en: '365' }, { en: '365' }],
    ['skill', { en: 'C++' }, {}],
    ['skill', null, { en: 'C#' }],
  ] as const)('%s %j ↔ %j is left alone', (kind, a, b) => {
    expect(linkedByLegacyKeyOnly(kind, a, b)).toBe(false)
  })

  it('applies the js alias to a skill only, in the old key too', () => {
    expect(linkedByLegacyKeyOnly('skill', { en: 'Node.js#' }, { en: 'Node' })).toBe(true)
    expect(linkedByLegacyKeyOnly('role', { en: 'Node.js#' }, { en: 'Node' })).toBe(false)
  })
})
