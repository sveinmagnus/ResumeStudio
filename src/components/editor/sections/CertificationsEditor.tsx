import { useStore, newId } from '../../../store/useStore'
import { useShallow } from 'zustand/react/shallow'
import { useSortedItems } from '../../../store/useSortedItems'
import { DualField } from '../../ui/DualField'
import { RichField } from '../../ui/RichField'
import { TextField, DateField } from '../../ui/Fields'
import { EditorCard, FieldRow } from '../../ui/EditorCard'
import { resolve, fmtDate } from '../../../lib/core/locales'
import type { Certification } from '../../../../shared/types'
import { WritingAssist } from '../../ui/WritingAssist'
import { CategorySelect, ShortDescriptionField, SkillLinks } from './sectionFields'
import { ListSection } from './ListSection'

export function CertificationsEditor() {
  const { data, primaryLocale, addItem, updateItem } = useStore(useShallow((s) => ({ data: s.data, primaryLocale: s.primaryLocale, addItem: s.addItem, updateItem: s.updateItem })))
  const items = useSortedItems('certifications')
  const add = () => {
    const c: Certification = {
      id: newId(), resume_id: data.resume!.id, name: {}, organiser: {}, description: {},
      issued: null, expires: null, credential_url: null, skill_ids: [],
      sort_order: items.length, starred: false, disabled: false,
    }
    addItem('certifications', c)
  }
  return (
    <ListSection section="certifications" items={items} addLabel="Add certification" onAdd={add} intro={
      <>Professional certifications and accreditations. Set an expiry date and the Overview flags them before they lapse.</>
    }>
      {(c) => (
        <EditorCard key={c.id} section="certifications" id={c.id}
          title={resolve(c.name, primaryLocale)} subtitle={resolve(c.organiser, primaryLocale)}
          meta={fmtDate(c.issued)} preview={resolve(c.description, primaryLocale)}
          starred={c.starred} disabled={c.disabled}>
          <DualField label="Certification" value={c.name} onChange={(v) => updateItem('certifications', c.id, { name: v })} />
          <DualField label="Issuer" value={c.organiser} onChange={(v) => updateItem('certifications', c.id, { organiser: v })} />
          {/* Dates before the prose, as every section prints them. */}
          <FieldRow>
            <DateField label="Issued" value={c.issued} onChange={(v) => updateItem('certifications', c.id, { issued: v })} />
            <DateField label="Expires" value={c.expires} onChange={(v) => updateItem('certifications', c.id, { expires: v })} allowOngoing />
            <CategorySelect value={c.category} onChange={(v) => updateItem('certifications', c.id, { category: v })} />
          </FieldRow>
          <RichField label="Description" value={c.description} onChange={(v) => updateItem('certifications', c.id, { description: v })} />
          <WritingAssist
            section="certifications" item={c} source={c.description ?? {}} locale={primaryLocale} noun="description"
            onApply={(html) => updateItem('certifications', c.id, { description: { ...c.description, [primaryLocale]: html } })}
          />
          <ShortDescriptionField section="certifications" id={c.id} item={c} value={c.short_description} from={c.description} />
          <SkillLinks skillIds={c.skill_ids ?? []} onChange={(skill_ids) => updateItem('certifications', c.id, { skill_ids })}
            hint="— the skills this certification proves; the skill registry lists it under each" />
          <TextField label="Credential link" value={c.credential_url || ''} onChange={(v) => updateItem('certifications', c.id, { credential_url: v })} />
        </EditorCard>
      )}
    </ListSection>
  )
}
