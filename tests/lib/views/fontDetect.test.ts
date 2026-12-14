// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  isFontInstalled, neededFontInstalls, __resetFontDetectForTests, __setMeasureContextForTests,
} from '../../../src/lib/views/fontDetect'

/**
 * jsdom has no canvas, so stand one in: a font measures wider than its
 * fallback only when its family is in `installed`, which is what a real
 * browser does for a family it can find.
 */
function fakeCanvas(installed: string[]) {
  const ctx = {
    font: '',
    measureText(text: string) {
      const has = installed.some((f) => ctx.font.includes(`"${f}"`))
      return { width: text.length * (has ? 11 : 10) }
    },
  }
  __setMeasureContextForTests(() => ctx as unknown as CanvasRenderingContext2D)
}

const noCanvas = () => __setMeasureContextForTests(() => null)

beforeEach(() => __resetFontDetectForTests())
afterEach(() => vi.restoreAllMocks())

describe('isFontInstalled', () => {
  it('reports a family the browser can draw, and one it cannot', () => {
    fakeCanvas(['Ubuntu'])
    expect(isFontInstalled('Ubuntu')).toBe(true)
    expect(isFontInstalled('Open Sans Condensed')).toBe(false)
  })

  it('cannot tell without a canvas, and says so rather than guessing', () => {
    noCanvas()
    expect(isFontInstalled('Ubuntu')).toBeNull()
  })

  it('leaves no measuring frame behind', () => {
    fakeCanvas([])
    isFontInstalled('Ubuntu')
    expect(document.querySelectorAll('iframe')).toHaveLength(0)
  })

  it('re-checks a missing font after a while — it may have been installed since', () => {
    fakeCanvas([])
    expect(isFontInstalled('Ubuntu', 0)).toBe(false)
    fakeCanvas(['Ubuntu'])
    expect(isFontInstalled('Ubuntu', 1_000)).toBe(false)
    expect(isFontInstalled('Ubuntu', 20_000)).toBe(true)
  })

  it('keeps a quote in a family name from breaking out of the font string', () => {
    const seen: string[] = []
    const ctx = {
      set font(v: string) { seen.push(v) },
      get font() { return seen[seen.length - 1] ?? '' },
      measureText: (t: string) => ({ width: t.length }),
    }
    __setMeasureContextForTests(() => ctx as unknown as CanvasRenderingContext2D)
    isFontInstalled('Evil", serif; x')
    expect(seen.filter((f) => f.includes('Evil'))).toEqual(
      expect.arrayContaining(['72px "Evil, serif; x", monospace']),
    )
  })
})

describe('neededFontInstalls', () => {
  it('drops the link for a font this computer already has', () => {
    fakeCanvas(['Ubuntu'])
    expect(neededFontInstalls(['sans', 'condensed']).map((f) => f.label)).toEqual(['Open Sans Condensed (brand)'])
  })

  it('keeps every link when the check cannot run, as before it existed', () => {
    noCanvas()
    expect(neededFontInstalls(['sans', 'condensed'])).toHaveLength(2)
  })

  it('lists a font once, and never one that needs no install', () => {
    fakeCanvas([])
    expect(neededFontInstalls(['condensed', 'condensed', 'arial'])).toHaveLength(1)
  })
})
