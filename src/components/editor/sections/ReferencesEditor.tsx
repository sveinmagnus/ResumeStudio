import { useMemo, useId } from 'react'
import { useStore, newId } from '../../../store/useStore'
import { useShallow } from 'zustand/react/shallow'
import { DualField } from '../../ui/DualField'
import { TextField } from '../../ui/Fields'
import { EditorCard, AddButtons, FieldRow } from '../../ui/EditorCard'
import { SortBar } from '../../ui/SortBar'
import { Autocomplete } from '../../ui/Autocomplete'
import { resolve, fmtRange } from '../../../lib/core/locales'
import type { Reference, ReferenceConsentStatus, Project, WorkExperience } from '../../../../shared/types'
import { X, Briefcase, FolderKanban, ShieldCheck, ShieldAlert } from 'lucide-react'
import { RegistryStyles } from '../registries/registryFields'

export function ReferencesEditor() {
  const { data, addItem, updateItem } = useStore(useShallow((s) => ({ data: s.data, addItem: s.addItem, updateItem: s.updateItem })))
  const items = data.references
  const add = () => {
    const ref: Reference = {
      id: newId(), resume_id: data.resume!.id, name: '', title: null, company: null,
      relationship: {}, email: null, phone: null, linkedin_url: null,
      project_id: null, work_experience_id: null, include_in_exports: false, internal_notes: null,
    }
    addItem('references', ref)
  }
  return (
    <div className="section-pane">
      <p className="registry-note">References are private by default and never appear in exports unless you opt in per reference.</p>
      <SortBar section="references" />
      <AddButtons label="Add reference" onClick={add} hasItems={items.length > 0}>
      {items.map((ref) => (
        <EditorCard key={ref.id} section="references" id={ref.id}
          title={ref.name || 'New reference'} subtitle={[ref.title, ref.company].filter(Boolean).join(', ')}
          canStar={false} canDisable={false}
          sortable={false}>
          <FieldRow>
            <TextField label="Name" value={ref.name} onChange={(v) => updateItem('references', ref.id, { name: v })} />
            <TextField label="Their title" value={ref.title || ''} onChange={(v) => updateItem('references', ref.id, { title: v })} />
            <TextField label="Their company" value={ref.company || ''} onChange={(v) => updateItem('references', ref.id, { company: v })} />
          </FieldRow>
          <DualField label="Relationship" value={ref.relationship} onChange={(v) => updateItem('references', ref.id, { relationship: v })} />
          <FieldRow>
            <TextField label="Email" value={ref.email || ''} onChange={(v) => updateItem('references', ref.id, { email: v })} />
            <TextField label="Phone" value={ref.phone || ''} onChange={(v) => updateItem('references', ref.id, { phone: v })} />
            <TextField label="LinkedIn" value={ref.linkedin_url || ''} onChange={(v) => updateItem('references', ref.id, { linkedin_url: v })} />
          </FieldRow>
          <ReferenceContextLink reference={ref} />
          <label className="check-row">
            <input type="checkbox" checked={ref.include_in_exports} onChange={(e) => updateItem('references', ref.id, { include_in_exports: e.target.checked })} />
            Include this reference in exports
          </label>
          <ReferenceConsentRow reference={ref} />
        </EditorCard>
      ))}
      </AddButtons>
      <RegistryStyles />
      {/* .check-row styling lives in src/index.css */}
    </div>
  )
}

/**
 * Consent tracking for one reference — a reference is another person's contact
 * data, so the editor records whether they know about and agreed to the listing
 * (see `Reference.consent_status`). Switching to "confirmed" stamps the date;
 * the timestamp is kept when the status changes away, as a record of what
 * happened. The inline warning only fires for export-included references — the
 * same rule as the Overview's consent warnings (`lib/insights/freshness.ts`).
 */
