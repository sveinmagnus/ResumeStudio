/**
 * The live-preview machinery behind the view editor: the debounced HTML
 * rebuild, the pop-out window, the iframe measurement and the two page counts.
 *
 * This was ~120 lines of interleaved effects and refs inside ViewEditor, which
 * made a 1100-line component harder to read than the feature warrants. None of
 * it touches the editor's own state, so it lifts out cleanly.
 *
 * Two page counts, deliberately:
 *   estimate — the preview iframe's height / an A4 page. Instant and free, but
 *              it measures the HTML render, not the PDF, so it is only a
 *              ballpark (13 vs a true 10 on a real CV).
 *   exact    — pdfmake's real pagination (lazy, debounced, ~2 MB the first
 *              time). The truth, and what the page limit + AI advice run on.
 * The estimate paints immediately and is labelled "≈"; the exact count
 * replaces it when it lands — and is only computed when the view has a page
 * limit or a spill fit to feed (lib/views/pageBreaks → wantsExactPages).
 */
import { useEffect, useRef, useState, type RefObject } from 'react'
import type { ResumeStore, ResumeView } from '../../../../shared/types'
import { buildViewHtml } from '../../../lib/export/viewHtml'
import { NO_FIT, sameFit, wantsExactPages, type SpillFit } from '../../../lib/views/pageBreaks'
import type { GlobalFonts } from '../../../lib/views/fonts'
import { prefersSmoothScroll, scrollPreviewToItem, scrollPreviewToSection, sectionShowing, type JumpTarget } from '../../../lib/views/previewJump'

/** A4 height at 96 dpi — rough; web fonts shift things slightly. */
const A4_PX = 1123
/** How often to check whether a pop-out window was closed from its title bar. */
const POPOUT_POLL_MS = 800
/** Debounce before rebuilding the preview HTML. */
const REBUILD_MS = 250
/** Debounce before the (expensive) real pagination. */
const EXACT_PAGES_MS = 700
/**
 * How long a requested jump waits for its rebuilt document. Past it the jump is
 * dropped, so an unrelated later rebuild never yanks the preview to it.
 */
const PENDING_JUMP_MS = 3000

export interface ViewPreview {
  html: string
  // Nullable because that is what `useRef<T>(null)` actually holds: null until
  // React attaches the node, and again after unmount. React 19's types stopped
  // hiding that behind a non-null RefObject.
  iframeRef: RefObject<HTMLIFrameElement | null>
  /** Best available page count: the exact one if it has landed, else the estimate. */
  pageCount: number | null
  /** The exact count alone — null until pdfmake has run. */
  exactPages: number | null
  /** The inline pane is on screen: the user wants it AND there is room for it. */
  showPreview: boolean
  /** The user's own show/hide choice, kept while the pane is out of room. */
  wantPreview: boolean
  setShowPreview: (v: boolean | ((p: boolean) => boolean)) => void
  poppedOut: boolean
  /** Open the preview in its own window. Returns false if the pop-up was blocked. */
  popOut: () => boolean
  /** Close that window and bring the inline pane back. */
  popIn: () => void
  /**
   * After a change to a section's config: show that section once the rebuilt
   * preview loads (and, with `now`, at once in the document showing, for a
   * change whose rebuild may already have landed), unless it is on screen
   * already. With `items` (an item turned on or off, then its neighbours,
   * nearest first) show the first of those still printed instead. Ignored
   * while no preview is on screen.
   */
  jumpAfterRebuild: (sectionKey: string, now?: boolean, items?: readonly string[]) => void
  /** Show a section now, bringing the inline preview back if it was hidden. */
  showSection: (sectionKey: string) => void
}

interface JumpRefs {
  iframeRef: RefObject<HTMLIFrameElement | null>
  scrollRef: RefObject<number>
}

/** Jump one preview window; a jump in the inline frame becomes its kept position. */
function jumpIn(
  { iframeRef, scrollRef }: JumpRefs, win: Window | null | undefined, target: JumpTarget,
  smooth = prefersSmoothScroll(window),
): boolean {
  if (!win) return false
  const top = (target.items?.length ? scrollPreviewToItem(win, target.key, target.items, smooth) : null)
    ?? scrollPreviewToSection(win, target.key, smooth)
  if (top === null) return false
  if (win === iframeRef.current?.contentWindow) scrollRef.current = top
  return true
}

interface PendingJump extends JumpTarget { at: number }

/** The jump still waiting to be shown, if it is not stale; clears it when `take`. */
function freshJump(ref: RefObject<PendingJump | null>, take: boolean): PendingJump | null {
  const p = ref.current
  if (take) ref.current = null
  return p && Date.now() - p.at < PENDING_JUMP_MS ? p : null
}

/** Whether enough of the element shows in the browser window to read a section in it. */
function inViewport(el: Element): boolean {
  const r = el.getBoundingClientRect()
  const shown = Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0)
  return shown >= Math.min(r.height / 2, 240)
}

function popoutWindow(popoutRef: RefObject<Window | null>): Window | null {
  const win = popoutRef.current
  return win && !win.closed ? win : null
}

