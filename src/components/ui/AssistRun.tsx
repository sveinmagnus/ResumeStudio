/**
 * The ONE control behind every "Run with my AI" affordance.
 *
 * It exists so the two promises the app makes about AI are made in exactly one
 * place: where your content goes, and that the manual path is always yours to
 * take. Every assist (tailoring, AI import, bulk add, skill extraction, key
 * points, anonymisation check, page fitting) renders this rather than rolling
 * its own button + disclaimer, because a per-feature disclaimer is a
 * per-feature chance to get the privacy story wrong.
 *
 * Behaviour:
 *  - Configured  → Run button labelled with the model + a provenance line.
 *  - Remote      → the provenance line says so; a `wholeCv` task additionally
 *                  confirms ONCE per session before its first send.
 *  - Too long    → a hint, but Run stays enabled (the user's call).
 *  - Running     → Cancel beside it; the request and the model's work stop.
 *  - Cut off     → a line saying the reply may be incomplete.
 *  - Unconfigured→ no Run at all; the manual path is the only path.
 *  - Always      → "do it manually instead" reveals the caller's own
 *                  copy-prompt / paste-result steps.
 */

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Sparkles, Loader2, AlertTriangle, Info, ShieldCheck, ChevronDown, ClipboardCopy } from 'lucide-react'
import { api } from '../../lib/sync/api'
import { useAssistStatus, useExternalOnly } from './AdvancedAssistCard'
import {
  providerBlurb, sizeHint, isRemote, backendName, looksWeakForWriting, MANUAL_BLURB,
} from '../../lib/ai/llmAssist'
import { runKey, selectRun, startAdvisor, useAdvisors, type AdvisorRef } from '../../store/useAdvisors'
import type { RewriteBaseline } from '../../lib/ai/advanced/assistProposals'
import { confirmDialog } from './ConfirmDialog'
import { useOnceOnScreen } from './useOnceOnScreen'
import { openSettings } from '../../lib/core/settingsBus'

/**
 * Remote whole-CV sends confirm once per session, then stay quiet. Module-level
 * so it spans modals (you shouldn't re-confirm per dialog), and reset alongside
 * the memoized status so changing provider in Settings re-asks — consenting to
 * send to a local box is not consent to send to OpenAI.
 */
let remoteConsent = false
export function resetAssistConsent(): void { remoteConsent = false }

interface Props {
  /**
   * Called on every render while a model is configured (the size hint tracks
   * the prompt live as the user types/pastes) — keep it cheap-ish and pure.
   */
  buildPrompt: () => string
  /**
   * The model's raw reply. The caller validates it exactly as it validates a
   * paste. Not used when `advisor` is set — the reply goes to the advisor store
   * instead, and the panel reads it from there.
   */
  onResult?: (text: string) => void
  /**
   * Run through the advisor store rather than local state, so the request
   * survives the user navigating away mid-flight and the reply is still there
   * when they come back. See `store/useAdvisors.ts` — this is what stops a
   * minute-long, paid-for run being thrown away by a click.
   */
  advisor?: AdvisorRef
  /**
   * What the user typed for this run (a pasted posting, a brief), stored with
   * it so a panel can restore the input its results are read against. See
   * `AdvisorRun.input`.
   */
  advisorInput?: string
  /**
   * In-item placement: the button sits under the field it applies to, styled
   * like the Copy/Draft/Summarize chips beside it, with the provenance and
   * model warnings laid out to its RIGHT rather than stacked underneath. Six
   * of these down a project card is a lot of vertical space to spend on the
   * same sentence.
   */
  compact?: boolean
  /**
   * Warn that a small model will struggle with this particular task. Writing
   * assists set it; structural ones (extract these skills) don't need to.
   */
  warnWeakModel?: boolean
  /** True when the prompt carries the whole CV — gates the once-per-session confirm. */
  wholeCv?: boolean
  disabled?: boolean
  /** Verb on the button, e.g. "Tailor this view". */
  label?: string
  /** Max reply tokens, for tasks that return a lot (a full CV import). */
  maxTokens?: number
  /**
   * An ADVANCED task (whole-CV review, positioning, …): asks the server for the
   * high-end budget — bigger prompt, longer reply, longer timeout — which it
   * grants only if the model is declared high-end. Callers gate their own UI on
   * `supportsAdvanced` too; this flag is what makes the server agree.
   */
  advanced?: boolean
  /**
   * Does this screen offer a copy-prompt / paste-result path at all? It decides
   * the wording when no model is configured — pointing at "the manual path"
   * when there is none is a dead end.
   *
   * REQUIRED, and deliberately not inferred from `children`. `children` only
   * says whether AssistRun renders the steps *itself*: the tailor modal passes
   * them here, but the AI-import and bulk-add modals lay their own steps out as
   * numbered stages beside this control. Inferring from `children` therefore
   * told those two there was no manual path while one was on screen — the same
   * bug as before, pointing the other way. So each caller states the truth and
   * the compiler asks the question.
   */
  hasManualPath: boolean
  /** The caller's existing copy/paste steps, revealed by "do it manually". */
  children?: ReactNode
}

