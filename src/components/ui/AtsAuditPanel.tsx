/**
 * B4 — the ATS / keyword audit, in a side panel the view editor opens from its
 * toolbar.
 *
 * It belongs to the view because it audits an ARTIFACT: the document this view
 * exports, not the CV behind it. It is a panel beside the editor rather than a
 * block inside it because acting on it means editing: including an item the
 * view left out, or writing a term into the item where you used it. The report
 * follows those edits as they happen.
 *
 * The free pass runs on a button with no model at all, so this panel is useful
 * on an install with no AI configured — the only advanced part is the optional
 * second pass, and that is the only part gated.
 */

import { useEffect, useMemo, useState } from 'react'
import { ScanSearch, Check, PackageOpen, CircleX, Quote, Sparkles, Plus, EyeOff, Undo2, PenLine } from 'lucide-react'
import { useStore } from '../../store/useStore'
import { AssistRun } from './AssistRun'
import { useAdvancedAssist, ExternalAssistContext } from './AdvancedAssistCard'
import { CollapsibleSection } from './CollapsibleSection'
import { selectRun, useAdvisors } from '../../store/useAdvisors'
import { useAdvisorRun, jsonReply } from '../../store/useAdvisorRun'
import {
  atsBaseline, buildAtsPrompt, coverageTally, describeModelTally, excludedCarriers, modelTally, reportRows,
  runLiteralAudit, unfoundQuoteNote, validateAtsResponse,
  type AtsCoverage, type AtsEquivalence, type AtsModelResult, type TermStatus,
} from '../../lib/ai/advanced/atsAudit'
import { postingCutNote } from '../../lib/ai/advanced/jobFit'
import { loadSkillTaxonomy } from '../../lib/skills/skillTaxonomy'
import { buildViewText } from '../../lib/export/viewText'
import type { ResumeView } from '../../../shared/types'

const STATUS_ICON: Record<TermStatus, React.ReactNode> = {
  present: <Check size={12} />,
  elsewhere: <PackageOpen size={12} />,
  absent: <CircleX size={12} />,
}

const STATUS_WORD: Record<TermStatus, string> = {
  present: 'In the export',
  elsewhere: 'Excluded from this view',
  absent: 'Not in your CV',
}

const VERDICT_WORD: Record<AtsEquivalence['verdict'], string> = {
  covered: 'said differently',
  phrasing: 'wording gap',
  missing: 'no equivalent found',
  noise: 'not a requirement',
}

/**
 * The bundled skill names, which let the free pass recognise a technology the
 * posting writes in lower case. A lazy chunk, and never worth failing over: the
 * pass works without it.
 */
const skillLibrary = (): Promise<string[]> => loadSkillTaxonomy().catch(() => [])

