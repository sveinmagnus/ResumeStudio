import { useEffect, useMemo, useState } from 'react'
import { getDefaultFonts, onDefaultFontsChanged } from '../../lib/core/appPrefs'
import { fontById } from '../../lib/views/fonts'
import { defaultLineBudget, lineFit, type MeasurePt } from '../../lib/editor/lineFit'

let ctx: OffscreenCanvasRenderingContext2D | null | undefined

/** Canvas text measurement in points; null where there is no canvas (jsdom). */
const measureWithCanvas: MeasurePt = (text, budget) => {
  if (ctx === undefined) {
    try { ctx = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(1, 1).getContext('2d') : null } catch { ctx = null }
  }
  if (!ctx) return null
  ctx.font = `${budget.sizePt}pt ${budget.fontCss}`
  return ctx.measureText(text).width * 0.75
}

/**
 * The "fits one export line" hint under a short-description column: characters
 * used against the suggested budget for the master font and size, and a
 * warning once the text would wrap. Advisory only; nothing is cut.
 */
export function LineFitCounter({ id, text }: { id: string; text: string }) {
  const [fonts, setFonts] = useState(getDefaultFonts)
  const [, setFontsLoaded] = useState(0)
  useEffect(() => onDefaultFontsChanged(() => setFonts(getDefaultFonts())), [])
  useEffect(() => {
    let live = true
    // A self-hosted font measured before it loads reads as its fallback's widths,
    // so measure again once the page's fonts are in.
    void document.fonts?.ready.then(() => { if (live) setFontsLoaded((n) => n + 1) })
    return () => { live = false }
  }, [])

  const budget = useMemo(() => defaultLineBudget(fonts), [fonts])
  const fit = lineFit(text, budget, measureWithCanvas)
  const fontLabel = fontById(fonts.body).label.replace(/ \(brand\)$/, '')
  const basis = `One line at ${fontLabel} ${budget.sizePt} pt, the size a full item's description prints in, across an A4 page with normal margins. A view with another font, size or margin fits a different amount.`

  return (
    <div id={id} className={`lf-count${fit.over ? ' lf-over' : ''}`} title={basis}>
      <span>{fit.chars} / ~{fit.maxChars}</span>
      <span className="sr-only"> characters, suggested for one export line.</span>
      {fit.over && <span> · about {fit.lines} lines</span>}
      <style>{`
        .lf-count {
          align-self: flex-end; font-size: 11px; line-height: 1.3;
          color: var(--ink-faint); font-variant-numeric: tabular-nums;
        }
        .lf-count.lf-over { color: var(--warn-ink); font-weight: 600; }
      `}</style>
    </div>
  )
}
