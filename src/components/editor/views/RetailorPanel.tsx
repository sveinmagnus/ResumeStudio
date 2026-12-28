/**
 * Re-tailor the open view to a posting (lib/ai/advanced/viewRetailor.ts), in a
 * side panel: the preview and the section list stay in sight while deciding.
 *
 * Nothing starts ticked. The view holds choices made by hand, and each row says
 * which of them it would reverse; applying the ticked ones is one undo step.
 */

import { useState } from 'react'
import { Check, EyeOff, Plus, SlidersHorizontal, UserRound } from 'lucide-react'
import { useStore } from '../../../store/useStore'
import { jsonReply, useAdvisorRun } from '../../../store/useAdvisorRun'
import {
  DETAIL_WORD, buildRetailorPrompt, proposeViewChanges, retailorPatch, type RetailorProposal, type ViewChange,
} from '../../../lib/ai/advanced/viewRetailor'
import { validateTailorResponse } from '../../../lib/ai/viewTailor'
import { hasPosting } from '../../../lib/ai/advanced/jobFit'
import type { ResumeView } from '../../../../shared/types'
import { AssistRun } from '../../ui/AssistRun'
import { PostingField } from './PostingField'

const ICON: Record<ViewChange['kind'], React.ReactNode> = {
  include: <Plus size={12} />, exclude: <EyeOff size={12} />, detail: <SlidersHorizontal size={12} />,
}

function headline(c: ViewChange): string {
  if (c.kind === 'detail') return `${c.sectionLabel}: ${DETAIL_WORD[c.from]} to ${DETAIL_WORD[c.to]}`
  return `${c.kind === 'include' ? 'Add' : 'Take out'} ${c.label}`
}

