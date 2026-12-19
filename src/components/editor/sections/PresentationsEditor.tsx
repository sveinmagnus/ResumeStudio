import { useStore, newId } from '../../../store/useStore'
import { useShallow } from 'zustand/react/shallow'
import { useSortedItems } from '../../../store/useSortedItems'
import { DualField } from '../../ui/DualField'
import { RichField } from '../../ui/RichField'
import { TextField, DateField } from '../../ui/Fields'
import { EditorCard, FieldRow } from '../../ui/EditorCard'
import { resolve, fmtRange } from '../../../lib/core/locales'
import type { Presentation } from '../../../../shared/types'
import { WritingAssist } from '../../ui/WritingAssist'
import { CategorySelect, ShortDescriptionField, thisMonth } from './sectionFields'
import { ListSection } from './ListSection'

export function PresentationsEditor() {
  const { data, primaryLocale, addItem, updateItem } = useStore(useShallow((s) => ({ data: s.data, primaryLocale: s.primaryLocale, addItem: s.addItem, updateItem: s.updateItem })))
  const items = useSortedItems('presentations')
  const add = () => {
    const p: Presentation = {
      id: newId(), resume_id: data.resume!.id, title: {}, event: {}, description: {},
      // New presentations default the "To" date to today and leave "From" blank;
      // a talk given once needs only "To", a recurring one carries both.
      url: null, date: null, start: null, end: thisMonth(), category: null,
      sort_order: items.length, starred: false, disabled: false,
    }
    addItem('presentations', p)
  }
  return (
    <ListSection section="presentations" items={items} addLabel="Add presentation" onAdd={add} intro={
      <>Talks, conference sessions and workshops you have delivered — internal or public. Give a single date under "End", or a Start/End range for a talk held regularly over a period.</>
    }>
      {(p) => (
        <EditorCard key={p.id} section="presentations" id={p.id}
          title={resolve(p.title, primaryLocale)} subtitle={resolve(p.event, primaryLocale)}
          meta={fmtRange(p.start, p.end)} preview={resolve(p.description, primaryLocale)}
          starred={p.starred} disabled={p.disabled}>
          <DualField label="Title" value={p.title} onChange={(v) => updateItem('presentations', p.id, { title: v })} />
          <DualField label="Event" value={p.event} onChange={(v) => updateItem('presentations', p.id, { event: v })} placeholder="The conference, meetup or venue" />
          {/* Dates before the prose, as every section prints them. */}
          <FieldRow>
            <DateField label="Start" value={p.start} onChange={(v) => updateItem('presentations', p.id, { start: v })} />
            <DateField label="End" value={p.end} onChange={(v) => updateItem('presentations', p.id, { end: v })} allowOngoing />
            <CategorySelect value={p.category} onChange={(v) => updateItem('presentations', p.id, { category: v })} />
          </FieldRow>
          <RichField label="Abstract" value={p.description} onChange={(v) => updateItem('presentations', p.id, { description: v })} />
          <WritingAssist
            section="presentations" item={p} source={p.description ?? {}} locale={primaryLocale} noun="abstract"
            onApply={(html) => updateItem('presentations', p.id, { description: { ...p.description, [primaryLocale]: html } })}
          />
          <ShortDescriptionField section="presentations" id={p.id} item={p} value={p.short_description} from={p.description} />
          <TextField label="Talk or slides link" value={p.url || ''} onChange={(v) => updateItem('presentations', p.id, { url: v })} />
        </EditorCard>
      )}
    </ListSection>
  )
}
