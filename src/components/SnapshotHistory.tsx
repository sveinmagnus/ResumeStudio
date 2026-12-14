import { useEffect, useRef, useState } from 'react'
import { History, RotateCcw, X, Loader2, ChevronRight, ChevronDown } from 'lucide-react'
import { useDialog } from './ui/useDialog'
import { confirmDialog } from './ui/ConfirmDialog'
import { useStore } from '../store/useStore'
import { api, type SnapshotMeta, UnauthorizedError } from '../lib/sync/api'
import { fmtRelativeTime } from '../lib/core/locales'
import { reattachImages } from '../lib/sync/snapshotImages'
import { migrateStore } from '../lib/core/migrate'
import { describeSnapshotChanges, type SnapshotChange } from '../lib/sync/snapshotDiff'
import type { ResumeStore } from '../../shared/types'

/** Lazily-computed diff state for one expanded history row. */
interface RowDiff {
  loading?: boolean
  error?: string
  /** True for the oldest snapshot — nothing to compare against. */
  initial?: boolean
  changes?: SnapshotChange[]
}

const TAG_TEXT: Record<SnapshotChange['kind'], string> = {
  added: 'Added', removed: 'Removed', edited: 'Edited',
}

interface SnapshotHistoryProps {
  resumeId: string
  onClose: () => void
  /** Surfaced when a restore hits a 401 so the shell can show the auth modal. */
  onUnauthorized?: () => void
}

/**
 * Modal listing server-side save snapshots with a per-row Restore action.
 *
 * Restores route through `replaceData` (not `loadStore`) so the restored
 * state is treated as a user mutation: it lands in the undo stack and is
 * re-saved to the server. That makes "restore" itself reversible.
 */
