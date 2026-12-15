import { useShallow } from 'zustand/react/shallow'
import { ChevronUp, ChevronDown, X, RotateCcw, AlertTriangle } from 'lucide-react'
import { useStore } from '../../../store/useStore'
import { resolve } from '../../../lib/core/locales'
import { selectOnly } from '../../../lib/views/viewItemSelect'
import { selectedMasterProfile } from '../../../lib/views/viewFilter'
import {
  viewVariant, customizeFrom, copyVariant, masterChanges, customizedFields, takeFromMaster, keepMine,
  setVariantField, variantsIn, PROFILE_FIELD_LABELS,
} from '../../../lib/views/viewProfile'
import { applyDraftToVariant } from '../../../lib/views/viewProfileDraft'
import { DualField } from '../../ui/DualField'
import { RichField } from '../../ui/RichField'
import { confirmDialog } from '../../ui/ConfirmDialog'
import { ProfileGeneratorPanel } from '../../ui/ProfileGeneratorPanel'
import type { KeyQualification, LocalizedString, ResumeView, ViewProfile } from '../../../../shared/types'

/**
 * Which profile a view presents, and — when it has been customized for this
 * view — the view's own copy of it. Sits under "This export" because the
 * profile, like the title override beside it, decides how you are presented
 * to whoever receives this version.
 *
 * The copy is edited here; the master on the Profiles page is never touched
 * from this panel. When the master has changed since the copy was made, the
 * changed fields are listed with the master's text one click away.
 */
