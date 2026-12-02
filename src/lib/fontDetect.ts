/**
 * Is a font installed on THIS computer? Used to show a view's "Install this
 * font" link only when Word would actually be missing it.
 *
 * The browser has no plain "list installed fonts" call that works everywhere
 * (the Local Font Access API is Chromium-only and asks for a permission), so
 * this measures instead: text drawn in "Family, fallback" is compared with the
 * fallback alone, for three fallbacks. A different width anywhere means the
 * family exists. The measuring happens in a blank iframe, because the app's
 * own page self-hosts two of the brand fonts as web fonts — measured there,
 * they would always look installed.
 *
 * The answer can only err one way. Safari reports system fonts only and hides
 * fonts the user installed, and a browser hardened against fingerprinting may
 * hide more; both read as "not installed", which shows the link — exactly the
 * behaviour before this check existed. It never hides a link for a font that
 * is missing. `null` means the check could not run at all (no DOM, no canvas).
 */

import { fontInstallInfo } from './fonts'

const PROBE = 'mmmmmmmmmmlli1WQ@#&'
const BASES = ['monospace', 'serif', 'sans-serif'] as const

/** A found font stays found; a missing one is re-checked, since it may be installed meanwhile. */
const RECHECK_MS = 10_000
const cache = new Map<string, { installed: boolean; at: number }>()

type ContextFactory = (doc: Document) => CanvasRenderingContext2D | null
const realContext: ContextFactory = (doc) => doc.createElement('canvas').getContext('2d')
let makeContext: ContextFactory = realContext

export function isFontInstalled(family: string, now: number = Date.now()): boolean | null {
  const hit = cache.get(family)
  if (hit && (hit.installed || now - hit.at < RECHECK_MS)) return hit.installed
  const installed = measure(family)
  if (installed !== null) cache.set(family, { installed, at: now })
  return installed
}

function measure(family: string): boolean | null {
  if (typeof document === 'undefined' || !document.body) return null
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.tabIndex = -1
  frame.style.cssText = 'position:absolute;width:0;height:0;border:0;visibility:hidden'
  document.body.appendChild(frame)
  try {
    const doc = frame.contentDocument
    let ctx: CanvasRenderingContext2D | null = null
    try { ctx = doc ? makeContext(doc) : null } catch { ctx = null }
    if (!ctx) return null
    // The family name is quoted for the CSS font shorthand; a quote or a
    // backslash inside it would end the string early, so those go.
    const quoted = `"${family.replace(/["\\]/g, '')}"`
    const width = (font: string): number => { ctx.font = font; return ctx.measureText(PROBE).width }
    return BASES.some((base) => width(`72px ${quoted}, ${base}`) !== width(`72px ${base}`))
  } finally {
    frame.remove()
  }
}

/** Test seam: forget what was measured. */
export function __resetFontDetectForTests(): void { cache.clear(); makeContext = realContext }

/** Test seam: jsdom has no canvas, and the frame's canvas belongs to the frame's own window. */
export function __setMeasureContextForTests(factory: ContextFactory): void { makeContext = factory }

/**
 * The install links worth showing for these catalog font ids: one per font,
 * and none for a font this computer already has. A font the check cannot see
 * (see above) keeps its link.
 */
export function neededFontInstalls(ids: readonly string[]): Array<{ label: string; url: string }> {
  const seen = new Set<string>()
  const out: Array<{ label: string; url: string }> = []
  for (const id of ids) {
    const f = fontInstallInfo(id)
    if (!f || seen.has(f.url)) continue
    seen.add(f.url)
    if (isFontInstalled(f.family) === true) continue
    out.push({ label: f.label, url: f.url })
  }
  return out
}
