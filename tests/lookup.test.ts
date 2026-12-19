/**
 * `lookup` and the sweep it exists for.
 *
 * SECURITY: every object literal inherits `toString`, `constructor`, `valueOf`
 * and friends from `Object.prototype`, so `MAP[key] ?? fallback` returns a
 * FUNCTION when `key` is one of those — a value that is neither null nor
 * undefined, so `??` passes it straight through to a caller expecting a string,
 * a number or an array. No prototype pollution required; the key is enough.
 *
 * Keys reach these maps from stored resume/view JSON, which arrives from
 * imports and backups. The second block below is the part that matters: it
 * checks the CALLERS, not just the helper, because the helper being correct is
 * worth nothing if a render path still indexes its map directly.
 */
import { describe, it, expect } from 'vitest'
import { lookup } from '../shared/lookup'
import { presentLabel, fmtDate, localeName, resolve } from '../src/lib/core/locales'
import { headerFieldLabel, withHeaderDefaults, defaultHeaderFields } from '../src/lib/views/viewHeader'
import { remapCanonicalIds } from '../src/lib/skills/registryReintern'
import { emptyStore, makeSkill } from './fixtures'
import { fmtYears } from '../src/lib/export/exportStrings'
import { dividerSpec, deriveTokens, bulletGlyph, DEFAULT_VIEW_STYLE } from '../src/lib/views/viewStyle'
import { slotsFor } from '../src/lib/views/itemLayout'
import { sectionIconSvg } from '../src/lib/export/sectionIcon'
import { renderKeyFor } from '../src/lib/views/viewSectionPlan'
import { extrasFor } from '../src/lib/views/sectionExtras'
import { availableSortModes } from '../src/lib/editor/sectionSort'
import type { ViewStyle } from '../shared/types'

/** The inherited names a crafted import can name for free. */
const INHERITED = [
  'toString', 'constructor', 'valueOf', 'hasOwnProperty',
  'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString',
]

describe('lookup()', () => {
  const map = { a: 'A', b: 'B' }

  it('reads an own property', () => {
    expect(lookup(map, 'a', 'X')).toBe('A')
  })

  it('falls back for a key that is simply absent', () => {
    expect(lookup(map, 'zz', 'X')).toBe('X')
  })

  it('falls back for an INHERITED key, which `??` would not', () => {
    for (const key of INHERITED) {
      // The idiom this replaces, shown failing.
      expect(typeof (map as Record<string, unknown>)[key], key).toBe('function')
      expect(lookup(map, key, 'X'), key).toBe('X')
    }
  })

  it('falls back for __proto__ without reading the prototype', () => {
    expect(lookup(map, '__proto__', 'X')).toBe('X')
  })

  it('keeps a legitimately falsy own value rather than taking the fallback', () => {
    // `??` semantics, not `||` — an own '' or 0 is an answer, not a miss.
    expect(lookup({ a: '' }, 'a', 'X')).toBe('')
    expect(lookup({ a: 0 }, 'a', 9)).toBe(0)
  })
})

describe('the callers cannot be handed a function', () => {
  // Each of these takes a key that a crafted resume/view JSON can name, and
  // each used to index its map directly.

  it('export chrome returns a string, never a function body', () => {
    for (const key of INHERITED) {
      expect(typeof presentLabel(key), key).toBe('string')
      expect(presentLabel(key), key).not.toContain('native code')
      expect(fmtYears(3, key), key).not.toContain('native code')
      // Dates render through the month table keyed by the same locale. The
      // miss here is not a function body but an INDEX INTO one: MONTH_ABBR
      // ['toString'] is a function, and [2] on a function is undefined, so an
      // unguarded read prints "undefined 2024". Assert the English fallback
      // itself — "no 'native code'" passes on that broken output.
      expect(fmtDate({ year: 2024, month: 3 }, 'month-year', key), key).toBe('Mar 2024')
    }
  })

  it('style tokens stay numeric under an inherited enum value', () => {
    for (const key of INHERITED) {
      const t = deriveTokens({
        ...DEFAULT_VIEW_STYLE, density: key, body_size: key, page_margin: key,
      } as unknown as ViewStyle)
      expect(typeof t.lineHeight, key).toBe('number')
      expect(Number.isFinite(t.lineHeight), key).toBe(true)
      expect(Number.isFinite(t.bodyFontSizePt), key).toBe(true)
      expect(Number.isFinite(t.itemGapTwips), key).toBe(true)
      expect(typeof t.pagePadCss, key).toBe('string')

      const d = dividerSpec({ item_divider: true, divider_style: key as never }, '002E6E')
      expect(typeof d.weightPt, key).toBe('number')
      expect(typeof d.kind, key).toBe('string')

      expect(typeof bulletGlyph({ item_bullets: true, bullet_style: key as never }), key).toBe('string')
    }
  })

  it('the layout and plan helpers return usable values, not functions', () => {
    for (const key of INHERITED) {
      // A function here was a TypeError at `.map(…)`, i.e. a crafted view
      // crashed the exporter instead of falling back to a default layout.
      expect(Array.isArray(slotsFor(key as never)), key).toBe(true)
      expect(typeof renderKeyFor(key), key).toBe('string')
      expect(Array.isArray(extrasFor(key)), key).toBe(true)
      expect(sectionIconSvg(key, '002E6E'), key).toBeNull()
    }
  })
})

