import { useMemo, useState } from 'react'
import { Bot, X, Check, RotateCcw, Loader2, ShieldCheck, ShieldOff, TriangleAlert } from 'lucide-react'
import { useDialog } from './useDialog'
import { confirmDialog } from './ConfirmDialog'
import { useStore } from '../../store/useStore'
import { useAgentInbox } from '../../store/useAgentInbox'
import { agentApi, type Changeset, type ChangesetEntry } from '../../lib/agentApi'
import { acceptEntries, revertEntries, entryPreview, isPending, isRemoval, isUnreviewed } from '../../lib/agentInbox'
import { fmtRelativeTime } from '../../lib/locales'

/**
 * The person's side of an external agent's work on this resume.
 *
 * Proposals wait here; nothing an agent proposed is in the resume until it is
 * ticked and applied. Replacements and removals are never pre-ticked — a
 * person reads each one — while additions are, since adding is the thing the
 * agent was asked to do. Applying goes through `replaceData`, so the whole batch
 * is one undo step and saves like any other edit.
 *
 * Applied-but-unreviewed additions (an apply-tier agent) are listed too, with
 * "Looks right" and "Revert". Revert is compare-and-swap: anything edited since
 * is left alone and named.
 */
export function AgentInbox({ onClose }: { onClose: () => void }) {
  const dialogRef = useDialog(onClose)
  const inbox = useAgentInbox((s) => s.state)
  const refresh = useAgentInbox((s) => s.refresh)
  const resumeId = useAgentInbox((s) => s.resumeId)
  const readOnly = useStore((s) => s.readOnly)
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)

  const changesets = useMemo(() => inbox?.changesets ?? [], [inbox])
  const pending = changesets.filter(isPending)
  const unreviewed = changesets.filter(isUnreviewed)
  const history = changesets.filter((c) => !isPending(c) && !isUnreviewed(c)).slice(0, 15)
  const canAct = !!inbox?.can_write && !readOnly

  const run = async (key: string, fn: () => Promise<string>) => {
    setBusy(key)
    setNote(null)
    try {
      setNote({ ok: true, text: await fn() })
    } catch (err) {
      setNote({ ok: false, text: (err as Error).message })
    } finally {
      setBusy(null)
      await refresh()
    }
  }

  const accept = (cs: Changeset, ticked: number[]) => run(cs.id, async () => {
    const { data, replaceData } = useStore.getState()
    const r = acceptEntries(data, cs, ticked)
    if (r.applied.length) replaceData(r.data)
    const rejected = cs.entries.map((_, i) => i).filter((i) => !ticked.includes(i))
    await agentApi.resolve(cs.id, { accepted: r.applied, rejected, stale: r.stale })
    const parts = [`Applied ${r.applied.length} of ${cs.entries.length}.`]
    if (r.stale.length) parts.push(`${r.stale.length} skipped — the text changed since the agent read it.`)
    return parts.join(' ')
  })

  const rejectAll = (cs: Changeset) => run(cs.id, async () => {
    await agentApi.resolve(cs.id, { accepted: [], rejected: cs.entries.map((_, i) => i), stale: [] })
    return 'Rejected. The agent will see that it was declined.'
  })

  const revert = (cs: Changeset) => run(cs.id, async () => {
    const ok = await confirmDialog({
      title: 'Revert these agent changes?',
      message: 'Everything this changeset added is taken out again. Anything you have edited since is left as it is. You can undo the revert.',
      confirmLabel: 'Revert',
    })
    if (!ok) return 'Nothing changed.'
    const { data, replaceData } = useStore.getState()
    const r = revertEntries(data, cs)
    if (r.reverted.length) replaceData(r.data)
    await agentApi.revert(cs.id, { reverted: r.reverted, stale: r.stale })
    return r.stale.length
      ? `Reverted ${r.reverted.length}; ${r.stale.length} left alone because they were edited since.`
      : `Reverted ${r.reverted.length}.`
  })

  const reviewed = (cs: Changeset) => run(cs.id, async () => {
    await agentApi.review(cs.id)
    return 'Marked as reviewed.'
  })

  const toggleAccess = () => run('access', async () => {
    if (!resumeId || !inbox) return ''
    const next = inbox.agents === 'allowed' ? 'blocked' : 'allowed'
    await agentApi.setResumeAccess(resumeId, next)
    return next === 'blocked'
      ? 'AI agents can no longer see or change this resume.'
      : 'AI agents with access may work on this resume again.'
  })

  return (
    <div className="ai-overlay" onClick={onClose}>
      <div className="ai-modal" ref={dialogRef} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Agent inbox">
        <div className="ai-head">
          <span className="ai-title"><Bot size={17} /> Agent inbox</span>
          <button className="ai-close" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        <p className="ai-sub">
          Changes from AI agents connected over MCP. Agents may only add on their own;
          anything that rewrites or removes your text waits here for you.
        </p>

        {inbox && canAct && (
          <div className="ai-access">
            {inbox.agents === 'allowed'
              ? <><ShieldCheck size={14} /> Agents with access may work on this resume.</>
              : <><ShieldOff size={14} /> Agents are refused on this resume.</>}
            <button className="ai-link" onClick={() => void toggleAccess()} disabled={busy !== null}>
              {inbox.agents === 'allowed' ? 'Refuse agents here' : 'Allow agents again'}
            </button>
          </div>
        )}

        <div role="status" className="ai-note-wrap">
          {note && <div className={`ai-note ${note.ok ? 'is-ok' : 'is-err'}`}>{note.text}</div>}
        </div>

        <div className="ai-body">
          {!inbox && <div className="ai-state"><Loader2 size={15} className="ai-spin" /> Loading…</div>}
          {inbox && !pending.length && !unreviewed.length && (
            <div className="ai-state">Nothing waiting. Proposals from your AI tools appear here.</div>
          )}

          {pending.length > 0 && <h3 className="ai-h">Waiting for your decision</h3>}
          {pending.map((cs) => (
            <PendingCard key={cs.id} cs={cs} canAct={canAct} busy={busy === cs.id}
              onAccept={(t) => void accept(cs, t)} onReject={() => void rejectAll(cs)} />
          ))}

          {unreviewed.length > 0 && <h3 className="ai-h">Added by agents — not yet reviewed</h3>}
          {unreviewed.map((cs) => (
            <section key={cs.id} className="ai-card is-applied">
              <CardHead cs={cs} />
              <ul className="ai-entries">
                {cs.entries.filter((e) => e.state === 'applied').map((e, i) => <EntryRow key={i} e={e} />)}
              </ul>
              {canAct && (
                <div className="ai-actions">
                  <button className="ai-btn" onClick={() => void reviewed(cs)} disabled={busy !== null}>
                    <Check size={13} /> Looks right
                  </button>
                  <button className="ai-btn ai-btn-quiet" onClick={() => void revert(cs)} disabled={busy !== null}>
                    {busy === cs.id ? <Loader2 size={13} className="ai-spin" /> : <RotateCcw size={13} />} Revert
                  </button>
                </div>
              )}
            </section>
          ))}

          {history.length > 0 && (
            <details className="ai-history">
              <summary>Earlier ({history.length})</summary>
              <ul>
                {history.map((cs) => (
                  <li key={cs.id}>
                    <span className={`ai-pill is-${cs.status}`}>{cs.status}</span> {cs.summary}
                    <span className="ai-meta"> — {cs.token_name}, {fmtRelativeTime(cs.created_at)}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </div>

      <style>{`
        .ai-overlay {
          position: fixed; inset: 0; background: rgba(15, 23, 42, .45);
          display: flex; align-items: center; justify-content: center;
          z-index: 100; padding: 24px; animation: fadeIn .15s ease;
        }
        .ai-modal {
          background: var(--paper); border-radius: var(--r-lg); box-shadow: var(--shadow-lg);
          width: 100%; max-width: 680px; max-height: 85vh; display: flex; flex-direction: column;
          padding: 22px 24px; animation: fadeUp .2s ease;
        }
        .ai-head { display: flex; align-items: center; justify-content: space-between; }
        .ai-title { display: flex; align-items: center; gap: 8px; font-size: 18px; font-weight: 600; }
        .ai-close { color: var(--ink-soft); padding: 4px; border-radius: var(--r-sm); transition: background .12s, color .12s; }
        .ai-close:hover { background: var(--paper-sunken); color: var(--ink); }
        .ai-sub { font-size: 13px; color: var(--ink-soft); margin: 8px 0 10px; line-height: 1.5; }
        .ai-access {
          display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
          font-size: 12.5px; color: var(--ink-soft); margin-bottom: 8px;
        }
        .ai-link { color: var(--accent); font-size: 12.5px; text-decoration: underline; margin-left: 4px; }
        .ai-note { font-size: 13px; padding: 8px 10px; border-radius: var(--r-sm); margin-bottom: 8px; }
        .ai-note.is-ok { background: var(--ok-wash); color: var(--ok-ink); }
        .ai-note.is-err { background: var(--err-wash); color: var(--err-ink); }
        .ai-body { overflow-y: auto; overscroll-behavior: contain; display: flex; flex-direction: column; gap: 10px; }
        .ai-state { padding: 24px 8px; text-align: center; color: var(--ink-soft); font-size: 14px;
          display: flex; gap: 8px; justify-content: center; align-items: center; }
        .ai-h { font-size: 12px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: var(--accent); margin-top: 6px; }
        .ai-card { border: 1px solid var(--line); border-radius: var(--r-md); padding: 12px 14px; }
        .ai-card.is-applied { border-color: var(--warn-ink); background: var(--warn-wash); }
        .ai-card-head { display: flex; flex-direction: column; gap: 2px; margin-bottom: 8px; }
        .ai-card-sum { font-size: 14px; font-weight: 600; color: var(--ink); }
        .ai-meta { font-size: 12px; color: var(--ink-soft); }
        .ai-entries { list-style: none; display: flex; flex-direction: column; gap: 8px; }
        .ai-entry { display: flex; gap: 8px; align-items: flex-start; }
        .ai-entry-body { display: flex; flex-direction: column; gap: 3px; min-width: 0; flex: 1; }
        .ai-entry-label { font-size: 13px; font-weight: 600; color: var(--ink); }
        .ai-entry.is-removal .ai-entry-label { color: var(--err-ink); }
        .ai-why { font-size: 12px; color: var(--ink-soft); font-style: italic; }
        .ai-diff { display: grid; grid-template-columns: auto 1fr; gap: 2px 8px; font-size: 12.5px; }
        .ai-diff-k { font-size: 11px; font-weight: 700; text-transform: uppercase; color: var(--ink-soft); padding-top: 2px; }
        .ai-diff-before { color: var(--ink-soft); text-decoration: line-through; white-space: pre-wrap; word-break: break-word; }
        .ai-diff-after { color: var(--ink); white-space: pre-wrap; word-break: break-word; }
        .ai-tag { font-size: 11px; font-weight: 700; padding: 1px 6px; border-radius: 8px; margin-left: 6px; }
        .ai-tag.is-add { background: var(--ok-wash); color: var(--ok-ink); }
        .ai-tag.is-replace { background: var(--accent-wash); color: var(--accent); }
        .ai-actions { display: flex; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
        .ai-btn {
          display: inline-flex; align-items: center; gap: 6px; padding: 7px 12px;
          background: var(--accent); color: #fff; border-radius: var(--r-sm); font-size: 13px; font-weight: 600;
          transition: background .13s;
        }
        .ai-btn:hover:not(:disabled) { background: var(--accent-bright); }
        .ai-btn:disabled { opacity: .55; cursor: default; }
        .ai-btn-quiet { background: var(--paper-raised); color: var(--ink); border: 1px solid var(--line-strong); }
        .ai-btn-quiet:hover:not(:disabled) { background: var(--paper-sunken); }
        .ai-history summary { cursor: pointer; font-size: 13px; color: var(--ink-soft); }
        .ai-history ul { list-style: none; margin-top: 6px; display: flex; flex-direction: column; gap: 4px; font-size: 13px; }
        .ai-pill { font-size: 11px; font-weight: 700; text-transform: uppercase; padding: 1px 6px; border-radius: 8px; background: var(--paper-sunken); color: var(--ink-soft); }
        .ai-pill.is-applied { background: var(--ok-wash); color: var(--ok-ink); }
        .ai-pill.is-rejected, .ai-pill.is-reverted { background: var(--err-wash); color: var(--err-ink); }
        .ai-spin { animation: ai-spin 1s linear infinite; }
        @keyframes ai-spin { to { transform: rotate(360deg); } }
      `}</style>
    </div>
  )
}

function CardHead({ cs }: { cs: Changeset }) {
  return (
    <div className="ai-card-head">
      <span className="ai-card-sum">{cs.summary}</span>
      <span className="ai-meta">{cs.token_name} · {fmtRelativeTime(cs.created_at)}</span>
    </div>
  )
}

function EntryRow({ e, control }: { e: ChangesetEntry; control?: React.ReactNode }) {
  const p = entryPreview(e)
  return (
    <li className={`ai-entry ${isRemoval(e) ? 'is-removal' : ''}`}>
      {control}
      <div className="ai-entry-body">
        <span className="ai-entry-label">
          {isRemoval(e) && <TriangleAlert size={13} aria-hidden="true" />} {e.label}
          <span className={`ai-tag is-${e.cls}`}>{e.cls === 'add' ? 'adds' : 'replaces'}</span>
        </span>
        {e.why && <span className="ai-why">{e.why}</span>}
        {(p.before || p.after) && (
          <div className="ai-diff">
            {p.before && <><span className="ai-diff-k">Now</span><span className="ai-diff-before">{p.before}</span></>}
            {p.after && <><span className="ai-diff-k">New</span><span className="ai-diff-after">{p.after}</span></>}
          </div>
        )}
      </div>
    </li>
  )
}

function PendingCard({ cs, canAct, busy, onAccept, onReject }: {
  cs: Changeset
  canAct: boolean
  busy: boolean
  onAccept: (ticked: number[]) => void
  onReject: () => void
}) {
  // Additions start ticked; anything that replaces or removes starts unticked.
  const [ticked, setTicked] = useState<Set<number>>(
    () => new Set(cs.entries.map((e, i) => (e.cls === 'add' ? i : -1)).filter((i) => i >= 0)),
  )
  const toggle = (i: number) => setTicked((s) => {
    const n = new Set(s)
    if (n.has(i)) n.delete(i)
    else n.add(i)
    return n
  })
  return (
    <section className="ai-card">
      <CardHead cs={cs} />
      <ul className="ai-entries">
        {cs.entries.map((e, i) => (
          <EntryRow key={i} e={e} control={canAct ? (
            <input type="checkbox" checked={ticked.has(i)} onChange={() => toggle(i)} aria-label={`Apply: ${e.label}`} />
          ) : undefined} />
        ))}
      </ul>
      {canAct && (
        <div className="ai-actions">
          <button className="ai-btn" onClick={() => onAccept([...ticked])} disabled={busy || ticked.size === 0}>
            {busy ? <Loader2 size={13} className="ai-spin" /> : <Check size={13} />} Apply {ticked.size} selected
          </button>
          <button className="ai-btn ai-btn-quiet" onClick={onReject} disabled={busy}>Reject all</button>
        </div>
      )}
    </section>
  )
}
