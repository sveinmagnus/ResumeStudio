/**
 * The AI advisors side pane: the whole-CV advisors, opened from the header.
 *
 * In the side dock rather than on Overview because acting on a finding means
 * going to the item, and the list has to come with you: the pane stays open,
 * with its scroll and its runs, while you move between sections. Mounted on
 * first open and only hidden after, so a half-pasted job posting survives
 * closing it.
 */

import { useState } from 'react'
import { Sparkles } from 'lucide-react'
import { useSidePane } from '../../store/useSidePane'
import { SidePane } from '../layout/SideDock'
import { CvAdvisors } from './CvAdvisors'

export function AdvisorsPane() {
  const open = useSidePane((s) => s.active === 'advisors')
  const [mounted, setMounted] = useState(false)
  if (open && !mounted) setMounted(true)
  if (!mounted) return null
  return (
    <SidePane
      id="advisors"
      titleId="adv-pane-title"
      title={<><Sparkles size={16} /> AI advisors</>}
      closeLabel="Close AI advisors"
    >
      <CvAdvisors />
    </SidePane>
  )
}
