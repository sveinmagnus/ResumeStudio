import { describe, it, expect } from 'vitest'
import { registryQueryMatches, queryTerms } from '../src/lib/editor/registryQuery'

describe('registryQueryMatches', () => {
  const name = { en: 'Solution architect', no: 'Løsningsarkitekt' }

  it.each([
    ['', true],
    ['   ', true],
    ['ARCH', true],
    ['løsning', true],
    ['losning', true],
    ['solution arch', true],
    ['solution developer', false],
    ['finance', false],
  ])('%j → %s', (q, hit) => {
    expect(registryQueryMatches(name, q)).toBe(hit)
  })

  it('searches the extra strings too, and skips empty ones', () => {
    expect(registryQueryMatches({ en: 'Kubernetes' }, 'cloud kube', ['Cloud', null, undefined, ''])).toBe(true)
    expect(registryQueryMatches({ en: 'Kubernetes' }, 'cloud', [null])).toBe(false)
  })

  it('folds accents, including the letters NFKD leaves whole', () => {
    expect(queryTerms('Café  Æble Øst Straße')).toEqual(['cafe', 'aeble', 'ost', 'strasse'])
  })
})