// A later sweep found four more call sites still indexing their map directly.
// Three were the same one-liner copied around (`LOCALE_LABELS[c]?.name ?? c`),
// which is why there is now one `localeName` for all of them.
describe('the locale and sort helpers cannot be handed a function', () => {
  it('localeName falls back to the bare code', () => {
    for (const key of INHERITED) {
      // The live case is `constructor`: `LOCALE_LABELS['constructor'].name` is
      // 'Object', so the optional chain never fires, the `?? code` fallback
      // never runs, and 'Object' is laundered into a prompt as a language name.
      // The other inherited names alias their own `.name`, which is how this
      // hid — it looked correct for six keys out of seven.
      expect(localeName(key), key).toBe(key)
    }
    expect(localeName('en')).toBe('English')
    expect(localeName('zz')).toBe('zz')
  })

  it('availableSortModes offers only the two universal modes', () => {
    // Unlike localeName this one is a CONSISTENCY fix, not a live bug: the
    // function read out of DATE_CAPS has no `.start`/`.end`/`.single`, so the
    // old direct index already degraded correctly. Pinned because that is an
    // accident of which sub-fields happen to exist on Function.prototype — add
    // a `name` or a `length` cap to DATE_CAPS and the accident stops holding.
    for (const key of INHERITED) {
      expect(availableSortModes(key), key).toEqual(['custom', 'alpha'])
    }
    expect(availableSortModes('projects')).toEqual(
      ['custom', 'alpha', 'start', 'start_asc', 'end', 'end_asc'],
    )
  })
})

// A locale code is data too: it comes from a resume's stored
// `supported_locales`, which an import, a sync file or another member's save
// can set to anything.
describe('a localized value cannot be read through an inherited key', () => {
  it('resolve answers with a string for every inherited name', () => {
    for (const key of INHERITED) {
      expect(resolve({ en: 'Text' }, key), key).toBe('Text')
      expect(resolve({ no: 'Tekst' }, key, key), key).toBe('Tekst')
      expect(resolve({}, key), key).toBe('')
    }
    expect(resolve({ en: 'Text', no: 'Tekst' }, 'no')).toBe('Tekst')
  })

  it('resolve skips a stored value that is not a string', () => {
    const hostile = { en: 42, no: { nested: true }, se: 'Text' } as unknown as Record<string, string>
    expect(resolve(hostile, 'en')).toBe('Text')
  })

  it('headerFieldLabel survives an inherited locale and a label that is not an object', () => {
    const field = defaultHeaderFields()[0]
    for (const key of INHERITED) expect(typeof headerFieldLabel(field, key), key).toBe('string')
    const broken = { ...field, label: 'not an object' } as unknown as typeof field
    expect(typeof headerFieldLabel(broken, 'en')).toBe('string')
  })

  it('withHeaderDefaults reads a field list that is not a list of fields as absent', () => {
    const fromString = withHeaderDefaults({ fields: 'abc' } as unknown as Parameters<typeof withHeaderDefaults>[0])
    expect(fromString.fields.map((f) => f.key)).toEqual(defaultHeaderFields().map((f) => f.key))
    const real = defaultHeaderFields()[0]
    const mixed = withHeaderDefaults({ fields: [null, 7, real] } as unknown as Parameters<typeof withHeaderDefaults>[0])
    expect(mixed.fields.every((f) => typeof f.key === 'string')).toBe(true)
    expect(mixed.fields[0]).toBe(real)
  })

  it('remapCanonicalIds clears a link whose id is an inherited name instead of adopting the prototype', () => {
    const store = { ...emptyStore(), skills: [makeSkill({ canonical_id: '__proto__' }), makeSkill({ id: 's2', canonical_id: 'toString' })] }
    const out = remapCanonicalIds(store, {})
    expect(out.skills.map((s) => s.canonical_id)).toEqual([null, null])
  })
})