export function RetailorPanel({ view, onUpdate }: {
  view: ResumeView
  onUpdate: (patch: Partial<ResumeView>) => void
}) {
  const data = useStore((s) => s.data)
  const locale = useStore((s) => s.primaryLocale)
  const mutations = useStore((s) => s.mutationCount)

  // Read against the view as it stands, so a change made by hand in the
  // meantime takes its row off the list. In `resolved`, accepted is a tick and
  // dismissed is a row that is dealt with.
  const { ref, run, result, parseError, resolve, resolveMany, reopen, clear } = useAdvisorRun<RetailorProposal>(
    'retailor',
    jsonReply((json) => proposeViewChanges(data, view, validateTailorResponse(json), locale)),
    view.id,
    String(mutations),
  )
  const [posting, setPosting] = useState(run?.input ?? '')
  const [note, setNote] = useState('')

  const rows = (result?.changes ?? []).filter((c) => run?.resolved[c.key] !== 'dismissed')
  const ticked = rows.filter((c) => run?.resolved[c.key] === 'accepted')

  const apply = () => {
    const patch = retailorPatch(view, ticked)
    if (!patch) return
    onUpdate(patch)
    resolveMany(ticked.map((c) => c.key), 'dismissed')
    setNote(`Applied ${ticked.length} ${ticked.length === 1 ? 'change' : 'changes'} to this view. Undo takes them back together.`)
  }
  const discard = () => {
    clear()
    setNote('')
  }

  return (
    <div className="rtp">
      <p className="rtp-lede">
        Compares this view with a posting and suggests what to add, take out or show
        differently. It chooses among what your CV has and never rewrites it. Nothing
        changes until you tick and apply.
      </p>
      <PostingField value={posting} onChange={setPosting} read={result ? run?.input ?? '' : ''} />
      <AssistRun
        buildPrompt={() => buildRetailorPrompt(useStore.getState().data, view, posting, locale)}
        advisor={ref}
        advisorInput={posting}
        label="Suggest changes"
        wholeCv
        disabled={!hasPosting(posting)}
        hasManualPath={false}
      />
      {parseError && <p className="rtp-err" role="alert">{parseError}</p>}
      {/* Always mounted: a live region that appears with its text is not announced. */}
      <p className="rtp-note" role="status">{note}</p>

      {result && (
        <>
          {rows.length === 0 && (
            <p className="rtp-lede">
              {result.changes.length || note ? 'Nothing left to decide.' : 'No changes suggested: the view already answers this posting as well as it can.'}
            </p>
          )}
          {rows.length > 0 && (
            <ul className="rtp-list">
              {rows.map((c) => {
                const on = run?.resolved[c.key] === 'accepted'
                return (
                  <li key={c.key} className={on ? 'rtp-row rtp-on' : 'rtp-row'}>
                    <label className="rtp-pick">
                      <input type="checkbox" checked={on} onChange={() => (on ? reopen(c.key) : resolve(c.key, 'accepted'))} />
                      <span className="rtp-what">{ICON[c.kind]} {headline(c)}</span>
                    </label>
                    {c.kind !== 'detail' && <p className="rtp-where">{c.sectionLabel}</p>}
                    <p className="rtp-why">{c.reason || 'The reply gave no reason for this one.'}</p>
                    {c.reverses && <p className="rtp-yours"><UserRound size={12} /> {c.reverses}</p>}
                    {c.caveat && <p className="rtp-why">{c.caveat}</p>}
                  </li>
                )
              })}
            </ul>
          )}
          <div className="rtp-actions">
            {rows.length > 0 && (
              <button type="button" className="rtp-apply" onClick={apply} disabled={!ticked.length}>
                <Check size={13} /> Apply {ticked.length || ''} ticked
              </button>
            )}
            <button type="button" className="rtp-clear" onClick={discard}>Clear</button>
          </div>
          {result.gaps.length > 0 && (
            <div className="rtp-gaps">
              <span className="rtp-gaps-title">Asked for, and not in your CV</span>
              <ul>{result.gaps.map((g, i) => <li key={i}>{g}</li>)}</ul>
            </div>
          )}
          {result.dropped.length > 0 && (
            <details className="rtp-dropped">
              <summary>{result.dropped.length} {result.dropped.length === 1 ? 'suggestion' : 'suggestions'} in the reply ignored</summary>
              <ul>{result.dropped.map((d, i) => <li key={i}>{d}</li>)}</ul>
            </details>
          )}
        </>
      )}

      <style>{`
        .rtp { display: flex; flex-direction: column; gap: 10px; }
        .rtp-lede { margin: 0; font-size: 12.5px; line-height: 1.5; color: var(--ink-soft); }
        .rtp-err { margin: 0; font-size: 12.5px; line-height: 1.45; color: var(--err-ink); }
        .rtp-note { margin: 0; font-size: 12.5px; font-weight: 600; line-height: 1.45; color: var(--ok-ink); }
        .rtp-note:empty { display: none; }
        .rtp-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 7px; }
        .rtp-row {
          display: flex; flex-direction: column; gap: 4px; padding: 9px 11px;
          border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--paper);
        }
        .rtp-row > p { margin: 0 0 0 23px; }
        .rtp-on { border-color: var(--accent); background: var(--accent-wash); }
        .rtp-pick { display: flex; align-items: flex-start; gap: 8px; cursor: pointer; }
        .rtp-pick input { margin-top: 3px; flex-shrink: 0; }
        .rtp-what { font-size: 13px; font-weight: 600; line-height: 1.45; color: var(--ink); }
        .rtp-what svg { vertical-align: -1px; color: var(--accent); }
        .rtp-where { font-size: 11.5px; color: var(--ink-soft); }
        .rtp-why { font-size: 12.5px; line-height: 1.5; color: var(--ink-soft); }
        .rtp-yours { font-size: 12px; font-weight: 600; line-height: 1.45; color: var(--warn-ink); }
        .rtp-yours svg { vertical-align: -2px; }
        .rtp-actions { display: flex; gap: 8px; }
        .rtp-apply {
          display: inline-flex; align-items: center; gap: 6px; padding: 7px 13px;
          border-radius: var(--r-sm); font-size: 13px; font-weight: 600;
          background: var(--accent); color: #fff; border: 1px solid var(--accent);
        }
        .rtp-apply:hover:not(:disabled) { background: var(--accent-bright); }
        .rtp-apply:disabled { opacity: .55; cursor: default; }
        .rtp-clear {
          padding: 7px 12px; border-radius: var(--r-sm); font-size: 12.5px; font-weight: 600;
          border: 1px solid var(--line); background: var(--paper); color: var(--ink-soft);
          transition: color .12s, border-color .12s;
        }
        .rtp-clear:hover { color: var(--accent); border-color: var(--accent); }
        .rtp-gaps { padding: 9px 11px; border-radius: var(--r-sm); background: var(--warn-wash); color: var(--warn-ink); font-size: 12.5px; line-height: 1.5; }
        .rtp-gaps-title { font-weight: 600; }
        .rtp-gaps ul { margin: 3px 0 0; padding-left: 18px; }
        .rtp-dropped { font-size: 11.5px; color: var(--ink-faint); }
        .rtp-dropped summary { cursor: pointer; }
        .rtp-dropped ul { margin: 6px 0 0; padding-left: 18px; }
      `}</style>
    </div>
  )
}
