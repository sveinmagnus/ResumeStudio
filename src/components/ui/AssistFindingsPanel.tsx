/**
 * Renders a list of advisory findings (lib/ai/advanced/assistFindings.ts) as a work list.
 *
 * Shared by the whole-CV review, the cross-language meaning check and the
 * per-section "what's missing" pass — they differ in what they ask the model,
 * not in what a finding looks like once it comes back.
 *
 * There is no Apply button anywhere here, by design: a finding is advice about
 * YOUR text, and the fix is a decision only you can make. What the panel does
 * offer is a jump — clicking a finding opens the item it's about, because the
 * distance between "here's what's wrong" and "here's the field" is where advice
 * goes to die.
 *
 * With `onReopen` the list is a checklist: a finding marked done stays on it,
 * ticked and moved to the end, until it is reopened or "Hide done" folds the
 * done ones away. Without it (older callers) a done finding simply leaves.
 * With `fix`, each finding also offers a suggested rewrite (FindingFix).
 */

import { useState } from 'react'
import { AlertTriangle, Info, CircleAlert, HelpCircle, ArrowRight, CheckCircle2, Check, Undo2 } from 'lucide-react'
import type { Finding, FindingsResult } from '../../lib/ai/advanced/assistFindings'
import { sectionLabel } from '../../lib/core/sections'
import { useStore } from '../../store/useStore'
import { unresolved, type AdvisorRun } from '../../store/useAdvisors'
import { useSidePane } from '../../store/useSidePane'
import { canSuggestFix } from '../../lib/ai/advanced/findingFix'
import { CollapsibleSection } from './CollapsibleSection'
import { FindingFixSlot, type FixSource } from './FindingFix'

const SEVERITY_ICON = {
  high: <CircleAlert size={13} />,
  medium: <AlertTriangle size={13} />,
  low: <Info size={13} />,
}

interface Props {
  result: FindingsResult | null
  /** The stored run, so findings already dealt with stay gone. */
  run?: AdvisorRun
  /** Mark one finding done. Without it the list is read-only (older callers). */
  onResolve?: (key: string, how: 'accepted' | 'dismissed') => void
  /** Put a done finding back. With it, done findings stay listed (ticked). */
  onReopen?: (key: string) => void
  /** Offer "Suggest a fix" on each finding, as runs scoped to this source. */
  fix?: FixSource
  /** Fold state, when the caller keeps it (store-backed advisors). */
  collapsed?: boolean
  onCollapsedChange?: (collapsed: boolean) => void
  /** Shown when a run returned nothing — phrased per caller. */
  emptyText?: string
}

