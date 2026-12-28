import { useId } from 'react'
import { hasPosting, postingCutNote } from '../../../lib/ai/advanced/jobFit'

/**
 * The pasted posting a view's side panels work from, with what the person has
 * to know about it: that it is too short to say much, or was cut.
 */
export function PostingField({ value, onChange, read }: {
  value: string
  onChange: (posting: string) => void
  /** The posting the shown result was made from; '' while there is no result. */
  read: string
}) {
  const id = useId()
  return (
    <div className="pof">
      <label className="pof-label" htmlFor={id}>Paste the job posting</label>
      <textarea
        id={id}
        className="pof-text"
        rows={5}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Paste the advert or requirement list here…"
      />
      {/* Always mounted: a live region that appears with its text is not announced. */}
      <p className="pof-note" role="status">
        {value.trim() && !hasPosting(value)
          ? 'That’s very short for a posting. Paste the requirements too.'
          : read ? postingCutNote(read) : ''}
      </p>
      <style>{`
        .pof { display: flex; flex-direction: column; gap: 6px; }
        .pof-label { font-size: 12px; font-weight: 600; color: var(--ink-soft); }
        .pof-text {
          width: 100%; padding: 9px 11px; font: inherit; font-size: 13px; line-height: 1.5;
          border: 1px solid var(--line); border-radius: var(--r-sm);
          background: var(--paper); color: var(--ink); resize: vertical;
        }
        .pof-text:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-wash); }
        .pof-note { margin: 0; font-size: 12px; line-height: 1.5; color: var(--warn-ink); }
        .pof-note:empty { display: none; }
      `}</style>
    </div>
  )
}
