import { useId, useState } from 'react'
import { ChevronUp, ChevronDown } from 'lucide-react'
import type { YearMonth } from '../../../shared/types'
import { useStore } from '../../store/useStore'
import { datePlaceholder, formatIsoDate, parseLocaleDate, shortMonthNames, spellIsoDate } from '../../lib/core/localeDate'

// ─── Plain text field (not localized) ─────────────────────────────────────────

export function TextField({ label, value, onChange, placeholder, type = 'text', onBlur, onFocus }: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string; type?: string
  /** For write-once wrappers (HeaderEditor's LockedField) that close on blur… */
  onBlur?: () => void
  /** …and must OPEN on focus, or the first keystroke into an empty one would
   *  make the value non-empty and unmount the input mid-word. */
  onFocus?: () => void
}) {
  const id = useId()
  return (
    <div className="pf-wrap">
      <label className="pf-label" htmlFor={id}>{label}</label>
      <input id={id} className="pf-input" type={type} value={value} placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)} onBlur={onBlur} onFocus={onFocus} />
    </div>
  )
}

// ─── Full date in the primary locale ─────────────────────────────────────────

/**
 * A day-precision date (stored ISO `YYYY-MM-DD`) shown and typed in the
 * primary locale's order. Not `type="date"`: the browser draws that in its own
 * UI language and ignores the page, which is how a Norwegian CV showed a US
 * date. The text is committed on blur/Enter; an unreadable entry is kept on
 * screen with an error instead of being silently dropped.
 */
export function LocaleDateField({ label, value, onChange, onFocus, onBlur }: {
  label: string; value: string; onChange: (iso: string) => void
  onFocus?: () => void; onBlur?: () => void
}) {
  const id = useId()
  const errId = useId()
  const locale = useStore((st) => st.primaryLocale)
  const [draft, setDraft] = useState<string | null>(null)
  const shown = draft ?? formatIsoDate(value, locale)
  const parsed = draft === null ? value : parseLocaleDate(draft, locale)
  const commit = () => {
    if (draft === null) return
    const iso = parseLocaleDate(draft, locale)
    if (iso === null) return
    if (iso !== value) onChange(iso)
    setDraft(null)
  }
  return (
    <div className="pf-wrap">
      <label className="pf-label" htmlFor={id}>{label}</label>
      <input id={id} className="pf-input" type="text" inputMode="numeric"
        value={shown} placeholder={datePlaceholder(locale)}
        aria-invalid={parsed === null || undefined}
        aria-describedby={parsed === null ? errId : undefined}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={onFocus}
        onBlur={() => { commit(); onBlur?.() }}
        onKeyDown={(e) => { if (e.key === 'Enter') commit() }} />
      <span id={errId} role="alert" className="pf-error">
        {parsed === null ? `Not a date — use ${datePlaceholder(locale)}` : ''}
      </span>
      {/* While typing, say which date the digits make: a numeric date reads
          differently across countries, and this is the moment to notice. */}
      {draft !== null && parsed ? <span className="pf-echo">Reads as {spellIsoDate(parsed, locale)}</span> : null}
    </div>
  )
}

// ─── Year/Month field ─────────────────────────────────────────────────────────

export function DateField({ label, value, onChange, allowOngoing }: {
  label: string; value: YearMonth | null; onChange: (v: YearMonth | null) => void; allowOngoing?: boolean
}) {
  // Month names follow the PRIMARY locale, like the full-date field below.
  const primaryLocale = useStore((st) => st.primaryLocale)
  const months = ['—', ...shortMonthNames(primaryLocale)]
  const yearId = useId()
  // Nudge the year up/down by one. Stepping an empty field seeds the current
  // year, so the arrows are useful even before a year is typed.
  const stepYear = (delta: number) => {
    const next = value?.year != null ? value.year + delta : new Date().getFullYear()
    onChange({ year: next, month: value?.month ?? null })
  }
  return (
    <div className="pf-wrap">
      <label className="pf-label" htmlFor={yearId}>{label}</label>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {/* text + inputmode rather than type=number: no browser spinner, no
            accidental scroll-wheel mutation, numeric keypad on touch. The
            explicit stepper below gives deliberate up/down adjustment. */}
        <div className="pf-year">
          <input id={yearId} className="pf-input" type="text" inputMode="numeric" placeholder="Year" style={{ width: 80 }}
            aria-label={`${label} — year`}
            value={value?.year || ''} onChange={(e) => {
              // Clearing the field always means "no date" (null is valid for every
              // YearMonth|null field). Returning early here — the old behaviour —
              // left the field un-clearable and, worse, reverted a controlled
              // input to its PRIOR year, so an edit that passed through the empty
              // state (select-all → delete → retype) silently restored the
              // original value. See the publications date-rewrite bug.
              const raw = e.target.value.trim()
              if (raw === '') { onChange(null); return }
              const y = parseInt(raw, 10)
              if (Number.isNaN(y)) return
              onChange({ year: y, month: value?.month ?? null })
            }} />
          <span className="pf-year-step">
            <button type="button" className="pf-year-btn" tabIndex={-1}
              aria-label={`${label} — increase year`} onClick={() => stepYear(1)}>
              <ChevronUp size={12} />
            </button>
            <button type="button" className="pf-year-btn" tabIndex={-1}
              aria-label={`${label} — decrease year`} onClick={() => stepYear(-1)}>
              <ChevronDown size={12} />
            </button>
          </span>
        </div>
        <select className="pf-input" style={{ width: 90 }} value={value?.month ?? 0}
          aria-label={`${label} — month`}
          onChange={(e) => {
            const m = parseInt(e.target.value)
            if (value?.year) onChange({ year: value.year, month: m || null })
          }}>
          {months.map((m, i) => <option key={i} value={i}>{m}</option>)}
        </select>
        {allowOngoing && (
          <button className="pf-ongoing" type="button"
            onClick={() => onChange(null)}
            style={{ opacity: value ? 0.5 : 1 }}>
            {value ? 'Clear' : 'Ongoing'}
          </button>
        )}
      </div>
    </div>
  )
}

