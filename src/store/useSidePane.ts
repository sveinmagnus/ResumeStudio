/**
 * Which pane the side dock shows, and how wide it is.
 *
 * One pane at a time: two docked panes beside the editor and a preview would
 * leave the editor nothing. A pane that is switched away from keeps its own
 * state (its owner keeps it mounted, only hidden), so switching back finds the
 * pasted posting or the advisor results where they were.
 *
 * A separate store from `useStore`: this is layout, never resume data, so it
 * must not be saved, synced or undone.
 */

import { create } from 'zustand'
import { getPaneWidth, setPaneWidth } from '../lib/core/appPrefs'
import { DOCK_DEFAULT } from '../lib/editor/paneLayout'

export type SidePaneId = 'advisors' | 'keywords' | 'brief' | 'retailor' | 'presend'

interface SidePaneState {
  active: SidePaneId | null
  width: number
  show: (id: SidePaneId) => void
  toggle: (id: SidePaneId) => void
  /** Closes the dock only if `id` is what it shows, so a stale close never hides another pane. */
  close: (id: SidePaneId) => void
  setWidth: (width: number) => void
  /** Persists the width; called once a drag ends, not on every pointer move. */
  saveWidth: () => void
}

export const useSidePane = create<SidePaneState>((set, get) => ({
  active: null,
  width: getPaneWidth('dock') ?? DOCK_DEFAULT,
  show: (id) => set({ active: id }),
  toggle: (id) => set((s) => ({ active: s.active === id ? null : id })),
  close: (id) => set((s) => (s.active === id ? { active: null } : s)),
  setWidth: (width) => set({ width }),
  saveWidth: () => setPaneWidth('dock', get().width),
}))
