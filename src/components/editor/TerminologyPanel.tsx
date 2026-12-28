import { useMemo, useState } from 'react'
import { Check, EyeOff } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useStore } from '../../store/useStore'
import { snoozeUntil } from '../../lib/insights/freshness'
import { terminologyReport, terminologyTitle, type TermFinding, type TermForm } from '../../lib/insights/terminology'
import { bcp47 } from '../../lib/core/locales'
import { sectionLabel } from '../../lib/core/sections'

const PAGE = 6
const PLACES = 4

/**
 * One term written or translated in more than one way (lib/insights/terminology).
 * Findings only: which form is right is the person's call, so each place opens
 * the item and nothing is rewritten. A dismissal lasts a year, like the other
 * Overview checks.
 */
export function TerminologyPanel() {
  const { data, primaryLocale, secondaryLocale, dismissAttention } = useStore(useShallow((s) => ({
    data: s.data, primaryLocale: s.primaryLocale, secondaryLocale: s.secondaryLocale, dismissAttention: s.dismissAttention,
  })))
  const [open, setOpen] = useState(false)
  const { checked, findings } = useMemo(
    () => terminologyReport(data, primaryLocale, secondaryLocale, data.resume?.attention_dismissals ?? {}),
    [data, primaryLocale, secondaryLocale],
  )
  if (!checked) return null

  return (
    <div className="ov-card">
      <h3 className="ov-section-title">Terminology check</h3>
      {findings.length === 0 ? (
        <div className="ov-panel">
          <p className="ov-trans-hint ov-drift-ok">
            <Check size={14} /> No term is written or translated in two ways, in the {checked} text{checked === 1 ? '' : 's'} compared.
          </p>
        </div>
      ) : (
        <>
          <p className="ov-trans-hint">
            {findings.length} term{findings.length === 1 ? '' : 's'} written or translated in more than one way.
            Decide which one you mean, then open the others and change them. Found without AI.
          </p>
          <div className="ov-panel">
            <ul className="tm-list" aria-label="Terms used in more than one way">
              {(open ? findings : findings.slice(0, PAGE)).map((f) => (
                <Finding key={f.dismissKey} finding={f} onDismiss={() => dismissAttention(f.dismissKey, snoozeUntil(new Date()))} />
              ))}
            </ul>
            {findings.length > PAGE && (
              <button type="button" className="ov-drift-more" onClick={() => setOpen((v) => !v)}>
                {open ? 'Show fewer' : `Show all ${findings.length}`}
              </button>
            )}
          </div>
        </>
      )}
      <style>{`
        .tm-list { list-style: none; display: flex; flex-direction: column; }
        .tm-item { display: flex; align-items: flex-start; gap: 8px; padding: 9px 12px; }
        .tm-item + .tm-item { border-top: 1px solid var(--line); }
        .tm-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
        .tm-title { font-size: 13px; font-weight: 600; color: var(--ink); }
        .tm-form { display: flex; align-items: baseline; flex-wrap: wrap; gap: 3px 6px; font-size: 12.5px; color: var(--ink-soft); }
        .tm-text { font-weight: 600; color: var(--ink); }
        .tm-tag {
          font-size: 11px; padding: 0 6px; border-radius: 999px; border: 1px solid var(--secondary-line);
          background: var(--secondary-tint); color: var(--secondary-ink-text);
        }
        .tm-place { padding: 1px 6px; border: 1px solid var(--line); border-radius: var(--r-sm); font-size: 12px; color: var(--ink-soft); text-align: left; }
        .tm-place:hover { border-color: var(--accent); color: var(--accent); background: var(--accent-wash); }
      `}</style>
    </div>
  )
}

function Finding({ finding: f, onDismiss }: { finding: TermFinding; onDismiss: () => void }) {
  const title = terminologyTitle(f)
  return (
    <li className="tm-item">
      <div className="tm-body">
        <span className="tm-title">{title}</span>
        {f.forms.map((form) => <Form key={form.text} form={form} lang={bcp47(f.locale)} />)}
      </div>
      <button
        type="button"
        className="ov-drift-ignore"
        onClick={onDismiss}
        title="Intentional: don't flag this for a year"
        aria-label={`Dismiss for a year: ${title}, ${f.forms.map((x) => x.text).join(', ')}`}
      >
        <EyeOff size={14} />
      </button>
    </li>
  )
}

function Form({ form, lang }: { form: TermForm; lang: string }) {
  const setActiveSection = useStore((s) => s.setActiveSection)
  const openItem = useStore((s) => s.openItem)
  const [all, setAll] = useState(false)
  const places = all ? form.places : form.places.slice(0, PLACES)
  return (
    <div className="tm-form">
      <span className="tm-text" lang={lang}>{form.text}</span>
      {form.isRegistry && <span className="tm-tag">registry</span>}
      {places.map((p) => (
        <button
          key={`${p.section}:${p.itemId}:${p.fieldLabel}`}
          type="button"
          className="tm-place"
          onClick={() => { setActiveSection(p.section); openItem(p.itemId) }}
          aria-label={`Open ${p.itemLabel}, ${p.fieldLabel} (${sectionLabel(p.section)})`}
        >
          {p.itemLabel} · {p.fieldLabel}
        </button>
      ))}
      {form.places.length > PLACES && (
        <button type="button" className="tm-place" onClick={() => setAll((v) => !v)} aria-expanded={all}>
          {all ? 'Fewer' : `${form.places.length - PLACES} more`}
        </button>
      )}
    </div>
  )
}
