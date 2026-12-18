import { useShallow } from 'zustand/react/shallow'
import { ChevronUp, ChevronDown, X, RotateCcw, AlertTriangle, PenLine } from 'lucide-react'
import { useStore } from '../../../store/useStore'
import { resolve } from '../../../lib/core/locales'
import { richToPlain } from '../../../lib/core/richText'
import { selectOnly } from '../../../lib/views/viewItemSelect'
import { selectedMasterProfile, viewTitle } from '../../../lib/views/viewFilter'
import {
  activeVariant, copyVariant, effectiveField, keepMine, masterChanges, overrideField, rebaseVariant,
  resetField, variantsIn, viewVariant, PROFILE_FIELD_LABELS, type ProfileFieldKey,
} from '../../../lib/views/viewProfile'
import { hasPart } from '../../../../shared/viewProfile'
import { applyDraftToVariant } from '../../../lib/views/viewProfileDraft'
import { DualField } from '../../ui/DualField'
import { RichField } from '../../ui/RichField'
import { ProfileGeneratorPanel } from '../../ui/ProfileGeneratorPanel'
import type { KeyQualification, LocalizedString, ProfileFields, ResumeView } from '../../../../shared/types'

/**
 * A view's profile package — title, introduction, description, competencies —
 * edited where the document shows each one. The view picks the profile it
 * presents (`ViewProfilePicker`); every part then either follows that profile
 * or is this view's own (`ViewPackageField`), one part at a time. A part
 * written for this view says so, can go back to the profile's with one click,
 * and warns when the profile has changed since it was written.
 *
 * The master on the Profiles page is never changed from here.
 */

type Update = (patch: Partial<ResumeView>) => void

const profileLabel = (k: KeyQualification, locale: string) =>
  resolve(k.label, locale) || resolve(k.tag_line, locale) || 'Untitled profile'

function usePackage(view: ResumeView) {
  const { data, locale } = useStore(useShallow((s) => ({ data: s.data, locale: s.primaryLocale })))
  const master = selectedMasterProfile(data, view)
  const variant = activeVariant(view, master)
  return { data, locale, master, variant }
}

