/**
 * The shell every ADVANCED assist renders inside, and the ONE place the
 * high-end gate is applied on the client.
 *
 * It renders nothing at all when the configured model isn't declared high-end —
 * the same rule the rest of the AI surface already follows (no model, no
 * buttons). A disabled control would be worse: it advertises a feature while
 * refusing it, and the fix lives three screens away in Settings.
 *
 * The gate is checked here rather than in each advisor because seven copies of
 * "should this be visible?" is seven chances for one of them to be wrong, and
 * the wrong direction — showing a whole-CV review to a 3B model — produces
 * fluent, confident, wrong advice rather than an error the user would notice.
 * The server enforces the same flag independently (see routes/llm.ts).
 */

import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Gauge, ClipboardCopy, ChevronDown } from 'lucide-react'
import { assistStatusSnapshot, subscribeAssistStatus } from '../../lib/ai/llmClient'
import { supportsAdvanced } from '../../lib/ai/llmAssist'
import type { AssistStatus } from '../../lib/sync/api'

/**
 * The live backend status. Subscribed rather than fetched-once, so saving a
 * model or ticking "high-end" lights the AI surfaces up in place instead of
 * waiting for a remount.
 */
export function useAssistStatus(): AssistStatus {
  return useSyncExternalStore(subscribeAssistStatus, assistStatusSnapshot, assistStatusSnapshot)
}

/**
 * Resolve whether the advanced assists are available. Shared so a page can hide
 * a whole section (heading and all) rather than leave an empty frame.
 */
export function useAdvancedAssist(): { loaded: boolean; enabled: boolean; status: AssistStatus } {
  const status = useAssistStatus()
  // `configured` is the probe's own signal that it has answered — an
  // unconfigured backend and an unprobed one look the same and are treated the
  // same, which is the right (closed) default either way.
  return { loaded: true, enabled: supportsAdvanced(status), status }
}

/**
 * True inside an advanced assist rendered WITHOUT a high-end model: its
 * `AssistRun` then offers only the copy-prompt / paste-reply path, so the
 * prompt can go to a stronger AI the user has elsewhere. Running it on the
 * configured model is withheld - the server refuses an advanced run on a model
 * not declared high-end anyway, and a small model answers these confidently
 * and wrongly.
 */
export const ExternalAssistContext = createContext(false)
export const useExternalOnly = (): boolean => useContext(ExternalAssistContext)

interface Props {
  title: string
  icon: ReactNode
  /** One or two sentences on what this pass does — shown above the Run button. */
  blurb: ReactNode
  children: ReactNode
  /**
   * The title becomes a toggle that folds the card to one line. For an assist
   * that sits under a field the user mostly fills by hand, so it need not
   * take the room every time the page opens.
   */
  collapsible?: boolean
  /**
   * Starting state when collapsible (default open). Ignored without a high-end
   * model: the card is then a copy-a-prompt panel, which starts folded wherever
   * it sits — unfolded, three of them were the most prominent thing on screens
   * whose actual content is the list they act on.
   */
  defaultOpen?: boolean
  /** Hold the card open regardless — e.g. while a result awaits a decision. */
  forceOpen?: boolean
}

export function AdvancedAssistCard({ title, icon, blurb, children, collapsible = false, defaultOpen = true, forceOpen = false }: Props) {
  const { enabled } = useAdvancedAssist()
  const foldable = collapsible || !enabled
  const [selfOpen, setSelfOpen] = useState(enabled ? defaultOpen : false)
  // The backend status arrives after the first render; when it turns out to
  // allow running here, the card takes the starting state its caller asked for.
  const [seenEnabled, setSeenEnabled] = useState(enabled)
  if (enabled !== seenEnabled) {
    setSeenEnabled(enabled)
    setSelfOpen(enabled ? defaultOpen : false)
  }
  const open = !foldable || selfOpen || forceOpen
  const badge = enabled ? (
    <span className="aac-badge" title="Available because your model is marked high-end in Settings">
      <Gauge size={11} /> high-end
    </span>
  ) : (
    <span className="aac-badge" title="No high-end model is configured - copy the prompt into a stronger AI and paste its reply back">
      <ClipboardCopy size={11} /> use your own AI
    </span>
  )

  return (
    <ExternalAssistContext.Provider value={!enabled}>
    <section className={`aac${open ? '' : ' aac-folded'}`}>
      <h3 className="aac-head">
        {foldable ? (
          <button
            type="button"
            className="aac-toggle"
            aria-expanded={open}
            disabled={forceOpen}
            onClick={() => setSelfOpen(!open)}
          >
            <ChevronDown size={14} className={open ? 'aac-chev aac-chev-open' : 'aac-chev'} />
            {icon} {title}
          </button>
        ) : <>{icon} {title}</>}
        {badge}
      </h3>
      {open && (
        <>
          <p className="aac-blurb">{blurb}</p>
          {children}
        </>
      )}

      <style>{`
        .aac {
          display: flex; flex-direction: column; gap: 10px;
          padding: 14px; border: 1px solid var(--secondary-line); border-radius: var(--r-md);
          background: var(--paper-raised);
        }
        .aac-head {
          display: flex; align-items: center; gap: 7px; flex-wrap: wrap;
          margin: 0; font-family: var(--serif); font-size: 16px; font-weight: 400; color: var(--ink);
        }
        .aac-head svg { color: var(--secondary-ink); flex-shrink: 0; }
        .aac-badge {
          display: inline-flex; align-items: center; gap: 4px;
          padding: 2px 7px; border-radius: 999px; font-size: 11px; font-weight: 600;
          font-family: var(--sans);
          color: var(--secondary-ink-text); background: var(--secondary-tint);
          border: 1px solid var(--secondary-line);
        }
        .aac-blurb { margin: 0; font-size: 12.5px; line-height: 1.5; color: var(--ink-soft); }
        .aac.aac-folded { padding: 9px 14px; }
        .aac-toggle {
          display: inline-flex; align-items: center; gap: 7px; padding: 0;
          font: inherit; color: inherit; background: none; cursor: pointer;
        }
        .aac-toggle:disabled { cursor: default; }
        .aac-chev { color: var(--ink-faint); transition: transform .15s; transform: rotate(-90deg); }
        .aac-chev-open { transform: none; }
      `}</style>
    </section>
    </ExternalAssistContext.Provider>
  )
}
