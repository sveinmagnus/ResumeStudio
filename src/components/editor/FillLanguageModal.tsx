/**
 * "Fill a language" (lib/ai/advanced/fillLanguage.ts): pick two of the CV's
 * languages, have what one is missing drafted from the other, and decide draft
 * by draft. The run and the drafts live in the advisor store, so this dialog
 * can be closed at any point without losing either.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Check, CheckCheck, CircleStop, Languages, Square, Trash2 } from 'lucide-react'
import { useStore } from '../../store/useStore'
import { useAdvisorRun } from '../../store/useAdvisorRun'
import { runKey } from '../../store/useAdvisors'
import { cancelFill, editFillDraft, fillRef, startFill, useFillProgress } from '../../store/useFillLanguage'
import {
  UNPICKED_GROUPS, applyFill, defaultPair, draftAsText, draftFromText, groupSlots, missingIn, parseFillReply, reviewFill,
  type FillReview, type FillRow,
} from '../../lib/ai/advanced/fillLanguage'
import { slotOf } from '../../lib/ai/advanced/cvDigest'
import { canDraftBetween, getTranslationAvailability } from '../../lib/ai/translateClient'
import { LOCALE_LABELS, bcp47 } from '../../lib/core/locales'
import { openSettings } from '../../lib/core/settingsBus'
import { lookup } from '../../../shared/lookup'
import { ModalShell } from '../ui/ModalShell'

const NONE: string[] = []

const nameOf = (locale: string) => lookup<{ name: string } | null>(LOCALE_LABELS, locale, null)?.name ?? locale
const fields = (n: number) => `${n} ${n === 1 ? 'field' : 'fields'}`

export function FillLanguageModal({ initialTarget, onClose }: { initialTarget?: string; onClose: () => void }) {
  const data = useStore((s) => s.data)
  const mutations = useStore((s) => s.mutationCount)
  const replaceData = useStore((s) => s.replaceData)
  const locales = useStore((s) => s.data.resume?.supported_locales) ?? NONE

  const [pair, setPair] = useState(() => {
    const start = defaultPair(data, locales) ?? { source: locales[0] ?? '', target: '' }
    if (!initialTarget || !locales.includes(initialTarget)) return start
    return { target: initialTarget, source: start.source === initialTarget ? start.target : start.source }
  })
  const { source, target } = pair
  const setSource = (l: string) => setPair((p) => ({ source: l, target: l === p.target ? p.source : p.target }))
  const setTarget = (l: string) => setPair((p) => ({ target: l, source: l === p.source ? p.target : p.source }))

  const { ref, run, result, parseError, resolve, resolveMany, reopen, clear } = useAdvisorRun<FillReview>(
    'fill', (raw, r) => reviewFill(parseFillReply(raw), useStore.getState().data, r.baseline, target), target, String(mutations),
  )
  const running = run?.status === 'running'
  const from = run?.baseline?.locale ?? source

  const [available, setAvailable] = useState<boolean | null>(null)
  useEffect(() => {
    let current = true
    void getTranslationAvailability().then((ok) => { if (current) setAvailable(ok) })
    return () => { current = false }
  }, [])

  const missing = useMemo(() => missingIn(data, source, target), [data, source, target])
  const groups = useMemo(() => groupSlots(missing), [missing])
  /** Only what the person changed: a group they have not touched follows its default. */
  const [picked, setPicked] = useState<Record<string, boolean>>({})
  const isPicked = (group: string) => lookup<boolean | null>(picked, group, null) ?? !UNPICKED_GROUPS.has(group)
  const chosen = missing.filter((s) => isPicked(s.group))

  const [note, setNote] = useState('')
  const start = () => {
    setNote('')
    void startFill(ref, data, chosen, source)
  }

  // In `resolved`, accepted is a tick and dismissed is a draft that was applied.
  const rows = (result?.rows ?? []).filter((r) => run?.resolved[r.slot.key] !== 'dismissed')
  const open = rows.filter((r) => !r.stale)
  const ticked = open.filter((r) => run?.resolved[r.slot.key] === 'accepted')
  const allOn = open.length > 0 && ticked.length === open.length
  const toggleAll = () => {
    if (allOn) for (const r of ticked) reopen(r.slot.key)
    else resolveMany(open.map((r) => r.slot.key), 'accepted')
  }

  const apply = () => {
    if (!run?.baseline) return
    const done = applyFill(useStore.getState().data, ticked, run.baseline, target)
    if (done.applied.length) replaceData(done.data)
    // With no draft left to decide, the dialog goes back to what is still missing.
    if (done.applied.length === rows.length) clear()
    else resolveMany(done.applied, 'dismissed')
    setNote(`Filled ${fields(done.applied.length)}.${done.skipped.length ? ` Left ${fields(done.skipped.length)} alone: the text there changed after the draft was made.` : ''} Undo takes them back together.`)
  }
  const startOver = () => {
    clear()
    setNote('')
  }

  return (
    <ModalShell
      className="flm-modal" label="Fill a language" onClose={onClose}
      title={<><Languages size={16} /> Fill a language</>}
    >
      <div className="flm-body">
        <p className="flm-lede">
          Drafts every field that has text in one language and none in the other. You read
          the drafts, change what you like, and tick the ones to use. Text you already have
          is never replaced, and names of organisations are left out.
        </p>
        <div className="flm-pair">
          <LanguageSelect label="From" value={from} locales={locales} onChange={setSource} disabled={!!run} />
          <LanguageSelect label="Into" value={target} locales={locales} onChange={setTarget} disabled={running} />
        </div>

        {available === false && !result && (
          <p className="flm-warn">
            <AlertTriangle size={14} />
            <span>
              This needs a translation service, and none is set up. LibreTranslate, DeepL, Google, Azure
              or your own AI model will do.{' '}
              <button type="button" className="flm-link" onClick={() => { onClose(); openSettings('translation') }}>Open translation settings</button>
            </span>
          </p>
        )}

        {!run && available && (
          !canDraftBetween(source, target) ? <p className="flm-lede">These two languages cannot be translated between.</p>
            : missing.length === 0 ? <p className="flm-ok"><Check size={14} /> Nothing is missing in {nameOf(target)} that {nameOf(source)} has.</p>
              : (
                <>
                  <fieldset className="flm-groups">
                    <legend>What to draft in {nameOf(target)}</legend>
                    {groups.map((g) => (
                      <label key={g.group} className="flm-check">
                        <input type="checkbox" checked={isPicked(g.group)} onChange={(e) => setPicked((p) => ({ ...p, [g.group]: e.target.checked }))} />
                        {g.group} <span className="flm-count">{g.count}</span>
                      </label>
                    ))}
                  </fieldset>
                  {groups.some((g) => UNPICKED_GROUPS.has(g.group)) && (
                    <p className="flm-lede">Skill names start unticked: most are product names, which a translator gets wrong.</p>
                  )}
                  <p className="flm-lede">Each field is sent to the translation service chosen in Settings, a few at a time.</p>
                  <button type="button" className="flm-primary" onClick={start} disabled={!chosen.length}>
                    <Languages size={14} /> Draft {fields(chosen.length)}
                  </button>
                </>
              )
        )}

        <Progress target={target} />
        {run?.status === 'error' && (
          <p className="flm-err" role="alert">
            {run.error} <button type="button" className="flm-link" onClick={startOver}>Start again</button>
          </p>
        )}
        {parseError && (
          <p className="flm-err" role="alert">
            {parseError} <button type="button" className="flm-link" onClick={startOver}>Start again</button>
          </p>
        )}
        {/* Always mounted: a live region that appears with its text is not announced. */}
        <p className="flm-note" role="status">{note}</p>

        {result && (
          <>
            <Outcome review={result} />
            {rows.length > 0 && (
              <div className="flm-bar">
                <span>{ticked.length} of {open.length} ticked</span>
                <button type="button" className="flm-ghost" onClick={toggleAll} disabled={!open.length}>
                  {allOn ? <Square size={12} /> : <CheckCheck size={12} />} {allOn ? 'Untick all' : 'Tick all'}
                </button>
              </div>
            )}
            <ul className="flm-list">
              {rows.map((r) => (
                <DraftRow
                  key={r.slot.key} row={r} from={from} target={target}
                  ticked={run?.resolved[r.slot.key] === 'accepted'}
                  onTick={(on) => (on ? resolve(r.slot.key, 'accepted') : reopen(r.slot.key))}
                  onEdit={(text) => editFillDraft(ref, r.slot.key, text)}
                />
              ))}
            </ul>
            <div className="flm-actions">
              {rows.length > 0 && (
                <button type="button" className="flm-primary" onClick={apply} disabled={!ticked.length}>
                  <Check size={14} /> Use {ticked.length || ''} ticked
                </button>
              )}
              <button type="button" className="flm-ghost" onClick={startOver}>
                <Trash2 size={12} /> {rows.length ? 'Discard the rest' : 'Start again'}
              </button>
            </div>
          </>
        )}
      </div>

      <style>{`
        .flm-modal { max-width: 860px; max-height: 88vh; }
        .flm-modal .modal-title svg { color: var(--accent); }
        .flm-body { overflow-y: auto; margin-top: 10px; display: flex; flex-direction: column; gap: 12px; }
        .flm-lede { margin: 0; font-size: 13px; line-height: 1.55; color: var(--ink-soft); }
        .flm-pair { display: flex; gap: 12px; flex-wrap: wrap; }
        .flm-lang { display: flex; flex-direction: column; gap: 4px; font-size: 12px; font-weight: 600; color: var(--ink-soft); }
        .flm-lang select {
          min-width: 170px; padding: 7px 9px; font: inherit; font-size: 13px; font-weight: 400; color: var(--ink);
          border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--paper);
        }
        .flm-warn {
          display: flex; align-items: flex-start; gap: 8px; margin: 0; padding: 10px 12px;
          font-size: 13px; line-height: 1.5; color: var(--warn-ink); background: var(--warn-wash); border-radius: var(--r-sm);
        }
        .flm-warn svg { flex-shrink: 0; margin-top: 3px; }
        .flm-link { padding: 0; font: inherit; font-weight: 600; text-decoration: underline; color: var(--accent); }
        .flm-ok { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 13px; color: var(--ok-ink); }
        .flm-groups { border: 1px solid var(--line); border-radius: var(--r-sm); padding: 8px 12px 10px; display: flex; flex-wrap: wrap; gap: 6px 18px; }
        .flm-groups legend { padding: 0 5px; font-size: 12px; font-weight: 600; color: var(--ink-soft); }
        .flm-check { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: var(--ink); cursor: pointer; }
        .flm-count { font-size: 12px; color: var(--ink-faint); font-variant-numeric: tabular-nums; }
        .flm-primary {
          display: inline-flex; align-items: center; gap: 7px; align-self: flex-start; padding: 8px 14px;
          border-radius: var(--r-sm); font-size: 13px; font-weight: 600;
          background: var(--accent); color: #fff; border: 1px solid var(--accent);
        }
        .flm-primary:hover:not(:disabled) { background: var(--accent-bright); }
        .flm-primary:disabled { opacity: .55; cursor: default; }
        .flm-ghost {
          display: inline-flex; align-items: center; gap: 5px; padding: 5px 10px; border-radius: var(--r-sm);
          border: 1px solid var(--line); background: var(--paper); font-size: 12px; font-weight: 600; color: var(--ink-soft);
          transition: color .12s, border-color .12s;
        }
        .flm-ghost:hover:not(:disabled) { color: var(--accent); border-color: var(--accent); }
        .flm-progress { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 13px; color: var(--ink-soft); }
        .flm-progress progress { flex: 1 1 200px; height: 9px; accent-color: var(--accent); }
        .flm-err { margin: 0; font-size: 13px; line-height: 1.5; color: var(--err-ink); }
        .flm-note { margin: 0; font-size: 13px; font-weight: 600; color: var(--ok-ink); }
        .flm-note:empty { display: none; }
        .flm-bar { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 12.5px; color: var(--ink-soft); }
        .flm-list { list-style: none; display: flex; flex-direction: column; gap: 8px; }
        .flm-row { display: flex; flex-direction: column; gap: 7px; padding: 10px 12px; border: 1px solid var(--line); border-radius: var(--r-sm); }
        .flm-on { border-color: var(--accent); background: var(--accent-wash); }
        .flm-pick { display: flex; align-items: flex-start; gap: 8px; font-size: 12.5px; line-height: 1.4; color: var(--ink-soft); cursor: pointer; }
        .flm-pick input { margin-top: 2px; flex-shrink: 0; }
        .flm-two { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
        @media (max-width: 720px) { .flm-two { grid-template-columns: 1fr; } }
        .flm-source { margin: 0; font-size: 13px; line-height: 1.5; color: var(--ink); white-space: pre-line; overflow-wrap: anywhere; }
        .flm-draft {
          width: 100%; padding: 7px 9px; font: inherit; font-size: 13px; line-height: 1.5; color: var(--ink);
          border: 1px solid var(--secondary-line); border-radius: var(--r-sm); background: var(--secondary-tint); resize: vertical;
        }
        .flm-draft:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-wash); }
        .flm-stale { margin: 0; font-size: 12.5px; color: var(--warn-ink); }
        .flm-actions { position: sticky; bottom: 0; display: flex; align-items: center; gap: 10px; padding: 10px 0 2px; background: var(--paper); border-top: 1px solid var(--line); }
        .flm-failed { font-size: 12.5px; color: var(--ink-soft); }
        .flm-failed summary { cursor: pointer; }
        .flm-failed ul { margin: 6px 0 0; padding-left: 18px; }
      `}</style>
    </ModalShell>
  )
}

