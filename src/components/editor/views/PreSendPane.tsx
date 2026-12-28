/**
 * The pre-send check's toolbar button, and the side pane it opens. Its own
 * file so the check loads when it is first asked for, not with the editor.
 */

import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ShieldCheck } from 'lucide-react'
import { useStore } from '../../../store/useStore'
import { useSidePane, type SidePaneId } from '../../../store/useSidePane'
import { SIDE_DOCK_SLOT_ID } from '../../layout/headerSlot'
import { SidePane } from '../../layout/SideDock'
import type { ResumeView } from '../../../../shared/types'

const PreSendPanel = lazy(() => import('./PreSendPanel').then((m) => ({ default: m.PreSendPanel })))

const PANE: SidePaneId = 'presend'

/**
 * The view whose list an "Open" left behind. Acting on a finding leaves the
 * view editor, which closes its panes; coming back to that view reopens this
 * one, so a list is worked through without finding the button again each time.
 */
let returnTo: string | null = null

export function PreSendButton() {
  const open = useSidePane((s) => s.active === PANE)
  const toggle = useSidePane((s) => s.toggle)
  return (
    <button
      type="button"
      className="rv-prev-ctrl"
      onClick={() => toggle(PANE)}
      aria-expanded={open}
      title="Check what this view prints before you send it: wrong language, hidden client names, impossible dates"
    >
      <ShieldCheck size={15} /> Check before sending
    </button>
  )
}

export function PreSendPane({ view, locale }: { view: ResumeView; locale: string }) {
  const open = useSidePane((s) => s.active === PANE)
  const show = useSidePane((s) => s.show)
  const close = useSidePane((s) => s.close)
  const setActiveSection = useStore((s) => s.setActiveSection)
  const openItem = useStore((s) => s.openItem)
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => { setSlot(document.getElementById(SIDE_DOCK_SLOT_ID)) }, [])

  useEffect(() => {
    if (returnTo === view.id) show(PANE)
    else returnTo = null
  }, [view.id, show])
  // Closed by the person, rather than by leaving: the list is done with.
  const wasOpen = useRef(open)
  useEffect(() => {
    if (wasOpen.current && !open) returnTo = null
    wasOpen.current = open
  }, [open])
  useEffect(() => () => close(PANE), [close])

  const goTo = (section: string, itemId: string | null) => {
    returnTo = view.id
    setActiveSection(section)
    if (itemId) openItem(itemId)
  }

  // Nothing here to keep while closed: the check is worked out from the document.
  if (!slot) return null
  return createPortal(
    <SidePane
      id={PANE}
      titleId="rv-presend-title"
      title={<><ShieldCheck size={16} /> Check before sending</>}
      closeLabel="Close check before sending"
    >
      {open && <Suspense fallback={null}><PreSendPanel view={view} locale={locale} onOpen={goTo} /></Suspense>}
    </SidePane>,
    slot,
  )
}
