import { fieldRowsNamed } from '../../lib/core/sectionRows'
import { useState, useMemo, useRef, useCallback, useEffect } from 'react'
import { Sparkles, Loader2, CircleStop, Hourglass } from 'lucide-react'
import { useStore } from '../../store/useStore'
import { useSummarizeAvailable } from '../../store/useTranslation'
import { api } from '../../lib/sync/api'
import { getBulkPacing } from '../../lib/core/appPrefs'
import { confirmChoiceDialog } from './ConfirmDialog'
import { useAssistStatus } from './AdvancedAssistCard'
import {
  emptySummaryTargets, applySummaries, summaryFields, runSummaryBatch, autoPacingMs,
  loadBulkRun, saveBulkRun, startBulkRun, continueTargets, remainderAfter,
  type SummaryTarget, type BulkRun,
} from '../../lib/ai/summarizeBatch'

/**
 * "Bulk summarize" (or "Bulk extract" for testimonials, whose short line is a
 * quoted extract rather than a rewrite) — the section-level batch version of DualField's
 * per-column Summarize button, sitting in the section bar next to Bulk add.
 *
 * Shown only when a summarize backend is configured AND there is something to
 * fill or a pass to finish. Requests run SEQUENTIALLY and PACED (see
 * `autoPacingMs`): a local Ollama would be swamped by twenty at once, and a
 * free hosted tier refuses past its per-minute limit. A quota refusal is waited
 * out rather than ending the pass.
 *
 * A pass that stops early — a failure, or Stop — remembers the fields it did
 * not reach (`BulkRun`), and the next click offers to continue it. That is the
 * only way a REPLACE pass can be resumed: every field already has text, so
 * "the empty ones" says nothing about what the new pass covered.
 *
 * Results are applied in ONE `replaceData` at the end, including a stopped or
 * failed pass, so finished work is never thrown away and the pass is one undo.
 */
