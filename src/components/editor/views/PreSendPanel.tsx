/**
 * "Check before sending": what lib/views/preSendCheck finds in the document
 * this view prints, in the language it is being exported in. Needs no AI.
 *
 * Read from the live document, so a fix clears its row with no second click.
 */

import { useDeferredValue, useMemo } from 'react'
import { ArrowRight, CheckCircle2, Info, TriangleAlert } from 'lucide-react'
import { useStore } from '../../../store/useStore'
import { useAgentInbox } from '../../../store/useAgentInbox'
import { groupPreSend, preSendCheck, preSendVerdict, type PreSendFinding } from '../../../lib/views/preSendCheck'
import { CollapsibleSection } from '../../ui/CollapsibleSection'
import type { ResumeView } from '../../../../shared/types'

export function PreSendPanel({ view, locale, onOpen }: {
  view: ResumeView
  /** The export language chosen in the view editor. */
  locale: string
  onOpen: (section: string, itemId: string | null) => void
}) {
  // Rendering the whole view on every keystroke would hold up the typing.
  const data = useDeferredValue(useStore((s) => s.data))
  const shownView = useDeferredValue(view)
  const labelLocale = useStore((s) => s.primaryLocale)
  const unreviewed = useAgentInbox((s) => s.unreviewed)

  const { groups, verdict } = useMemo(() => {
    const findings = preSendCheck(data, shownView, locale, { unreviewed, labelLocale })
    return { groups: groupPreSend(findings), verdict: preSendVerdict(findings, locale) }
  }, [data, shownView, locale, unreviewed, labelLocale])

  return (
    <div className="psp">
      <p className="psp-help">
        Reads what this view prints in the chosen export language, and nothing else. It needs no AI,
        and it checks again as you edit.
      </p>
      <p className={`psp-verdict ${verdict.ready ? 'psp-ok' : 'psp-warn'}`} role="status">
        {verdict.ready ? <CheckCircle2 size={15} aria-hidden="true" /> : <TriangleAlert size={15} aria-hidden="true" />}
        <span>{verdict.text}</span>
      </p>

      {groups.map((g) => (
        <CollapsibleSection key={g.id} title={g.label} count={g.findings.length}>
          <ul className="psp-list" aria-label={g.label}>
            {g.findings.map((f) => <Row key={f.key} finding={f} onOpen={onOpen} />)}
          </ul>
        </CollapsibleSection>
      ))}

      <style>{`
        .psp { display: flex; flex-direction: column; gap: 14px; }
        .psp-help { margin: 0; font-size: 12.5px; line-height: 1.5; color: var(--ink-soft); }
        .psp-verdict {
          display: flex; align-items: flex-start; gap: 8px; margin: 0; padding: 10px 12px;
          border: 1px solid currentColor; border-radius: var(--r-sm);
          font-size: 13.5px; font-weight: 600; line-height: 1.4;
        }
        .psp-verdict svg { flex-shrink: 0; margin-top: 2px; }
        .psp-ok { color: var(--ok-ink); background: var(--ok-wash); }
        .psp-warn { color: var(--warn-ink); background: var(--warn-wash); }
        .psp-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
        .psp-item {
          display: flex; align-items: flex-start; gap: 9px; padding: 9px 11px;
          border: 1px solid var(--line); border-left: 3px solid var(--warn-ink);
          border-radius: var(--r-sm); background: var(--paper);
        }
        .psp-note { border-left-color: var(--line-strong); }
        .psp-icon { flex-shrink: 0; margin-top: 2px; color: var(--warn-ink); }
        .psp-note .psp-icon { color: var(--ink-faint); }
        .psp-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; overflow-wrap: anywhere; }
        .psp-where { font-size: 11.5px; color: var(--ink-faint); }
        .psp-title { font-size: 13px; font-weight: 600; line-height: 1.4; color: var(--ink); }
        .psp-detail { font-size: 12px; line-height: 1.45; color: var(--ink-soft); }
        .psp-open {
          display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; padding: 4px 9px;
          border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--paper-sunken);
          font-size: 12px; font-weight: 600; color: var(--ink-soft); cursor: pointer;
        }
        .psp-open:hover { border-color: var(--accent); color: var(--accent); }
      `}</style>
    </div>
  )
}

function Row({ finding: f, onOpen }: { finding: PreSendFinding; onOpen: (section: string, itemId: string | null) => void }) {
  const note = f.level === 'note'
  const { section } = f
  return (
    <li className={note ? 'psp-item psp-note' : 'psp-item'}>
      <span className="psp-icon">
        {note ? <Info size={13} aria-hidden="true" /> : <TriangleAlert size={13} aria-hidden="true" />}
        <span className="sr-only">{note ? 'Note:' : 'To fix:'}</span>
      </span>
      <span className="psp-body">
        <span className="psp-where">{f.where}</span>
        <span className="psp-title">{f.title}</span>
        <span className="psp-detail">{f.detail}</span>
      </span>
      {section && (
        <button type="button" className="psp-open" onClick={() => onOpen(section, f.itemId)} aria-label={`Open ${f.where}`}>
          Open <ArrowRight size={12} aria-hidden="true" />
        </button>
      )}
    </li>
  )
}