export function useViewPreview(
  data: ResumeStore,
  view: ResumeView,
  exportLocale: string,
  globalFonts: GlobalFonts,
  /** False when the editor is too narrow for a preview column (lib/editor/paneLayout). */
  room = true,
): ViewPreview {
  const [html, setHtml] = useState(() => buildViewHtml(data, view, exportLocale, globalFonts))
  const [pageEstimate, setPageEstimate] = useState<number | null>(null)
  const [exactPages, setExactPages] = useState<number | null>(null)
  // The spill fit the exact layout found for the view's page breaks, so the
  // preview shows the same tightening the PDF and Word file will carry.
  const [fit, setFit] = useState<SpillFit>(NO_FIT)
  const [wantPreview, setShowPreview] = useState(true)
  const showPreview = wantPreview && room
  // Kept as STATE (not just the ref) so the toolbar can flip Pop out / Pop in,
  // and so an externally-closed window re-enables popping out. Independent of
  // showPreview: the inline pane can be shown or hidden either way.
  const [poppedOut, setPoppedOut] = useState(false)

  const iframeRef = useRef<HTMLIFrameElement>(null)
  const popoutRef = useRef<Window | null>(null)
  // Preserved across rebuilds so tweaking a control doesn't fling the preview
  // back to the top of the résumé.
  const scrollRef = useRef(0)
  // A section to show instead of restoring scrollRef: set by a jump, consumed
  // by the next load. `jumpedRef` re-pins it once web fonts have settled.
  const pendingJumpRef = useRef<PendingJump | null>(null)
  const jumpedRef = useRef<PendingJump | null>(null)
  const htmlRef = useRef(html)
  useEffect(() => { htmlRef.current = html }, [html])

  useEffect(() => {
    const t = window.setTimeout(() => {
      const next = buildViewHtml(data, view, exportLocale, globalFonts, fit)
      // An identical document never reloads, so a jump waiting for the load
      // is done on the document already showing.
      const jump = next === htmlRef.current ? freshJump(pendingJumpRef, true) : null
      if (jump) {
        jumpIn({ iframeRef, scrollRef }, iframeRef.current?.contentWindow, jump)
        jumpIn({ iframeRef, scrollRef }, popoutWindow(popoutRef), jump)
      }
      setHtml(next)
    }, REBUILD_MS)
    return () => window.clearTimeout(t)
  }, [data, view, exportLocale, globalFonts, fit])

  // Keep a popped-out window in sync with the live HTML.
  useEffect(() => {
    const win = popoutRef.current
    if (win && !win.closed) {
      win.document.open()
      win.document.write(html)
      win.document.close()
      // The inline frame, if shown, consumes the jump when it loads.
      const jump = freshJump(pendingJumpRef, !iframeRef.current)
      if (jump) jumpIn({ iframeRef, scrollRef }, win, jump)
    }
  }, [html])

  // Close the pop-out when leaving the view editor.
  useEffect(() => () => { popoutRef.current?.close() }, [])

  // A window closed from its own title bar fires no event in the opener, so
  // poll while popped out: once it's gone, drop back to the "Pop out"
  // affordance so the button never lies and popping out again works.
  useEffect(() => {
    if (!poppedOut) return
    const id = window.setInterval(() => {
      if (!popoutRef.current || popoutRef.current.closed) {
        popoutRef.current = null
        setPoppedOut(false)
      }
    }, POPOUT_POLL_MS)
    return () => window.clearInterval(id)
  }, [poppedOut])

  // Measure the rendered height, and keep the user's scroll position.
  //
  // One listener per iframe ELEMENT, serving every document loaded into it:
  // a srcdoc load can fire during React's commit, before an effect keyed on
  // the html would have re-attached, and a per-html listener's cleanup then
  // dropped the jump it had just begun.
  useEffect(() => {
    const iframe = iframeRef.current
    if (!iframe) return
    let refine: number | undefined
    const measure = () => {
      const body = iframe.contentDocument?.body
      if (!body) return
      setPageEstimate(Math.max(1, Math.ceil(body.scrollHeight / A4_PX)))
    }
    const restoreScroll = () => {
      try { iframe.contentWindow?.scrollTo(0, scrollRef.current) } catch { /* jsdom / cross-origin */ }
    }
    const onLoad = () => {
      const win = iframe.contentWindow
      if (win) {
        // Reapply the saved offset, then track scrolling on the freshly-loaded
        // document (the old window's listeners died with it).
        restoreScroll()
        win.addEventListener('scroll', () => { scrollRef.current = win.scrollY }, { passive: true })
        // A requested jump overrides the kept position, deliberately. One not
        // yet re-pinned carries over to a document that replaced its own (a
        // second rebuild right behind the first), within the same time limit.
        const jump = freshJump(pendingJumpRef, true) ?? freshJump(jumpedRef, true)
        if (jump && jumpIn({ iframeRef, scrollRef }, win, jump)) jumpedRef.current = jump
      }
      measure()
      // Web fonts settle after load and shift the layout; re-measure and re-pin
      // the scroll (or the jumped-to section) once heights are final.
      if (refine !== undefined) window.clearTimeout(refine)
      refine = window.setTimeout(() => {
        measure()
        const jumped = jumpedRef.current
        jumpedRef.current = null
        if (jumped === null) { restoreScroll(); return }
        // Re-pinned instantly, after the fonts: a fresh frame's font load
        // relays it out, which cancels a smooth scroll part-way.
        const doc = iframe.contentDocument
        const repin = () => {
          if (iframe.contentDocument !== doc) return
          if (!jumpIn({ iframeRef, scrollRef }, iframe.contentWindow, jumped, false)) restoreScroll()
        }
        if (doc?.fonts?.status === 'loading') void doc.fonts.ready.then(repin)
        else repin()
      }, 400)
    }
    iframe.addEventListener('load', onLoad)
    // A pane shown again may have loaded its document before this ran.
    if (iframe.contentWindow?.location.href === 'about:srcdoc' && iframe.contentDocument?.readyState === 'complete') onLoad()
    return () => {
      iframe.removeEventListener('load', onLoad)
      if (refine !== undefined) window.clearTimeout(refine)
      jumpedRef.current = null
    }
    // showPreview: a pane shown again mounts a new iframe that needs the listener.
  }, [showPreview])

  // The real pagination, debounced well behind the preview: it lazy-loads
  // pdfmake and lays the whole document out, so it must never run per
  // keystroke. Stale replies are dropped — a fast edit after a slow layout
  // would otherwise show the previous view's count.
  //
  // Only when something reads it (wantsExactPages): a page limit or a spill
  // fit. Otherwise the toolbar shows the estimate and no layout runs.
  const exactWanted = wantsExactPages(view)
  useEffect(() => {
    if (!exactWanted) {
      setExactPages(null)
      setFit(NO_FIT)
      return
    }
    let alive = true
    const t = window.setTimeout(() => {
      // Dynamic import: pdfExporter pulls in pdfmake, which must never join the
      // always-loaded bundle (CLAUDE.md §11).
      void import('../../../lib/export/pdfExporter')
        .then(({ fitPdfLayout }) => fitPdfLayout(data, view, exportLocale, globalFonts))
        .then((r) => {
          if (!alive) return
          setExactPages(r.pages)
          // Keep the same object when nothing changed, or every count would
          // rebuild the preview for no reason.
          setFit((prev) => (sameFit(prev, r.fit) ? prev : r.fit))
        })
        // A failed count isn't worth an error in the user's face — the estimate
        // stays on screen and the export button is unaffected.
        .catch(() => { if (alive) setExactPages(null) })
    }, EXACT_PAGES_MS)
    return () => { alive = false; window.clearTimeout(t) }
  }, [data, view, exportLocale, globalFonts, exactWanted])

  const popOut = (): boolean => {
    const win = window.open('', 'rs-view-preview', 'width=900,height=1200')
    if (!win) return false
    popoutRef.current = win
    win.document.open()
    win.document.write(html)
    win.document.close()
    win.focus()
    setPoppedOut(true)
    // Popping out reclaims the editor width by default; the inline preview can
    // be brought back at any time, even while the window is open.
    setShowPreview(false)
    return true
  }

  const popIn = () => {
    popoutRef.current?.close()
    popoutRef.current = null
    setPoppedOut(false)
    setShowPreview(true)
  }

  const jumpAfterRebuild = (sectionKey: string, now = false, items?: readonly string[]) => {
    const inline = showPreview ? iframeRef.current?.contentWindow : null
    const popout = popoutWindow(popoutRef)
    if (!inline && !popout) return
    // A setting changed on a section already in view: the reader is looking at
    // it, so the preview stays where it is (the rebuild keeps the offset).
    if (!items?.length && (sectionShowing(inline, sectionKey) || sectionShowing(popout, sectionKey))) {
      pendingJumpRef.current = null
      return
    }
    const target: JumpTarget = { key: sectionKey, ...(items?.length ? { items } : {}) }
    pendingJumpRef.current = { ...target, at: Date.now() }
    if (!now) return
    jumpIn({ iframeRef, scrollRef }, inline, target)
    jumpIn({ iframeRef, scrollRef }, popout, target)
  }

  const showSection = (sectionKey: string) => {
    jumpIn({ iframeRef, scrollRef }, popoutWindow(popoutRef), { key: sectionKey })
    if (!showPreview) {
      pendingJumpRef.current = { key: sectionKey, at: Date.now() }
      setShowPreview(true)
      return
    }
    const iframe = iframeRef.current
    if (!iframe) return
    // A pane partly scrolled out of view (a short window) is brought back by
    // an explicit request. Instantly and only
    // when needed: a smooth page scroll would cancel the frame's own.
    if (!inViewport(iframe)) iframe.scrollIntoView?.({ block: 'nearest' })
    jumpIn({ iframeRef, scrollRef }, iframe.contentWindow, { key: sectionKey })
  }

  return {
    html,
    iframeRef,
    pageCount: exactPages ?? pageEstimate,
    exactPages,
    showPreview,
    wantPreview,
    setShowPreview,
    poppedOut,
    popOut,
    popIn,
    jumpAfterRebuild,
    showSection,
  }
}
