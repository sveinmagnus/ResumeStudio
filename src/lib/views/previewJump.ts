/**
 * Jumping the view editor's live preview to one section. The preview document
 * marks every printed section with `data-section="<key>"` (lib/export/viewHtml);
 * the editor scrolls the preview's window to it from outside, because the
 * sandboxed preview runs no script of its own.
 */

export const SECTION_ANCHOR_ATTR = 'data-section'

/** Space left above the section so its heading is not flush with the frame's edge. */
const JUMP_MARGIN_PX = 12

/** Input types whose every keystroke is an edit, so a jump waits for the commit. */
const TYPED_INPUTS = new Set(['text', 'search', 'email', 'url', 'tel', 'number', 'password', ''])

/**
 * Where the section starts in the preview document, in the document's scroll
 * coordinates, or null when it does not print (Off, or nothing left to show).
 * Keys are section keys from the code (lib/core/sections), never data, so the
 * selector needs no escaping; anything else is refused rather than queried.
 */
export function sectionAnchorTop(doc: Document, key: string): number | null {
  if (!/^[a-z_]+$/.test(key)) return null
  const el = doc.querySelector(`[${SECTION_ANCHOR_ATTR}="${key}"]`)
  if (!el) return null
  const scrollY = doc.defaultView?.scrollY ?? 0
  return Math.max(0, Math.round(el.getBoundingClientRect().top + scrollY - JUMP_MARGIN_PX))
}

/**
 * Scroll a preview window so `key` sits at its top. Returns the offset it went
 * to (so the caller can keep it across rebuilds), or null when the section is
 * not in that document or the window cannot be reached.
 */
export function scrollPreviewToSection(win: Window | null | undefined, key: string, smooth: boolean): number | null {
  try {
    const doc = win?.document
    if (!win || !doc) return null
    const top = sectionAnchorTop(doc, key)
    if (top === null) return null
    win.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' })
    return top
  } catch {
    return null
  }
}

/** Smooth scrolling unless the person asked the system for reduced motion. */
export function prefersSmoothScroll(win: Window): boolean {
  return !(win.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)
}

/**
 * Whether a change made while `el` has focus is typing: a text field, a text
 * area or editable rich text. Those changes jump the preview once, when the
 * field loses focus, instead of on every keystroke.
 */
export function isTextEntry(el: Element | null): boolean {
  if (!el) return false
  const tag = el.tagName
  if (tag === 'TEXTAREA') return true
  if (tag === 'INPUT') return TYPED_INPUTS.has((el.getAttribute('type') ?? '').toLowerCase())
  return (el as HTMLElement).isContentEditable === true || el.getAttribute('contenteditable') === 'true'
}
