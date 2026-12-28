/**
 * The one HTML escaper and the one line-break rule. Both are also exercised
 * through the renderers and the rich-text suite; this states them directly,
 * where a change to either is read first.
 */
import { describe, it, expect } from 'vitest'
import { escapeHtml, escapeText, plainParagraphs, plainToRich } from '../../shared/plainText'

describe('escapeText — element text', () => {
  it('escapes what would open a tag or an entity, the ampersand first', () => {
    expect(escapeText('a < b && c > d')).toBe('a &lt; b &amp;&amp; c &gt; d')
    // Escaped once: an ampersand written after the others would double them.
    expect(escapeText('<&>')).toBe('&lt;&amp;&gt;')
    expect(escapeText('&lt;')).toBe('&amp;lt;')
  })

  it('leaves quotes alone, which is why it is never for an attribute', () => {
    expect(escapeText(`"it's"`)).toBe(`"it's"`)
  })

  it('reads nothing as the empty string', () => {
    for (const v of [null, undefined, '']) expect(escapeText(v)).toBe('')
  })
})

describe('escapeHtml — text or attribute', () => {
  it('escapes both quotes on top of the text escapes, so a value cannot leave its attribute', () => {
    expect(escapeHtml(`" onmouseover='x' <b>&`)).toBe('&quot; onmouseover=&#39;x&#39; &lt;b&gt;&amp;')
  })

  it('reads nothing as the empty string', () => {
    for (const v of [null, undefined, '']) expect(escapeHtml(v)).toBe('')
  })
})

describe('plainParagraphs — every newline is a paragraph break', () => {
  it('treats one newline and a blank line the same, in any line-ending style', () => {
    const want = ['One', 'Two', 'Three']
    expect(plainParagraphs('One\nTwo\n\nThree')).toEqual(want)
    expect(plainParagraphs('One\r\nTwo\r\n\r\nThree')).toEqual(want)
    expect(plainParagraphs('One\rTwo\r\rThree')).toEqual(want)
  })

  it('trims each paragraph and drops the ones with nothing in them', () => {
    expect(plainParagraphs('  One  \n   \n\tTwo\t\n')).toEqual(['One', 'Two'])
    expect(plainParagraphs('')).toEqual([])
    expect(plainParagraphs(' \n ')).toEqual([])
  })
})

describe('plainToRich — the stored rich shape', () => {
  it('writes one paragraph element per paragraph, with the text escaped', () => {
    expect(plainToRich('Tom & Jerry\n<b>bold</b>')).toBe('<p>Tom &amp; Jerry</p><p>&lt;b&gt;bold&lt;/b&gt;</p>')
  })

  it('is empty for text with no words', () => {
    expect(plainToRich('')).toBe('')
    expect(plainToRich('\n \n')).toBe('')
  })
})