export function AtsAuditPanel({ view, onUpdate }: {
  view: ResumeView
  /** Writes to the view: the Include buttons re-include an item. */
  onUpdate: (patch: Partial<ResumeView>) => void
}) {
  const data = useStore((s) => s.data)
  const locale = useStore((s) => s.primaryLocale)
  const { enabled: advanced } = useAdvancedAssist()

  const resumeId = useStore((s) => s.currentResumeId) ?? ''
  const [posting, setPosting] = useState('')
  const [coverage, setCoverage] = useState<AtsCoverage | null>(null)
  /** The posting the report was made from, once a check has run. */
  const [checked, setChecked] = useState('')
  const [library, setLibrary] = useState<string[]>([])
  /**
   * Gaps the user set aside as not worth closing. Kept for the session, not
   * saved: what is relevant changes with the next posting.
   */
  const [setAside, setSetAside] = useState<ReadonlySet<string>>(new Set())

  const viewTextOut = useMemo(() => buildViewText(data, view, locale), [data, view, locale])

  /**
   * Restore the posting a stored report was produced from — on mount, and when
   * the open view changes.
   *
   * The model's answers are keyed to terms extracted from the posting, so
   * keeping the report without the posting would leave a table of verdicts about
   * nothing. The free pass is a local text search, so recomputing it here costs
   * nothing and no model call.
   */
  useEffect(() => {
    const stored = selectRun(useAdvisors.getState().runs, 'ats', resumeId, view.id)?.input ?? ''
    setPosting(stored)
    setChecked('')
    setCoverage(null)
    setSetAside(new Set())
    if (!stored) return
    let current = true
    void skillLibrary().then((lib) => {
      if (!current) return
      setLibrary(lib)
      setChecked(stored)
    })
    return () => { current = false }
  }, [resumeId, view.id])

  // The report follows the CV and the view while it is open: including an item
  // or writing a term in moves the row without another click. It re-reads the
  // posting that was CHECKED, not the one being typed, so editing the textarea
  // changes nothing until the button is pressed.
  useEffect(() => {
    setCoverage(checked ? runLiteralAudit(data, view, locale, checked, library) : null)
  }, [checked, data, view, locale, library])

  const runLiteral = async () => {
    setLibrary(await skillLibrary())
    setChecked(posting)
  }

  const include = (id: string) =>
    onUpdate({ excluded_item_ids: view.excluded_item_ids.filter((x) => x !== id) })
  const toggleAside = (term: string) => setSetAside((prev) => {
    const next = new Set(prev)
    if (next.has(term)) next.delete(term)
    else next.add(term)
    return next
  })

  const gaps = coverage?.terms.filter((t) => t.status !== 'present').map((t) => t.term) ?? []

  // The paid second pass is scoped to this view and held in the run store:
  // acting on an `elsewhere` verdict means navigating away to re-include an
  // item, and component state would lose the report on the way.
  const { ref, run, result: model, parseError: error } = useAdvisorRun<AtsModelResult>(
    'ats',
    // Against the export the run was sent: this one follows every edit.
    jsonReply((json, r) => validateAtsResponse(json, gaps, r.baseline?.fields.export ?? viewTextOut)),
    view.id,
    gaps.join('\u0000'),
  )

  const allRows = coverage ? reportRows(coverage, model) : []
  const rows = allRows.filter((r) => r.status === 'present' || !setAside.has(r.term))
  const asideRows = allRows.filter((r) => r.status !== 'present' && setAside.has(r.term))

  // Said where the button is. The verdicts themselves land on rows of a list
  // that can be sixty long, so without this line a finished run changed nothing
  // the user was looking at.
  const outcome = run?.status === 'running'
    ? `Asking about ${gaps.length} term(s)…`
    : model
      ? [
          `Checked ${gaps.length} term(s): ${describeModelTally(modelTally(model, gaps)) || 'nothing came back'}.`,
          unfoundQuoteNote(model),
          'The list below carries the detail.',
        ].filter(Boolean).join(' ')
      : ''

  const tally = coverage ? coverageTally({ ...coverage, terms: rows }) : null
  const ready = posting.trim().length > 40

  return (
    <div className="ats">
      <p className="ats-blurb">
        Reads the <strong>text this view actually exports</strong> and reports which
        of a posting&rsquo;s terms appear in it. Recruiters search their database by
        keyword, so a term that isn&rsquo;t in the document can&rsquo;t be found —
        whether or not you have the experience.
      </p>

      <label className="ats-label" htmlFor="ats-posting">Paste the job posting</label>
      <textarea
        id="ats-posting"
        className="ats-posting"
        rows={4}
        value={posting}
        onChange={(e) => setPosting(e.target.value)}
        placeholder="Paste the advert or requirement list here…"
      />

      <div className="ats-actions">
        <button className="ats-run" onClick={() => void runLiteral()} disabled={!ready}>
          <ScanSearch size={13} /> Check keywords
        </button>
        <span className="ats-free">No AI needed — this is a text search on your export.</span>
      </div>

      {/* Always mounted: a live region that appears with its text is not announced. */}
      <p className="ats-tip ats-cut" role="status">{coverage ? postingCutNote(checked) : ''}</p>

      {coverage && (
        <>
          {tally && (
            <div className="ats-tally">
              <span className="ats-chip ats-present">{tally.present} in the export</span>
              <span className="ats-chip ats-elsewhere">{tally.elsewhere} excluded by this view</span>
              <span className="ats-chip ats-absent">{tally.absent} not in your CV</span>
              {asideRows.length > 0 && <span className="ats-chip">{asideRows.length} set aside</span>}
            </div>
          )}

          {tally?.elsewhere ? (
            <p className="ats-tip">
              <PackageOpen size={13} /> The &ldquo;excluded&rdquo; ones are in your master CV but
              this view leaves those items out. Include the item and the term is in
              the export, without writing anything.
            </p>
          ) : null}
          {tally?.absent ? (
            <p className="ats-tip ats-tip-absent">
              <PenLine size={13} /> A term &ldquo;not in your CV&rdquo; is only worth adding where you
              really used it: write it into that project or role, in your own words.
              This report updates as you edit. If it doesn&rsquo;t apply to you, set it
              aside rather than adding it.
            </p>
          ) : null}

          {gaps.length > 0 && (
            <div className="ats-second">
              <div className="ats-second-head">
                <Sparkles size={13} /> Second pass — synonyms, the other language, and where a truthful mention would fit
              </div>
              <p className="ats-blurb">
                A text search can&rsquo;t tell that &ldquo;K8s&rdquo; is Kubernetes, or that your
                Norwegian text already answers an English requirement. This asks your
                model about the {gaps.length} term(s) that weren&rsquo;t found and marks
                each one in the list below — including any that aren&rsquo;t requirements
                at all. It will never suggest claiming something your CV doesn&rsquo;t show.
              </p>
              <ExternalAssistContext.Provider value={!advanced}>
              <AssistRun
                buildPrompt={() => buildAtsPrompt(coverage, viewTextOut, posting, locale)}
                advisor={{ ...ref, takeBaseline: () => atsBaseline(viewTextOut, locale) }}
                advisorInput={posting}
                label="Check for equivalents"
                maxTokens={8000}
                advanced
                wholeCv
                hasManualPath={false}
              />
              </ExternalAssistContext.Provider>
              {/* Always mounted: a live region that appears with its text is not announced. */}
              <p className="ats-outcome" role="status">{outcome}</p>
            </div>
          )}


          <CollapsibleSection title="Terms" count={coverage.terms.length}>
          <ul className="ats-list">
            {rows.map((t) => {
              const eq = t.equivalence
              return (
                <li key={t.term} className={`ats-term ats-${t.status}${eq?.verdict === 'noise' ? ' ats-noise' : ''}`}>
                  <div className="ats-term-head">
                    <span className="ats-status">{STATUS_ICON[t.status]} {STATUS_WORD[t.status]}</span>
                    <span className="ats-word">{t.term}</span>
                    {t.known && <span className="ats-known" title="This is in your skill, role or industry registry">registry</span>}
                    {eq && (
                      <span className={`ats-verdict ats-v-${eq.verdict}`}>{VERDICT_WORD[eq.verdict]}</span>
                    )}
                  </div>
                  {eq?.quote && (
                    <p className="ats-quote"><Quote size={11} /> {eq.quote}</p>
                  )}
                  {eq?.suggestion && <p className="ats-suggestion">{eq.suggestion}</p>}
                  {t.status === 'elsewhere' && (
                    <ul className="ats-carriers">
                      {excludedCarriers(data, view, locale, t.term).map((c) => (
                        <li key={c.id}>
                          <span>{c.label}</span>
                          <button type="button" className="ats-act" onClick={() => include(c.id)}
                            aria-label={`Include ${c.label} in this view`}>
                            <Plus size={12} /> Include
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {t.status !== 'present' && (
                    <button type="button" className="ats-act ats-aside" onClick={() => toggleAside(t.term)}
                      aria-label={`Set ${t.term} aside as not relevant`}>
                      <EyeOff size={12} /> Not relevant
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
          </CollapsibleSection>

          {asideRows.length > 0 && (
            <CollapsibleSection title="Set aside" count={asideRows.length} defaultOpen={false}>
              <ul className="ats-list">
                {asideRows.map((t) => (
                  <li key={t.term} className="ats-term ats-noise">
                    <div className="ats-term-head">
                      <span className="ats-word">{t.term}</span>
                      <button type="button" className="ats-act" onClick={() => toggleAside(t.term)}
                        aria-label={`Put ${t.term} back on the list`}>
                        <Undo2 size={12} /> Put back
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </CollapsibleSection>
          )}

          {error && <p className="ats-err" role="alert">{error}</p>}
          {model && model.dropped.length > 0 && (
            <details className="ats-dropped">
              <summary>{model.dropped.length} note(s) on what in the reply was not used</summary>
              <ul>{model.dropped.map((d, i) => <li key={i}>{d}</li>)}</ul>
            </details>
          )}
        </>
      )}

      <style>{`
        .ats { display: flex; flex-direction: column; gap: 8px; }
        .ats-blurb { margin: 0; font-size: 12.5px; line-height: 1.5; color: var(--ink-soft); }
        .ats-label { font-size: 12px; font-weight: 600; color: var(--ink-soft); }
        .ats-posting {
          width: 100%; padding: 9px 11px; font: inherit; font-size: 13px; line-height: 1.5;
          border: 1px solid var(--line); border-radius: var(--r-sm);
          background: var(--paper); color: var(--ink); resize: vertical;
        }
        .ats-posting:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-wash); }
        .ats-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
        .ats-run {
          display: inline-flex; align-items: center; gap: 6px;
          padding: 8px 13px; border-radius: var(--r-sm); font-size: 13px; font-weight: 600;
          background: var(--accent); color: #fff; border: 1px solid var(--accent); cursor: pointer;
        }
        .ats-run:hover:not(:disabled) { background: var(--accent-bright); }
        .ats-run:disabled { opacity: .55; cursor: default; }
        .ats-free { font-size: 11.5px; color: var(--ok-ink); }
        .ats-tally { display: flex; gap: 6px; flex-wrap: wrap; }
        .ats-chip {
          font-size: 11.5px; font-weight: 600; padding: 2px 9px; border-radius: 999px;
          border: 1px solid var(--line);
        }
        .ats-chip.ats-present { color: var(--ok-ink); background: var(--ok-wash); border-color: var(--ok-ink); }
        .ats-chip.ats-elsewhere { color: var(--warn-ink); background: var(--warn-wash); border-color: var(--warn-ink); }
        .ats-chip.ats-absent { color: var(--err-ink); background: var(--err-wash); border-color: var(--err-ink); }
        .ats-tip {
          display: flex; align-items: flex-start; gap: 6px; margin: 0;
          font-size: 12.5px; line-height: 1.5; color: var(--warn-ink);
        }
        .ats-cut:empty { display: none; }
        .ats-tip svg { flex-shrink: 0; margin-top: 2px; }
        .ats-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 5px; }
        .ats-term {
          border: 1px solid var(--line); border-left-width: 3px;
          border-radius: var(--r-sm); background: var(--paper); padding: 7px 10px;
        }
        .ats-term.ats-present { border-left-color: var(--ok-ink); }
        .ats-term.ats-elsewhere { border-left-color: var(--warn-ink); }
        .ats-term.ats-absent { border-left-color: var(--err-ink); }
        .ats-term-head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
        .ats-status {
          display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0;
          font-size: 11px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase;
        }
        .ats-present .ats-status { color: var(--ok-ink); }
        .ats-elsewhere .ats-status { color: var(--warn-ink); }
        .ats-absent .ats-status { color: var(--err-ink); }
        .ats-word { font-size: 13px; font-weight: 600; color: var(--ink); }
        .ats-known, .ats-verdict {
          font-size: 11px; font-weight: 600; border-radius: 999px; padding: 0 6px;
          border: 1px solid var(--line); color: var(--ink-faint);
        }
        .ats-verdict.ats-v-covered { color: var(--ok-ink); border-color: var(--ok-ink); background: var(--ok-wash); }
        .ats-verdict.ats-v-phrasing { color: var(--secondary-ink-text); border-color: var(--secondary-line); background: var(--secondary-tint); }
        .ats-verdict.ats-v-missing { color: var(--err-ink); border-color: var(--err-ink); background: var(--err-wash); }
        .ats-term.ats-noise { border-left-color: var(--line-strong); background: var(--paper-sunken); }
        .ats-noise .ats-status, .ats-noise .ats-word { color: var(--ink-soft); font-weight: 500; }
        .ats-outcome { margin: 0; font-size: 12.5px; font-weight: 600; line-height: 1.5; color: var(--ink); }
        .ats-outcome:empty { display: none; }
        .ats-quote {
          display: flex; align-items: flex-start; gap: 5px; margin: 4px 0 0;
          font-size: 12px; font-style: italic; color: var(--ink-soft); line-height: 1.45;
        }
        .ats-quote svg { flex-shrink: 0; margin-top: 3px; }
        .ats-suggestion { margin: 3px 0 0; font-size: 12.5px; line-height: 1.5; color: var(--ink-soft); }
        .ats-second {
          display: flex; flex-direction: column; gap: 8px; margin-top: 4px;
          padding: 11px; border: 1px solid var(--secondary-line);
          border-radius: var(--r-sm); background: var(--paper-raised);
        }
        .ats-second-head {
          display: flex; align-items: center; gap: 6px;
          font-size: 12.5px; font-weight: 600; color: var(--secondary-ink-text);
        }
        .ats-err { margin: 0; font-size: 12.5px; color: var(--err-ink); }
        .ats-tip-absent { color: var(--ink-soft); }
        .ats-carriers { list-style: none; margin: 6px 0 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
        .ats-carriers li { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12.5px; color: var(--ink-soft); }
        .ats-act {
          display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0;
          padding: 2px 8px; border-radius: var(--r-sm); font-size: 11.5px; font-weight: 600;
          color: var(--accent); background: var(--paper); border: 1px solid var(--line); cursor: pointer;
          transition: border-color .12s, background .12s;
        }
        .ats-act:hover { border-color: var(--accent); background: var(--accent-wash); }
        .ats-aside { margin-top: 6px; color: var(--ink-soft); }
        .ats-term-head .ats-act { margin-left: auto; }
        .ats-dropped { font-size: 11.5px; color: var(--ink-faint); }
        .ats-dropped summary { cursor: pointer; }
        .ats-dropped ul { margin: 6px 0 0; padding-left: 18px; }
      `}</style>
    </div>
  )
}
