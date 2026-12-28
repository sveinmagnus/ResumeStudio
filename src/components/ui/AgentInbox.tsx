import { useEffect, useMemo, useRef, useState } from 'react'
import { Bot, Check, CheckCheck, RotateCcw, Loader2, ShieldCheck, ShieldOff, TriangleAlert } from 'lucide-react'
import { ModalShell } from './ModalShell'
import { confirmDialog } from './ConfirmDialog'
import { useStore } from '../../store/useStore'
import { useAgentInbox } from '../../store/useAgentInbox'
import { agentApi, type Changeset, type ChangesetEntry } from '../../lib/agents/agentApi'
import {
  revertEntries, entryPreview, isLive, isPending, isRemoval, isUnreviewed, groupPending, groupRefs, localeOrder,
  entryLocale, refKey, decideAcross, stillWaiting, undoAccepted, type ItemGroup, type PendingRef, type PreviewContext,
  entryAction, acceptWarning, type EntryPreview,
} from '../../lib/agents/agentInbox'
import { SECTIONS } from '../../lib/core/sections'
import { LOCALE_LABELS } from '../../lib/core/locales'
import { fmtRelativeTime } from '../../lib/core/locales'

/**
 * The person's side of an external agent's work on this resume.
 *
 * Proposals wait here; nothing an agent proposed is in the resume until it is
 * accepted. They are grouped by the ITEM they touch, across every changeset the
 * agent sent, with each field's languages side by side in reading order — a
 * person decides per item, not per agent call. Each item accepts or rejects as a
 * whole, everything does at once, and each change has its own Accept and Reject
 * (ticks pick several). Replacements
 * and removals are never pre-ticked — a person reads each one — while additions
 * are, since adding is the thing the agent was asked to do. Applying goes
 * through `replaceData`, so one decision is one undo step and saves like any
 * other edit. A change nobody decided stays waiting.
 *
 * Applied-but-unreviewed additions (an apply-tier agent) are listed too, with
 * "Looks right" and "Revert". Revert is compare-and-swap: anything edited since
 * is left alone, named, and stays flagged.
 */
