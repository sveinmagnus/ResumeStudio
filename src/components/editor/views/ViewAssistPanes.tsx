/**
 * The two assists that read a view beside a posting, as toolbar buttons and the
 * side panes they open: Re-tailor and Interview brief.
 *
 * Like the keyword check, a pane mounts on first open and is only hidden when
 * closed, so the pasted posting survives closing it to edit something, and it
 * lives in the shell's dock, so leaving the view editor closes it.
 */

import { lazy, Suspense, useEffect, useLayoutEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { MessageCircleQuestion, Wand2 } from 'lucide-react'
import { useStore } from '../../../store/useStore'
import { useSidePane } from '../../../store/useSidePane'
import { REVEAL_FRESH_MS, useAdvisors } from '../../../store/useAdvisors'
import type { ResumeView } from '../../../../shared/types'
import { SIDE_DOCK_SLOT_ID } from '../../layout/headerSlot'
import { SidePane } from '../../layout/SideDock'

const InterviewBriefPanel = lazy(() => import('./InterviewBriefPanel').then((m) => ({ default: m.InterviewBriefPanel })))
const RetailorPanel = lazy(() => import('./RetailorPanel').then((m) => ({ default: m.RetailorPanel })))

type PaneId = 'retailor' | 'brief'

const PANES: Record<PaneId, { label: string; hint: string; icon: ReactNode }> = {
  retailor: { label: 'Re-tailor', hint: 'Suggest changes to this view for a job posting', icon: <Wand2 size={15} /> },
  brief: { label: 'Interview brief', hint: 'What this view invites an interviewer to ask, and what to have ready', icon: <MessageCircleQuestion size={15} /> },
}
const IDS = Object.keys(PANES) as PaneId[]

export function ViewAssistButtons() {
  const active = useSidePane((s) => s.active)
  const toggle = useSidePane((s) => s.toggle)
  return (
    <>
      {IDS.map((id) => (
        <button key={id} type="button" className="rv-prev-ctrl" onClick={() => toggle(id)} aria-expanded={active === id} title={PANES[id].hint}>
          {PANES[id].icon} {PANES[id].label}
        </button>
      ))}
    </>
  )
}

export function ViewAssistPanes({ view, locale, onUpdate }: {
  view: ResumeView
  /** The language the view is exported in. */
  locale: string
  onUpdate: (patch: Partial<ResumeView>) => void
}) {
  const resumeId = useStore((s) => s.currentResumeId)
  const reveal = useAdvisors((s) => s.reveal)
  const clearReveal = useAdvisors((s) => s.clearReveal)
  const show = useSidePane((s) => s.show)

  // The toast's "Show me" can only open the view; these results are in a pane.
  useEffect(() => {
    if (!reveal || reveal.resumeId !== resumeId || reveal.scope !== view.id) return
    if (reveal.id !== 'retailor' && reveal.id !== 'brief') return
    clearReveal()
    if (Date.now() - reveal.at < REVEAL_FRESH_MS) show(reveal.id)
  }, [reveal, resumeId, view.id, clearReveal, show])

  return (
    <>
      <Pane id="retailor"><RetailorPanel key={view.id} view={view} onUpdate={onUpdate} /></Pane>
      <Pane id="brief"><InterviewBriefPanel key={view.id} view={view} locale={locale} /></Pane>
    </>
  )
}

function Pane({ id, children }: { id: PaneId; children: ReactNode }) {
  const open = useSidePane((s) => s.active === id)
  const close = useSidePane((s) => s.close)
  const [mounted, setMounted] = useState(open)
  if (open && !mounted) setMounted(true)
  useEffect(() => () => close(id), [close, id])
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => { setSlot(document.getElementById(SIDE_DOCK_SLOT_ID)) }, [])

  if (!mounted || !slot) return null
  const { label, icon } = PANES[id]
  return createPortal(
    <SidePane id={id} titleId={`rv-${id}-title`} title={<>{icon} {label}</>} closeLabel={`Close ${label.toLowerCase()}`}>
      <Suspense fallback={null}>{children}</Suspense>
    </SidePane>,
    slot,
  )
}
