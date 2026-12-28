import { describe, it, expect } from 'vitest'
import { quoteOccurs } from '../../../../src/lib/ai/advanced/quoteCheck'

const c = (...codes: number[]) => String.fromCharCode(...codes)
const ELLIPSIS = c(0x2026)

const FIELD = 'Led a team of 12 through the migration. Took the platform from weekly to daily releases, and cut the hosting bill by 40%.'
const occurs = (quote: string, ...fields: string[]) => quoteOccurs(quote, fields.length ? fields : [FIELD])

describe('quoteOccurs — what it forgives', () => {
  it('finds a sentence copied as it stands', () => {
    expect(occurs('Led a team of 12 through the migration.')).toBe(true)
  })

  it('ignores case and how the whitespace falls', () => {
    expect(occurs('LED  a team\nof 12 through the migration')).toBe(true)
    expect(occurs('a team of', `Led a${c(0xa0)}team${c(0x200b)} of 12`)).toBe(true)
  })

  it('reads every quote mark and every dash as the same one', () => {
    const typeset = `The client${c(0x2019)}s ${c(0x201c)}cloud first${c(0x201d)} plan ${c(0x2013)} delivered`
    expect(occurs('The client\'s "cloud first" plan - delivered', typeset)).toBe(true)
    expect(occurs(typeset, 'The client\'s "cloud first" plan - delivered')).toBe(true)
  })

  it('accepts trimmed ends, with or without the marks that say so', () => {
    expect(occurs('from weekly to daily releases')).toBe(true)
    expect(occurs(`${ELLIPSIS}from weekly to daily releases${ELLIPSIS}`)).toBe(true)
    // A full stop where the source goes on is the model closing its sentence.
    expect(occurs('Took the platform from weekly to daily releases.')).toBe(true)
    expect(occurs('"Led a team of 12"')).toBe(true)
  })

  it('accepts an elided middle, however the gap is written', () => {
    for (const gap of [ELLIPSIS, '...', ` [${ELLIPSIS}] `, ' (...) ']) {
      expect(occurs(`Led a team of 12${gap}cut the hosting bill`), gap).toBe(true)
    }
  })

  it('looks past list markers, which a copied list rarely keeps', () => {
    expect(occurs('Ran the platform team Owned the budget', '- Ran the platform team\n- Owned the budget')).toBe(true)
  })

  it('keeps the letters of other alphabets', () => {
    expect(occurs('ledet sikkerhetsarbeidet på sokkelen', 'Ledet sikkerhetsarbeidet på sokkelen i 2021')).toBe(true)
    expect(occurs('руководил командой', 'Руководил командой из 12 человек')).toBe(true)
  })
})

describe('quoteOccurs — what it refuses', () => {
  it('refuses words that are not there, however plausible', () => {
    expect(occurs('Led a team of 20 through the migration.')).toBe(false)
    expect(occurs('Reduced the hosting bill by 40%')).toBe(false)
  })

  it('refuses pieces in another order', () => {
    expect(occurs(`cut the hosting bill${ELLIPSIS}Led a team of 12`)).toBe(false)
  })

  it('refuses a piece that has to be read twice', () => {
    expect(occurs(`the migration${ELLIPSIS}the migration`)).toBe(false)
  })

  it('refuses a quote stitched together from two fields', () => {
    const fields = ['Led a team of 12.', 'Cut the bill by 40%.']
    expect(quoteOccurs(`Led a team${ELLIPSIS}by 40%`, fields)).toBe(false)
    expect(quoteOccurs('Led a team of 12. Cut the bill by 40%.', fields)).toBe(false)
  })

  it('refuses a match inside a longer word, and still finds the whole word further on', () => {
    expect(occurs('Java', 'Wrote JavaScript')).toBe(false)
    expect(occurs('Java', 'Wrote JavaScript, then Java')).toBe(true)
    expect(occurs('Script', 'Wrote JavaScript')).toBe(false)
  })

  it('refuses a quote with nothing in it', () => {
    for (const empty of ['', '   ', ELLIPSIS, '" "', '-']) expect(occurs(empty), empty).toBe(false)
    expect(quoteOccurs('anything', [])).toBe(false)
  })
})