export function AssistRun({
  buildPrompt, onResult, wholeCv = false, disabled = false,
  label = 'Run with my AI', maxTokens, advanced = false, advisor, advisorInput,
  compact = false, warnWeakModel = false, hasManualPath, children,
}: Props) {
  const status = useAssistStatus()
  // Inside an advanced card with no high-end model: copy/paste only.
  const externalOnly = useExternalOnly()
  const [localBusy, setLocalBusy] = useState(false)
  const [localErr, setLocalErr] = useState<string | null>(null)
  const [localCutOff, setLocalCutOff] = useState(false)
  /** The plain path's request; a stored run's belongs to the advisor store. */
  const localRequest = useRef<AbortController | null>(null)
  /** The texts as they stood when the prompt was last copied out, for the run it was copied for. */
  const copied = useRef<{ key: string; take: RewriteBaseline } | null>(null)

  // With an advisor, busy/error are properties of the RUN, not of this
  // component — that's the whole point: unmounting must not lose them.
  const storedRun = useAdvisors((s) =>
    (advisor ? selectRun(s.runs, advisor.id, advisor.resumeId, advisor.scope) : undefined))
  const busy = advisor ? storedRun?.status === 'running' : localBusy
  const err = advisor ? (storedRun?.status === 'error' ? storedRun.error ?? null : null) : localErr
  const cutOff = advisor ? storedRun?.status === 'done' && storedRun.truncated === true : localCutOff
  const clearRun = useCallback(() => {
    if (advisor) useAdvisors.getState().clear(advisor)
  }, [advisor])
  // Manual is the only path with no model, so it starts open in that case.
  const [manualOpen, setManualOpen] = useState(false)

  const run = useCallback(async () => {
    setLocalErr(null)
    const prompt = buildPrompt()
    if (!prompt.trim()) return

    if (wholeCv && isRemote(status) && !remoteConsent) {
      const ok = await confirmDialog({
        title: 'Send this to your AI provider?',
        message:
          `This sends your CV content to ${status.provider}${status.model ? ` (${status.model})` : ''} over the internet. ` +
          'A model on the machine that runs Resume Studio would not send it to an outside service. Asked once per session.',
        confirmLabel: 'Send',
      })
      if (!ok) return
      remoteConsent = true
    }

    if (advisor) {
      // Fire and forget: the store owns the request from here, so this
      // component can unmount without cancelling anything.
      void startAdvisor(advisor, prompt, { maxTokens, advanced, input: advisorInput })
      return
    }

    const request = new AbortController()
    localRequest.current = request
    let truncated = false
    setLocalBusy(true)
    setLocalCutOff(false)
    try {
      const text = await api.llmComplete(prompt, maxTokens, advanced, {
        signal: request.signal, onTruncated: () => { truncated = true },
      })
      if (request.signal.aborted) return
      setLocalCutOff(truncated)
      onResult?.(text)
    } catch (e) {
      if (!request.signal.aborted) setLocalErr((e as Error).message)
    } finally {
      // A cancelled request settles late, possibly after the next one started.
      if (localRequest.current === request) {
        localRequest.current = null
        setLocalBusy(false)
      }
    }
  }, [buildPrompt, onResult, wholeCv, status, maxTokens, advanced, advisor, advisorInput])

  const runButton = useRef<HTMLButtonElement>(null)
  const cancelled = useRef(false)
  const cancel = useCallback(() => {
    cancelled.current = true
    if (advisor) { useAdvisors.getState().cancel(advisor); return }
    localRequest.current?.abort()
    localRequest.current = null
    setLocalBusy(false)
  }, [advisor])

  /**
   * Announce start and completion to assistive tech.
   *
   * The button's label flips to "Working…", but a label change on a control
   * that is simultaneously disabled is not reliably announced — and the RESULTS
   * render in a sibling panel with no live region of its own. So a run that can
   * take up to three minutes (the advanced budget) finished in silence.
   *
   * The five Overview advisors already had `AdvisorToast` for this; the panels
   * that hold their results locally (D1/D2/D3, B4, B5, C4) had nothing. Putting
   * it here covers every assist, present and future, from the one control they
   * all render.
   *
   * Errors are deliberately NOT repeated here — they already have role="alert"
   * below, and announcing both would say it twice.
   */
  const [announcement, setAnnouncement] = useState('')
  const wasBusy = useRef(false)
  useEffect(() => {
    if (busy && !wasBusy.current) {
      cancelled.current = false
      setAnnouncement(`${label} started…`)
    } else if (cancelled.current && !busy) {
      cancelled.current = false
      setAnnouncement(`${label} cancelled.`)
      // The Cancel button that had focus is gone.
      runButton.current?.focus()
    } else if (!busy && wasBusy.current) {
      setAnnouncement(err ? '' : `${label} finished. Review the results below.`)
    }
    wasBusy.current = busy
  }, [busy, err, label])

  const configured = status.configured && !externalOnly
  const hint = configured ? sizeHint(buildPrompt().length, status) : null
  const remote = isRemote(status)
  const showManual = !configured || manualOpen

  const weak = warnWeakModel && looksWeakForWriting(status)
  // Once per page, not once per control: a project card holds several assists,
  // and the same sentence three times in one card buried the fields.
  const showNoModel = useOnceOnScreen('no-ai-model', !configured && !externalOnly)

  return (
    <div className={compact ? 'ar-wrap ar-compact' : 'ar-wrap'}>
      {configured && (
        <>
          <div className="ar-run-row">
            <div className="ar-buttons">
              <button ref={runButton} className="ar-run" onClick={() => void run()} disabled={disabled || busy}>
                {busy ? <Loader2 size={14} className="ar-spin" /> : <Sparkles size={14} />}
                {/* No model name here: it's in the provenance line beside the
                    button, where it's only worth reading if you care. */}
                {busy ? 'Working…' : label}
              </button>
              {busy && (
                <button type="button" className="ar-cancel" aria-label="Cancel this run" onClick={cancel}>Cancel</button>
              )}
            </div>

            {/* Beside the button in compact mode, under it otherwise. */}
            <div className="ar-notes">
              <p className={`ar-blurb ${remote ? 'ar-remote' : 'ar-local'}`}>
                {remote ? <AlertTriangle size={12} /> : <ShieldCheck size={12} />}
                {providerBlurb(status, hasManualPath)}
              </p>
              {weak && (
                <p className="ar-blurb ar-weak">
                  <AlertTriangle size={12} />
                  {backendName(status)} is a small model — expect thin results on a
                  writing task. A larger one does this much better.
                </p>
              )}
              {hint && <p className="ar-blurb ar-hint"><Info size={12} />{hint}</p>}
              {err && (
                <p className="ar-blurb ar-err" role="alert">
                  <AlertTriangle size={12} />
                  <span>{err}</span>
                  {/* A stored run's failure outlives the component, so unlike a
                      local error it does not disappear when you navigate away —
                      it needs an explicit way out, or the card keeps the
                      failure forever. */}
                  {advisor && (
                    <button type="button" className="ar-dismiss" onClick={clearRun}>Dismiss</button>
                  )}
                </p>
              )}
            </div>
          </div>
        </>
      )}

      {/* Persistent live region — never conditionally unmounted, so what it
          says is announced (same rule as SaveStatus). Only the cut-off line is
          for the eye as well: the rest repeats what the button shows. */}
      <p className={cutOff ? 'ar-blurb ar-cut' : 'sr-only'} role="status">
        {cutOff && <AlertTriangle size={12} />}
        {cutOff ? 'The reply was cut off, so it may be incomplete. Run it again if something is missing.' : announcement}
      </p>

      {showNoModel && (
        <p className="ar-blurb ar-hint">
          <Info size={12} />
          <span>
            {providerBlurb(status, true)}{' '}
            <button type="button" className="ar-link" onClick={() => openSettings('ai')}>Open AI settings</button>
          </span>
        </p>
      )}

      {/* Callers without copy/paste steps of their own get this one: the
          prompt - with every bit of context the model would have had - goes
          to whatever AI the user prefers, and the pasted reply takes the same
          road a model reply does (same validator, same review). */}
      {!hasManualPath && (
        <ExternalRun
          buildPrompt={buildPrompt}
          // Opened up front when it is the only way to run this. A field
          // assist on an install with no model stays a one-line toggle,
          // though: six open paste boxes down a project card is a wall.
          openInitially={externalOnly || (!status.configured && !compact)}
          label={label}
          disabled={disabled}
          onCopied={() => { copied.current = advisor?.takeBaseline ? { key: runKey(advisor), take: advisor.takeBaseline() } : null }}
          onReply={(text) => {
            if (!advisor) { setLocalCutOff(false); onResult?.(text); return }
            // The reply answers the prompt as it was COPIED: an edit made while
            // the other AI was writing must count as made since the run.
            const kept = copied.current?.key === runKey(advisor) ? copied.current.take : null
            copied.current = null
            void useAdvisors.getState().start(kept ? { ...advisor, takeBaseline: () => kept } : advisor, () => Promise.resolve(text), advisorInput)
          }}
        />
      )}

      {children && (
        <div className="ar-manual">
          {configured && (
            <button
              type="button"
              className="ar-manual-toggle"
              aria-expanded={manualOpen}
              onClick={() => setManualOpen((o) => !o)}
            >
              <ChevronDown size={13} className={manualOpen ? 'ar-open' : ''} />
              Do it manually instead — paste into another AI
            </button>
          )}
          {showManual && (
            <div className="ar-manual-body">
              <p className="ar-blurb ar-hint"><Info size={12} />{MANUAL_BLURB}</p>
              {children}
            </div>
          )}
        </div>
      )}

      <style>{`
        .ar-wrap { display: flex; flex-direction: column; gap: 8px; }
        /* Default: button on its own row, notes stacked beneath it. */
        .ar-run-row { display: flex; flex-direction: column; gap: 8px; align-items: flex-start; }
        .ar-buttons { display: flex; align-items: center; gap: 8px; }
        .ar-notes { display: flex; flex-direction: column; gap: 4px; min-width: 0; }

        /* Compact (in-item): notes sit to the RIGHT of the button. Six of these
           down a project card stacked vertically is a screenful of the same
           sentence. Wraps under on a narrow column rather than squeezing. */
        .ar-compact .ar-run-row {
          flex-direction: row; align-items: center; gap: 10px; flex-wrap: wrap;
        }
        .ar-compact .ar-notes { flex: 1 1 260px; }
        .ar-compact .ar-blurb { font-size: 11.5px; }
        .ar-run {
          display: inline-flex; align-items: center; gap: 7px;
          padding: 9px 14px; border-radius: var(--r-sm); font-size: 13.5px; font-weight: 600;
          background: var(--accent); color: #fff; border: 1px solid var(--accent);
          cursor: pointer; transition: background .12s, opacity .12s;
        }
        .ar-run:hover:not(:disabled) { background: var(--accent-bright); }
        .ar-run:disabled { opacity: .55; cursor: default; }
        /* Matches the Copy / Draft / Summarize chips beside it, a shade larger
           so it reads as the heavier action of the group. */
        .ar-compact .ar-run {
          padding: 6px 12px; font-size: 12.5px; font-weight: 600;
          background: var(--paper); color: var(--accent);
          border: 1px solid var(--accent);
        }
        .ar-compact .ar-run:hover:not(:disabled) { background: var(--accent-wash); }
        .ar-cancel {
          padding: 6px 12px; border-radius: var(--r-sm); font-size: 12.5px; font-weight: 600;
          background: var(--paper); color: var(--ink-soft); border: 1px solid var(--line);
          cursor: pointer; transition: color .12s, border-color .12s;
        }
        .ar-cancel:hover { color: var(--accent); border-color: var(--accent); }
        .ar-blurb {
          display: flex; align-items: flex-start; gap: 6px;
          font-size: 12px; line-height: 1.45; margin: 0; color: var(--ink-soft);
        }
        .ar-blurb svg { flex-shrink: 0; margin-top: 2px; }
        .ar-local { color: var(--ok-ink); }
        .ar-remote { color: var(--warn-ink); }
        .ar-err { color: var(--err-ink); }
        .ar-dismiss {
          flex-shrink: 0; background: none; border: none; padding: 0 0 0 2px;
          font-size: 11.5px; font-weight: 600; color: var(--err-ink);
          text-decoration: underline; cursor: pointer;
        }
        .ar-weak, .ar-cut { color: var(--warn-ink); }
        .ar-hint { color: var(--ink-faint); }
        .ar-link {
          padding: 0; font: inherit; color: var(--accent); text-decoration: underline;
          background: none; cursor: pointer;
        }
        .ar-manual { display: flex; flex-direction: column; gap: 8px; }
        .ar-manual-toggle {
          display: inline-flex; align-items: center; gap: 5px; align-self: flex-start;
          background: none; border: none; padding: 2px 0; cursor: pointer;
          font-size: 12.5px; font-weight: 500; color: var(--ink-soft);
        }
        .ar-manual-toggle:hover { color: var(--accent); }
        .ar-manual-toggle .ar-open { transform: rotate(180deg); }
        .ar-manual-body { display: flex; flex-direction: column; gap: 10px; }
        .ar-ext { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
        .ar-ext-toggle, .ar-ext-btn {
          display: inline-flex; align-items: center; gap: 5px;
          padding: 4px 10px; border-radius: var(--r-sm); cursor: pointer;
          font-size: 12px; font-weight: 600; color: var(--ink-soft);
          background: var(--paper-sunken); border: 1px solid var(--line);
          transition: color .12s, border-color .12s, background .12s;
        }
        .ar-ext-toggle:hover, .ar-ext-btn:hover:not(:disabled) { color: var(--accent); border-color: var(--accent); }
        .ar-ext-btn:disabled { opacity: .55; cursor: default; }
        .ar-ext-body { display: flex; flex-direction: column; gap: 6px; align-self: stretch; }
        .ar-ext-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
        .ar-ext-paste {
          width: 100%; min-height: 72px; padding: 7px 9px; font-size: 12.5px;
          border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--paper-raised);
          font-family: inherit; resize: vertical;
        }
        .ar-ext-paste:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-wash); }
        .ar-spin { animation: ar-spin 1s linear infinite; }
        @keyframes ar-spin { to { transform: rotate(360deg); } }
      `}</style>
    </div>
  )
}

