/**
 * @vitest-environment jsdom
 *
 * The app-wide default fonts a view inherits when its own font is "inherit" —
 * localStorage plus a window event, so both need a DOM.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  getDefaultFonts, setDefaultFonts, onDefaultFontsChanged,
  getBulkPacing, setBulkPacing, getPaneWidth, setPaneWidth,
} from '../../../src/lib/core/appPrefs'
import { CATALOG_DEFAULT_FONTS } from '../../../src/lib/views/fonts'

beforeEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
})

describe('getDefaultFonts()', () => {
  it('falls back to the brand defaults when nothing is stored', () => {
    expect(getDefaultFonts()).toEqual(CATALOG_DEFAULT_FONTS)
  })

  it('reads a stored pair back', () => {
    setDefaultFonts({ heading: 'serif', body: 'sans' })
    expect(getDefaultFonts()).toEqual({ heading: 'serif', body: 'sans' })
  })

  it('replaces only the half that is unusable', () => {
    // A partially-written value (an older build, a hand-edited key) must not
    // take the whole preference down with it.
    localStorage.setItem('rs.defaultFonts', JSON.stringify({ heading: 'serif' }))
    expect(getDefaultFonts()).toEqual({ heading: 'serif', body: CATALOG_DEFAULT_FONTS.body })

    localStorage.setItem('rs.defaultFonts', JSON.stringify({ heading: 42, body: 'sans' }))
    expect(getDefaultFonts()).toEqual({ heading: CATALOG_DEFAULT_FONTS.heading, body: 'sans' })
  })

  it('falls back for corrupt JSON rather than throwing into a render', () => {
    localStorage.setItem('rs.defaultFonts', '{not json')
    expect(getDefaultFonts()).toEqual(CATALOG_DEFAULT_FONTS)
  })

  it('survives storage being unavailable', () => {
    // Private-mode browsers throw on access rather than returning null.
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied') })
    expect(getDefaultFonts()).toEqual(CATALOG_DEFAULT_FONTS)
  })
})

describe('setDefaultFonts()', () => {
  it('notifies subscribers so an open preview refreshes', () => {
    const seen: number[] = []
    const off = onDefaultFontsChanged(() => seen.push(1))
    setDefaultFonts({ heading: 'serif', body: 'sans' })
    expect(seen).toHaveLength(1)

    // …and stops notifying once unsubscribed, or a closed preview keeps
    // re-rendering for the life of the session.
    off()
    setDefaultFonts({ heading: 'sans', body: 'sans' })
    expect(seen).toHaveLength(1)
  })

  it('still writes when the event cannot be dispatched, and vice versa', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota') })
    const seen: number[] = []
    const off = onDefaultFontsChanged(() => seen.push(1))
    // Storage refused, but the live UI should still follow the change.
    expect(() => setDefaultFonts({ heading: 'serif', body: 'sans' })).not.toThrow()
    expect(seen).toHaveLength(1)
    off()
  })
})

describe('getDefaultFonts falls back per field', () => {
  it('uses the brand defaults when nothing is stored', () => {
    localStorage.clear()
    expect(getDefaultFonts()).toEqual(CATALOG_DEFAULT_FONTS)
  })

  it('uses the brand default for an EMPTY stored value', () => {
    localStorage.setItem('rs.defaultFonts', '')
    expect(getDefaultFonts()).toEqual(CATALOG_DEFAULT_FONTS)
  })

  it('falls back per field, keeping whichever half is usable', () => {
    localStorage.setItem('rs.defaultFonts', JSON.stringify({ heading: 'times' }))
    expect(getDefaultFonts()).toEqual({ heading: 'times', body: CATALOG_DEFAULT_FONTS.body })

    localStorage.setItem('rs.defaultFonts', JSON.stringify({ heading: 42, body: 'courier' }))
    expect(getDefaultFonts()).toEqual({ heading: CATALOG_DEFAULT_FONTS.heading, body: 'courier' })
  })

  it('falls back for unparseable or non-object stored values', () => {
    for (const raw of ['{oh no', 'null', '42', '"text"']) {
      localStorage.setItem('rs.defaultFonts', raw)
      expect(getDefaultFonts(), raw).toEqual(CATALOG_DEFAULT_FONTS)
    }
  })
})

describe('getBulkPacing()', () => {
  it('is automatic until a pause is chosen, and again once that is undone', () => {
    expect(getBulkPacing()).toBe('auto')
    setBulkPacing(10)
    expect(getBulkPacing()).toBe(10)
    setBulkPacing('auto')
    expect(getBulkPacing()).toBe('auto')
  })

  it('takes no pause at all and the longest one, and nothing outside that range', () => {
    for (const n of [0, 120]) {
      setBulkPacing(n)
      expect(getBulkPacing()).toBe(n)
    }
    for (const n of [-1, 121]) {
      setBulkPacing(n)
      expect(getBulkPacing()).toBe('auto')
    }
  })

  it('reads a blank value as automatic, not as no pause', () => {
    // Number('  ') is 0, which would run a bulk pass straight into a rate limit.
    for (const raw of ['', '  ', 'soon']) {
      localStorage.setItem('rs.bulkPacing', raw)
      expect(getBulkPacing(), JSON.stringify(raw)).toBe('auto')
    }
  })

  it('is automatic when storage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied') })
    expect(getBulkPacing()).toBe('auto')
  })
})

describe('getPaneWidth()', () => {
  it('keeps the two panes apart, each unset until dragged', () => {
    setPaneWidth('preview', 480.4)
    expect(getPaneWidth('preview')).toBe(480)
    expect(getPaneWidth('dock')).toBeNull()
    setPaneWidth('dock', 320)
    expect(getPaneWidth('preview')).toBe(480)
    expect(getPaneWidth('dock')).toBe(320)
  })

  it('ignores a stored width no pane could have', () => {
    for (const raw of ['', '  ', 'wide', '0', '-200', '10000', 'Infinity']) {
      localStorage.setItem('rs.previewWidth', raw)
      expect(getPaneWidth('preview'), JSON.stringify(raw)).toBeNull()
    }
  })

  it('reads as never set when storage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied') })
    expect(getPaneWidth('preview')).toBeNull()
  })
})
