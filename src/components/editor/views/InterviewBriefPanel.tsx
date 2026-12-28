/**
 * B3 — the interview brief, in a side panel of the view editor
 * (lib/ai/advanced/interviewBrief.ts). It belongs to the view because the
 * interviewer has read that document and nothing else.
 *
 * It writes nothing. A claim that turns out thin is opened where it is written,
 * and what to do about it is the person's decision.
 */

import { useMemo, useState } from 'react'
import { AlertTriangle, ArrowRight, Check, Copy, Download } from 'lucide-react'
import { useStore } from '../../../store/useStore'
import { jsonReply, useAdvisorRun } from '../../../store/useAdvisorRun'
import {
  VIEW_PROFILE_ID, briefSource, briefTally, buildInterviewBriefPrompt, formatInterviewBrief, validateInterviewBrief,
  type BriefFormat, type InterviewBrief,
} from '../../../lib/ai/advanced/interviewBrief'
import { hasPosting } from '../../../lib/ai/advanced/jobFit'
import { bcp47 } from '../../../lib/core/locales'
import { downloadText } from '../../../lib/core/download'
import { sectionLabel } from '../../../lib/core/sections'
import { exportFilename } from '../../../lib/export/exportFilename'
import type { ResumeView } from '../../../../shared/types'
import { AssistRun } from '../../ui/AssistRun'
import { ExternalAssistContext, useAdvancedAssist } from '../../ui/AdvancedAssistCard'
import { CollapsibleSection } from '../../ui/CollapsibleSection'
import { useCopyFlash } from '../../ui/useCopyFlash'
import { PostingField } from './PostingField'

