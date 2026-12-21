/**
 * The drag handle on the left edge of a right-hand pane: dragging left widens
 * the pane. A focusable `separator`, so the arrow keys resize it too
 * (Shift for bigger steps, Home/End for the limits).
 *
 * Pointer capture keeps the drag alive over the preview's iframe, which would
 * otherwise swallow every move once the pointer crossed into it.
 */

import { useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { clampWidth } from '../../lib/editor/paneLayout'

interface Props {
  label: string
  width: number
  min: number
  max: number
  onResize: (width: number) => void
  /** Once a drag or key press is finished: the moment to persist. */
  onResizeEnd?: (width: number) => void
  className?: string
}

const STEP = 16
const BIG_STEP = 64

export function ResizeHandle({ label, width, min, max, onResize, onResizeEnd, className }: Props) {
  const drag = useRef<{ x: number; width: number; last: number } | null>(null)

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture?.(e.pointerId)
    drag.current = { x: e.clientX, width, last: width }
    document.body.classList.add('rh-dragging')
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    d.last = clampWidth(d.width + (d.x - e.clientX), min, max)
    onResize(d.last)
  }
  const endDrag = () => {
    const d = drag.current
    if (!d) return
    drag.current = null
    document.body.classList.remove('rh-dragging')
    onResizeEnd?.(d.last)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? BIG_STEP : STEP
    let next: number | null = null
    if (e.key === 'ArrowLeft') next = width + step
    else if (e.key === 'ArrowRight') next = width - step
    else if (e.key === 'Home') next = min
    else if (e.key === 'End') next = max
    if (next === null) return
    e.preventDefault()
    const w = clampWidth(next, min, max)
    onResize(w)
    onResizeEnd?.(w)
  }

  return (
    <div
      className={`rh${className ? ` ${className}` : ''}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={Math.round(width)}
      aria-valuemin={Math.round(min)}
      aria-valuemax={Math.round(max)}
      // A focusable separator with a value is the WAI-ARIA window-splitter
      // pattern; the lint rule counts every separator as static.
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- focusable splitter (see above)
      tabIndex={0}
      title={`${label} (drag, or use the arrow keys)`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      onKeyDown={onKeyDown}
    >
      <style>{`
        .rh {
          position: absolute; top: 0; bottom: 0; width: 14px; z-index: 2;
          cursor: col-resize; touch-action: none;
          display: flex; justify-content: center;
        }
        .rh::after {
          content: ''; width: 3px; height: 100%; border-radius: 2px;
          background: transparent; transition: background-color .12s;
        }
        .rh:hover::after, .rh:focus-visible::after { background: var(--accent); }
        body.rh-dragging { cursor: col-resize; user-select: none; }
        body.rh-dragging iframe { pointer-events: none; }
      `}</style>
    </div>
  )
}
