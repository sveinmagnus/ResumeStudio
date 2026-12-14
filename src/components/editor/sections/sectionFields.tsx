import { useState } from 'react'
import { useStore, newId } from '../../../store/useStore'
import { useShallow } from 'zustand/react/shallow'
import { DualField } from '../../ui/DualField'
import { RichField } from '../../ui/RichField'
import { Autocomplete } from '../../ui/Autocomplete'
import { TranslationPopover } from '../../ui/TranslationPopover'
import { resolve } from '../../../lib/core/locales'
import { COURSE_CATEGORIES } from '../../../lib/editor/courseCategories'
import type { KeyQualification, KeyCompetency, Role, LocalizedString } from '../../../../shared/types'
import { X } from 'lucide-react'
import { WritingAssist } from '../../ui/WritingAssist'

/** Current year+month as a YearMonth — the default "To" date for a new course. */
export function thisMonth(): { year: number; month: number } {
  const d = new Date()
  return { year: d.getFullYear(), month: d.getMonth() + 1 }
}

/**
 * The "Short description (summary mode)" field, which every content section
 * carries with the same label, placeholder and `?? {}` fallback — only the
 * section, item and summarize source differ. Ten verbatim copies otherwise.
 *
 * `from` is the long-form field the AI Summarize affordance drafts from, and
 * `item` is the whole entry — the summarizer is told what its heading already
 * says (employer, school, title) so the drafted line doesn't just repeat it.
 */
export function ShortDescriptionField<K extends 'work_experiences' | 'educations' | 'courses'
  | 'certifications' | 'positions' | 'presentations' | 'publications' | 'honor_awards'
  | 'recommendations' | 'key_competencies'>({ section, id, item, value, from }: {
  section: K
  id: string
  item: object
  value: LocalizedString | undefined
  from: LocalizedString
}) {
  const updateItem = useStore((s) => s.updateItem)
  // A testimonial is someone else's words: its short form is a key EXTRACT,
  // not a summary the CV owner rewrites.
  const extract = section === 'recommendations'
  return (
    <DualField
      label={extract ? 'Key extract from testimonial (summary mode)' : 'Short description (summary mode)'}
      value={value ?? {}}
      onChange={(v) => updateItem(section, id, { short_description: v } as never)}
      summarizeFrom={from}
      summarizeItem={{ section, item }}
      summarizeMode={extract ? 'extract' : 'summary'}
      placeholder={extract
        ? 'The core point, in the recommender\'s own words'
        : 'One concise line shown in summary mode'}
    />
  )
}

/**
 * The shared "Category" picker — an editor-only organizing type (never
 * exported). ONE vocabulary across Courses, Certifications, Presentations and
 * Publications (lib/editor/courseCategories), so a view can select a subject area
 * regardless of which section the evidence sits in.
 */
export function CategorySelect({ value, onChange }: { value: string | null | undefined; onChange: (v: string | null) => void }) {
  return (
    <label className="pf-wrap">
      <span className="pf-label">Category</span>
      <select className="pf-input" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">—</option>
        {COURSE_CATEGORIES.map((t) => (
          <option key={t.value} value={t.value}>{t.label}</option>
        ))}
      </select>
    </label>
  )
}

/**
 * Links an item (employment or "Other role") to one or MORE registry Roles
 * indicating the general ROLE TYPE(S) held (e.g. "Architect", "Board Member") —
 * independent of the item's own free-text title. Mirrors the project.roles[]
 * chip pattern so role-registry merges rewrite these links, the role-usage
 * panel lists the item, and its calendar span feeds the role's computed years
 * of experience. The caller owns persistence via `onChange`.
 */
