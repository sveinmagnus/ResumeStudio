/**
 * The right-hand dock beside the editor. It sits in the page's flow, so an
 * open pane narrows the editor (and the view editor's preview gives way, see
 * lib/editor/paneLayout) instead of covering it.
 *
 * The dock owns the frame, width and drag handle; a pane owns its content.
 * A page-scoped pane (the view editor's keyword check) portals into the slot
 * so its state lives with the page; an app-wide pane is passed as children.
 * On a narrow screen there is no room beside the editor, so the dock floats
 * over it instead.
 */

import { useEffect, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { useSidePane, type SidePaneId } from '../../store/useSidePane'
import { DOCK_MIN, clampWidth, dockMax } from '../../lib/editor/paneLayout'
import { ResizeHandle } from '../ui/ResizeHandle'
import { SIDE_DOCK_SLOT_ID } from './headerSlot'

function useViewportWidth(): number {
  const [w, setW] = useState(() => (typeof window === 'undefined' ? 1440 : window.innerWidth))
  useEffect(() => {
    const on = () => setW(window.innerWidth)
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])
  return w
}

export function SideDock({ children }: { children?: ReactNode }) {
  const active = useSidePane((s) => s.active)
  const wanted = useSidePane((s) => s.width)
  const setWidth = useSidePane((s) => s.setWidth)
  const saveWidth = useSidePane((s) => s.saveWidth)
  const max = dockMax(useViewportWidth())
  const width = clampWidth(wanted, DOCK_MIN, max)

  return (
    <div className="sd" hidden={!active} style={{ width }}>
      <ResizeHandle
        className="sd-handle"
        label="Side panel width"
        width={width}
        min={DOCK_MIN}
        max={max}
        onResize={setWidth}
        onResizeEnd={saveWidth}
      />
      <div id={SIDE_DOCK_SLOT_ID} className="sd-slot" />
      {children}
      <style>{`
        .sd {
          position: sticky; top: 0; align-self: flex-start; flex: none;
          height: 100vh; z-index: 20;
          background: var(--paper); border-left: 1px solid var(--line);
        }
        .sd[hidden] { display: none; }
        .sd-handle { left: -7px; }
        /* The slot adds no box: a hidden page pane inside it must not push
           the visible one down. */
        .sd-slot { display: contents; }
        @media (max-width: 880px) {
          .sd {
            position: fixed; right: 0; top: 0; bottom: 0; height: auto; z-index: 60;
            width: min(460px, 100vw) !important; box-shadow: var(--shadow-lg);
          }
          .sd-handle { display: none; }
        }
      `}</style>
    </div>
  )
}

interface PaneProps {
  id: SidePaneId
  title: ReactNode
  titleId: string
  closeLabel: string
  children: ReactNode
}

/**
 * What had focus, outside the dock, when a pane was last opened. Shared by the
 * panes: switching from one to the other must not make the first pane's
 * contents the place focus returns to.
 */
let opener: HTMLElement | null = null

/**
 * One pane's frame: heading, close button, scrolling body. Not a dialog: the
 * point of an open pane is to edit beside it, so nothing behind is blocked.
 * Esc closes it while focus is inside, opening it moves focus to it, and
 * closing it hands focus back to where it came from.
 */
export function SidePane({ id, title, titleId, closeLabel, children }: PaneProps) {
  const open = useSidePane((s) => s.active === id)
  const close = useSidePane((s) => s.close)
  const [el, setEl] = useState<HTMLElement | null>(null)
  useEffect(() => {
    if (!el) return
    const active = document.activeElement
    if (open) {
      if (active instanceof HTMLElement && !active.closest('.sd-pane')) opener = active
      el.focus()
      return
    }
    // Hiding the element that holds focus drops it to <body>, and the next Tab
    // would start from the top of the page.
    const lost = active === document.body || el.contains(active)
    if (lost && opener?.isConnected && !opener.closest('[hidden]')) opener.focus()
  }, [open, el])
  return (
    <section
      ref={setEl}
      className="sd-pane"
      hidden={!open}
      tabIndex={-1}
      aria-labelledby={titleId}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close(id) } }}
    >
      <div className="sd-head">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="sd-close" onClick={() => close(id)} aria-label={closeLabel}>
          <X size={16} />
        </button>
      </div>
      {children}
      <style>{`
        .sd-pane {
          height: 100%; overflow-y: auto; overscroll-behavior: contain;
          padding: 16px 18px 24px;
          display: flex; flex-direction: column; gap: 10px;
        }
        .sd-pane[hidden] { display: none; }
        .sd-pane:focus { outline: none; }
        .sd-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
        .sd-head h2 {
          display: flex; align-items: center; gap: 7px; margin: 0;
          font-family: var(--serif); font-weight: 400; font-size: 20px; color: var(--ink);
        }
        .sd-head h2 svg { color: var(--secondary-ink); }
        .sd-close {
          color: var(--ink-faint); padding: 4px; border-radius: var(--r-sm);
          background: none; border: none; cursor: pointer; transition: color .12s, background-color .12s;
        }
        .sd-close:hover { background: var(--paper-sunken); color: var(--ink); }
      `}</style>
    </section>
  )
}
