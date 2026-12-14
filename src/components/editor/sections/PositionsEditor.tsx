import { useStore, newId } from '../../../store/useStore'
import { useShallow } from 'zustand/react/shallow'
import { useSortedItems } from '../../../store/useSortedItems'
import { DualField } from '../../ui/DualField'
import { RichField } from '../../ui/RichField'
import { DateField } from '../../ui/Fields'
import { EditorCard, FieldRow } from '../../ui/EditorCard'
import { resolve, fmtRange } from '../../../lib/core/locales'
import { POSITION_TYPES, positionTypeLabel } from '../../../lib/editor/positionTypes'
import type { Position } from '../../../../shared/types'
import { WritingAssist } from '../../ui/WritingAssist'
import { RoleTypeLinks, ShortDescriptionField } from './sectionFields'
import { ListSection } from './ListSection'

export function PositionsEditor() {
  const { data, primaryLocale, addItem, updateItem } = useStore(useShallow((s) => ({ data: s.data, primaryLocale: s.primaryLocale, addItem: s.addItem, updateItem: s.updateItem })))
  const items = useSortedItems('positions')
  const add = () => {
    const p: Position = {
      id: newId(), resume_id: data.resume!.id, name: {}, organisation: {}, description: {},
      start: null, end: null, role_ids: [], sort_order: items.length, starred: false, disabled: false,
    }
    addItem('positions', p)
  }
  return (
    <ListSection section="positions" items={items} addLabel="Add role" onAdd={add} intro={
      <>Board memberships, advisory roles, volunteer work, and other engagements outside of paid employment.</>
    }>
      {(p) => (
        <EditorCard key={p.id} section="positions" id={p.id}
          title={resolve(p.organisation, primaryLocale) || resolve(p.name, primaryLocale)}
          subtitle={[resolve(p.name, primaryLocale), positionTypeLabel(p.position_type)].filter(Boolean).join(' · ')}
          meta={fmtRange(p.start, p.end)} preview={resolve(p.description, primaryLocale)}
          starred={p.starred} disabled={p.disabled}>
          <DualField label="Position / role" value={p.name} onChange={(v) => updateItem('positions', p.id, { name: v })} />
          <DualField label="Organisation" value={p.organisation} onChange={(v) => updateItem('positions', p.id, { organisation: v })} />
          <FieldRow>
            <label className="pf-wrap">
              <span className="pf-label">Type</span>
              <select className="pf-input" value={p.position_type ?? ''}
                onChange={(e) => updateItem('positions', p.id, { position_type: e.target.value || null })}>
                <option value="">—</option>
                {POSITION_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
            </label>
            <DateField label="Start" value={p.start} onChange={(v) => updateItem('positions', p.id, { start: v })} />
            <DateField label="End" value={p.end} onChange={(v) => updateItem('positions', p.id, { end: v })} allowOngoing />
          </FieldRow>
          <RichField label="Description" value={p.description} onChange={(v) => updateItem('positions', p.id, { description: v })} />
          <WritingAssist
            section="positions" item={p} source={p.description ?? {}} locale={primaryLocale} noun="description"
            onApply={(html) => updateItem('positions', p.id, { description: { ...p.description, [primaryLocale]: html } })}
          />
          <ShortDescriptionField section="positions" id={p.id} item={p} value={p.short_description} from={p.description} />
          <RoleTypeLinks roleIds={p.role_ids ?? []} hint="— link a registry role type so this engagement feeds that role's years of experience"
            onChange={(ids) => updateItem('positions', p.id, { role_ids: ids })} />
        </EditorCard>
      )}
    </ListSection>
  )
}