export function AgentInbox({ onClose }: { onClose: () => void }) {
  const inbox = useAgentInbox((s) => s.state)
  const refresh = useAgentInbox((s) => s.refresh)
  const resumeId = useAgentInbox((s) => s.resumeId)
  const readOnly = useStore((s) => s.readOnly)
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)

  const changesets = useMemo(() => inbox?.changesets ?? [], [inbox])
  const primary = useStore((s) => s.primaryLocale)
  const secondary = useStore((s) => s.secondaryLocale)
  const supported = useStore((s) => s.data.resume?.supported_locales)
  const pending = changesets.filter(isPending)
  const groups = useMemo(
    () => groupPending(changesets, localeOrder(primary, secondary, supported ?? [])),
    [changesets, primary, secondary, supported],
  )
  const allRefs = useMemo(() => groups.flatMap(groupRefs), [groups])
  // Ticks per waiting entry. Additions start ticked; a change the person has
  // not seen before gets its default once, so a refresh keeps their choices.
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const seen = useRef(new Set<string>())
  useEffect(() => {
    const fresh = allRefs.filter((r) => !seen.current.has(refKey(r)))
    if (!fresh.length) return
    for (const r of fresh) seen.current.add(refKey(r))
    setTicked((t) => {
      const n = new Set(t)
      for (const r of fresh) if (r.entry.cls === 'add') n.add(refKey(r))
      return n
    })
  }, [allRefs])
  const toggle = (r: PendingRef) => setTicked((t) => {
    const n = new Set(t)
    const k = refKey(r)
    if (n.has(k)) n.delete(k)
    else n.add(k)
    return n
  })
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

  /**
   * Accept and reject waiting changes, however many changesets they come from:
   * the accepted ones land in the resume as ONE store change, and each
   * changeset is told only about its own entries.
   */
  const decide = (key: string, asked: PendingRef[], refused: PendingRef[]) => run(key, async () => {
    // The list on screen is up to a poll old: decide only what the server still holds as waiting.
    const live = resumeId ? (await agentApi.resumeState(resumeId)).changesets : changesets
    const accept = stillWaiting(asked, live)
    const reject = stillWaiting(refused, live)
    const gone = asked.length + refused.length - accept.length - reject.length
    const { data, replaceData } = useStore.getState()
    const r = decideAcross(data, accept, reject)
    if (r.decisions.some((d) => d.accepted.length)) replaceData(r.data)
    const recorded = new Set<(typeof r.decisions)[number]>()
    try {
      for (const d of r.decisions) {
        if (d.accepted.length || d.rejected.length || d.stale.length) {
          await agentApi.resolve(d.cs.id, { accepted: d.accepted, rejected: d.rejected, stale: d.stale })
        }
        recorded.add(d)
      }
    } catch (err) {
      const lost = r.decisions.filter((d) => !recorded.has(d) && d.accepted.length)
      if (!lost.length) throw err
      replaceData(undoAccepted(useStore.getState().data, lost))
      if (err instanceof Error) err.message = `${err.message} What could not be recorded was taken out of the resume again.`
      throw err
    }
    const applied = r.decisions.reduce((n, d) => n + d.accepted.length, 0)
    const stale = r.decisions.reduce((n, d) => n + d.stale.length, 0)
    const waiting = r.decisions.reduce((n, d) => n + d.waiting.length, 0)
    const parts: string[] = []
    if (accept.length) parts.push(`Applied ${applied} of ${accept.length}.`)
    if (stale) parts.push(`${stale} skipped — it changed since the agent read it.`)
    if (waiting) parts.push(`${waiting} still waiting: it builds on an earlier change in the same submission, so decide that one first.`)
    if (reject.length) parts.push(`Rejected ${reject.length}; the agent will see that.`)
    if (gone) parts.push(`${gone} no longer waiting: withdrawn by the agent or already decided.`)
    return parts.join(' ')
  })

  const acceptAll = async () => {
    const warning = acceptWarning(allRefs.map((r) => r.entry))
    if (warning) {
      const ok = await confirmDialog({
        title: `Accept all ${allRefs.length} changes?`,
        message: warning,
        confirmLabel: 'Accept all',
      })
      if (!ok) return
    }
    await decide('all', allRefs, [])
  }
  const tickedRefs = allRefs.filter((r) => ticked.has(refKey(r)))

  const revert = (cs: Changeset) => run(cs.id, async () => {
    const ok = await confirmDialog({
      title: 'Revert these agent changes?',
      message: 'Everything this changeset added is taken out again. Anything you have edited since is left as it is. You can undo the revert.',
      confirmLabel: 'Revert',
    })
    if (!ok) return 'Nothing changed.'
    const { data, replaceData } = useStore.getState()
    const r = revertEntries(data, cs)
    if (!r.reverted.length) return 'Nothing reverted: everything here was edited since. It stays flagged until you mark it Looks right.'
    replaceData(r.data)
    await agentApi.revert(cs.id, { reverted: r.reverted })
    return r.stale.length
      ? `Reverted ${r.reverted.length}; ${r.stale.length} left alone because they were edited since. They stay flagged until you mark them Looks right.`
      : `Reverted ${r.reverted.length}.`
  })

  const revertOne = (cs: Changeset, i: number) => run(`${cs.id}#${i}`, async () => {
    const ok = await confirmDialog({
      title: 'Revert this agent change?',
      message: `${cs.entries[i].label}. The rest of what the agent added stays. You can undo the revert.`,
      confirmLabel: 'Revert',
    })
    if (!ok) return 'Nothing changed.'
    const { data, replaceData } = useStore.getState()
    const r = revertEntries(data, cs, [i])
    if (!r.reverted.length) return 'Left alone: it was edited since, or something added later builds on it.'
    replaceData(r.data)
    await agentApi.revert(cs.id, { reverted: r.reverted })
    return 'Reverted 1.'
  })

  const reviewedOne = (cs: Changeset, i: number) => run(`${cs.id}#${i}`, async () => {
    await agentApi.review(cs.id, [i])
    return 'Marked as reviewed.'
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
    <ModalShell
      className="ai-modal" label="Agent inbox" onClose={onClose}
      title={<><Bot size={17} /> Agent inbox</>}
    >
      <p className="ai-sub">
        Changes from AI agents connected over MCP. Agents may only add on their own;
        anything that changes or removes what is already there waits here for you,
        and so does every link, type or other fact.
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

        {pending.length > 0 && groups.length > 0 && (
          <div className="ai-bar">
            <h3 className="ai-h">
              Waiting for your decision — {allRefs.length} {allRefs.length === 1 ? 'change' : 'changes'} to {groups.length} {groups.length === 1 ? 'item' : 'items'}
            </h3>
            {canAct && (
              <div className="ai-actions">
                <button className="ai-btn" onClick={() => void acceptAll()} disabled={busy !== null}>
                  {busy === 'all' ? <Loader2 size={13} className="ai-spin" /> : <CheckCheck size={13} />} Accept all
                </button>
                <button className="ai-btn ai-btn-quiet" onClick={() => void decide('none', [], allRefs)} disabled={busy !== null}>
                  Reject all
                </button>
                <button className="ai-btn ai-btn-quiet" onClick={() => void decide('ticked', tickedRefs, [])}
                  disabled={busy !== null || tickedRefs.length === 0}>
                  <Check size={13} /> Apply {tickedRefs.length} selected
                </button>
              </div>
            )}
          </div>
        )}
        {groups.map((g) => (
          <ItemCard key={g.key} g={g} canAct={canAct} busy={busy} ticked={ticked} onToggle={toggle}
            onAccept={() => void decide(g.key, groupRefs(g), [])}
            onReject={() => void decide(g.key, [], groupRefs(g))}
            onAcceptOne={(r) => void decide(refKey(r), [r], [])}
            onRejectOne={(r) => void decide(refKey(r), [], [r])} />
        ))}

        {unreviewed.length > 0 && <h3 className="ai-h">Added by agents — not yet reviewed</h3>}
        {unreviewed.map((cs) => {
          const live = cs.entries.map((e, i) => ({ e, i })).filter((x) => isLive(x.e))
          return (
          <section key={cs.id} className="ai-card is-applied">
            <CardHead cs={cs} />
            <ul className="ai-entries">
              {live.map(({ e, i }) => (
                <EntryRow key={i} e={e} actions={canAct && live.length > 1 && (
                  <OneActions label={e.label} yes="Looks right" no="Revert" busy={busy} busyKey={`${cs.id}#${i}`}
                    onYes={() => void reviewedOne(cs, i)} onNo={() => void revertOne(cs, i)} />
                )} />
              ))}
            </ul>
            {canAct && (
              <div className="ai-actions">
                <button className="ai-btn" onClick={() => void reviewed(cs)} disabled={busy !== null}>
                  <Check size={13} /> {live.length > 1 ? 'All look right' : 'Looks right'}
                </button>
                <button className="ai-btn ai-btn-quiet" onClick={() => void revert(cs)} disabled={busy !== null}>
                  {busy === cs.id ? <Loader2 size={13} className="ai-spin" /> : <RotateCcw size={13} />} {live.length > 1 ? 'Revert all' : 'Revert'}
                </button>
              </div>
            )}
          </section>
          )
        })}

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

      <style>{`
        .ai-modal { max-width: 680px; max-height: 85vh; }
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
        .ai-bar { display: flex; flex-direction: column; gap: 2px; }
        .ai-bar .ai-actions { margin-top: 4px; }
        .ai-item-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
        .ai-item-title { font-size: 14px; font-weight: 600; color: var(--ink); flex: 1 1 12rem; min-width: 0; }
        .ai-section { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .06em;
          color: var(--ink-soft); background: var(--paper-sunken); padding: 1px 7px; border-radius: 8px; }
        .ai-item-head .ai-actions { margin-top: 0; }
        .ai-item-head .ai-btn { padding: 5px 10px; font-size: 12.5px; }
        .ai-field { border-top: 1px solid var(--line); padding-top: 8px; margin-top: 8px; }
        .ai-field:first-of-type { border-top: none; padding-top: 0; margin-top: 0; }
        .ai-field-head { font-size: 13px; font-weight: 600; color: var(--ink); margin-bottom: 6px; display: flex; align-items: center; gap: 6px; }
        .ai-field.is-removal .ai-field-head { color: var(--err-ink); }
        .ai-langs { display: flex; flex-direction: column; gap: 8px; }
        .ai-lang { display: grid; grid-template-columns: auto 1fr; gap: 4px 8px; align-items: start; }
        .ai-lang-name { font-size: 12px; font-weight: 700; color: var(--ink-soft); display: flex; align-items: center; gap: 6px; }
        .ai-lang-body { grid-column: 2; display: flex; flex-direction: column; gap: 4px; min-width: 0; }
        .ai-box { font-size: 12.5px; line-height: 1.5; padding: 6px 9px; border-radius: var(--r-sm);
          white-space: pre-wrap; word-break: break-word; }
        .ai-box-k { display: block; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; margin-bottom: 2px; }
        .ai-box.is-now { background: var(--paper-sunken); color: var(--ink-soft); }
        .ai-box.is-new { background: var(--paper-raised); color: var(--ink); border-left: 3px solid var(--accent); }
        .ai-box.is-gone { background: var(--err-wash); color: var(--err-ink); }
        .ai-btn {
          display: inline-flex; align-items: center; gap: 6px; padding: 7px 12px;
          background: var(--accent); color: #fff; border-radius: var(--r-sm); font-size: 13px; font-weight: 600;
          transition: background .13s;
        }
        .ai-btn:hover:not(:disabled) { background: var(--accent-bright); }
        .ai-btn:disabled { background: var(--line-strong); color: var(--ink-soft); cursor: default; }
        .ai-btn-quiet { background: var(--paper-raised); color: var(--ink); border: 1px solid var(--line-strong); }
        .ai-btn-quiet:hover:not(:disabled) { background: var(--paper-sunken); }
        .ai-one { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 2px; }
        .ai-one .ai-btn { padding: 3px 9px; font-size: 12px; }
        .ai-history summary { cursor: pointer; font-size: 13px; color: var(--ink-soft); }
        .ai-history ul { list-style: none; margin-top: 6px; display: flex; flex-direction: column; gap: 4px; font-size: 13px; }
        .ai-pill { font-size: 11px; font-weight: 700; text-transform: uppercase; padding: 1px 6px; border-radius: 8px; background: var(--paper-sunken); color: var(--ink-soft); }
        .ai-pill.is-applied { background: var(--ok-wash); color: var(--ok-ink); }
        .ai-pill.is-rejected, .ai-pill.is-reverted { background: var(--err-wash); color: var(--err-ink); }
        .ai-spin { animation: ai-spin 1s linear infinite; }
        @keyframes ai-spin { to { transform: rotate(360deg); } }
      `}</style>
    </ModalShell>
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

/** The open resume and the editor's language, so a preview names what an id points at. */
function usePreviewContext(): PreviewContext {
  const data = useStore((s) => s.data)
  const locale = useStore((s) => s.primaryLocale)
  return useMemo(() => ({ data, locale }), [data, locale])
}

/** The two answers to ONE change, beside a card whose own buttons answer them all. */
function OneActions({ label, yes, no, busy, busyKey, onYes, onNo }: {
  label: string
  yes: string
  no: string
  busy: string | null
  busyKey: string
  onYes: () => void
  onNo: () => void
}) {
  return (
    <div className="ai-one">
      <button className="ai-btn ai-btn-quiet" onClick={onYes} disabled={busy !== null} aria-label={`${yes}: ${label}`}>
        {busy === busyKey ? <Loader2 size={12} className="ai-spin" /> : <Check size={12} />} {yes}
      </button>
      <button className="ai-btn ai-btn-quiet" onClick={onNo} disabled={busy !== null} aria-label={`${no}: ${label}`}>{no}</button>
    </div>
  )
}

function EntryRow({ e, actions }: { e: ChangesetEntry; actions?: React.ReactNode }) {
  const p = entryPreview(e, usePreviewContext())
  return (
    <li className={`ai-entry ${isRemoval(e) ? 'is-removal' : ''}`}>
      <div className="ai-entry-body">
        <span className="ai-entry-label">
          {isRemoval(e) && <TriangleAlert size={13} aria-hidden="true" />} {e.label}
          <ActionTag e={e} />
        </span>
        {e.why && <span className="ai-why">{e.why}</span>}
        {(p.before || p.after) && (
          <div className="ai-diff">
            {p.before && <><span className="ai-diff-k">{boxKeys(p, false).before}</span><span className="ai-diff-before">{p.before}</span></>}
            {p.after && <><span className="ai-diff-k">{boxKeys(p, false).after}</span><span className="ai-diff-after">{p.after}</span></>}
          </div>
        )}
        {actions}
      </div>
    </li>
  )
}

/** The tag beside a change: what it does to what is there, never "replaces" for a new link. */
function ActionTag({ e }: { e: ChangesetEntry }) {
  const action = entryAction(e)
  const quiet = action === 'adds' || action === 'sets'
  return <span className={`ai-tag is-${quiet ? 'add' : 'replace'}`}>{action}</span>
}

/** The before/after captions: a linked list shows what it loses and gains, a value what it is and becomes. */
function boxKeys(p: EntryPreview, removal: boolean): { before: string; after: string } {
  if (p.diff) return { before: 'Removes', after: 'Adds' }
  return { before: removal ? 'Removed' : 'Now', after: 'New' }
}

function sectionLabel(key: string | null): string {
  if (!key) return 'View'
  return SECTIONS.find((x) => x.key === key)?.label ?? key.replace(/_/g, ' ')
}

/** One waiting change to an item, in one language or none. */
function LangChange({ r, canAct, checked, onToggle, actions }: {
  r: PendingRef
  canAct: boolean
  checked: boolean
  onToggle: () => void
  actions?: React.ReactNode
}) {
  const e = r.entry
  const locale = entryLocale(e)
  const lang = locale ? LOCALE_LABELS[locale] : undefined
  const p = entryPreview(e, usePreviewContext())
  const removal = isRemoval(e)
  return (
    <div className="ai-lang">
      <span className="ai-lang-name">
        {canAct && <input type="checkbox" checked={checked} onChange={onToggle} aria-label={`Apply: ${e.label}`} />}
        {locale && <>{lang?.flag} {lang?.name ?? locale}</>}
        <ActionTag e={e} />
      </span>
      <div className="ai-lang-body">
        {e.why && <span className="ai-why">{e.why}</span>}
        {p.before && (
          <div className={`ai-box ${removal || p.diff ? 'is-gone' : 'is-now'}`}>
            <span className="ai-box-k">{boxKeys(p, removal).before}</span>{p.before}
          </div>
        )}
        {p.after && (
          <div className="ai-box is-new"><span className="ai-box-k">{boxKeys(p, removal).after}</span>{p.after}</div>
        )}
        {actions}
      </div>
    </div>
  )
}

/** Every waiting change to one item: accept or reject it whole, or tick single changes. */
function ItemCard({ g, canAct, busy, ticked, onToggle, onAccept, onReject, onAcceptOne, onRejectOne }: {
  g: ItemGroup
  canAct: boolean
  busy: string | null
  ticked: ReadonlySet<string>
  onToggle: (r: PendingRef) => void
  onAccept: () => void
  onReject: () => void
  onAcceptOne: (r: PendingRef) => void
  onRejectOne: (r: PendingRef) => void
}) {
  const n = groupRefs(g).length
  return (
    <section className="ai-card" aria-label={`${sectionLabel(g.section)}: ${g.title}`}>
      <div className="ai-item-head">
        <span className="ai-section">{sectionLabel(g.section)}</span>
        <span className="ai-item-title">{g.title}</span>
        {canAct && (
          <div className="ai-actions">
            <button className="ai-btn" onClick={onAccept} disabled={busy !== null}>
              {busy === g.key ? <Loader2 size={13} className="ai-spin" /> : <Check size={13} />}
              {n === 1 ? 'Accept' : `Accept ${n}`}
            </button>
            <button className="ai-btn ai-btn-quiet" onClick={onReject} disabled={busy !== null}>{n === 1 ? 'Reject' : `Reject ${n}`}</button>
          </div>
        )}
      </div>
      {g.changes.map((f) => (
        <div key={f.key} className={`ai-field${f.refs.some((r) => isRemoval(r.entry)) ? ' is-removal' : ''}`}>
          <div className="ai-field-head">
            {f.refs.some((r) => isRemoval(r.entry)) && <TriangleAlert size={13} aria-hidden="true" />}
            {f.heading}
          </div>
          <div className="ai-langs">
            {f.refs.map((r) => (
              <LangChange key={refKey(r)} r={r} canAct={canAct} checked={ticked.has(refKey(r))} onToggle={() => onToggle(r)}
                actions={canAct && n > 1 && (
                  <OneActions label={r.entry.label} yes="Accept" no="Reject" busy={busy} busyKey={refKey(r)}
                    onYes={() => onAcceptOne(r)} onNo={() => onRejectOne(r)} />
                )} />
            ))}
          </div>
        </div>
      ))}
    </section>
  )
}