function LanguageSelect({ label, value, locales, onChange, disabled }: {
  label: string; value: string; locales: readonly string[]; onChange: (locale: string) => void; disabled: boolean
}) {
  return (
    <label className="flm-lang">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled}>
        {locales.map((l) => <option key={l} value={l}>{nameOf(l)}</option>)}
      </select>
    </label>
  )
}

function Progress({ target }: { target: string }) {
  const resumeId = useStore((s) => s.currentResumeId) ?? ''
  const ref = fillRef(resumeId, target)
  const progress = useFillProgress((s) => lookup<(typeof s.runs)[string] | null>(s.runs, runKey(ref), null))
  // Announced in tenths: eighty fields would otherwise be eighty interruptions.
  const tenths = progress ? Math.floor((progress.done / progress.total) * 10) : 0
  return (
    <>
      <p className="sr-only" role="status">
        {!progress ? '' : progress.waiting ? 'Waiting for the translation service.'
          : progress.cancelling ? 'Stopping.' : `Drafting, ${tenths * 10} percent done.`}
      </p>
      {progress && (
        <div className="flm-progress">
          <progress value={progress.done} max={progress.total} aria-label="Fields drafted" />
          <span>
            {progress.done} of {progress.total}
            {progress.cancelling ? ', stopping…' : progress.waiting ? ', waiting for the service’s request limit…' : ''}
          </span>
          <button type="button" className="flm-ghost" onClick={() => cancelFill(ref)} disabled={progress.cancelling}>
            <CircleStop size={12} /> Cancel
          </button>
        </div>
      )}
    </>
  )
}