function ReferenceConsentRow({ reference }: { reference: Reference }) {
  const { updateItem } = useStore(useShallow((s) => ({ updateItem: s.updateItem })))
  const selectId = useId()
  const status = reference.consent_status ?? 'not_asked'

  const setStatus = (next: ReferenceConsentStatus) => {
    updateItem('references', reference.id, {
      consent_status: next,
      ...(next === 'confirmed' ? { consent_confirmed_at: new Date().toISOString() } : {}),
    })
  }

  const confirmedAt = reference.consent_confirmed_at
    ? new Date(reference.consent_confirmed_at).toLocaleDateString(undefined, { year: 'numeric', month: 'short' })
    : null
  const needsConsent = reference.include_in_exports && status !== 'confirmed'

  return (
    <div className="rcc-wrap">
      <label className="rcc-label" htmlFor={selectId}>
        Consent <span className="rcc-hint">— does this person know they're listed?</span>
      </label>
      <div className="rcc-row">
        <select
          id={selectId}
          className="rcc-select"
          value={status}
          onChange={(e) => setStatus(e.target.value as ReferenceConsentStatus)}
        >
          <option value="not_asked">Not asked</option>
          <option value="asked">Asked — waiting</option>
          <option value="confirmed">Confirmed</option>
          <option value="declined">Declined</option>
        </select>
        {status === 'confirmed' && confirmedAt && (
          <span className="rcc-stamp"><ShieldCheck size={13} /> Confirmed {confirmedAt}</span>
        )}
        {needsConsent && (
          <span className={`rcc-warn${status === 'declined' ? ' rcc-declined' : ''}`}>
            <ShieldAlert size={13} />
            {status === 'declined'
              ? 'Declined — remove them from exports.'
              : 'In exports without confirmed consent.'}
          </span>
        )}
      </div>
      <style>{`
        .rcc-wrap { margin-top: 10px; }
        .rcc-label {
          display: block; font-size: 11px; font-weight: 600; letter-spacing: .08em;
          text-transform: uppercase; color: var(--ink-faint); margin-bottom: 7px;
        }
        .rcc-hint { font-weight: 500; letter-spacing: 0; text-transform: none; margin-left: 2px; }
        .rcc-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
        .rcc-select {
          padding: 6px 10px; border: 1px solid var(--line-strong); border-radius: var(--r-sm);
          background: var(--paper); font-size: 13px; color: var(--ink);
        }
        .rcc-stamp {
          display: inline-flex; align-items: center; gap: 5px;
          font-size: 12.5px; color: var(--ok-ink);
        }
        .rcc-warn {
          display: inline-flex; align-items: center; gap: 5px;
          font-size: 12.5px; color: var(--warn-ink);
        }
        .rcc-declined { color: var(--err-ink); }
      `}</style>
    </div>
  )
}

/**
 * Reference → project / employment link. The Reference type carries both
 * `project_id` and `work_experience_id` (independent slots, since a single
 * person may have recommended you on a project that doesn't map to a
 * specific employment). This UI unifies them into a single autocomplete
 * that searches across both pools and stores the picked id in the
 * appropriate slot. Picking from "projects" clears any work_experience_id
 * and vice versa, so the two never disagree.
 */