export function AssistFindingsPanel({
  result, run, onResolve, onReopen, fix, collapsed, onCollapsedChange,
  emptyText = 'Nothing to flag — this reads well.',
}: Props) {
  const setActiveSection = useStore((s) => s.setActiveSection)
  const setExpandedItem = useStore((s) => s.setExpandedItem)
  const [hideDone, setHideDone] = useState(false)

  if (!result) return null

  // Findings the user has already worked through stay gone — including across
  // the navigation that acting on one requires — unless this is a checklist.
  const open = unresolved(result.findings, run)
  const doneCount = result.findings.length - open.length
  const checklist = !!onReopen
  const done = checklist && !hideDone ? result.findings.filter((f) => run?.resolved[f.key]) : []
  const findings = [...open, ...done]

  const jump = (f: Finding) => {
    setActiveSection(f.section)
    if (f.itemId) setExpandedItem(f.itemId)
    // On a narrow screen the side pane covers the page; get it out of the way
    // of the item you asked to see.
    if (window.matchMedia?.('(max-width: 880px)').matches) useSidePane.getState().close('advisors')
  }

  return (
    <div className="afp">
      {open.length === 0 && (
        <p className="afp-empty">
          <CheckCircle2 size={14} />
          {doneCount > 0 ? `All ${doneCount} finding(s) dealt with.` : emptyText}
        </p>
      )}

      {findings.length > 0 && (
        <CollapsibleSection
          title="Findings"
          count={open.length}
          open={collapsed === undefined ? undefined : !collapsed}
          onToggle={(isOpen) => onCollapsedChange?.(!isOpen)}
          actions={doneCount > 0 ? (
            <span className="afp-done">
              {doneCount} of {result.findings.length} done
              {checklist && (
                <button type="button" className="afp-hide" onClick={() => setHideDone((v) => !v)}
                  aria-pressed={hideDone}>
                  {hideDone ? 'Show done' : 'Hide done'}
                </button>
              )}
            </span>
          ) : undefined}
        >
        <ul className="afp-list">
          {findings.map((f) => {
            const isDone = !!run?.resolved[f.key]
            return (
            <li key={f.key} className={`afp-item afp-${f.severity}${isDone ? ' afp-isdone' : ''}`}>
              <div className="afp-row">
                <span className="afp-sev" aria-label={isDone ? 'done' : `${f.severity} priority`}>
                  {isDone ? <CheckCircle2 size={13} /> : SEVERITY_ICON[f.severity]}
                </span>
                <div className="afp-body">
                  <div className="afp-title">{f.title}</div>
                  <div className="afp-where">
                    {sectionLabel(f.section)}
                    {f.itemLabel && <> · {f.itemLabel}</>}
                  </div>
                  {f.detail && <p className="afp-detail">{f.detail}</p>}
                  {f.ask && !isDone && (
                    <p className="afp-ask"><HelpCircle size={12} /> {f.ask}</p>
                  )}
                  {fix && !isDone && canSuggestFix(f) && (
                    <FindingFixSlot finding={f} source={fix} onFixed={() => onResolve?.(f.key, 'accepted')} />
                  )}
                </div>
                <div className="afp-acts">
                  <button className="afp-jump" onClick={() => jump(f)}
                    aria-label={`Open ${f.itemLabel || sectionLabel(f.section)}`}>
                    Open <ArrowRight size={12} />
                  </button>
                  {isDone && onReopen ? (
                    <button className="afp-done-btn" onClick={() => onReopen(f.key)}
                      aria-label={`Reopen: ${f.title}`} title="Put it back on the list">
                      <Undo2 size={12} /> Reopen
                    </button>
                  ) : onResolve && (
                    <button className="afp-done-btn" onClick={() => onResolve(f.key, 'dismissed')}
                      aria-label={`Mark done: ${f.title}`} title="Mark as dealt with">
                      <Check size={12} /> Done
                    </button>
                  )}
                </div>
              </div>
            </li>
            )
          })}
        </ul>
        </CollapsibleSection>
      )}

      {result.dropped.length > 0 && (
        <details className="afp-dropped">
          <summary>{result.dropped.length} item(s) in the reply couldn’t be matched to your CV</summary>
          <ul>{result.dropped.map((d, i) => <li key={i}>{d}</li>)}</ul>
        </details>
      )}

      <style>{`
        .afp { display: flex; flex-direction: column; gap: 10px; }
        .afp-empty {
          display: flex; align-items: center; gap: 7px; margin: 0;
          font-size: 13px; color: var(--ok-ink);
        }
        .afp-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
        .afp-item {
          border: 1px solid var(--line); border-left-width: 3px;
          border-radius: var(--r-sm); background: var(--paper); padding: 10px 12px;
        }
        .afp-high { border-left-color: var(--err-ink); }
        .afp-medium { border-left-color: var(--warn-ink); }
        .afp-low { border-left-color: var(--line-strong); }
        .afp-row { display: flex; align-items: flex-start; gap: 9px; }
        .afp-sev { flex-shrink: 0; margin-top: 2px; }
        .afp-high .afp-sev { color: var(--err-ink); }
        .afp-medium .afp-sev { color: var(--warn-ink); }
        .afp-low .afp-sev { color: var(--ink-faint); }
        .afp-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
        .afp-title { font-size: 13.5px; font-weight: 600; color: var(--ink); line-height: 1.4; }
        .afp-where { font-size: 11.5px; color: var(--ink-faint); }
        .afp-detail { margin: 2px 0 0; font-size: 12.5px; line-height: 1.5; color: var(--ink-soft); }
        .afp-ask {
          display: flex; align-items: flex-start; gap: 5px; margin: 4px 0 0;
          font-size: 12.5px; line-height: 1.45; color: var(--secondary-ink-text);
        }
        .afp-ask svg { flex-shrink: 0; margin-top: 2px; }
        .afp-jump {
          display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0;
          padding: 4px 9px; border-radius: var(--r-sm); cursor: pointer;
          font-size: 12px; font-weight: 600;
          border: 1px solid var(--line); background: var(--paper-sunken); color: var(--ink-soft);
        }
        .afp-jump:hover { border-color: var(--accent); color: var(--accent); }
        .afp-acts { display: flex; flex-direction: column; gap: 4px; flex-shrink: 0; }
        .afp-done-btn {
          display: inline-flex; align-items: center; justify-content: center; gap: 4px;
          padding: 4px 9px; border-radius: var(--r-sm); cursor: pointer;
          font-size: 12px; font-weight: 600;
          border: 1px solid var(--line); background: var(--paper); color: var(--ink-faint);
        }
        .afp-done-btn:hover { border-color: var(--ok-ink); color: var(--ok-ink); }
        .afp-done { display: inline-flex; align-items: center; gap: 8px; margin: 0; font-size: 11.5px; color: var(--ink-faint); }
        .afp-hide {
          background: none; border: none; padding: 0; cursor: pointer;
          font-size: 11.5px; font-weight: 600; color: var(--accent); text-decoration: underline;
        }
        .afp-isdone { border-left-color: var(--ok-ink); background: var(--paper-sunken); }
        .afp-isdone .afp-sev { color: var(--ok-ink); }
        .afp-isdone .afp-title { text-decoration: line-through; color: var(--ink-soft); }
        .afp-dropped { font-size: 11.5px; color: var(--ink-faint); }
        .afp-dropped summary { cursor: pointer; }
        .afp-dropped ul { margin: 6px 0 0; padding-left: 18px; }
      `}</style>
    </div>
  )
}