export function SummarizeAllButton({ section }: { section: string }) {
  // The targets read only this section's items, so only they re-render the
  // button; the rest of the document is read when they change.
  const items = useStore((s) => fieldRowsNamed(s.data, section))
  const data = useMemo(() => ({ ...useStore.getState().data, [section]: items }), [section, items])
  const resumeId = useStore((s) => s.currentResumeId) ?? ''
  const primaryLocale = useStore((s) => s.primaryLocale)
  const secondaryLocale = useStore((s) => s.secondaryLocale)
  const replaceData = useStore((s) => s.replaceData)
  const available = useSummarizeAvailable()
  const { provider } = useAssistStatus()

  const [running, setRunning] = useState(false)
  const [done, setDone] = useState(0)
  const [waitSecs, setWaitSecs] = useState(0)
  const [error, setError] = useState<string | null>(null)
  // Re-read the stored pass after a run changes it; storage is not reactive.
  const [runVersion, setRunVersion] = useState(0)
  const cancelled = useRef(false)
  const wake = useRef<(() => void) | null>(null)

  // Only the columns on screen — filling a language the user can't see would
  // be a surprise; switching columns and re-running fills the rest.
  const locales = useMemo(
    () => (secondaryLocale ? [primaryLocale, secondaryLocale] : [primaryLocale]),
    [primaryLocale, secondaryLocale],
  )

  const targets = useMemo(() => emptySummaryTargets(data, section, locales), [data, section, locales])
  const allTargets = useMemo(() => emptySummaryTargets(data, section, locales, true), [data, section, locales])
  // `runVersion` is the signal that a pass rewrote the stored record.
  const stored = useMemo(
    () => (resumeId && runVersion >= 0 ? loadBulkRun(resumeId, section) : null),
    [resumeId, section, runVersion],
  )
  const resumable = useMemo(() => (stored ? continueTargets(data, section, stored) : null), [stored, data, section])
  const left = resumable?.targets.length ?? 0

  const [runList, setRunList] = useState<SummaryTarget[]>([])
  const extract = summaryFields(section)?.mode === 'extract'
  const verb = extract ? 'extract' : 'summarize'
  const Verb = extract ? 'Extract' : 'Summarize'

  // Count a quota wait down once a second; the wait itself is `sleep`'s.
  const waiting = waitSecs > 0
  useEffect(() => {
    if (!waiting) return
    const id = setInterval(() => setWaitSecs((s) => (s > 1 ? s - 1 : s)), 1000)
    return () => clearInterval(id)
  }, [waiting])

  const sleep = useCallback((ms: number) => new Promise<void>((resolve) => {
    const timer = setTimeout(() => { wake.current = null; resolve() }, ms)
    wake.current = () => { clearTimeout(timer); wake.current = null; resolve() }
  }), [])

  const stop = useCallback(() => {
    cancelled.current = true
    wake.current?.()
  }, [])

  const run = useCallback(async (list: SummaryTarget[], record: BulkRun) => {
    if (running || list.length === 0) return
    setRunList(list)
    cancelled.current = false
    setRunning(true)
    setDone(0)
    setError(null)
    // Saved before the first call: a tab closed mid-pass still knows what is left.
    if (resumeId) saveBulkRun(resumeId, section, record)

    const pacing = getBulkPacing()
    const outcome = await runSummaryBatch(list, {
      call: (t) => api.summarize(t.source, t.locale, t.context, summaryFields(section)?.mode ?? 'summary'),
      sleep,
      cancelled: () => cancelled.current,
      paceMs: pacing === 'auto' ? autoPacingMs(provider) : pacing * 1000,
      onDone: setDone,
      onWait: (ms) => setWaitSecs(ms ? Math.max(1, Math.ceil(ms / 1000)) : 0),
    })

    // Apply once: one undo step, and a stopped/failed pass keeps its work.
    // Re-read the store — an edit during the pass must not be clobbered.
    if (outcome.results.length) {
      replaceData(applySummaries(useStore.getState().data, section, outcome.results, record.overwrite))
    }
    const rest = remainderAfter(record, outcome.done, outcome.failed)
    if (resumeId) saveBulkRun(resumeId, section, rest)
    setRunVersion((v) => v + 1)
    const n = rest.pending.length
    const leftText = n ? ` ${n} ${n === 1 ? 'field is' : 'fields are'} left — click Continue to finish them.` : ''
    if (outcome.failure) {
      setError(`${outcome.failure}${outcome.results.length ? ` Kept the ${outcome.results.length} that finished.` : ''}${leftText}`)
    }
    setWaitSecs(0)
    setRunning(false)
  }, [running, section, replaceData, resumeId, provider, sleep])

  // A one-off confirm before kicking off the batch — it's a long-running job
  // that hits an LLM per field and isn't trivial to undo mid-flight, so spell
  // out exactly what it does before it starts.
  const confirmThenRun = useCallback(async () => {
    if (running || (allTargets.length === 0 && left === 0)) return
    const n = targets.length
    const m = allTargets.length
    const count = (k: number) => `${k} ${k === 1 ? 'field' : 'fields'}`
    const langs = locales.map((l) => l.toUpperCase()).join(' + ')
    const what = extract
      ? 'picks a key extract — a short phrase quoted from the testimonial itself, never reworded — '
        + 'as the short description of each recommendation'
      : 'drafts a one-line “short description” from each item’s long description'
    const notes: string[] = []
    if (resumable?.edited) notes.push(`${count(resumable.edited)} you edited since are left as they are`)
    if (resumable?.failing.length) notes.push(`${count(resumable.failing.length)} that failed twice are skipped`)
    const continueLabel = stored && left
      ? `Continue the unfinished ${stored.overwrite ? 'replace' : 'fill'} pass — ${count(left)} left`
        + ` (${stored.locales.map((l) => l.toUpperCase()).join(' + ')})${notes.length ? `; ${notes.join(', ')}` : ''}`
      : null
    const choice = await confirmChoiceDialog({
      title: `Bulk ${verb}`,
      confirmLabel: Verb,
      cancelLabel: 'Cancel',
      choiceLabel: 'Which fields to fill',
      choices: [
        ...(continueLabel ? [{ value: 'continue', label: continueLabel }] : []),
        { value: 'skip', label: `Only empty fields — ${count(n)}; keep the text already there`, disabled: n === 0 },
        { value: 'overwrite', label: `All fields — ${count(m)}; replace the text already there`, disabled: m === 0 },
      ],
      defaultChoice: continueLabel ? 'continue' : n > 0 ? 'skip' : 'overwrite',
      message:
        `This ${what} (${langs}).\n\n`
        + `Each one is generated by the AI model you configured in Settings: the text is sent to `
        + `that backend and a draft comes back for you to review.\n\n`
        + `The fields are processed one at a time, paced to stay under the provider's limits, so this `
        + `can take a while. If it stops partway — a quota, an error, or you press Stop — whatever `
        + `finished is kept, and the next click offers to continue with the rest. The whole batch `
        + `is a single undo (Ctrl+Z).`
        + (continueLabel ? '\n\nStarting a new pass discards the unfinished one.' : ''),
    })
    if (choice === 'continue' && stored && resumable) {
      // The skipped fields drop out of the record, so they are not offered again.
      const keep = new Set(resumable.targets.map((t) => `${t.id}\u0000${t.locale}`))
      void run(resumable.targets, { ...stored, pending: stored.pending.filter((p) => keep.has(`${p.id}\u0000${p.locale}`)) })
    } else if (choice === 'overwrite') {
      void run(allTargets, startBulkRun(data, section, allTargets, locales, true))
    } else if (choice === 'skip') {
      void run(targets, startBulkRun(data, section, targets, locales, false))
    }
  }, [running, targets, allTargets, locales, run, extract, verb, Verb, stored, resumable, left, data, section])

  if (!summaryFields(section)) return null
  if (!available) return null
  if (!running && allTargets.length === 0 && left === 0) return null

  const idleLabel = left
    ? `Continue bulk ${verb} (${left} left)`
    : `Bulk ${verb}${targets.length ? ` (${targets.length})` : ''}`

  return (
    <>
      <button
        className="sab-btn"
        onClick={running ? stop : () => void confirmThenRun()}
        title={running
          ? 'Stop after the current one — you can continue later'
          : `${extract ? 'Pick a key extract from each testimonial' : 'Draft a one-line summary from each long description'} `
            + `(${locales.map((l) => l.toUpperCase()).join(' + ')}): ${targets.length} empty, ${allTargets.length} in all`
            + `${left ? `, ${left} left from an unfinished pass` : ''}. `
            + 'You choose whether to replace existing text. Uses your configured AI model; review each afterwards.'}
      >
        {running
          ? waitSecs
            ? <><Hourglass size={13} /> Provider limit — waiting {waitSecs} s… <CircleStop size={13} /></>
            : <><Loader2 size={13} className="sab-spin" /> {extract ? 'Extracting' : 'Summarizing'} {Math.min(done + 1, runList.length)} of {runList.length}… <CircleStop size={13} /></>
          : <><Sparkles size={13} /> {idleLabel}</>}
      </button>
      {error && <span className="sab-error" role="alert">{error}</span>}
      <style>{`
        .sab-btn {
          display: inline-flex; align-items: center; gap: 5px;
          padding: 5px 10px; border-radius: var(--r-sm);
          border: 1px solid var(--line-strong); background: var(--paper);
          font-size: 12px; font-weight: 600; color: var(--ink-soft);
          transition: color .13s, background .13s, border-color .13s;
        }
        .sab-btn:hover { border-color: var(--accent); color: var(--accent); background: var(--accent-wash); }
        .sab-spin { animation: sab-rot 1s linear infinite; }
        @keyframes sab-rot { to { transform: rotate(360deg); } }
        .sab-error { font-size: 11.5px; color: var(--err-ink); }
      `}</style>
    </>
  )
}
