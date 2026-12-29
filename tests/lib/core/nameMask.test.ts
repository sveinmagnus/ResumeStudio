import { describe, it, expect } from 'vitest'
import { nameMask } from '../../../src/lib/core/nameMask'

describe('nameMask: a hidden name is replaced wherever prose writes it', () => {
  const mask = nameMask([{ name: 'Statnett', alias: 'a grid operator' }])

  it('replaces the name whatever its case, and every time it occurs', () => {
    expect(mask('Statnett hired us. We left STATNETT in 2020; statnett stayed.'))
      .toBe('a grid operator hired us. We left a grid operator in 2020; a grid operator stayed.')
  })

  it('replaces the Scandinavian genitive with the name', () => {
    expect(mask('Statnetts portal')).toBe('a grid operator portal')
  })

  it('leaves a longer word that merely contains the name', () => {
    expect(mask('Statnettet and Nystatnett and Statnett2')).toBe('Statnettet and Nystatnett and Statnett2')
  })

  it('matches beside punctuation', () => {
    expect(mask('(Statnett), "Statnett": Statnett.')).toBe('(a grid operator), "a grid operator": a grid operator.')
  })

  it('reads the name literally, not as a pattern', () => {
    const odd = nameMask([{ name: 'A+B (Norge)', alias: 'X' }, { name: 'C.D', alias: 'Y' }])
    expect(odd('For A+B (Norge) and C.D')).toBe('For X and Y')
    expect(odd('AAB (Norge) and CxD')).toBe('AAB (Norge) and CxD')
  })

  it('matches a name of several words across any white space between them', () => {
    const two = nameMask([{ name: 'Oslo  Kommune', alias: 'a city' }])
    expect(two('for Oslo Kommune, and Oslo\n kommune')).toBe('for a city, and a city')
  })

  it('replaces the longer of two names that overlap, whatever order they came in', () => {
    for (const names of [
      [{ name: 'DNB', alias: 'a bank' }, { name: 'DNB Markets', alias: 'a broker' }],
      [{ name: 'DNB Markets', alias: 'a broker' }, { name: 'DNB', alias: 'a bank' }],
    ]) expect(nameMask(names)('DNB Markets and DNB')).toBe('a broker and a bank')
  })

  it('writes the alias as it is, even one that looks like a replacement pattern', () => {
    expect(nameMask([{ name: 'Acme', alias: '$& Ltd' }])('for Acme')).toBe('for $& Ltd')
  })

  it('changes nothing with no names to hide', () => {
    expect(nameMask([])('for Acme')).toBe('for Acme')
  })
})
