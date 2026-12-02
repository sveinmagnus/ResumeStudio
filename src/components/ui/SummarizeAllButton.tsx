import { useState, useMemo, useRef, useCallback } from 'react'
import { Sparkles, Loader2, CircleStop } from 'lucide-react'
import { useStore } from '../../store/useStore'
import { useSummarizeAvailable } from '../../store/useTranslation'
import { api } from '../../lib/api'
import { confirmChoiceDialog } from './ConfirmDialog'
import {
  emptySummaryTargets, applySummaries, summaryFields, type SummaryResult,
} from '../../lib/summarizeBatch'

/**
 * "Bulk summarize" (or "Bulk extract" for testimonials, whose short line is a
 * quoted extract rather than a rewrite) — the section-level batch version of DualField's
 * per-column Summarize button, sitting in the section bar next to Bulk add.
 *
 * Shown only when a summarize backend is configured AND there is something to
 * fill, with the count in the label. The work list is every (item, visible
 * locale) whose short description is empty but whose long description has text
 * — the same rule the per-field buttons use, so the count can't lie.
 *
 * Requests run SEQUENTIALLY: the first-class backend is a local Ollama, and
 * firing twenty at once would swamp it (each request already has a 45 s server
 * timeout). Results are collected and applied in ONE `replaceData` at the end
 * — including when the run is stopped or hits an error partway, so no
 * completed work is thrown away — which also makes the whole batch a single
 * undo step.
 */
export function SummarizeAllButton({ section }: { section: string }) {
  const data = useStore((s) => s.data)
  const primaryLocale = useStore((s) => s.primaryLocale)
  const secondaryLocale = useStore((s) => s.secondaryLocale)
  const replaceData = useStore((s) => s.replaceData)
  const available = useSummarizeAvailable()

  const [running, setRunning] = useState(false)
  const [done, setDone] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const cancelled = useRef(false)

  // Only the columns on screen — filling a language the user can't see would
  // be a surprise; switching columns and re-running fills the rest.
  const locales = useMemo(
    () => (secondaryLocale ? [primaryLocale, secondaryLocale] : [primaryLocale]),
    [primaryLocale, secondaryLocale],
  )

  // Empty fields only, and every field with a source — the dialog asks which.
  const targets = useMemo(
    () => emptySummaryTargets(data, section, locales),
    [data, section, locales],
  )
  const allTargets = useMemo(
    () => emptySummaryTargets(data, section, locales, true),
    [data, section, locales],
  )
  const [runList, setRunList] = useState<typeof targets>([])
  const extract = summaryFields(section)?.mode === 'extract'
  const verb = extract ? 'extract' : 'summarize'
  const Verb = extract ? 'Extract' : 'Summarize'

  const run = useCallback(async (list: typeof targets, overwrite: boolean) => {
    if (running || list.length === 0) return
    setRunList(list)
    cancelled.current = false
    setRunning(true)
    setDone(0)
    setError(null)

    const results: SummaryResult[] = []
    let failure: string | null = null
    try {
      for (const t of list) {
        if (cancelled.current) break
        try {
          const text = await api.summarize(t.source, t.locale, t.context, summaryFields(section)?.mode ?? 'summary')
          if (text.trim()) results.push({ id: t.id, locale: t.locale, text })
        } catch (e) {
          // Stop on the first failure — if the backend is down or the model is
          // gone, the next nineteen calls fail the same way. Keep what landed.
          failure = (e as Error).message || 'Summarize failed'
          break
        }
        setDone((n) => n + 1)
      }
    } finally {
      // Apply once: one undo step, and a stopped/failed run keeps its work.
      // Re-read the store — an edit during the run must not be clobbered.
      if (results.length) {
        replaceData(applySummaries(useStore.getState().data, section, results, overwrite))
      }
      if (failure) {
        setError(results.length
          ? `${failure} — kept the ${results.length} that succeeded.`
          : failure)
      }
      setRunning(false)
    }
  }, [running, section, replaceData])

  // A one-off confirm before kicking off the batch — it's a long-running job
  // that hits an LLM per field and isn't trivial to undo mid-flight, so spell
  // out exactly what it does before it starts.
  const confirmThenRun = useCallback(async () => {
    if (running || allTargets.length === 0) return
    const n = targets.length
    const m = allTargets.length
    const count = (k: number) => `${k} ${k === 1 ? 'field' : 'fields'}`
    const langs = locales.map((l) => l.toUpperCase()).join(' + ')
    const what = extract
      ? 'picks a key extract — a short phrase quoted from the testimonial itself, never reworded — '
        + 'as the short description of each recommendation'
      : 'drafts a one-line “short description” from each item’s long description'
    const choice = await confirmChoiceDialog({
      title: `Bulk ${verb}`,
      confirmLabel: Verb,
      cancelLabel: 'Cancel',
      choiceLabel: 'Which fields to fill',
      choices: [
        { value: 'skip', label: `Only empty fields — ${count(n)}; keep the text already there`, disabled: n === 0 },
        { value: 'overwrite', label: `All fields — ${count(m)}; replace the text already there` },
      ],
      defaultChoice: n > 0 ? 'skip' : 'overwrite',
      message:
        `This ${what} (${langs}).\n\n`
        + `Each one is generated by the AI model you configured in Settings: the text is sent to `
        + `that backend and a draft comes back for you to review.\n\n`
        + `The fields are processed one at a time, so this can take a while. You can stop it partway `
        + `— whatever finished is kept — and the whole batch is a single undo (Ctrl+Z).`,
    })
    if (choice === 'overwrite') void run(allTargets, true)
    else if (choice === 'skip') void run(targets, false)
  }, [running, targets, allTargets, locales, run, extract, verb, Verb])

  if (!summaryFields(section)) return null
  if (!available) return null
  if (!running && allTargets.length === 0) return null

  return (
    <>
      <button
        className="sab-btn"
        onClick={running ? () => { cancelled.current = true } : () => void confirmThenRun()}
        title={running
          ? 'Stop after the current one'
          : `${extract ? 'Pick a key extract from each testimonial' : 'Draft a one-line summary from each long description'} `
            + `(${locales.map((l) => l.toUpperCase()).join(' + ')}): ${targets.length} empty, ${allTargets.length} in all. `
            + 'You choose whether to replace existing text. Uses your configured AI model; review each afterwards.'}
      >
        {running
          ? <><Loader2 size={13} className="sab-spin" /> {extract ? 'Extracting' : 'Summarizing'} {done + 1} of {runList.length}… <CircleStop size={13} /></>
          : <><Sparkles size={13} /> Bulk {verb}{targets.length ? ` (${targets.length})` : ''}</>}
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
