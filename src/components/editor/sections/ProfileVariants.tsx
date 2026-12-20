import { useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { LayoutList, AlertTriangle } from 'lucide-react'
import { useStore } from '../../../store/useStore'
import { Link } from '../../../lib/core/router'
import { selectedMasterOf } from '../../../../shared/viewProfile'
import {
  viewVariant, customizedFields, masterChanges, promoteVariant, mergeIntoMaster,
  PROFILE_FIELD_LABELS, type ProfileFieldKey,
} from '../../../lib/views/viewProfile'
import { confirmDialog } from '../../ui/ConfirmDialog'
import type { KeyQualification, ResumeView } from '../../../../shared/types'

/**
 * The views that present this profile, on its card: which use it as written
 * and which have their own customized copy. A good copy can become a new
 * profile in the library, or have chosen fields written back into this one.
 */
export function ProfileVariants({ kq }: { kq: KeyQualification }) {
  const { allViews, profiles, resumeId, locale, replaceData } = useStore(useShallow((s) => ({
    allViews: s.data.views, profiles: s.data.key_qualifications, resumeId: s.currentResumeId, locale: s.primaryLocale, replaceData: s.replaceData,
  })))
  const views = allViews.filter((v) => selectedMasterOf(profiles, v.excluded_item_ids)?.id === kq.id)
  if (!views.length) {
    return <p className="pvar-none">No Resume View presents this profile yet — pick it in a view’s “This export”.</p>
  }
  return (
    <div className="pvar" role="group" aria-label="Views using this profile">
      <div className="pvar-head">Used in Resume Views</div>
      <ul className="pvar-list">
        {views.map((v) => (
          <VariantRow key={v.id} view={v} kq={kq} resumeId={resumeId ?? ''}
            onPromote={() => {
              const variant = viewVariant(v)
              if (!variant) return
              replaceData(promoteVariant(useStore.getState().data, kq, variant, v.name, locale).store)
            }}
            onMerge={(keys) => replaceData(mergeIntoMaster(useStore.getState().data, v.id, keys))}
          />
        ))}
      </ul>
      <style>{`
        .pvar { display: flex; flex-direction: column; gap: 6px; margin-top: 4px; }
        .pvar-head, .pvar-none { font-size: 12px; color: var(--ink-soft); }
        .pvar-head { font-weight: 700; letter-spacing: .06em; text-transform: uppercase; font-size: 11px; color: var(--ink-faint); }
        .pvar-none { margin: 4px 0 0; }
        .pvar-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
        .pvar-row {
          display: flex; flex-direction: column; gap: 6px; padding: 8px 10px;
          border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--paper-raised);
        }
        .pvar-top { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; font-size: 13px; }
        .pvar-top a { color: var(--accent); font-weight: 600; display: inline-flex; align-items: center; gap: 5px; }
        .pvar-tag {
          font-size: 11px; font-weight: 600; padding: 1px 7px; border-radius: 9px;
          background: var(--paper-sunken); color: var(--ink-soft);
        }
        .pvar-tag-custom { background: var(--secondary-tint); color: var(--secondary-ink-text); }
        .pvar-tag-drift { background: var(--warn-wash); color: var(--warn-ink); display: inline-flex; align-items: center; gap: 3px; }
        .pvar-detail { font-size: 12px; color: var(--ink-soft); }
        .pvar-actions { display: flex; flex-wrap: wrap; gap: 8px; }
        .pvar-btn {
          padding: 4px 10px; font-size: 12px; font-weight: 600; border-radius: var(--r-sm);
          border: 1px solid var(--line); background: var(--paper); color: var(--ink-soft);
          transition: color .13s, background .13s;
        }
        .pvar-btn:hover:not(:disabled) { color: var(--accent); background: var(--accent-wash); }
        .pvar-merge { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; font-size: 12px; }
      `}</style>
    </div>
  )
}

function VariantRow({ view, kq, resumeId, onPromote, onMerge }: {
  view: ResumeView
  kq: KeyQualification
  resumeId: string
  onPromote: () => void
  onMerge: (keys: ProfileFieldKey[]) => void
}) {
  const variant = viewVariant(view)
  const mine = variant && variant.source_id === kq.id ? variant : null
  const differs = mine ? customizedFields(kq, mine) : []
  const drift = mine ? masterChanges(kq, mine) : []
  const [merging, setMerging] = useState(false)
  const [picked, setPicked] = useState<ProfileFieldKey[]>([])
  const name = view.name || 'Untitled view'

  const promote = async () => {
    const ok = await confirmDialog({
      title: 'Make a new profile from this view’s copy?',
      message: `A new profile is added to the library with “${name}”’s text and competencies. This profile and the view are not changed.`,
      confirmLabel: 'Add the profile',
      undoHint: true,
    })
    if (ok) onPromote()
  }
  const merge = async () => {
    if (!picked.length) return
    const ok = await confirmDialog({
      title: 'Copy into this profile?',
      message: `This profile’s ${picked.map((k) => PROFILE_FIELD_LABELS[k].toLowerCase()).join(', ')} is replaced with “${name}”’s. Every view presenting it as written changes with it.`,
      confirmLabel: 'Copy into this profile',
      danger: true,
      undoHint: true,
    })
    if (ok) { onMerge(picked); setMerging(false); setPicked([]) }
  }

  return (
    <li className="pvar-row">
      <div className="pvar-top">
        <Link to={{ name: 'editor', id: resumeId, section: 'views', viewId: view.id }}>
          <LayoutList size={13} /> {name}
        </Link>
        {mine
          ? <span className="pvar-tag pvar-tag-custom">customized</span>
          : <span className="pvar-tag">as written</span>}
        {drift.length > 0 && (
          <span className="pvar-tag pvar-tag-drift" title="This profile changed after the view copied it">
            <AlertTriangle size={11} /> older copy
          </span>
        )}
      </div>
      {mine && (
        <>
          <div className="pvar-detail">
            {differs.length
              ? <>Differs in: {differs.map((k) => PROFILE_FIELD_LABELS[k]).join(', ')}</>
              : <>Same text as this profile so far</>}
          </div>
          <div className="pvar-actions">
            <button type="button" className="pvar-btn" onClick={() => void promote()}>Make a new profile from it</button>
            <button type="button" className="pvar-btn" disabled={!differs.length}
              aria-expanded={merging} onClick={() => setMerging(!merging)}>
              Copy into this profile…
            </button>
          </div>
          {merging && differs.length > 0 && (
            <div className="pvar-merge" role="group" aria-label={`Fields to copy from ${name}`}>
              {differs.map((k) => (
                <label key={k} className="check-row">
                  <input type="checkbox" checked={picked.includes(k)}
                    onChange={(e) => setPicked(e.target.checked ? [...picked, k] : picked.filter((x) => x !== k))} />
                  <span>{PROFILE_FIELD_LABELS[k]}</span>
                </label>
              ))}
              <button type="button" className="pvar-btn" disabled={!picked.length} onClick={() => void merge()}>
                Copy selected
              </button>
            </div>
          )}
        </>
      )}
    </li>
  )
}
