import { lazy, Suspense, useEffect, useState } from 'react'
import { Languages, Loader2 } from 'lucide-react'
import { useStore } from '../../store/useStore'
import { REVEAL_FRESH_MS, useAdvisors } from '../../store/useAdvisors'

const FillLanguageModal = lazy(() => import('./FillLanguageModal').then((m) => ({ default: m.FillLanguageModal })))

const NONE: string[] = []

/**
 * Opens "Fill a language", beside the scores that say which language needs it.
 * Shown whether or not a translator is configured: the dialog says what to set up.
 */
export function FillLanguageButton() {
  const resumeId = useStore((s) => s.currentResumeId) ?? ''
  const locales = useStore((s) => s.data.resume?.supported_locales) ?? NONE
  const readOnly = useStore((s) => s.readOnly)
  const run = useAdvisors((s) => Object.values(s.runs).find((r) => r.id === 'fill' && r.resumeId === resumeId))
  const reveal = useAdvisors((s) => s.reveal)
  const clearReveal = useAdvisors((s) => s.clearReveal)
  const [open, setOpen] = useState<{ target?: string } | null>(null)

  // The toast's "Show me" lands on this page; the drafts are behind this button.
  useEffect(() => {
    if (reveal?.id !== 'fill' || reveal.resumeId !== resumeId) return
    clearReveal()
    if (Date.now() - reveal.at < REVEAL_FRESH_MS) setOpen({ target: reveal.scope })
  }, [reveal, resumeId, clearReveal])

  if (locales.length < 2 || readOnly) return null
  const running = run?.status === 'running'
  return (
    <>
      <button
        type="button" className="flb" onClick={() => setOpen({ target: run?.scope })}
        title="Draft every field one language has and another is missing, for you to review"
      >
        {running ? <Loader2 size={13} className="flb-spin" /> : <Languages size={13} />}
        {running ? 'Drafting…' : run?.status === 'done' ? 'Review the drafts' : 'Fill a language'}
      </button>
      {open && (
        <Suspense fallback={null}>
          <FillLanguageModal initialTarget={open.target} onClose={() => setOpen(null)} />
        </Suspense>
      )}
      <style>{`
        .flb {
          display: inline-flex; align-items: center; gap: 6px; margin-bottom: 12px; padding: 6px 12px;
          border-radius: var(--r-sm); border: 1px solid var(--secondary-line);
          background: var(--secondary-tint); color: var(--secondary-ink-text);
          font-size: 12.5px; font-weight: 600; transition: border-color .12s;
        }
        .flb:hover { border-color: var(--secondary-ink); }
        .flb-spin { animation: flb-spin 1s linear infinite; }
        @keyframes flb-spin { to { transform: rotate(360deg); } }
      `}</style>
    </>
  )
}
