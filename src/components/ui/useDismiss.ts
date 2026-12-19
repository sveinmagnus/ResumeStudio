import { useEffect, useRef, type RefObject } from 'react'

interface DismissOptions {
  /** Also close on a document-level Escape. */
  onEscape?: () => void
  /** With the ref detached, an outside press is ignored instead of dismissing. */
  keepIfDetached?: boolean
}

/**
 * Closes a popover on a `mousedown` outside `ref` (mousedown, not click, so a
 * native <select> or a chip outside doesn't bounce it). Listeners exist only
 * while `open`; the callbacks are read through refs so a new closure never
 * re-registers them.
 */
export function useDismiss(
  open: boolean,
  ref: RefObject<HTMLElement | null>,
  onOutside: () => void,
  { onEscape, keepIfDetached = false }: DismissOptions = {},
) {
  const latest = useRef({ onOutside, onEscape })
  latest.current = { onOutside, onEscape }
  const withEscape = onEscape !== undefined

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const el = ref.current
      if (el ? !el.contains(e.target as Node) : !keepIfDetached) latest.current.onOutside()
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') latest.current.onEscape?.() }
    document.addEventListener('mousedown', onDown)
    if (withEscape) document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      if (withEscape) document.removeEventListener('keydown', onKey)
    }
  }, [open, ref, keepIfDetached, withEscape])
}
