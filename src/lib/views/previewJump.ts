/**
 * Jumping the view editor's live preview to one section, or one item in it.
 * The preview document marks every printed section with `data-section="<key>"`
 * and every printed item with `data-item="<id>"` (lib/export/viewHtml); the
 * editor scrolls the preview's window from outside, because the sandboxed
 * preview runs no script of its own.
 *
 * A change to a section's settings shows the section only when it is not
 * already on screen; turning an item on or off shows that item, or the
 * nearest one still printed when it has gone.
 */

export const SECTION_ANCHOR_ATTR = 'data-section'
export const ITEM_ANCHOR_ATTR = 'data-item'

/** A place to show: a section, and optionally the items to look for in it, nearest first. */
export interface JumpTarget { key: string; items?: readonly string[] }

/** Item ids are data: only the id shapes the app writes are looked up, never a crafted selector. */
const ITEM_ID = /^[A-Za-z0-9_-]{1,80}$/

/** Room left above a shown item, so the end of the one before it gives context. */
const ITEM_MARGIN_PX = 48

/** At least this much of a section on screen counts as already showing it. */
const SHOWING_MIN_PX = 48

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
  const el = sectionEl(doc, key)
  if (!el) return null
  const scrollY = doc.defaultView?.scrollY ?? 0
  return Math.max(0, Math.round(el.getBoundingClientRect().top + scrollY - JUMP_MARGIN_PX))
}

function sectionEl(doc: Document, key: string): Element | null {
  return /^[a-z_]+$/.test(key) ? doc.querySelector(`[${SECTION_ANCHOR_ATTR}="${key}"]`) : null
}

/**
 * The ids to look for after `id` was turned on or off in a list shown in
 * `order`: the item itself, then the ones after it, then the ones before it,
 * nearest first. An item turned off is gone from the preview; its neighbour
 * marks the place.
 */
export function itemJumpCandidates(order: readonly string[], id: string): string[] {
  const i = order.indexOf(id)
  if (i < 0) return [id]
  return [id, ...order.slice(i + 1), ...order.slice(0, i).reverse()]
}

/** Whether a readable part of the section shows in the preview window now. */
export function sectionShowing(win: Window | null | undefined, key: string): boolean {
  try {
    const el = win?.document ? sectionEl(win.document, key) : null
    if (!win || !el) return false
    const r = el.getBoundingClientRect()
    const shown = Math.min(r.bottom, win.innerHeight) - Math.max(r.top, 0)
    return shown >= Math.min(r.height, SHOWING_MIN_PX)
  } catch {
    return false
  }
}

/**
 * Scroll a preview window to the first of `ids` that section `key` prints,
 * unless that item is already fully in view. Only that section is searched: a
 * promoted project prints under Projects too, with the same id. Returns the
 * offset it is at, or null when the section prints none of the items.
 */
export function scrollPreviewToItem(
  win: Window | null | undefined, key: string, ids: readonly string[], smooth: boolean,
): number | null {
  try {
    const section = win?.document ? sectionEl(win.document, key) : null
    if (!win || !section) return null
    for (const id of ids) {
      if (!ITEM_ID.test(id)) continue
      const el = section.querySelector(`[${ITEM_ANCHOR_ATTR}="${id}"]`)
      if (!el) continue
      const r = el.getBoundingClientRect()
      if (r.top >= 0 && r.bottom <= win.innerHeight) return Math.round(win.scrollY)
      const top = Math.max(0, Math.round(r.top + win.scrollY - ITEM_MARGIN_PX))
      win.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' })
      return top
    }
    return null
  } catch {
    return null
  }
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
