import { useStore, newId } from '../../../store/useStore'
import { useShallow } from 'zustand/react/shallow'
import { useSortedItems } from '../../../store/useSortedItems'
import { DualField } from '../../ui/DualField'
import { RichField } from '../../ui/RichField'
import { DateField } from '../../ui/Fields'
import { EditorCard, FieldRow } from '../../ui/EditorCard'
import { resolve, fmtRange } from '../../../lib/core/locales'
import { courseCategoryLabel } from '../../../lib/editor/courseCategories'
import type { Course } from '../../../../shared/types'
import { WritingAssist } from '../../ui/WritingAssist'
import { CategorySelect, ShortDescriptionField, SkillLinks, thisMonth } from './sectionFields'
import { ListSection } from './ListSection'

export function CoursesEditor() {
  const { data, primaryLocale, addItem, updateItem } = useStore(useShallow((s) => ({ data: s.data, primaryLocale: s.primaryLocale, addItem: s.addItem, updateItem: s.updateItem })))
  const items = useSortedItems('courses')
  const add = () => {
    const c: Course = {
      id: newId(), resume_id: data.resume!.id, name: {}, program: {}, description: {},
      // New courses default the "To" date to today and leave "From" blank; an
      // empty To later reads as ongoing (like every other date range).
      start: null, end: thisMonth(), category: null,
      skill_ids: [], sort_order: items.length, starred: false, disabled: false,
    }
    addItem('courses', c)
  }
  return (
    <ListSection section="courses" items={items} addLabel="Add course" onAdd={add} intro={
      <>Shorter courses, training and workshops in specific technologies or methodologies. Degree-bearing study belongs under Education; formal accreditations under Certifications.</>
    }>
      {(c) => (
        <EditorCard key={c.id} section="courses" id={c.id}
          title={resolve(c.name, primaryLocale)}
          subtitle={[resolve(c.program, primaryLocale), courseCategoryLabel(c.category)].filter(Boolean).join(' · ')}
          meta={fmtRange(c.start, c.end)} preview={resolve(c.description, primaryLocale)}
          starred={c.starred} disabled={c.disabled}>
          <DualField label="Course name" value={c.name} onChange={(v) => updateItem('courses', c.id, { name: v })} />
          <DualField label="Provider" value={c.program} onChange={(v) => updateItem('courses', c.id, { program: v })} />
          {/* Dates before the prose, as every section prints them. */}
          <FieldRow>
            <DateField label="Start" value={c.start} onChange={(v) => updateItem('courses', c.id, { start: v })} />
            <DateField label="End" value={c.end} onChange={(v) => updateItem('courses', c.id, { end: v })} allowOngoing />
            <CategorySelect value={c.category} onChange={(v) => updateItem('courses', c.id, { category: v })} />
          </FieldRow>
          <RichField label="Description" value={c.description} onChange={(v) => updateItem('courses', c.id, { description: v })} />
          <WritingAssist
            section="courses" item={c} source={c.description ?? {}} locale={primaryLocale} noun="description"
            onApply={(html) => updateItem('courses', c.id, { description: { ...c.description, [primaryLocale]: html } })}
          />
          <ShortDescriptionField section="courses" id={c.id} item={c} value={c.short_description} from={c.description} />
          <SkillLinks skillIds={c.skill_ids ?? []} onChange={(skill_ids) => updateItem('courses', c.id, { skill_ids })}
            hint="— the skills this course taught; the skill registry lists the course under each" />
        </EditorCard>
      )}
    </ListSection>
  )
}