/** Which profile this view presents — or another view's package to start from. */
export function ViewProfilePicker({ view, onUpdate }: { view: ResumeView; onUpdate: Update }) {
  const { data, locale, master } = usePackage(view)
  const masters = data.key_qualifications.filter((k) => !k.disabled)
  const byId = new Map(data.key_qualifications.map((k) => [k.id, k]))
  const others = variantsIn(data).filter((r) => r.view.id !== view.id && r.variant.source_id
    && byId.get(r.variant.source_id) && !byId.get(r.variant.source_id)!.disabled)
  const allIds = data.key_qualifications.map((k) => k.id)

  if (!masters.length) {
    return (
      <p className="vpp-note">
        No profiles yet. This view’s title and introduction are its own; write a profile on the
        Profiles page to give views a description and competencies to share.
      </p>
    )
  }

  const pick = (value: string) => {
    if (value.startsWith('m:')) {
      const next = byId.get(value.slice(2))
      if (!next) return
      onUpdate({
        excluded_item_ids: selectOnly(view.excluded_item_ids, allIds, next.id),
        // What this view wrote for itself comes along to the new profile.
        profile: rebaseVariant(viewVariant(view), next),
      })
    } else if (value.startsWith('v:')) {
      const from = others.find((r) => r.view.id === value.slice(2))
      if (!from || !from.variant.source_id) return
      onUpdate({
        excluded_item_ids: selectOnly(view.excluded_item_ids, allIds, from.variant.source_id),
        profile: copyVariant(from.variant),
      })
    }
  }

  return (
    <div className="vpp-pick">
      <label className="vpp-select">
        <span>Profile this view presents</span>
        <select value={master ? `m:${master.id}` : ''} onChange={(e) => pick(e.target.value)}>
          {!master && <option value="">— none —</option>}
          <optgroup label="Profiles">
            {masters.map((k) => <option key={k.id} value={`m:${k.id}`}>{profileLabel(k, locale)}</option>)}
          </optgroup>
          {others.length > 0 && (
            <optgroup label="Start from another view’s version">
              {others.map((r) => (
                <option key={r.view.id} value={`v:${r.view.id}`}>
                  {r.view.name || 'Untitled view'} — from {profileLabel(byId.get(r.variant.source_id!)!, locale)}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>
      <VppStyles />
    </div>
  )
}

/** What a part reads as, in one line, for the "follows the profile" state. */
function previewText(key: ProfileFieldKey, value: ProfileFields[ProfileFieldKey], locale: string, titleOf: (id: string) => string | null): string {
  if (Array.isArray(value)) return value.map(titleOf).filter(Boolean).join(' · ')
  const text = resolve(value, locale)
  return key === 'tag_line' ? text : richToPlain(text).trim()
}

/**
 * One part of the package: the profile's (read-only, with "Write this view’s
 * own") or this view's (editable, with "Use the profile’s").
 */
export function ViewPackageField({ view, part, onUpdate, children }: {
  view: ResumeView
  part: ProfileFieldKey
  onUpdate: Update
  /** Shown under the field — e.g. the introduction drafter. */
  children?: React.ReactNode
}) {
  const { data, locale, master, variant } = usePackage(view)
  const competencies = data.key_competencies
  const label = PROFILE_FIELD_LABELS[part]
  // A CV with no profile has a view-only package: title and introduction only,
  // since the description and competencies render from a profile.
  if (!master && (part === 'summary' || part === 'competency_ids')) {
    return (
      <div className="vpf">
        <div className="vpf-head"><span className="vpf-label">{label}</span></div>
        <p className="vpp-note">Comes from a profile — write one on the Profiles page.</p>
        <VppStyles />
      </div>
    )
  }

  const own = !master || (!!variant && hasPart(variant, part))
  const value = effectiveField(variant, master, part)
  const drift = master && variant && own && masterChanges(master, variant).includes(part)
  const put = <K extends ProfileFieldKey>(v: ProfileFields[K]) => onUpdate({ profile: overrideField(variant, master, part as K, v) })
  const reset = () => onUpdate({ profile: variant ? resetField(variant, part) : undefined })
  const titleOf = (id: string) => {
    const c = competencies.find((x) => x.id === id)
    return c ? resolve(c.title, locale) || 'Untitled competency' : null
  }

  let follows = master ? previewText(part, value, locale, titleOf) : ''
  if (part === 'tag_line' && !follows) {
    const fallback = viewTitle(data, view, locale)
    follows = fallback ? `${fallback} (from Personal Details)` : ''
  }

  return (
    <div className={`vpf${own && master ? ' vpf-own' : ''}`}>
      <div className="vpf-head">
        <span className="vpf-label">{label}</span>
        {master && (own
          ? <span className="vpp-badge">This view’s own</span>
          : <span className="vpf-from">From “{profileLabel(master, locale)}”</span>)}
        {master && (own
          ? (
            <button type="button" className="vpp-btn vpp-btn-quiet" onClick={reset}>
              <RotateCcw size={12} /> Use the profile’s
            </button>
          ) : (
            <button type="button" className="vpp-btn vpp-btn-quiet" onClick={() => put(value)}>
              <PenLine size={12} /> Write this view’s own
            </button>
          ))}
      </div>

      {drift && (
        <div className="vpp-drift" role="status">
          <div className="vpp-drift-head">
            <AlertTriangle size={13} /> “{profileLabel(master, locale)}” has changed its {label.toLowerCase()} since this one was written
          </div>
          <div className="vpp-drift-actions">
            <button type="button" className="vpp-link" onClick={reset}>Use the profile’s</button>
            <button type="button" className="vpp-link" onClick={() => onUpdate({ profile: keepMine(variant, master, [part]) })}>
              Keep this view’s
            </button>
          </div>
        </div>
      )}

      {own ? (
        part === 'tag_line' ? (
          <DualField label={`${label} (this view)`} value={value as LocalizedString} onChange={(v) => put<'tag_line'>(v)}
            placeholder="e.g. Senior Cloud Architect" />
        ) : part === 'competency_ids' ? (
          <VariantBundle ids={value as string[]} onChange={(ids) => put<'competency_ids'>(ids)} />
        ) : (
          <RichField label={`${label} (this view)`} value={value as LocalizedString}
            onChange={(v) => put<typeof part>(v)} />
        )
      ) : (
        <p className={`vpf-preview${follows ? '' : ' vpf-empty'}`}>
          {follows || (part === 'summary_short' ? 'The profile has no introduction — nothing opens the document.' : 'Empty in the profile.')}
        </p>
      )}
      {children}
      <VppStyles />
    </div>
  )
}

/** Drafts the whole package for this view from a stated aim. */
export function ViewPackageDraft({ view }: { view: ResumeView }) {
  const { data, locale, master } = usePackage(view)
  const replaceData = useStore((s) => s.replaceData)
  if (!master) return null
  return (
    <div className="vpp-draft">
      <ProfileGeneratorPanel
        target={{
          scope: view.id,
          onUse: (draft) => replaceData(applyDraftToVariant(data, view.id, draft, locale, master)),
        }}
      />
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
      .vpp-pick { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 10px 14px; margin-bottom: 12px; }
      .vpp-select { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--ink-soft); min-width: 16rem; flex: 1 1 18rem; }
      .vpp-select select {
        width: 100%; padding: 7px 9px; font-size: 13px; border: 1px solid var(--line);
        border-radius: var(--r-sm); background: var(--paper-raised);
      }
      .vpf { display: flex; flex-direction: column; gap: 8px; }
      .vpf + .vpf, .vpf + .rv-hdr { margin-top: 14px; }
      .vpf-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
      .vpf-label { font-size: 12.5px; font-weight: 700; color: var(--ink); }
      .vpf-from { font-size: 12px; color: var(--ink-soft); }
      .vpf-head .vpp-btn { margin-left: auto; }
      .vpf-preview {
        margin: 0; padding: 9px 11px; font-size: 13px; line-height: 1.5; color: var(--ink-soft);
        background: var(--paper-sunken); border-radius: var(--r-sm); white-space: pre-line;
        max-height: 9.5em; overflow: auto;
      }
      .vpf-empty { font-style: italic; }
      .vpp-btn {
        display: inline-flex; align-items: center; gap: 5px; padding: 5px 10px; font-size: 12px; font-weight: 600;
        border-radius: var(--r-sm); background: var(--accent-wash); color: var(--accent);
        transition: color .13s, background .13s;
      }
      .vpp-btn:hover { background: var(--accent); color: #fff; }
      .vpp-btn-quiet { background: none; color: var(--ink-soft); border: 1px solid var(--line); }
      .vpp-btn-quiet:hover { background: var(--paper-sunken); color: var(--accent); }
      .vpp-badge {
        font-size: 11px; font-weight: 700; padding: 2px 8px; border-radius: 10px;
        background: var(--secondary-tint); color: var(--secondary-ink-text); border: 1px solid var(--secondary-line);
      }
      .vpp-note { margin: 0; font-size: 12px; color: var(--ink-soft); line-height: 1.45; }
      .vpp-drift {
        padding: 9px 12px; border-radius: var(--r-sm); background: var(--warn-wash); color: var(--warn-ink);
        font-size: 12.5px; display: flex; flex-direction: column; gap: 6px;
      }
      .vpp-drift-head { display: flex; align-items: center; gap: 6px; font-weight: 700; }
      .vpp-drift-actions { display: flex; flex-wrap: wrap; gap: 14px; }
      .vpp-link {
        padding: 0; background: none; font-size: 12.5px; font-weight: 600; color: var(--accent);
        text-decoration: underline; cursor: pointer; align-self: flex-start;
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
      .vpp-draft { margin-top: 12px; }
    `}</style>
  )
}
