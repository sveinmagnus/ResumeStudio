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
import type { Education } from '../../../../shared/types'
import { WritingAssist } from '../../ui/WritingAssist'
import { ShortDescriptionField } from './sectionFields'
import { ListSection } from './ListSection'

export function EducationEditor() {
  const { data, primaryLocale, addItem, updateItem } = useStore(useShallow((s) => ({ data: s.data, primaryLocale: s.primaryLocale, addItem: s.addItem, updateItem: s.updateItem })))
  const items = useSortedItems('educations')
  const add = () => {
    const e: Education = {
      id: newId(), resume_id: data.resume!.id, school: {}, degree: {}, description: {},
      grade: null, exchange: false, start: null, end: null,
      sort_order: items.length, starred: false, disabled: false,
    }
    addItem('educations', e)
  }
  return (
    <ListSection section="educations" items={items} addLabel="Add education" onAdd={add} intro={
      <>Formal education that awards a degree or higher-education credits — universities, colleges and the like. Shorter technology or methodology training belongs under Courses.</>
    }>
      {(e) => (
        <EditorCard key={e.id} section="educations" id={e.id}
          title={resolve(e.school, primaryLocale)} subtitle={resolve(e.degree, primaryLocale)}
          meta={fmtRange(e.start, e.end)} preview={resolve(e.description, primaryLocale)}
          facts={cardFacts('educations', e as unknown as Record<string, unknown>, primaryLocale)}
          starred={e.starred} disabled={e.disabled}>
          <DualField label="School" value={e.school} onChange={(v) => updateItem('educations', e.id, { school: v })} />
          <DualField label="Degree" value={e.degree} onChange={(v) => updateItem('educations', e.id, { degree: v })} />
          {/* Dates before the prose, as every section prints them. */}
          <FieldRow>
            <DateField label="Start" value={e.start} onChange={(v) => updateItem('educations', e.id, { start: v })} />
            <DateField label="End" value={e.end} onChange={(v) => updateItem('educations', e.id, { end: v })} allowOngoing />
            <CountryField value={e.location_country_code} onChange={(v) => updateItem('educations', e.id, { location_country_code: v })} />
          </FieldRow>
          <label className="check-row">
            <input type="checkbox" checked={e.exchange} onChange={(ev) => updateItem('educations', e.id, { exchange: ev.target.checked })} />
            Study abroad
          </label>
          <RichField label="Description" value={e.description} onChange={(v) => updateItem('educations', e.id, { description: v })} />
          <WritingAssist
            section="educations" item={e} source={e.description ?? {}} locale={primaryLocale} noun="description"
            onApply={(html) => updateItem('educations', e.id, { description: { ...e.description, [primaryLocale]: html } })}
          />
          <ShortDescriptionField section="educations" id={e.id} item={e} value={e.short_description} from={e.description} />
          <TextField label="Grade" value={e.grade || ''} onChange={(v) => updateItem('educations', e.id, { grade: v })} placeholder="Grade or result" />
        </EditorCard>
      )}
    </ListSection>
  )
}
