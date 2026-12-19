import { useStore, newId } from '../../../store/useStore'
import { useShallow } from 'zustand/react/shallow'
import { useSortedItems } from '../../../store/useSortedItems'
import { DualField } from '../../ui/DualField'
import { RichField } from '../../ui/RichField'
import { DateField } from '../../ui/Fields'
import { EditorCard } from '../../ui/EditorCard'
import { resolve, fmtDate } from '../../../lib/core/locales'
import type { HonorAward } from '../../../../shared/types'
import { WritingAssist } from '../../ui/WritingAssist'
import { ShortDescriptionField } from './sectionFields'
import { ListSection } from './ListSection'

export function AwardsEditor() {
  const { data, primaryLocale, addItem, updateItem } = useStore(useShallow((s) => ({ data: s.data, primaryLocale: s.primaryLocale, addItem: s.addItem, updateItem: s.updateItem })))
  const items = useSortedItems('honor_awards')
  const add = () => {
    const a: HonorAward = {
      id: newId(), resume_id: data.resume!.id, name: {}, issuer: {}, for_work: {}, description: {},
      date: null, sort_order: items.length, starred: false, disabled: false,
    }
    addItem('honor_awards', a)
  }
  return (
    <ListSection section="honor_awards" items={items} addLabel="Add award" onAdd={add} intro={
      <>Honours, prizes and recognition you have received, professional or academic — noting the issuer and what each was for.</>
    }>
      {(a) => (
        <EditorCard key={a.id} section="honor_awards" id={a.id}
          title={resolve(a.name, primaryLocale)} subtitle={resolve(a.issuer, primaryLocale)}
          meta={fmtDate(a.date)} preview={resolve(a.description, primaryLocale)}
          starred={a.starred} disabled={a.disabled}>
          <DualField label="Award" value={a.name} onChange={(v) => updateItem('honor_awards', a.id, { name: v })} />
          <DualField label="Issuer" value={a.issuer} onChange={(v) => updateItem('honor_awards', a.id, { issuer: v })} />
          <DualField label="Awarded for" value={a.for_work} onChange={(v) => updateItem('honor_awards', a.id, { for_work: v })} />
          {/* The date before the prose, as every section prints it. */}
          <DateField label="Date" value={a.date} onChange={(v) => updateItem('honor_awards', a.id, { date: v })} />
          <RichField label="Description" value={a.description} onChange={(v) => updateItem('honor_awards', a.id, { description: v })} />
          <WritingAssist
            section="honor_awards" item={a} source={a.description ?? {}} locale={primaryLocale} noun="description"
            onApply={(html) => updateItem('honor_awards', a.id, { description: { ...a.description, [primaryLocale]: html } })}
          />
          <ShortDescriptionField section="honor_awards" id={a.id} item={a} value={a.short_description} from={a.description} />
        </EditorCard>
      )}
    </ListSection>
  )
}