export function InterviewBriefPanel({ view, locale }: {
  view: ResumeView
  /** The language the view is exported in: the document the interviewer has. */
  locale: string
}) {
  const data = useStore((s) => s.data)
  const setActiveSection = useStore((s) => s.setActiveSection)
  const openItem = useStore((s) => s.openItem)
  const mutations = useStore((s) => s.mutationCount)
  const { enabled } = useAdvancedAssist()
  const source = useMemo(() => briefSource(data, view, locale), [data, view, locale])

  // Read in the language the run was made in: its quotes are in that one,
  // whatever the export language is set to since.
  const { ref, run, result, parseError, clear, collapsed, setCollapsed } = useAdvisorRun<InterviewBrief>(
    'brief',
    jsonReply((json, r) => validateInterviewBrief(json, briefSource(data, view, r.baseline?.locale ?? locale))),
    view.id,
    String(mutations),
  )
  const [posting, setPosting] = useState(run?.input ?? '')
  const [copied, copy] = useCopyFlash()
  const [copyFailed, setCopyFailed] = useState(false)

  const tally = result ? briefTally(result) : null
  const lang = bcp47(run?.baseline?.locale ?? locale)

  const jump = (section: string, itemId: string) => {
    setActiveSection(section)
    openItem(itemId)
  }
  const download = (format: BriefFormat) => {
    if (!result) return
    const ext = format === 'markdown' ? 'md' : 'txt'
    downloadText(
      formatInterviewBrief(result, view.name, format),
      exportFilename(data.resume?.full_name, `${view.name} interview brief`, ext),
      `text/${format === 'markdown' ? 'markdown' : 'plain'};charset=utf-8`,
    )
  }

  return (
    <div className="ivb">
      <p className="ivb-lede">
        Reads this view as the interviewer will, with the posting beside it, and lists
        what each claim invites them to ask and what you should have ready. It never
        changes your text.
      </p>
      <PostingField value={posting} onChange={setPosting} read={result ? run?.input ?? '' : ''} />
      {source.digest ? (
        <ExternalAssistContext.Provider value={!enabled}>
          <AssistRun
            buildPrompt={() => buildInterviewBriefPrompt(source, posting)}
            advisor={{ ...ref, takeBaseline: () => ({ locale, fields: {} }) }}
            advisorInput={posting}
            label="Prepare the brief"
            maxTokens={12_000}
            advanced
            wholeCv
            disabled={!hasPosting(posting)}
            hasManualPath={false}
          />
        </ExternalAssistContext.Provider>
      ) : <p className="ivb-lede">This view prints nothing to be asked about yet.</p>}
      {parseError && <p className="ivb-err" role="alert">{parseError}</p>}

      {result && tally && (
        <>
          <p className="ivb-tally">
            {tally.claims === 0 ? 'No claims worth a question came back.'
              : `${tally.claims} ${tally.claims === 1 ? 'claim' : 'claims'} to be ready for.`}
            {tally.unsupported > 0 && ` ${tally.unsupported} with nothing in the document behind ${tally.unsupported === 1 ? 'it' : 'them'}.`}
          </p>
          <div className="ivb-actions">
            {tally.claims > 0 && (
              <>
                <button
                  type="button" className="ivb-btn"
                  onClick={() => void copy(formatInterviewBrief(result, view.name, 'text')).then((ok) => setCopyFailed(!ok))}
                >
                  {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? 'Copied' : 'Copy'}
                </button>
                <button type="button" className="ivb-btn" onClick={() => download('text')}><Download size={13} /> Text</button>
                <button type="button" className="ivb-btn" onClick={() => download('markdown')}><Download size={13} /> Markdown</button>
              </>
            )}
            <button type="button" className="ivb-btn" onClick={clear}>Clear</button>
          </div>
        </>
      )}
      <p className="ivb-err" role="alert">{copyFailed ? 'The clipboard could not be reached. Download the brief instead.' : ''}</p>

      {result && result.entries.length > 0 && (
        <CollapsibleSection title="Be ready for" count={tally?.claims} open={!collapsed} onToggle={(open) => setCollapsed(!open)}>
          <ul className="ivb-list">
            {result.entries.map((e) => (
              <li key={`${e.section}:${e.itemId}`} className="ivb-entry">
                <h3 className="ivb-item">
                  <span>{sectionLabel(e.section)} · {e.label}</span>
                  {e.itemId !== VIEW_PROFILE_ID && (
                    <button type="button" className="ivb-open" onClick={() => jump(e.section, e.itemId)} aria-label={`Open ${e.label}`}>
                      Open <ArrowRight size={11} />
                    </button>
                  )}
                </h3>
                {e.claims.map((c) => (
                  <div key={c.key} className={`ivb-claim${c.unsupported ? ' ivb-thin' : ''}`}>
                    <q className="ivb-quote" lang={lang}>{c.claim}</q>
                    {c.unsupported && (
                      <p className="ivb-flag">
                        <AlertTriangle size={12} />
                        <span>Nothing in the document backs this up.{c.why && ` ${c.why}`}</span>
                      </p>
                    )}
                    <Points title="They may ask" points={c.questions} lang={lang} />
                    <Points title="Have ready" points={c.haveReady} lang={lang} />
                  </div>
                ))}
              </li>
            ))}
          </ul>
        </CollapsibleSection>
      )}
      {result && result.dropped.length > 0 && (
        <details className="ivb-dropped">
          <summary>{result.dropped.length} {result.dropped.length === 1 ? 'entry' : 'entries'} in the reply ignored</summary>
          <ul>{result.dropped.map((d, i) => <li key={i}>{d}</li>)}</ul>
        </details>
      )}

      <style>{`
        .ivb { display: flex; flex-direction: column; gap: 10px; }
        .ivb-lede { margin: 0; font-size: 12.5px; line-height: 1.5; color: var(--ink-soft); }
        .ivb-err { margin: 0; font-size: 12.5px; line-height: 1.45; color: var(--err-ink); }
        .ivb-err:empty { display: none; }
        .ivb-tally { margin: 0; font-size: 12.5px; font-weight: 600; line-height: 1.5; color: var(--ink); }
        .ivb-actions { display: flex; flex-wrap: wrap; gap: 6px; }
        .ivb-btn {
          display: inline-flex; align-items: center; gap: 5px; padding: 5px 10px;
          border-radius: var(--r-sm); border: 1px solid var(--line); background: var(--paper);
          font-size: 12px; font-weight: 600; color: var(--ink-soft); transition: color .12s, border-color .12s;
        }
        .ivb-btn:hover { color: var(--accent); border-color: var(--accent); }
        .ivb-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 14px; }
        .ivb-entry { display: flex; flex-direction: column; gap: 7px; }
        .ivb-item {
          display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin: 0;
          font-family: var(--sans); font-size: 12.5px; font-weight: 600; color: var(--ink);
        }
        .ivb-open {
          display: inline-flex; align-items: center; gap: 3px; flex-shrink: 0;
          font-size: 11.5px; font-weight: 600; color: var(--accent);
        }
        .ivb-claim {
          display: flex; flex-direction: column; gap: 6px; padding: 9px 11px;
          border: 1px solid var(--line); border-left: 3px solid var(--secondary-line);
          border-radius: var(--r-sm); background: var(--paper);
        }
        .ivb-claim.ivb-thin { border-left-color: var(--warn-ink); }
        .ivb-quote { font-size: 13px; line-height: 1.5; color: var(--ink); }
        .ivb-flag { display: flex; align-items: flex-start; gap: 5px; margin: 0; font-size: 12px; line-height: 1.45; color: var(--warn-ink); }
        .ivb-flag svg { flex-shrink: 0; margin-top: 2px; }
        .ivb-points-title { font-size: 11.5px; font-weight: 600; color: var(--ink-faint); }
        .ivb-points ul { margin: 2px 0 0; padding-left: 18px; font-size: 12.5px; line-height: 1.5; color: var(--ink-soft); }
        .ivb-dropped { font-size: 11.5px; color: var(--ink-faint); }
        .ivb-dropped summary { cursor: pointer; }
        .ivb-dropped ul { margin: 6px 0 0; padding-left: 18px; }
      `}</style>
    </div>
  )
}

function Points({ title, points, lang }: { title: string; points: string[]; lang: string }) {
  if (!points.length) return null
  return (
    <div className="ivb-points">
      <span className="ivb-points-title">{title}</span>
      <ul lang={lang}>{points.map((p, i) => <li key={i}>{p}</li>)}</ul>
    </div>
  )
}