/**
 * Copy the prompt out, paste the reply back. The prompt is the SAME one Run
 * would send, built at click time, so a stronger external model sees exactly
 * the context the configured one would have - and the reply is handed back
 * through the same channel a model reply uses, so nothing downstream can tell
 * (or needs to tell) where it came from.
 */
function ExternalRun({ buildPrompt, onReply, onCopied, openInitially, label, disabled }: {
  buildPrompt: () => string
  /** The prompt has just been built to leave the app, by clipboard or by hand. */
  onCopied?: () => void
  /** The assist's name, for the toggle's tooltip — the visible text stays
   *  "Use another AI" so it never reads as a second Run button. */
  label: string
  onReply: (text: string) => void
  openInitially: boolean
  disabled: boolean
}) {
  // Null until the user toggles: until then it follows `openInitially`, which
  // can change once the backend status arrives after the first render.
  const [toggled, setToggled] = useState<boolean | null>(null)
  const open = toggled ?? openInitially
  const [paste, setPaste] = useState('')
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null)
  const [fallback, setFallback] = useState('')
  const pasteId = useId()

  const copy = async () => {
    const prompt = buildPrompt()
    if (!prompt.trim()) return
    onCopied?.()
    try {
      await navigator.clipboard.writeText(prompt)
      setCopied('ok')
      setFallback('')
    } catch {
      // No clipboard (an insecure origin, a denied permission): show the text
      // so it can still be selected and copied by hand.
      setCopied('failed')
      setFallback(prompt)
    }
  }

  const use = () => {
    const text = paste.trim()
    if (!text) return
    onReply(text)
    setPaste('')
    setCopied(null)
  }

  return (
    <div className="ar-ext">
      {!openInitially && (
        <button type="button" className="ar-ext-toggle" aria-expanded={open} onClick={() => setToggled(!open)}
          title={`${label}: copy the prompt into another AI and paste its reply back`}>
          <ClipboardCopy size={12} /> Use another AI
        </button>
      )}
      {open && (
        <div className="ar-ext-body">
          <p className="ar-blurb ar-hint"><Info size={12} />{MANUAL_BLURB}</p>
          <div className="ar-ext-row">
            <button type="button" className="ar-ext-btn" onClick={() => void copy()} disabled={disabled}>
              <ClipboardCopy size={12} /> Copy prompt
            </button>
            <span className="ar-blurb ar-hint" role="status">
              {copied === 'ok' ? 'Copied \u2014 paste it into your AI, then paste its reply below.'
                : copied === 'failed' ? 'Could not reach the clipboard \u2014 copy the prompt from the box below.' : ''}
            </span>
          </div>
          {fallback && (
            <textarea className="ar-ext-paste" readOnly value={fallback} aria-label="The prompt, to copy by hand"
              onFocus={(e) => e.currentTarget.select()} />
          )}
          <label className="sr-only" htmlFor={pasteId}>The AI reply</label>
          <textarea id={pasteId} className="ar-ext-paste" value={paste}
            placeholder={'Paste the AI reply here\u2026'} onChange={(e) => setPaste(e.target.value)} />
          <div className="ar-ext-row">
            <button type="button" className="ar-ext-btn" onClick={use} disabled={!paste.trim()}>
              Use this reply
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