export function SnapshotHistory({ resumeId, onClose, onUnauthorized }: SnapshotHistoryProps) {
  const dialogRef = useDialog(onClose)
  const replaceData = useStore((s) => s.replaceData)
  const primaryLocale = useStore((s) => s.primaryLocale)
  const [snapshots, setSnapshots] = useState<SnapshotMeta[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [restoringId, setRestoringId] = useState<number | null>(null)

  // Lazily-loaded "what changed" detail, computed on expand against the
  // previous (older) snapshot. Full snapshot payloads are cached so re-opening
  // a row — or diffing the neighbour — never refetches.
  const [expandedId, setExpandedId] = useState<number | null>(null)
  const [diffs, setDiffs] = useState<Record<number, RowDiff>>({})
  const dataCache = useRef<Map<number, ResumeStore>>(new Map())

  const fetchData = async (id: number): Promise<ResumeStore> => {
    const hit = dataCache.current.get(id)
    if (hit) return hit
    const data = await api.getSnapshot(resumeId, id)
    dataCache.current.set(id, data)
    return data
  }

  const toggleDetail = async (snap: SnapshotMeta, index: number) => {
    if (expandedId === snap.id) { setExpandedId(null); return }
    setExpandedId(snap.id)
    // Already computed; a previous error is worth retrying.
    if (diffs[snap.id] && !diffs[snap.id].error) return
    setDiffs((d) => ({ ...d, [snap.id]: { loading: true } }))
    try {
    // The list is newest-first, so the next index is the older snapshot.
    const older = snapshots?.[index + 1]
      const current = await fetchData(snap.id)
      if (!older) {
        setDiffs((d) => ({ ...d, [snap.id]: { initial: true } }))
        return
      }
      const previous = await fetchData(older.id)
      const changes = describeSnapshotChanges(previous, current, primaryLocale)
      setDiffs((d) => ({ ...d, [snap.id]: { changes } }))
    } catch (e) {
      if (e instanceof UnauthorizedError) { onUnauthorized?.(); onClose(); return }
      setDiffs((d) => ({ ...d, [snap.id]: { error: 'Could not load this comparison.' } }))
    }
  }

  useEffect(() => {
    let active = true
    api.listSnapshots(resumeId)
      .then((list) => { if (active) setSnapshots(list) })
      .catch((e: unknown) => {
        if (!active) return
        if (e instanceof UnauthorizedError) { onUnauthorized?.(); onClose(); return }
        setError('Could not load history — is the server reachable?')
        setSnapshots([])
      })
    return () => { active = false }
  }, [resumeId, onClose, onUnauthorized])

  const restore = async (snap: SnapshotMeta) => {
    const when = fmtRelativeTime(snap.saved_at)
    const ok = await confirmDialog({
      title: 'Restore this version?',
      message: `This replaces your current data with the version from ${when}.`,
      confirmLabel: 'Restore', undoHint: true,
    })
    if (!ok) return
    setRestoringId(snap.id)
    setError(null)
    try {
      const data = await api.getSnapshot(resumeId, snap.id)
      // Snapshots are stored image-free (see server/persistence/db.ts) — carry the current
      // images over so restoring content never silently deletes the photo/logo.
      // Old snapshots may predate a shape migration, so bring them current too:
      // replaceData itself never migrates (in-app data is current by
      // construction), making this restore site responsible.
      replaceData(migrateStore(reattachImages(data, useStore.getState().data)))
      onClose()
    } catch (e) {
      if (e instanceof UnauthorizedError) { onUnauthorized?.(); onClose(); return }
      setError('Could not restore this snapshot.')
      setRestoringId(null)
    }
  }

  return (
    <div className="sh-overlay" role="dialog" aria-modal="true" aria-label="Version history" onClick={onClose}>
      <div className="sh-modal" ref={dialogRef} onClick={(e) => e.stopPropagation()}>
        <div className="sh-head">
          <span className="sh-title"><History size={16} /> Version history</span>
          <button className="sh-close" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        <p className="sh-sub">
          Snapshots are saved automatically on the server (newest first, last 50 kept).
          Restoring replaces your current data and can be undone.
        </p>

        <div className="sh-body">
          {snapshots === null && (
            <div className="sh-state"><Loader2 size={16} className="sh-spin" /> Loading…</div>
          )}
          {snapshots !== null && snapshots.length === 0 && !error && (
            <div className="sh-state">No snapshots yet — they appear after your first save.</div>
          )}
          {error && <div className="sh-error" role="alert">{error}</div>}

          {snapshots && snapshots.length > 0 && (
            <ul className="sh-list">
              {snapshots.map((s, i) => {
                const open = expandedId === s.id
                const d = diffs[s.id]
                return (
                <li key={s.id} className={`sh-row ${open ? 'is-open' : ''}`}>
                  <div className="sh-row-main">
                    <button
                      className="sh-exp"
                      onClick={() => void toggleDetail(s, i)}
                      aria-expanded={open}
                      aria-label={open ? 'Hide what changed' : 'Show what changed'}
                      title="What changed in this save"
                    >
                      {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                    </button>
                    <div className="sh-info">
                      <span className="sh-when">
                        {fmtRelativeTime(s.saved_at)}
                        {s.saved_by && <span className="sh-by">by {s.saved_by}</span>}
                        {i === 0 && <span className="sh-badge">latest</span>}
                      </span>
                      <span className="sh-abs">{new Date(s.saved_at).toLocaleString()}</span>
                    </div>
                    <button
                      className="sh-restore"
                      onClick={() => void restore(s)}
                      disabled={restoringId !== null}
                    >
                      {restoringId === s.id
                        ? <><Loader2 size={13} className="sh-spin" /> Restoring…</>
                        : <><RotateCcw size={13} /> Restore</>}
                    </button>
                  </div>
                  {open && (
                    <div className="sh-detail">
                      {d?.loading && (
                        <div className="sh-detail-state"><Loader2 size={13} className="sh-spin" /> Comparing…</div>
                      )}
                      {d?.error && <div className="sh-detail-state sh-detail-err">{d.error}</div>}
                      {d && !d.loading && !d.error && d.initial && (
                        <div className="sh-detail-state">First recorded version — nothing to compare against.</div>
                      )}
                      {d && !d.loading && !d.error && !d.initial && (d.changes?.length === 0) && (
                        <div className="sh-detail-state">No text changes (reordering or images only).</div>
                      )}
                      {d?.changes && d.changes.length > 0 && (
                        <ul className="sh-changes">
                          {d.changes.map((c, ci) => (
                            <li key={ci} className="sh-change">
                              <span className={`sh-chg-tag sh-chg-${c.kind}`}>{TAG_TEXT[c.kind]}</span>
                              <span className="sh-chg-body">
                                <span className="sh-chg-head">
                                  <span className="sh-chg-section">{c.section}</span>
                                  <span className="sh-chg-name">{c.label}</span>
                                </span>
                                {c.details && c.details.length > 0 && (
                                  <span className="sh-chg-fields">
                                    {c.details.map((dt, di) => <span key={di} className="sh-chg-field">{dt}</span>)}
                                  </span>
                                )}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>

      <style>{`
        .sh-overlay {
          position: fixed; inset: 0; background: rgba(15, 23, 42, .45);
          display: flex; align-items: center; justify-content: center;
          z-index: 100; padding: 24px; animation: fadeIn .15s ease;
        }
        .sh-modal {
          background: var(--paper); border-radius: var(--r-lg);
          box-shadow: var(--shadow-lg); width: 100%; max-width: 520px;
          max-height: 80vh; display: flex; flex-direction: column;
          padding: 22px 24px; animation: fadeUp .2s ease;
        }
        .sh-head { display: flex; align-items: center; justify-content: space-between; }
        .sh-title { display: flex; align-items: center; gap: 8px; font-size: 18px; font-weight: 600; }
        .sh-close { color: var(--ink-faint); padding: 4px; border-radius: var(--r-sm); transition: color .12s, background .12s, border-color .12s, box-shadow .12s; }
        .sh-close:hover { background: var(--paper-sunken); color: var(--ink); }
        .sh-sub { font-size: 12.5px; color: var(--ink-soft); margin: 8px 0 16px; line-height: 1.5; }
        .sh-body { overflow-y: auto; overscroll-behavior: contain; }
        .sh-state { padding: 28px 8px; text-align: center; color: var(--ink-faint); font-size: 14px;
          display: flex; align-items: center; justify-content: center; gap: 8px; }
        .sh-error { padding: 14px; background: #fef2f2; color: #b91c1c; border-radius: var(--r-sm); font-size: 13px; }
        .sh-list { list-style: none; display: flex; flex-direction: column; gap: 4px; }
        .sh-row {
          border: 1px solid var(--line); border-radius: var(--r-md);
          transition: border-color .12s;
        }
        .sh-row:hover { border-color: var(--accent); }
        .sh-row.is-open { border-color: var(--line-strong); }
        .sh-row-main {
          display: flex; align-items: center; justify-content: space-between; gap: 10px;
          padding: 10px 12px;
        }
        .sh-exp {
          flex-shrink: 0; width: 26px; height: 26px; display: grid; place-items: center;
          border-radius: var(--r-sm); color: var(--ink-faint);
          transition: color .12s, background .12s;
        }
        .sh-exp:hover { background: var(--paper-sunken); color: var(--accent); }
        .sh-info { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1; }
        .sh-when { font-size: 14px; font-weight: 600; display: flex; align-items: center; gap: 8px; }
        .sh-badge {
          font-size: 11px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase;
          background: var(--accent-wash); color: var(--accent); padding: 1px 6px; border-radius: 8px;
        }
        .sh-by { font-size: 11px; color: var(--ink-faint); font-weight: 400; }
        .sh-abs { font-size: 11px; color: var(--ink-faint); }
        .sh-restore {
          display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0;
          padding: 7px 13px; background: var(--accent-wash); color: var(--accent);
          border-radius: var(--r-sm); font-size: 13px; font-weight: 600; transition: color .13s, background .13s, border-color .13s, box-shadow .13s;
        }
        .sh-restore:hover:not(:disabled) { background: var(--accent); color: #fff; }
        .sh-restore:disabled { opacity: .5; cursor: default; }
        .sh-spin { animation: sh-spin 1s linear infinite; }
        @keyframes sh-spin { to { transform: rotate(360deg); } }

        /* What-changed detail panel */
        .sh-detail {
          border-top: 1px solid var(--line); padding: 8px 12px 10px 44px;
          animation: fadeIn .15s ease;
        }
        .sh-detail-state {
          font-size: 12.5px; color: var(--ink-faint);
          display: flex; align-items: center; gap: 6px; padding: 2px 0;
        }
        .sh-detail-err { color: var(--err-ink); }
        .sh-changes { list-style: none; display: flex; flex-direction: column; gap: 6px; }
        .sh-change { display: flex; gap: 8px; align-items: flex-start; }
        .sh-chg-tag {
          flex-shrink: 0; font-size: 11px; font-weight: 700; letter-spacing: .04em;
          text-transform: uppercase; padding: 2px 7px; border-radius: 9px;
          min-width: 58px; text-align: center; margin-top: 1px;
        }
        .sh-chg-added   { background: var(--ok-wash);   color: var(--ok-ink); }
        .sh-chg-removed { background: var(--err-wash);  color: var(--err-ink); }
        .sh-chg-edited  { background: var(--accent-wash); color: var(--accent); }
        .sh-chg-body { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
        .sh-chg-head { font-size: 13px; color: var(--ink); }
        .sh-chg-section { font-weight: 700; margin-right: 5px; }
        .sh-chg-fields { display: flex; flex-wrap: wrap; gap: 3px 10px; }
        .sh-chg-field { font-size: 12px; color: var(--ink-soft); font-variant-numeric: tabular-nums; }
      `}</style>
    </div>
  )
}
