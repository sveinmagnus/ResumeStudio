import { Copy, Languages, Loader2, RefreshCw } from 'lucide-react'
import type { TranslationAssist } from './useTranslationAssist'

/**
 * The translation-assist controls DualField and RichField both draw on a
 * language column: Copy and Draft while it is empty, Update once it is filled,
 * and the review notes under it. The state machine is useTranslationAssist.
 * The `.ta-*` styles are in index.css, because either field can be mounted
 * without the other.
 */

/** Copy and Draft for an EMPTY column, sourced from the other language. */
export function CopyDraftButtons({ sourceName, busy, canDraft, onCopy, onDraft }: {
  sourceName: string; busy: boolean
  /** A backend is configured and can translate this pair. */
  canDraft: boolean
  onCopy: () => void; onDraft: () => void
}) {
  return (
    <>
      <button type="button" className="ta-btn" onClick={onCopy} title={`Copy the ${sourceName} text here as a starting point`}>
        <Copy size={12} /> Copy
      </button>
      {canDraft && (
        <button
          type="button" className="ta-btn ta-draft" onClick={onDraft} disabled={busy}
          title={`Draft a translation from ${sourceName} (review required)`}
        >
          {busy ? <Loader2 size={12} className="ta-spin" /> : <Languages size={12} />}
          {busy ? 'Drafting…' : 'Draft'}
        </button>
      )}
    </>
  )
}

/**
 * "Update translation": re-draft a FILLED column from the other one, for when
 * the user rewrote one language and the other now says something older. It
 * replaces text, so it stays quiet ("From English") until the other column's
 * words changed and this one's did not — then it is tinted and says "Update
 * from English", the thing to do next. Always labelled: an icon alone did not
 * say what it would do. Undoable like any edit; the result carries the usual
 * review-required note, or says it changed nothing.
 */
export function UpdateTranslationButton({ sourceName, stale, busy, available, onClick }: {
  sourceName: string; stale: boolean; busy: boolean; available: boolean
  onClick: () => void
}) {
  if (!available) return null
  const title = `Re-translate from ${sourceName}, replacing this text (review required; Ctrl+Z undoes)`
  return (
    <div className="ta-actions">
      <button
        type="button"
        className={`ta-btn ta-update${stale ? ' is-stale' : ''}`}
        onClick={onClick}
        disabled={busy}
        title={title}
      >
        {busy ? <Loader2 size={12} className="ta-spin" /> : <RefreshCw size={12} />}
        {busy ? 'Updating…' : stale ? `Update from ${sourceName}` : `From ${sourceName}`}
      </button>
    </div>
  )
}

/** What the last assist did to this column, or why it failed. A draft always asks for review. */
export function AssistNotes({ locale, assist }: {
  locale: string
  assist: Pick<TranslationAssist, 'draftedLocale' | 'summarizedLocale' | 'unchangedLocale' | 'error'>
}) {
  const { draftedLocale, summarizedLocale, unchangedLocale, error } = assist
  if (error?.locale === locale) return <span className="ta-note ta-note-error" role="alert">{error.msg}</span>
  return (
    <>
      {draftedLocale === locale && <span className="ta-note ta-note-draft" role="status">Machine draft — please review</span>}
      {summarizedLocale === locale && <span className="ta-note ta-note-draft" role="status">AI summary — please review</span>}
      {unchangedLocale === locale && (
        <span className="ta-note ta-note-draft" role="status">Already up to date — the translation matches what is here</span>
      )}
    </>
  )
}
