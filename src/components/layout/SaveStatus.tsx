import { Check, CloudOff, Loader2, RefreshCw, HardDrive, GitMerge, CloudUpload, type LucideIcon } from 'lucide-react'

// The state machine lives in the store, which drives it; this component only
// renders what it is handed. Re-exported so existing importers are unaffected.
export type { SaveState } from '../../store/saveState'
import type { SaveState } from '../../store/saveState'

interface Props {
  state: SaveState
  /** ISO timestamp of the last successful local cache write, for the tooltip. */
  cacheSavedAt?: string | null
  /**
   * Count of resumes with unsynced edits (from `listDirty()`). When > 1, an
   * offline/queued badge notes the others so a multi-resume backlog is visible.
   */
  unsyncedCount?: number
  /** Retry the pending save (only shown when state === 'error'; omit when a retry cannot work). */
  onRetry?: () => void
  /** Why the save failed, replacing the generic error text when present. */
  errorDetail?: string
  /**
   * The browser refused the local backup (storage full): the newest edits are
   * only in this tab until the server save lands, and the note must not say
   * otherwise.
   */
  localBackupFailed?: boolean
  /** Open the conflict resolver (only shown when state === 'conflict'). */
  onResolve?: () => void
}

interface Variant {
  icon: LucideIcon
  label: string
  className: string
  spin?: boolean
  tooltip: (cacheNote: string) => string
}

const VARIANTS: Record<Exclude<SaveState, 'idle'>, Variant> = {
  saving:  { icon: Loader2,    label: 'Saving…',     className: 'ss-saving', spin: true,
             tooltip: () => 'Saving to server…' },
  saved:   { icon: Check,      label: 'Saved',       className: 'ss-ok',
             tooltip: () => 'Saved to server' },
  offline: { icon: HardDrive,  label: 'Offline — saved locally',  className: 'ss-warn',
             tooltip: (n) => `Server unreachable — your changes are queued and will sync when it's back. ${n}` },
  queued:  { icon: CloudUpload, label: 'Unsynced changes', className: 'ss-warn',
             tooltip: (n) => `Couldn't reach the server just now — your changes are saved locally and will sync automatically. ${n}` },
  error:   { icon: CloudOff,   label: 'Save failed', className: 'ss-err',
             tooltip: (n) => `Server save failed. ${n}` },
  /* The tooltip of 'error' is replaced by `errorDetail` when one is given. */
  conflict:{ icon: GitMerge,   label: 'Changed elsewhere', className: 'ss-warn',
             tooltip: (n) => `This resume was changed elsewhere. Your local edits are kept. ${n}` },
}

export function SaveStatus({
  state, cacheSavedAt, unsyncedCount = 0, onRetry, onResolve, errorDetail, localBackupFailed,
}: Props) {
  const base = state === 'idle' ? null : VARIANTS[state]
  const v = base && state === 'error' && errorDetail
    ? { ...base, tooltip: (n: string) => `${errorDetail} ${n}` }
    : base
  const Icon = v?.icon
  const cacheNote = localBackupFailed
    ? 'The browser’s storage is full, so there is no local backup: keep this tab open until it saves.'
    : cacheSavedAt
      ? `Local backup saved ${new Date(cacheSavedAt).toLocaleTimeString()}.`
      : 'Local backup is up to date.'
  // Surface a multi-resume backlog on the unsynced states.
  // Said out loud, not only in the tooltip, while the edit is NOT on the
  // server: then the tab is the only copy, and closing it loses the work.
  const unprotected = !!localBackupFailed && state !== 'saved' && state !== 'saving'
  const others = (state === 'offline' || state === 'queued') && unsyncedCount > 1
    ? ` (${unsyncedCount} resumes)`
    : ''

  // The wrapper is a PERSISTENT polite live region (WCAG 4.1.3): it must
  // exist before its content changes, or screen readers miss the transition.
  // The visible pill mounts/unmounts inside it.
  return (
    <span role="status">
      {v && Icon && (
        <span className={`ss ${v.className}`} title={v.tooltip(cacheNote)}>
          <Icon size={13} className={v.spin ? 'ss-spin' : undefined} />
          {/* The visible label is its own element so text-based queries (and
              tools) can match it exactly, separate from the sr-only detail. */}
          <span>{v.label}{others}{unprotected ? ' · no local backup' : ''}</span>
          {/* The tooltip explanation, minus the changing timestamp (so the
              live region doesn't re-announce every save), for keyboard/touch
              and screen-reader users who never see `title`. */}
          <span className="sr-only">{v.tooltip('').trim()}</span>
          {state === 'error' && onRetry && (
            <button className="ss-retry" onClick={onRetry} title="Retry save">
              <RefreshCw size={12} /> Retry
            </button>
          )}
          {state === 'conflict' && onResolve && (
            <button className="ss-retry" onClick={onResolve} title="Resolve conflict">
              Resolve
            </button>
          )}
          <Style />
        </span>
      )}
    </span>
  )
}

function Style() {
  return (
    <style>{`
      .ss {
        display: inline-flex; align-items: center; gap: 5px;
        font-size: 12px; font-weight: 600;
        padding: 4px 9px; border-radius: 12px;
        animation: fadeIn .2s ease;
      }
      .ss-spin { animation: spin 1s linear infinite; }
      .ss-saving { color: var(--ink-soft); background: var(--paper-sunken); }
      .ss-ok     { color: var(--ok-ink); background: var(--ok-wash); }
      .ss-warn   { color: var(--warn-ink); background: var(--warn-wash); }
      .ss-err    { color: var(--err-ink); background: var(--err-wash); }
      .ss-retry {
        display: inline-flex; align-items: center; gap: 4px;
        font-size: 11px; font-weight: 700; color: var(--err-ink);
        text-decoration: underline; padding: 0 4px; margin-left: 4px;
      }
      .ss-retry:hover { color: #922b21; }
      @keyframes spin { to { transform: rotate(360deg) } }
      @keyframes fadeIn { from { opacity: 0; transform: translateY(2px) } to { opacity: 1; transform: none } }
    `}</style>
  )
}
