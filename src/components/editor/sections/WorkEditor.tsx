import { useStore, newId } from '../../../store/useStore'
import { useShallow } from 'zustand/react/shallow'
import { useSortedItems } from '../../../store/useSortedItems'
import { DualField } from '../../ui/DualField'
import { RichField } from '../../ui/RichField'
import { TextField, DateField } from '../../ui/Fields'
import { EditorCard, FieldRow } from '../../ui/EditorCard'
import { CountryField } from '../../ui/CountryField'
import { cardFacts } from '../../../lib/editor/cardFacts'
import { resolve, fmtRange } from '../../../lib/core/locales'
import { EMPLOYMENT_TYPES, employmentTypeLabel } from '../../../lib/editor/employmentTypes'
import type { WorkExperience } from '../../../../shared/types'
import { WritingAssist } from '../../ui/WritingAssist'
import { RoleTypeLinks, ShortDescriptionField } from './sectionFields'
import { ListSection } from './ListSection'

export function WorkEditor() {
  const { data, primaryLocale, addItem, updateItem } = useStore(useShallow((s) => ({ data: s.data, primaryLocale: s.primaryLocale, addItem: s.addItem, updateItem: s.updateItem })))
  const items = useSortedItems('work_experiences')
  const add = () => {
    const w: WorkExperience = {
      id: newId(), resume_id: data.resume!.id, employer: {}, role_title: {}, description: {},
      long_description: {}, employment_type: null, company_size: null, company_url: null,
      start: null, end: null, role_ids: [], sort_order: items.length, starred: false, disabled: false, internal_notes: null,
    }
    addItem('work_experiences', w)
  }
  return (
    <ListSection section="work_experiences" items={items} addLabel="Add employment" onAdd={add} intro={
      <>Your permanent, contract, and freelance positions. Individual client engagements go under Projects; board and volunteer work under Other roles.</>
    }>
      {(w) => (
        <EditorCard key={w.id} section="work_experiences" id={w.id}
          title={resolve(w.employer, primaryLocale)}
          subtitle={[resolve(w.role_title, primaryLocale), employmentTypeLabel(w.employment_type)].filter(Boolean).join(' · ')}
          meta={fmtRange(w.start, w.end)} preview={resolve(w.long_description, primaryLocale)}
          facts={cardFacts('work_experiences', w as unknown as Record<string, unknown>, primaryLocale)}
          starred={w.starred} disabled={w.disabled}>
          <DualField label="Employer" value={w.employer} onChange={(v) => updateItem('work_experiences', w.id, { employer: v })} />
          <DualField label="Position title" value={w.role_title} onChange={(v) => updateItem('work_experiences', w.id, { role_title: v })} placeholder="Your title as held at this company" />
          {/* Same order as a project card: who and when, then the prose, then
              the registry links — so the description sits next to the title
              it describes. */}
          <FieldRow>
            <DateField label="Start" value={w.start} onChange={(v) => updateItem('work_experiences', w.id, { start: v })} />
            <DateField label="End" value={w.end} onChange={(v) => updateItem('work_experiences', w.id, { end: v })} allowOngoing />
            <label className="pf-wrap">
              <span className="pf-label">Employment type</span>
              <select className="pf-input" value={w.employment_type || ''}
                onChange={(e) => updateItem('work_experiences', w.id, { employment_type: (e.target.value || null) as WorkExperience['employment_type'] })}>
                <option value="">—</option>
                {EMPLOYMENT_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
            </label>
          </FieldRow>
          <RichField label="Description" value={w.long_description} onChange={(v) => updateItem('work_experiences', w.id, { long_description: v })} />
          <WritingAssist
            section="work_experiences" item={w} source={w.long_description ?? {}} locale={primaryLocale} noun="description"
            onApply={(html) => updateItem('work_experiences', w.id, { long_description: { ...w.long_description, [primaryLocale]: html } })}
          />
          <ShortDescriptionField section="work_experiences" id={w.id} item={w} value={w.short_description} from={w.long_description} />
          <RoleTypeLinks roleIds={w.role_ids} hint="— the general role held, for summarising experience across positions (independent of the title above)"
            onChange={(ids) => updateItem('work_experiences', w.id, { role_ids: ids })} />
          <FieldRow>
            <TextField label="Company website" value={w.company_url || ''} onChange={(v) => updateItem('work_experiences', w.id, { company_url: v })} placeholder="https://…" />
            <CountryField value={w.location_country_code} onChange={(v) => updateItem('work_experiences', w.id, { location_country_code: v })} />
          </FieldRow>
          <FieldRow>
            <TextField label="Headcount — local company" value={w.company_size_local || ''} onChange={(v) => updateItem('work_experiences', w.id, { company_size_local: v })} placeholder="e.g. ~50" />
            <TextField label="National / regional division" value={w.company_size_national || ''} onChange={(v) => updateItem('work_experiences', w.id, { company_size_national: v })} placeholder="e.g. 1,200" />
            <TextField label="Global group" value={w.company_size_global || ''} onChange={(v) => updateItem('work_experiences', w.id, { company_size_global: v })} placeholder="e.g. 40,000" />
          </FieldRow>
        </EditorCard>
      )}
    </ListSection>
  )
}
