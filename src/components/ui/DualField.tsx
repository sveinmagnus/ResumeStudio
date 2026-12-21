import { useId, useLayoutEffect, useRef } from 'react'
import { Loader2, Sparkles } from 'lucide-react'
import { useStore } from '../../store/useStore'
import type { LocalizedString } from '../../../shared/types'
import { LOCALE_LABELS, bcp47 } from '../../lib/core/locales'
import { summarizableSource, summaryContext } from '../../lib/ai/summarizeBatch'
import { useTranslationAssist } from './useTranslationAssist'
import { CopyDraftButtons, UpdateTranslationButton, AssistNotes } from './AssistControls'
import { canDraftBetween } from '../../lib/ai/translateClient'
import { useTranslationAvailable, useSummarizeAvailable } from '../../store/useTranslation'
import { LineFitCounter } from './LineFitCounter'

/**
 * Resize a textarea to fit its content. Called on mount (so editing an
 * existing long value opens already-expanded) and on every keystroke.
 *
 * We reset to `auto` first so shrinking on backspace works — `scrollHeight`
 * never decreases when the element's height stays fixed.
 */
function autoSize(el: HTMLTextAreaElement | null) {
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${el.scrollHeight}px`
}

function AutoTextarea({
  id, value, rows, placeholder, className, lang, ariaLabel, ariaDescribedBy, onChange, onKeyDown,
}: {
  id?: string
  value: string
  rows: number
  placeholder: string
  className: string
  lang?: string
  ariaLabel?: string
  ariaDescribedBy?: string
  onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => void
  onKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void
}) {
  const ref = useRef<HTMLTextAreaElement>(null)
  // useLayoutEffect so the resize happens before the browser paints — no
  // brief flash at the initial small height.
  useLayoutEffect(() => { autoSize(ref.current) }, [value])
  return (
    <textarea
      ref={ref}
      id={id}
      value={value}
      rows={rows}
      placeholder={placeholder}
      className={className}
      lang={lang}
      aria-label={ariaLabel}
      aria-describedby={ariaDescribedBy}
      onChange={(e) => { onChange(e); autoSize(e.currentTarget) }}
      onKeyDown={onKeyDown}
      style={{ overflow: 'hidden', resize: 'none' }}
    />
  )
}

interface DualFieldProps {
  label: string
  value: LocalizedString
  onChange: (next: LocalizedString) => void
  multiline?: boolean
  rows?: number
  placeholder?: string
  /**
   * Source text (per locale) for an AI "Summarize" affordance — typically the
   * item's long description. When set and a summarize backend is configured, an
   * empty column whose source has text shows a Summarize button that drafts a
   * one-line summary into it. Rich-text source is stripped to plain first.
   */
  summarizeFrom?: LocalizedString
  /**
   * The item this field belongs to, used only to tell the summarizer what the
   * entry's heading already says (customer, employer, school, title) so the
   * drafted line doesn't just repeat it. Optional — without it the model still
   * gets the general rule, just not the specific words.
   */
  summarizeItem?: { section: string; item: object }
  /**
   * 'extract' keeps the source's own words and labels the button Extract —
   * for a testimonial, which is someone else's writing.
   */
  summarizeMode?: 'summary' | 'extract'
  /**
   * A row in a list of like fields (a project's highlights): the label is for
   * screen readers only and the field sits tight against its neighbours. The
   * per-column assist buttons stay — they are why a list row is a DualField.
   */
  compact?: boolean
  /**
   * A one-line field whose text should fill, but not pass, one printed line
   * (a short description): it wraps and grows like a text area so the whole
   * line is visible, refuses line breaks, and counts against the line budget.
   */
  lineFit?: boolean
}

/**
 * Renders a single logical field as two side-by-side inputs:
 * primary language (left) and secondary language (right).
 * If no secondary language is selected, only the primary input shows.
 *
 * The secondary column carries two assist affordances:
 *   - "Copy from primary" — fills the secondary with the primary text as a
 *     starting point (no network).
 *   - "Draft translation" — calls the server translation proxy to pre-fill a
 *     review-required draft. Only shown when the server reports a translation
 *     backend is configured (see useTranslationAvailable).
 */
export function DualField({
  label, value, onChange, multiline, rows = 3, placeholder, summarizeFrom, summarizeItem, compact,
  summarizeMode = 'summary', lineFit,
}: DualFieldProps) {
  const primary = useStore((s) => s.primaryLocale)
  const secondary = useStore((s) => s.secondaryLocale)
  const translationAvailable = useTranslationAvailable()
  const summarizeAvailable = useSummarizeAvailable()
  const fieldId = useId()

  /**
   * Plain-text summarize source for a locale (rich markup stripped), or ''.
   * Shares `summarizableSource` with the section-level "Bulk summarize",
   * so this button and that button's count always agree on what counts.
   */
  const summarizeSrc = (locale: string): string =>
    summarizeFrom ? summarizableSource(summarizeFrom[locale]) : ''

  /** The heading lines the drafted summary must not restate — same helper the
   *  section-level batch uses, so both send the model the same context. */
  const summarizeCtx = (locale: string): string[] =>
    summarizeItem ? summaryContext(summarizeItem.section, summarizeItem.item, locale) : []

  const set = (locale: string, text: string) => {
    const next = { ...value }
    if (text) next[locale] = text
    else delete next[locale]
    onChange(next)
  }

  const textOf = (locale: string) => (value[locale] || '').trim()

  // The Copy/Draft/Summarize state machine — shared with RichField.
  const assist = useTranslationAssist(value, set, textOf)
  const { busyLocale, isStale, copyBetween, draftBetween, summarizeInto, clearAnnotations } = assist

  const handleChange = (locale: string, text: string) => {
    set(locale, text)
    // Editing a column clears its own draft/summary/error annotation — the user
    // has taken ownership of the text.
    clearAnnotations(locale)
  }

  const renderInput = (locale: string, variant: 'primary' | 'secondary') => {
    const v = value[locale] || ''
    const ph = placeholder || `${LOCALE_LABELS[locale]?.name || locale}…`
    const cls = `df-input df-${variant}`
    // Each input gets its own accessible name ("Job title (Norsk)") since the
    // visual label is shared by two inputs, plus a `lang` so screen readers
    // and the browser spell-checker switch language per column (WCAG 3.1.2).
    const inputId = `${fieldId}-${variant}`
    const localeName = LOCALE_LABELS[locale]?.name || locale
    const ariaLabel = `${label} (${localeName})`
    // The language is shown as a flag INSIDE the field rather than a label
    // above it. The old per-column "🇳🇴 Norsk" heading repeated the same two
    // words above every field on the page — a lot of vertical space spent
    // saying what the flag says in a corner. `aria-label` still carries the
    // full language name, so nothing is lost to a screen reader.
    const flag = LOCALE_LABELS[locale]?.flag
    const flagEl = flag
      ? <span className={`df-flag df-flag-${variant}`} aria-hidden="true">{flag}</span>
      : null

    if (lineFit) {
      const countId = `${inputId}-count`
      return (
        <>
          <div className="df-input-wrap">
            <AutoTextarea
              id={inputId}
              value={v}
              rows={1}
              placeholder={ph}
              className={`${cls} df-has-flag`}
              lang={bcp47(locale)}
              ariaLabel={ariaLabel}
              ariaDescribedBy={countId}
              onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }}
              onChange={(e) => handleChange(locale, e.target.value.replace(/[\r\n]+/g, ' '))}
            />
            {flagEl}
          </div>
          <LineFitCounter id={countId} text={v} />
        </>
      )
    }
    if (multiline) {
      return (
        <div className="df-input-wrap">
          <AutoTextarea
            id={inputId}
            value={v}
            rows={rows}
            placeholder={ph}
            className={`${cls} df-has-flag`}
            lang={bcp47(locale)}
            ariaLabel={ariaLabel}
            onChange={(e) => handleChange(locale, e.target.value)}
          />
          {flagEl}
        </div>
      )
    }
    return (
      <div className="df-input-wrap">
        <input
          id={inputId}
          type="text"
          value={v}
          placeholder={ph}
          className={`${cls} df-has-flag`}
          lang={bcp47(locale)}
          aria-label={ariaLabel}
          onChange={(e) => handleChange(locale, e.target.value)}
        />
        {flagEl}
      </div>
    )
  }

  // Assist lives on whichever column is EMPTY. Copy + Draft source from the
  // OTHER language column (translate direction); Summarize drafts a one-line
  // summary from this column's own long-description source. Nothing shows when
  // the column is already filled.
  const renderAssist = (target: string, source: string | null) => {
    if (textOf(target)) {
      // Both columns hold text: on a multi-line (main text) field, offer to
      // re-translate this one from the other after the other was edited.
      if (!multiline || !source || !textOf(source)) return null
      return (
        <UpdateTranslationButton
          sourceName={LOCALE_LABELS[source]?.name || source}
          stale={isStale(target, source)}
          busy={busyLocale === target}
          available={translationAvailable && canDraftBetween(source, target)}
          onClick={() => void draftBetween(source, target)}
        />
      )
    }
    const canCopyDraft = source != null && !!textOf(source)
    const sourceName = source ? (LOCALE_LABELS[source]?.name || source) : ''
    const canDraft = canCopyDraft && translationAvailable && canDraftBetween(source!, target)
    const canSummarize = summarizeAvailable && !!summarizeSrc(target)
    if (!canCopyDraft && !canSummarize) return null
    const busy = busyLocale === target
    return (
      <div className="ta-actions">
        {canCopyDraft && (
          <CopyDraftButtons
            sourceName={sourceName} busy={busy} canDraft={canDraft}
            onCopy={() => copyBetween(source!, target)}
            onDraft={() => void draftBetween(source!, target)}
          />
        )}
        {canSummarize && (
          <button
            type="button"
            className="ta-btn ta-summ"
            onClick={() => void summarizeInto(target, summarizeSrc(target), summarizeCtx(target), summarizeMode)}
            disabled={busy}
            title={summarizeMode === 'extract'
              ? 'Pick out the key sentence, in the recommender\'s own words (review required)'
              : 'Draft a one-line summary from the description (review required)'}
          >
            {busy ? <Loader2 size={12} className="ta-spin" /> : <Sparkles size={12} />}
            {busy ? (summarizeMode === 'extract' ? 'Extracting…' : 'Summarizing…') : (summarizeMode === 'extract' ? 'Extract' : 'Summarize')}
          </button>
        )}
      </div>
    )
  }


  return (
    <div className={`df-wrap${compact ? ' df-compact' : ''}`}>
      <label className={compact ? 'sr-only' : 'df-label'} htmlFor={`${fieldId}-primary`}>{label}</label>
      <div className={`df-grid ${secondary ? 'df-dual' : 'df-single'}`}>
        <div className="df-col">
          <div className="df-col-head">{renderAssist(primary, secondary ?? null)}</div>
          {renderInput(primary, 'primary')}
          <AssistNotes locale={primary} assist={assist} />
        </div>
        {secondary && (
          <div className="df-col">
            <div className="df-col-head">{renderAssist(secondary, primary)}</div>
            {renderInput(secondary, 'secondary')}
            <AssistNotes locale={secondary} assist={assist} />
          </div>
        )}
      </div>

      <style>{`
        .df-wrap { margin-bottom: 18px; animation: fadeIn .3s ease; container-type: inline-size; }
        .df-wrap.df-compact { margin-bottom: 0; animation: none; }
        .df-label {
          display: block; font-size: 11px; font-weight: 600; letter-spacing: .08em;
          text-transform: uppercase; color: var(--ink-faint); margin-bottom: 7px;
        }
        .df-grid { display: grid; gap: 12px; }
        .df-dual { grid-template-columns: 1fr 1fr; }
        .df-single { grid-template-columns: 1fr; }
        /* Reflow (WCAG 1.4.10): below ~560px of available width — a phone, or
           a laptop at 200% zoom — the two locale columns stack vertically
           instead of squeezing side by side. Container query, so it also
           applies when the field sits in a narrow pane (e.g. the view editor
           next to its preview). */
        .df-col { display: flex; flex-direction: column; gap: 4px; position: relative; }
        /* The assist chips sit ABOVE the input, in the label's row, out of the
           flow: showing or hiding them on one column must not push that input
           down out of line with its neighbour. The label row is tall enough
           to hold them; the label itself is left-aligned and the chips right. */
        .df-col-head {
          display: flex; align-items: center; justify-content: flex-end; gap: 8px;
          position: absolute; right: 0; bottom: 100%; margin-bottom: 4px; z-index: 1;
        }
        .df-col-head:empty { display: none; }
        .df-label { min-height: 16px; }
        /* A list row has no visible label to sit beside, so the chips go INSIDE
           the field, left of the flag — only an empty column shows them, so
           there is no text to cover. */
        .df-compact .df-col-head { bottom: auto; top: 5px; right: 30px; margin: 0; }
        /* Stacked columns: above-the-field would land on the column above, so
           the chips rejoin the flow. Alignment across columns no longer
           applies once they are not side by side. */
        @container (max-width: 560px) {
          .df-dual { grid-template-columns: 1fr; }
          .df-dual .df-col-head { position: static; margin: 0; }
        }

        /* The language flag, floated inside the field's top-right corner. */
        .df-input-wrap { position: relative; display: flex; flex-direction: column; }
        .df-flag {
          position: absolute; top: 7px; right: 9px;
          font-size: 12px; line-height: 1; pointer-events: none;
          opacity: .75;
        }
        /* Room for the flag so long text doesn't run under it. Two classes, so
           it outranks the .df-input padding shorthand declared after it. */
        .df-input.df-has-flag { padding-right: 30px; }

        .df-input {
          width: 100%; padding: 9px 11px; background: var(--paper-raised);
          border: 1px solid var(--line); border-radius: var(--r-sm);
          transition: border-color .15s, box-shadow .15s, background .15s;
          resize: vertical; line-height: 1.45;
        }
        .df-input:focus {
          outline: none; border-color: var(--accent);
          box-shadow: 0 0 0 3px var(--accent-wash); background: #fff;
        }
        .df-secondary { background: var(--secondary-tint); border-color: var(--secondary-line); }
        .df-secondary:focus {
          border-color: var(--secondary-ink);
          box-shadow: 0 0 0 3px rgba(58,71,80,0.10);
        }

      `}</style>
    </div>
  )
}
