import { describe, it, expect } from 'vitest'
import { defaultLineBudget, lineFit, SAMPLE_TEXT, type LineBudget, type MeasurePt } from '../../../src/lib/editor/lineFit'

const budget: LineBudget = { fontCss: 'Ubuntu', category: 'sans', sizePt: 10, widthPt: 500 }

describe('defaultLineBudget', () => {
  it('is the master style: brand body font at a full item\'s content size (10 pt), A4 between the normal margins', () => {
    const b = defaultLineBudget()
    expect(b.sizePt).toBe(10)
    expect(b.fontCss).toContain('Ubuntu')
    expect(b.category).toBe('sans')
    expect(b.widthPt).toBeCloseTo(595.28 - 2 * 61.2, 2)
  })

  it('follows the app-wide default body font', () => {
    const b = defaultLineBudget({ heading: 'condensed', body: 'courier' })
    expect(b.fontCss).toContain('Courier New')
    expect(b.category).toBe('mono')
  })

  it('falls back to the brand font for an unknown id', () => {
    expect(defaultLineBudget({ heading: 'x', body: 'toString' }).fontCss).toContain('Ubuntu')
  })
})

describe('lineFit', () => {
  it('estimates from the font category when nothing can be measured', () => {
    // 0.5 em × 10 pt = 5 pt a character → 100 characters across 500 pt.
    const fit = lineFit('a'.repeat(100), budget)
    expect(fit).toEqual({ chars: 100, maxChars: 100, lines: 1, over: false })
    expect(lineFit('a'.repeat(101), budget)).toMatchObject({ lines: 2, over: true })
  })

  it('uses the measured width when the caller can measure', () => {
    const wide: MeasurePt = (text) => text.length * 10
    const fit = lineFit('a'.repeat(60), budget, wide)
    expect(fit.maxChars).toBe(50)
    expect(fit).toMatchObject({ chars: 60, lines: 2, over: true })
  })

  it('judges the fit by the text\'s own width, not its character count', () => {
    const measure: MeasurePt = (text) => text === SAMPLE_TEXT ? text.length * 5 : 600
    expect(lineFit('short', budget, measure)).toMatchObject({ chars: 5, maxChars: 100, over: true })
  })

  it('falls back to the estimate when measuring returns null', () => {
    expect(lineFit('abc', budget, () => null).maxChars).toBe(100)
  })

  it('falls back to the estimate when the measurement is not a width', () => {
    for (const junk of [NaN, Infinity, -1]) {
      expect(lineFit('a'.repeat(101), budget, () => junk), String(junk)).toEqual({ chars: 101, maxChars: 100, lines: 2, over: true })
    }
  })

  it('suggests no character budget, rather than an endless one, for a font that measures nothing', () => {
    expect(lineFit('abc', budget, () => 0)).toEqual({ chars: 3, maxChars: 0, lines: 1, over: false })
  })

  it('counts collapsed whitespace and an empty text as one free line', () => {
    expect(lineFit('  a   b  ', budget).chars).toBe(3)
    expect(lineFit('', budget)).toEqual({ chars: 0, maxChars: 100, lines: 1, over: false })
  })
})
