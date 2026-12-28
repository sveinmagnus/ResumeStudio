/**
 * The walk that moves text a standard-14 font cannot encode onto Roboto, on
 * hand-made doc definitions; tests/pdfUnicodeFonts.test.ts covers real ones.
 */
import { describe, it, expect } from 'vitest'
import { fitsWinAnsi, withUnicodeFallback, UNICODE_PDF_FONT } from '../../../src/lib/export/pdfFontFallback'

const POLISH = 'Łódź'

describe('fitsWinAnsi at the edges of the encoding', () => {
  it('takes ASCII and Latin-1 up to their last character', () => {
    for (const code of [0x7f, 0xa0, 0xff]) expect(fitsWinAnsi(String.fromCharCode(code)), code.toString(16)).toBe(true)
  })

  it('refuses the raw control codes between them, which no font draws', () => {
    for (const code of [0x80, 0x81, 0x9f, 0x100]) expect(fitsWinAnsi(String.fromCharCode(code)), code.toString(16)).toBe(false)
  })

  it('takes a text with nothing in it', () => {
    expect(fitsWinAnsi('')).toBe(true)
  })
})

describe('withUnicodeFallback', () => {
  it('reads a node’s own font for it and everything inside it, whatever the document’s is', () => {
    const def = withUnicodeFallback({
      defaultStyle: { font: UNICODE_PDF_FONT },
      content: [{ font: 'Courier', stack: [POLISH, 'plain'] }, { font: 'Times', text: POLISH }, POLISH],
    })
    expect(def.content).toEqual([
      { font: 'Courier', stack: [{ text: POLISH, font: UNICODE_PDF_FONT }, 'plain'] },
      { font: UNICODE_PDF_FONT, text: POLISH },
      POLISH,
    ])
  })

  it('leaves text alone inside a node that already has a font with the letters', () => {
    const content = [{ font: UNICODE_PDF_FONT, stack: [POLISH, { text: [POLISH, ' x'] }] }]
    expect(withUnicodeFallback({ defaultStyle: { font: 'Helvetica' }, content }).content).toEqual(content)
  })

  it('leaves a document with no default font as it is: pdfmake sets that in Roboto', () => {
    const content = [POLISH, { text: POLISH }]
    expect(withUnicodeFallback({ content }).content).toEqual(content)
    expect(withUnicodeFallback({ defaultStyle: { fontSize: 9 }, content }).content).toEqual(content)
  })

  it('passes drawings, pictures, layout callbacks and empty values through untouched', () => {
    const hLineWidth = () => 0
    const content = [
      { svg: `<svg><text>${POLISH}</text></svg>`, width: 12 },
      { image: 'data:image/png;base64,AAAA', margin: [0, 1, 0, 2] },
      { table: { widths: ['*'], body: [[{ text: 'x', link: null }]] }, layout: { hLineWidth } },
    ]
    expect(withUnicodeFallback({ defaultStyle: { font: 'Helvetica' }, content }).content).toEqual(content)
  })
})