function ReferenceContextLink({ reference }: { reference: Reference }) {
  const { data, primaryLocale, updateItem, setActiveSection, setExpandedItem } = useStore(useShallow((s) => ({ data: s.data, primaryLocale: s.primaryLocale, updateItem: s.updateItem, setActiveSection: s.setActiveSection, setExpandedItem: s.setExpandedItem })))

  const linked = reference.project_id
    ? data.projects.find((p) => p.id === reference.project_id)
    : reference.work_experience_id
      ? data.work_experiences.find((w) => w.id === reference.work_experience_id)
      : null
  const linkedKind: 'project' | 'employment' | null = reference.project_id
    ? 'project'
    : reference.work_experience_id
      ? 'employment'
      : null

  // Build the unified option list. Each option's label is the customer /
  // employer line; the sublabel adds the role / project title and date
  // range so the user can disambiguate two projects at the same customer.
  const options = useMemo(() => {
    const out: { id: string; label: string; sublabel?: string; kind: 'project' | 'employment' }[] = []
    for (const p of data.projects) {
      const customer = resolve(p.customer, primaryLocale)
      const desc = resolve(p.description, primaryLocale)
      const range = fmtRange(p.start, p.end)
      const label = customer || desc || 'Untitled project'
      const subParts = [desc && desc !== label ? desc : null, range].filter(Boolean) as string[]
      out.push({ id: `p:${p.id}`, label: `📁 ${label}`, sublabel: subParts.join(' · ') || undefined, kind: 'project' })
    }
    for (const w of data.work_experiences) {
      const employer = resolve(w.employer, primaryLocale)
      const title = resolve(w.role_title, primaryLocale)
      const range = fmtRange(w.start, w.end)
      const label = employer || title || 'Untitled employment'
      const subParts = [title && title !== label ? title : null, range].filter(Boolean) as string[]
      out.push({ id: `w:${w.id}`, label: `💼 ${label}`, sublabel: subParts.join(' · ') || undefined, kind: 'employment' })
    }
    return out
  }, [data.projects, data.work_experiences, primaryLocale])

  const pick = (compositeId: string) => {
    const [kind, id] = compositeId.split(':')
    if (kind === 'p') {
      updateItem('references', reference.id, { project_id: id, work_experience_id: null })
    } else if (kind === 'w') {
      updateItem('references', reference.id, { project_id: null, work_experience_id: id })
    }
  }
  const unlink = () => updateItem('references', reference.id, { project_id: null, work_experience_id: null })

  const linkedLabel = (() => {
    if (!linked) return ''
    if (linkedKind === 'project') {
      const p = linked as Project
      return `${resolve(p.customer, primaryLocale) || resolve(p.description, primaryLocale) || 'Untitled project'}`
    }
    const w = linked as WorkExperience
    return `${resolve(w.employer, primaryLocale) || resolve(w.role_title, primaryLocale) || 'Untitled employment'}`
  })()

  return (
    <div className="rcl-wrap">
      <div className="rcl-label">Project or employment <span className="rcl-hint">— what was this person involved with?</span></div>
      {linked ? (
        <div className="rcl-linked">
          <button
            type="button"
            className="rcl-pill"
            onClick={() => {
              setActiveSection(linkedKind === 'project' ? 'projects' : 'work_experiences')
              setExpandedItem((linked as { id: string }).id)
            }}
            title="Open the linked item"
          >
            {linkedKind === 'project' ? <FolderKanban size={13} /> : <Briefcase size={13} />}
            {linkedLabel}
          </button>
          <button type="button" className="rcl-unlink" onClick={unlink} title="Remove the link">
            <X size={13} /> Unlink
          </button>
        </div>
      ) : (
        <Autocomplete
          options={options.map(({ id, label, sublabel }) => ({ id, label, sublabel }))}
          onPick={pick}
          placeholder="Search projects and employments by name…"
          addLabel="link"
          ariaLabel="Search projects and employments to link"
        />
      )}
      <style>{`
        .rcl-wrap { margin-bottom: 14px; }
        .rcl-label {
          display: block; font-size: 11px; font-weight: 600; letter-spacing: .08em;
          text-transform: uppercase; color: var(--ink-faint); margin-bottom: 7px;
        }
        .rcl-hint { font-weight: 500; letter-spacing: 0; text-transform: none; color: var(--ink-faint); margin-left: 2px; }
        .rcl-linked { display: flex; align-items: center; gap: 8px; }
        .rcl-pill {
          display: inline-flex; align-items: center; gap: 6px;
          padding: 5px 11px; background: var(--accent-wash); color: var(--accent);
          border-radius: 999px; font-size: 13px; font-weight: 600;
          border: none; cursor: pointer;
        }
        .rcl-pill:hover { background: var(--accent); color: #fff; }
        .rcl-unlink {
          display: inline-flex; align-items: center; gap: 4px;
          padding: 4px 10px; font-size: 12px; color: var(--ink-faint);
          border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--paper);
        }
        .rcl-unlink:hover { color: var(--accent); border-color: var(--accent); }
      `}</style>
    </div>
  )
}
