import { useStore, newId } from '../../../store/useStore'
import { useShallow } from 'zustand/react/shallow'
import { useSortedItems } from '../../../store/useSortedItems'
import { DualField } from '../../ui/DualField'
import { RichField } from '../../ui/RichField'
import { TextField, DateField } from '../../ui/Fields'
import { EditorCard, FieldRow } from '../../ui/EditorCard'
import { resolve, fmtDate } from '../../../lib/core/locales'
import { PUBLICATION_TYPES } from '../../../lib/editor/publicationTypes'
import type { Publication } from '../../../../shared/types'
import { WritingAssist } from '../../ui/WritingAssist'
import { CategorySelect, ShortDescriptionField } from './sectionFields'
import { ListSection } from './ListSection'

export function PublicationsEditor() {
  const { data, primaryLocale, addItem, updateItem } = useStore(useShallow((s) => ({ data: s.data, primaryLocale: s.primaryLocale, addItem: s.addItem, updateItem: s.updateItem })))
  const items = useSortedItems('publications')
  const add = () => {
    const p: Publication = {
      id: newId(), resume_id: data.resume!.id, title: {}, publisher: {}, co_authors: [], abstract: {},
      url: null, date: null, publication_type: 'article', category: null,
      sort_order: items.length, starred: false, disabled: false, internal_notes: null,
    }
    addItem('publications', p)
  }
  return (
    <ListSection section="publications" items={items} addLabel="Add publication" onAdd={add} intro={
      <>Articles, research publications, theses, whitepapers, books, reports and blog posts you have authored — with the publisher, co-authors, date and a link to the original.</>
    }>
      {(p) => (
        <EditorCard key={p.id} section="publications" id={p.id}
          title={resolve(p.title, primaryLocale)} subtitle={resolve(p.publisher, primaryLocale)}
          meta={fmtDate(p.date)} preview={resolve(p.abstract, primaryLocale)}
          starred={p.starred} disabled={p.disabled}>
          <DualField label="Title" value={p.title} onChange={(v) => updateItem('publications', p.id, { title: v })} />
          <DualField label="Publisher" value={p.publisher} onChange={(v) => updateItem('publications', p.id, { publisher: v })} />
          <TextField
            label="Co-authors"
            value={p.co_authors.join(', ')}
            onChange={(v) => updateItem('publications', p.id, { co_authors: v.split(',').map((s) => s.trim()).filter(Boolean) })}
            placeholder="Comma-separated, e.g. Jane Doe, John Roe"
          />
          {/* The date before the prose, as every section prints it. */}
          <FieldRow>
            <label className="pf-wrap">
              <span className="pf-label">Type</span>
              <select className="pf-input" value={p.publication_type}
                onChange={(e) => updateItem('publications', p.id, { publication_type: e.target.value as Publication['publication_type'] })}>
                {PUBLICATION_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
            </label>
            <DateField label="Date" value={p.date} onChange={(v) => updateItem('publications', p.id, { date: v })} />
            <CategorySelect value={p.category} onChange={(v) => updateItem('publications', p.id, { category: v })} />
          </FieldRow>
          <RichField label="Abstract" value={p.abstract} onChange={(v) => updateItem('publications', p.id, { abstract: v })} />
          <WritingAssist
            section="publications" item={p} source={p.abstract ?? {}} locale={primaryLocale} noun="abstract"
            onApply={(html) => updateItem('publications', p.id, { abstract: { ...p.abstract, [primaryLocale]: html } })}
          />
          <ShortDescriptionField section="publications" id={p.id} item={p} value={p.short_description} from={p.abstract} />
          <TextField label="Publication link" value={p.url || ''} onChange={(v) => updateItem('publications', p.id, { url: v })} />
        </EditorCard>
      )}
    </ListSection>
  )
}
