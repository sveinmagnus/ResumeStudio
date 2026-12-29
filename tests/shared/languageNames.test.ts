/**
 * How a prompt names a language. A bare locale code is wrong or meaningless to
 * a model (`se` is Northern Sami, `dk` no language), so a code this app does
 * not know must not reach a prompt either.
 */
import { describe, it, expect } from 'vitest'
import { languageName } from '../../shared/languageNames'

describe('languageName', () => {
  it('names the language in words, with its own name beside the English one', () => {
    expect(languageName('en')).toBe('English')
    expect(languageName('se')).toMatch(/^Swedish \(svenska\)$/)
    expect(languageName('no')).toContain('Norwegian')
  })

  it.each(['zz', '', 'EN', 'toString', '__proto__'])('asks for the input language on the unknown code %j, never the code itself', (code) => {
    expect(languageName(code)).toBe('the same language as the input')
  })
})