/** What the run did not deliver, so a partial result never reads as a whole one. */
function Outcome({ review }: { review: FillReview }) {
  const { failed, notReached, stopped, gone } = review
  return (
    <>
      {(notReached > 0 || stopped) && (
        <p className="flm-lede">
          {stopped === 'cancelled' ? 'You stopped the run.' : 'The translation service stopped answering.'}
          {notReached > 0 && ` ${fields(notReached)} not drafted. Use or discard these, then run it again for the rest.`}
        </p>
      )}
      {gone > 0 && <p className="flm-lede">{fields(gone)} drafted for something you have deleted since.</p>}
      {failed.length > 0 && (
        <details className="flm-failed">
          <summary>{fields(failed.length)} could not be drafted</summary>
          <ul>{failed.map((f, i) => <li key={i}>{f.label}: {f.reason}</li>)}</ul>
        </details>
      )}
    </>
  )
}

function DraftRow({ row, from, target, ticked, onTick, onEdit }: {
  row: FillRow
  from: string
  target: string
  ticked: boolean
  onTick: (on: boolean) => void
  /** The edited draft, in the field's stored shape. */
  onEdit: (stored: string) => void
}) {
  const { slot, draft, stale } = row
  const stored = useMemo(() => draftAsText(slot, draft), [slot, draft])
  const [text, setText] = useState(stored)
  const what = `${slot.itemLabel}, ${slot.fieldLabel}`
  const commit = () => { if (text !== stored) onEdit(draftFromText(slot, draft, text)) }
  // Esc removes the dialog with the box still focused, and a removed box never blurs.
  const pending = useRef(commit)
  useEffect(() => { pending.current = commit })
  useEffect(() => () => pending.current(), [])
  const edit = (next: string) => {
    setText(next)
    if (!ticked) onTick(true)
  }
  return (
    <li className={ticked && !stale ? 'flm-row flm-on' : 'flm-row'}>
      <label className="flm-pick">
        <input type="checkbox" checked={ticked && !stale} disabled={!!stale} onChange={(e) => onTick(e.target.checked)} />
        <span>{slot.group} · {slot.itemLabel} · <strong>{slot.fieldLabel}</strong></span>
      </label>
      {stale ? <p className="flm-stale">{stale}</p> : (
        <div className="flm-two">
          <p className="flm-source" lang={bcp47(from)}>{draftAsText(slot, slotOf(slot.value, from))}</p>
          <textarea
            className="flm-draft" lang={bcp47(target)} aria-label={`Draft for ${what} (${nameOf(target)})`}
            rows={Math.min(12, text.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 48)), 0))}
            value={text} onChange={(e) => edit(e.target.value)} onBlur={commit}
          />
        </div>
      )}
    </li>
  )
}
