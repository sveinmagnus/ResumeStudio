import { useEffect } from 'react'
import { create } from 'zustand'
import { agentApi, type ResumeAgentState } from '../lib/agents/agentApi'
import { attentionCount, unreviewedIds } from '../lib/agents/agentAttention'

/**
 * The open resume's agent changesets, shared by the header badge, the inbox
 * panel and the view editor's "unreviewed" warning.
 *
 * A SEPARATE store from `useStore` for the reason `useAdvisors` is one:
 * changesets are not resume content, so they must never be auto-saved, synced,
 * snapshotted or pushed onto the undo stack.
 *
 * Polled while an editor is open (`useAgentInboxPoll`), because an agent works
 * from outside the app and nothing else tells this tab that a proposal arrived.
 * When agents are switched off and nothing is waiting, the poll stops.
 */

const POLL_MS = 30_000

interface AgentInboxState {
  resumeId: string | null
  /** Whether agents are switched on for this instance (drives the header button). */
  enabled: boolean
  state: ResumeAgentState | null
  /** Derived, kept beside the data so every consumer agrees. */
  attention: number
  unreviewed: Set<string>
  refresh: () => Promise<void>
  /** Test hook / unmount. */
  reset: () => void
}

export const useAgentInbox = create<AgentInboxState>((set, get) => ({
  resumeId: null,
  enabled: false,
  state: null,
  attention: 0,
  unreviewed: new Set(),
  async refresh() {
    const id = get().resumeId
    if (!id) return
    try {
      const state = await agentApi.resumeState(id)
      if (get().resumeId !== id) return
      set({ state, attention: attentionCount(state.changesets), unreviewed: unreviewedIds(state.changesets) })
    } catch {
      // Offline, signed out, or an older server without the routes: the badge
      // simply shows nothing. Never an error the user has to dismiss.
    }
  },
  reset: () => set({ resumeId: null, enabled: false, state: null, attention: 0, unreviewed: new Set() }),
}))

/** Keep the inbox for `resumeId` current while mounted. */
export function useAgentInboxPoll(resumeId: string | null): void {
  useEffect(() => {
    if (!resumeId) return
    useAgentInbox.setState({ resumeId, state: null, attention: 0, unreviewed: new Set() })
    let timer: ReturnType<typeof setInterval> | null = null
    let cancelled = false
    const tick = () => { void useAgentInbox.getState().refresh() }
    void (async () => {
      await useAgentInbox.getState().refresh()
      let enabled: boolean
      try { enabled = (await agentApi.status()).enabled } catch { enabled = false }
      if (cancelled) return
      useAgentInbox.setState({ enabled })
      const s = useAgentInbox.getState().state
      if (!enabled && !(s?.changesets.length)) return
      timer = setInterval(tick, POLL_MS)
    })()
    const onFocus = () => tick()
    window.addEventListener('focus', onFocus)
    return () => {
      cancelled = true
      if (timer) clearInterval(timer)
      window.removeEventListener('focus', onFocus)
      useAgentInbox.getState().reset()
    }
  }, [resumeId])
}