export function RoleTypeLinks({ roleIds, onChange, hint }: {
  roleIds: string[]
  onChange: (roleIds: string[]) => void
  hint: string
}) {
  const { data, primaryLocale, addItem, updateItem } = useStore(useShallow((s) => ({ data: s.data, primaryLocale: s.primaryLocale, addItem: s.addItem, updateItem: s.updateItem })))
  const [editingId, setEditingId] = useState<string | null>(null)
  const linked = roleIds
    .map((id) => data.roles.find((r) => r.id === id))
    .filter((r): r is Role => !!r)
  const editing = editingId ? data.roles.find((r) => r.id === editingId) ?? null : null

  const add = (roleId: string) => {
    if (roleIds.includes(roleId)) return
    onChange([...roleIds, roleId])
  }
  const remove = (roleId: string) => onChange(roleIds.filter((id) => id !== roleId))
  const createAndAdd = (text: string) => {
    const r: Role = {
      id: newId(), resume_id: data.resume!.id,
      name: { [primaryLocale]: text },
      years_of_experience: 0, years_of_experience_offset: 0,
      starred: false, sort_order: data.roles.length, disabled: false,
    }
    // open:false — creating the role must not steal focus from (and collapse)
    // the parent card. Link the new id immediately (the item's title untouched).
    addItem('roles', r, { open: false })
    onChange([...roleIds, r.id])
  }

  return (
    <div className="erl-wrap">
      <label className="erl-label">Role type(s) <span className="erl-hint">{hint}</span></label>
      {/* Search first, pills after it on one line — the same compact row as a
          project's roles and industries. */}
      <div className="erl-chips">
        <div className="erl-search">
          <Autocomplete
            options={data.roles
              .filter((r) => !r.disabled && !roleIds.includes(r.id))
              .map((r) => ({ id: r.id, label: resolve(r.name, primaryLocale) || '(unnamed)' }))}
            onPick={add}
            onAddNew={createAndAdd}
            addLabel="role type"
            placeholder="Add a role type…"
          />
        </div>
          {linked.map((r) => (
            <span key={r.id} className="erl-chip">
              <button type="button" className="erl-chip-name" onClick={() => setEditingId((o) => (o === r.id ? null : r.id))} title="Edit translation in both languages">
                {resolve(r.name, primaryLocale) || '(unnamed role)'}
              </button>
              <button type="button" className="erl-chip-x" onClick={() => remove(r.id)} aria-label={`Remove ${resolve(r.name, primaryLocale) || 'role'}`}>
                <X size={12} />
              </button>
            </span>
          ))}
      </div>
      {editing && (
        <TranslationPopover
          title={`Edit “${resolve(editing.name, primaryLocale) || 'role'}” translation`}
          fieldLabel="Role name"
          value={editing.name}
          footnote="Changes the registry — all references update."
          onClose={() => setEditingId(null)}
          onChange={(name) => updateItem('roles', editing.id, { name })}
        />
      )}
      <style>{`
        .erl-wrap { margin-bottom: 18px; position: relative; }
        .erl-label {
          display: block; font-size: 11px; font-weight: 600; letter-spacing: .08em;
          text-transform: uppercase; color: var(--ink-faint); margin-bottom: 7px;
        }
        .erl-hint { font-weight: 500; letter-spacing: 0; text-transform: none; color: var(--ink-faint); margin-left: 2px; }
        .erl-chips { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
        .erl-search { flex: 0 1 25ch; min-width: 0; }
        .erl-search .ac-input { min-width: 0; }
        .erl-search .ac-pop { right: auto; min-width: 100%; width: max-content; max-width: min(24rem, 80vw); }
        .erl-chip {
          display: inline-flex; align-items: center; gap: 2px;
          background: var(--accent-wash); color: var(--accent);
          border-radius: 999px; font-size: 13px; font-weight: 600; padding-left: 4px;
        }
        .erl-chip-name { padding: 5px 4px 5px 8px; cursor: pointer; border-radius: 999px 0 0 999px; }
        .erl-chip-name:hover { text-decoration: underline; }
        .erl-chip-x {
          display: inline-flex; align-items: center; padding: 5px 8px 5px 4px;
          color: var(--accent); border-radius: 0 999px 999px 0; opacity: .7;
        }
        .erl-chip-x:hover { opacity: 1; background: var(--accent); color: #fff; }
      `}</style>
    </div>
  )
}

/**
 * The three competency inputs (title, description, short summary). Shared by the
 * Key Competencies library editor AND the per-profile bundle editor so both
 * surfaces edit the exact same fields (one source of truth).
 */
export function CompetencyFields({ competency: k }: { competency: KeyCompetency }) {
  const updateItem = useStore((s) => s.updateItem)
  const primaryLocale = useStore((s) => s.primaryLocale)
  return (
    <>
      <DualField label="Competency" value={k.title} onChange={(v) => updateItem('key_competencies', k.id, { title: v })} placeholder="e.g. Solution architecture" />
      <RichField label="Description" value={k.description} onChange={(v) => updateItem('key_competencies', k.id, { description: v })} />
      <WritingAssist
        section="key_competencies" item={k} source={k.description ?? {}} locale={primaryLocale} noun="description"
        onApply={(html) => updateItem('key_competencies', k.id, { description: { ...k.description, [primaryLocale]: html } })}
      />
      <ShortDescriptionField section="key_competencies" id={k.id} item={k} value={k.short_description} from={k.description} />
    </>
  )
}

/** Profiles (bundles) that include competency `id`, in profile order. */
export function bundlesContaining(quals: KeyQualification[], id: string): KeyQualification[] {
  return quals.filter((q) => (q.competency_ids ?? []).includes(id))
}