export function ViewProfilePanel({ view, onUpdate }: {
  view: ResumeView
  onUpdate: (patch: Partial<ResumeView>) => void
}) {
  const { data, locale, replaceData } = useStore(useShallow((s) => ({
    data: s.data, locale: s.primaryLocale, replaceData: s.replaceData,
  })))
  const masters = data.key_qualifications.filter((k) => !k.disabled)
  const master = selectedMasterProfile(data, view)
  const variant = viewVariant(view)
  const active = variant && master && variant.source_id === master.id ? variant : null
  const label = (k: KeyQualification) => resolve(k.label, locale) || resolve(k.tag_line, locale) || 'Untitled profile'
  const byId = new Map(data.key_qualifications.map((k) => [k.id, k]))
  const others = variantsIn(data).filter((r) => r.view.id !== view.id && byId.get(r.variant.source_id) && !byId.get(r.variant.source_id)!.disabled)
  const allIds = data.key_qualifications.map((k) => k.id)

  const pick = (value: string) => {
    if (value.startsWith('m:')) {
      const id = value.slice(2)
      onUpdate({
        excluded_item_ids: selectOnly(view.excluded_item_ids, allIds, id),
        // A copy of a different master would not apply; drop it rather than leave it stranded.
        ...(variant && variant.source_id !== id ? { profile: undefined } : {}),
      })
    } else if (value.startsWith('v:')) {
      const from = others.find((r) => r.view.id === value.slice(2))
      if (!from) return
      onUpdate({
        excluded_item_ids: selectOnly(view.excluded_item_ids, allIds, from.variant.source_id),
        profile: copyVariant(from.variant),
      })
    }
  }

  const setVariant = (next: ViewProfile) => onUpdate({ profile: next })

  const revert = async () => {
    const ok = await confirmDialog({
      title: 'Use the master profile as written?',
      message: 'This view’s own copy of the profile is removed, and the view presents the master from the Profiles page again.',
      confirmLabel: 'Use the master',
      danger: true,
      undoHint: true,
    })
    if (ok) onUpdate({ profile: undefined })
  }

  if (!masters.length) {
    return (
      <div className="vpp">
        <div className="rv-hdr-sub">Profile</div>
        <p className="vpp-note">No profiles yet — write one on the Profiles page, then pick it here.</p>
        <VppStyles />
      </div>
    )
  }

  const changed = active && master ? masterChanges(master, active) : []
  const differs = active && master ? customizedFields(master, active) : []

  return (
    <div className="vpp">
      <div className="rv-hdr-sub">Profile</div>
      <div className="vpp-pick">
        <label className="vpp-select">
          <span>Profile for this view</span>
          <select
            aria-label="Profile for this view"
            value={master ? `m:${master.id}` : ''}
            onChange={(e) => pick(e.target.value)}
          >
            {!master && <option value="">— none —</option>}
            <optgroup label="Profiles">
              {masters.map((k) => <option key={k.id} value={`m:${k.id}`}>{label(k)}</option>)}
            </optgroup>
            {others.length > 0 && (
              <optgroup label="Start from a view’s customized copy">
                {others.map((r) => (
                  <option key={r.view.id} value={`v:${r.view.id}`}>
                    {r.view.name || 'Untitled view'} — from {label(byId.get(r.variant.source_id)!)}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        {master && !active && (
          <button type="button" className="vpp-btn" onClick={() => setVariant(customizeFrom(master))}>
            Customize for this view
          </button>
        )}
        {active && (
          <>
            <span className="vpp-badge">Customized for this view</span>
            <button type="button" className="vpp-btn vpp-btn-quiet" onClick={() => void revert()}>
              <RotateCcw size={12} /> Use the master as written
            </button>
          </>
        )}
      </div>

      {active && master && (
        <div className="vpp-edit">
          {changed.length > 0 && (
            <div className="vpp-drift" role="status">
              <div className="vpp-drift-head">
                <AlertTriangle size={13} /> The master profile has changed since this copy was made
              </div>
              <ul>
                {changed.map((k) => (
                  <li key={k}>
                    <span>{PROFILE_FIELD_LABELS[k]}</span>
                    <button type="button" className="vpp-link" onClick={() => setVariant(takeFromMaster(active, master, k))}>
                      Use the master’s {PROFILE_FIELD_LABELS[k].toLowerCase()}
                    </button>
                  </li>
                ))}
              </ul>
              <button type="button" className="vpp-link" onClick={() => setVariant(keepMine(active, master))}>
                Keep this view’s text and stop flagging these
              </button>
            </div>
          )}
          <p className="vpp-note">
            {differs.length
              ? <>Differs from “{label(master)}” in: {differs.map((k) => PROFILE_FIELD_LABELS[k]).join(', ')}.</>
              : <>Still the same as “{label(master)}” — edit below; the master is not changed.</>}
          </p>
          <DualField label="Tag line (this view)" value={active.tag_line}
            onChange={(v) => setVariant(setVariantField(active, 'tag_line', v))} />
          <RichField label="Full profile (this view)" value={active.summary}
            onChange={(v) => setVariant(setVariantField(active, 'summary', v))} />
          <RichField label="Short summary (this view)" value={active.summary_short}
            onChange={(v) => setVariant(setVariantField(active, 'summary_short', v))} />
          <VariantBundle
            ids={active.competency_ids}
            onChange={(ids) => setVariant(setVariantField(active, 'competency_ids', ids))}
          />
        </div>
      )}

      {master && (
        <div className="vpp-draft">
          <ProfileGeneratorPanel
            target={{
              scope: view.id,
              onUse: (draft) => replaceData(applyDraftToVariant(data, view.id, draft, locale, master)),
            }}
          />
        </div>
      )}
      <VppStyles />
    </div>
  )
}

/** The view's own competency bundle: reorder, remove, add from the library. */
function VariantBundle({ ids, onChange }: { ids: string[]; onChange: (ids: string[]) => void }) {
  const competencies = useStore((s) => s.data.key_competencies)
  const locale = useStore((s) => s.primaryLocale)
  const byId = new Map(competencies.map((c) => [c.id, c]))
  const title = (t: LocalizedString) => resolve(t, locale) || 'Untitled competency'
  const present = ids.filter((id) => byId.has(id))
  const addable = competencies.filter((c) => !c.disabled && !present.includes(c.id))
  const move = (i: number, d: -1 | 1) => {
    const next = [...present]
    ;[next[i], next[i + d]] = [next[i + d], next[i]]
    onChange(next)
  }
  return (
    <div className="vpp-bundle" role="group" aria-label="Competencies (this view)">
      <div className="vpp-sub">Competencies (this view)</div>
      {present.length === 0 && <p className="vpp-note">None — add from the library below.</p>}
      <ol className="vpp-bundle-list">
        {present.map((id, i) => (
          <li key={id}>
            <span className="vpp-bundle-title">{title(byId.get(id)!.title)}</span>
            <button type="button" className="vpp-icon" aria-label={`Move ${title(byId.get(id)!.title)} up`}
              disabled={i === 0} onClick={() => move(i, -1)}><ChevronUp size={13} /></button>
            <button type="button" className="vpp-icon" aria-label={`Move ${title(byId.get(id)!.title)} down`}
              disabled={i === present.length - 1} onClick={() => move(i, 1)}><ChevronDown size={13} /></button>
            <button type="button" className="vpp-icon" aria-label={`Remove ${title(byId.get(id)!.title)} from this view`}
              onClick={() => onChange(present.filter((x) => x !== id))}><X size={13} /></button>
          </li>
        ))}
      </ol>
      {addable.length > 0 && (
        <select
          className="vpp-add"
          aria-label="Add a competency to this view"
          value=""
          onChange={(e) => { if (e.target.value) onChange([...present, e.target.value]) }}
        >
          <option value="">+ Add a competency from the library…</option>
          {addable.map((c) => <option key={c.id} value={c.id}>{title(c.title)}</option>)}
        </select>
      )}
    </div>
  )
}

function VppStyles() {
  return (
    <style>{`
      .vpp { display: flex; flex-direction: column; gap: 10px; }
      .vpp-pick { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 10px 14px; }
      .vpp-select { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--ink-soft); min-width: 16rem; flex: 1 1 18rem; }
      .vpp-select select {
        width: 100%; padding: 7px 9px; font-size: 13px; border: 1px solid var(--line);
        border-radius: var(--r-sm); background: var(--paper-raised);
      }
      .vpp-btn {
        display: inline-flex; align-items: center; gap: 5px; padding: 7px 12px; font-size: 12.5px; font-weight: 600;
        border-radius: var(--r-sm); background: var(--accent-wash); color: var(--accent);
        transition: color .13s, background .13s;
      }
      .vpp-btn:hover { background: var(--accent); color: #fff; }
      .vpp-btn-quiet { background: none; color: var(--ink-soft); border: 1px solid var(--line); }
      .vpp-btn-quiet:hover { background: var(--paper-sunken); color: var(--accent); }
      .vpp-badge {
        font-size: 11px; font-weight: 700; padding: 3px 8px; border-radius: 10px;
        background: var(--secondary-tint); color: var(--secondary-ink-text); border: 1px solid var(--secondary-line);
      }
      .vpp-edit {
        display: flex; flex-direction: column; gap: 10px; padding: 12px;
        border: 1px solid var(--secondary-line); border-radius: var(--r-md); background: var(--paper-raised);
      }
      .vpp-note { margin: 0; font-size: 12px; color: var(--ink-soft); line-height: 1.45; }
      .vpp-drift {
        padding: 9px 12px; border-radius: var(--r-sm); background: var(--warn-wash); color: var(--warn-ink);
        font-size: 12.5px; display: flex; flex-direction: column; gap: 6px;
      }
      .vpp-drift-head { display: flex; align-items: center; gap: 6px; font-weight: 700; }
      .vpp-drift ul { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 3px; }
      .vpp-drift li { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: baseline; }
      .vpp-link {
        padding: 0; background: none; font-size: 12.5px; font-weight: 600; color: var(--accent);
        text-decoration: underline; cursor: pointer; align-self: flex-start;
      }
      .vpp-sub {
        font-size: 11px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: var(--ink-faint);
      }
      .vpp-bundle { display: flex; flex-direction: column; gap: 6px; }
      .vpp-bundle-list { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 3px; }
      .vpp-bundle-list li { font-size: 13px; }
      .vpp-bundle-list li > * { vertical-align: middle; }
      .vpp-bundle-title { margin-right: 6px; }
      .vpp-icon {
        display: inline-grid; place-items: center; width: 22px; height: 22px; border-radius: var(--r-sm);
        color: var(--ink-soft); transition: color .13s, background .13s;
      }
      .vpp-icon:hover:not(:disabled) { background: var(--accent-wash); color: var(--accent); }
      .vpp-icon:disabled { color: var(--line-strong); }
      .vpp-add {
        align-self: flex-start; padding: 5px 8px; font-size: 12.5px; border: 1px solid var(--line);
        border-radius: var(--r-sm); background: var(--paper);
      }
    `}</style>
  )
}
