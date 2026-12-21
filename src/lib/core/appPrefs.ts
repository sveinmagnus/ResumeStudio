/**
 * Client-only app preferences (localStorage) — presentation choices that aren't
 * resume data and aren't server/platform/env settings. Currently the app-wide DEFAULT
 * fonts a view inherits when its own font is left on "inherit".
 *
 * Kept out of the pure export libs: components read the value and pass it into
 * the (pure) renderers, so exports stay deterministic and jsdom-testable.
 */

import { CATALOG_DEFAULT_FONTS, type GlobalFonts } from '../views/fonts'

const KEY = 'rs.defaultFonts'
const EVENT = 'rs-default-fonts-changed'

/** The app-wide default heading + body fonts (brand defaults when unset). */
export function getDefaultFonts(): GlobalFonts {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return CATALOG_DEFAULT_FONTS
    const o = JSON.parse(raw) as Partial<GlobalFonts>
    return {
      heading: typeof o.heading === 'string' ? o.heading : CATALOG_DEFAULT_FONTS.heading,
      body: typeof o.body === 'string' ? o.body : CATALOG_DEFAULT_FONTS.body,
    }
  } catch {
    return CATALOG_DEFAULT_FONTS
  }
}

/** Persist the default fonts and notify listeners (so open previews refresh). */
export function setDefaultFonts(fonts: GlobalFonts): void {
  try { localStorage.setItem(KEY, JSON.stringify(fonts)) } catch { /* storage disabled */ }
  try { window.dispatchEvent(new CustomEvent(EVENT)) } catch { /* non-DOM env */ }
}

/**
 * The pause between requests in a bulk AI run: 'auto' (paced for the
 * provider's known free-tier limit) or a fixed number of seconds. A client
 * preference because the client is what paces the run.
 */
export type BulkPacing = 'auto' | number

const PACING_KEY = 'rs.bulkPacing'
/** The fixed choices offered, in seconds. */
export const BULK_PACING_CHOICES = [0, 2, 5, 10, 30] as const

export function getBulkPacing(): BulkPacing {
  try {
    const raw = localStorage.getItem(PACING_KEY)
    const n = raw === null || raw.trim() === '' ? NaN : Number(raw)
    return Number.isFinite(n) && n >= 0 && n <= 120 ? n : 'auto'
  } catch {
    return 'auto'
  }
}

export function setBulkPacing(v: BulkPacing): void {
  try {
    if (v === 'auto') localStorage.removeItem(PACING_KEY)
    else localStorage.setItem(PACING_KEY, String(v))
  } catch { /* storage disabled */ }
}

/** A pane width the user dragged to, kept per browser like the other display preferences. */
export type PaneWidthName = 'preview' | 'dock'

const WIDTH_KEYS: Record<PaneWidthName, string> = { preview: 'rs.previewWidth', dock: 'rs.dockWidth' }

/** Null when never set (the pane then picks its own default). */
export function getPaneWidth(name: PaneWidthName): number | null {
  try {
    const raw = localStorage.getItem(WIDTH_KEYS[name])
    const n = raw === null || raw.trim() === '' ? NaN : Number(raw)
    return Number.isFinite(n) && n > 0 && n < 10_000 ? Math.round(n) : null
  } catch {
    return null
  }
}

export function setPaneWidth(name: PaneWidthName, width: number): void {
  try { localStorage.setItem(WIDTH_KEYS[name], String(Math.round(width))) } catch { /* storage disabled */ }
}

/** Subscribe to default-font changes; returns an unsubscribe function. */
export function onDefaultFontsChanged(cb: () => void): () => void {
  const handler = () => cb()
  window.addEventListener(EVENT, handler)
  return () => window.removeEventListener(EVENT, handler)
}
