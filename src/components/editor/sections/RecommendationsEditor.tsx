import { useId } from 'react'
import { useStore, newId } from '../../../store/useStore'
import { useShallow } from 'zustand/react/shallow'
import { useSortedItems } from '../../../store/useSortedItems'
import { DualField } from '../../ui/DualField'
import { RichField } from '../../ui/RichField'
import { TextField, DateField } from '../../ui/Fields'
import { EditorCard, FieldRow } from '../../ui/EditorCard'
import { resolve, fmtDate } from '../../../lib/core/locales'
import { RELATIONSHIP_OPTIONS, matchRelationshipKey, relationshipLabels } from '../../../lib/editor/recommendationRelationships'
import type { Recommendation, LocalizedString } from '../../../../shared/types'
import { ShortDescriptionField } from './sectionFields'
import { ListSection } from './ListSection'

export function RecommendationsEditor() {
  const { data, primaryLocale, addItem, updateItem } = useStore(useShallow((s) => ({ data: s.data, primaryLocale: s.primaryLocale, addItem: s.addItem, updateItem: s.updateItem })))
  const items = useSortedItems('recommendations')
  const add = () => {
    const r: Recommendation = {
      id: newId(), resume_id: data.resume!.id,
      recommender_name: '', recommender_title: {}, recommender_company: null,
      relationship: {}, text: {}, date: null, source: null, contact_url: null,
      sort_order: items.length, starred: false, disabled: false,
    }
    addItem('recommendations', r)
  }
  return (
    <ListSection section="recommendations" items={items} addLabel="Add recommendation" onAdd={add} intro={
      <>Testimonials you have received from colleagues and customers. Choose which ones appear in each Resume View from the view editor.</>
    }>
      {(r) => (
        <EditorCard key={r.id} section="recommendations" id={r.id}
          title={r.recommender_name || 'Recommendation'}
          subtitle={[
            [resolve(r.recommender_title, primaryLocale), r.recommender_company].filter(Boolean).join(', '),
            resolve(r.relationship, primaryLocale) && `(${resolve(r.relationship, primaryLocale)})`,
          ].filter(Boolean).join(' ')}
          meta={fmtDate(r.date)} preview={resolve(r.text, primaryLocale)}
          starred={r.starred} disabled={r.disabled}>
          {/* Who, then what they said, then when and where — the name line's
              parts first, as the item part list names them. */}
          <FieldRow>
            <TextField label="Recommender" value={r.recommender_name} onChange={(v) => updateItem('recommendations', r.id, { recommender_name: v })} />
            <TextField label="Their company" value={r.recommender_company || ''} onChange={(v) => updateItem('recommendations', r.id, { recommender_company: v || null })} />
          </FieldRow>
          <DualField label="Their title" value={r.recommender_title} onChange={(v) => updateItem('recommendations', r.id, { recommender_title: v })} placeholder="e.g. Chief Technology Officer" />
          <RelationshipField label="Relationship" value={r.relationship} primaryLocale={primaryLocale}
            onChange={(v) => updateItem('recommendations', r.id, { relationship: v })} />
          {/* No writing assist: a received testimonial is the recommender's
              words, and the recipient should not rewrite it. */}
          <RichField label="Testimonial" value={r.text} onChange={(v) => updateItem('recommendations', r.id, { text: v })} />
          <ShortDescriptionField section="recommendations" id={r.id} item={r} value={r.short_description} from={r.text} />
          <FieldRow>
            <DateField label="Date received" value={r.date} onChange={(v) => updateItem('recommendations', r.id, { date: v })} />
            <TextField label="Source" value={r.source || ''} onChange={(v) => updateItem('recommendations', r.id, { source: v || null })} placeholder="e.g. LinkedIn" />
            <TextField label="Link" value={r.contact_url || ''} onChange={(v) => updateItem('recommendations', r.id, { contact_url: v || null })} />
          </FieldRow>
        </EditorCard>
      )}
    </ListSection>
  )
}

/**
 * The recommender-relationship picker: a dropdown of curated, per-language
 * options (LinkedIn-style) instead of free text. Picking an option stamps its
 * full localized label set so every export language shows the right phrasing;
 * the visible option labels follow `primaryLocale`. A legacy free-text value
 * that matches no option is preserved as a leading "(current)" option so old
 * data isn't silently dropped.
 */
function RelationshipField({ label, value, primaryLocale, onChange }: {
  label: string; value: LocalizedString; primaryLocale: string
  onChange: (v: LocalizedString) => void
}) {
  const id = useId()
  const matchedKey = matchRelationshipKey(value)
  const current = resolve(value, primaryLocale)
  const isCustom = !matchedKey && !!current.trim()
  return (
    <label className="pf-wrap">
      <span className="pf-label">{label}</span>
      <select id={id} className="pf-input" value={isCustom ? '__custom' : (matchedKey ?? '')}
        onChange={(e) => {
          const key = e.target.value
    // The sentinel means "leave the free-text value alone".
    if (key === '__custom') return
          onChange(key ? relationshipLabels(key) : {})
        }}>
        <option value="">— Select —</option>
        {isCustom && <option value="__custom">{current}</option>}
        {RELATIONSHIP_OPTIONS.map((o) => (
          <option key={o.key} value={o.key}>{resolve(o.labels, primaryLocale)}</option>
        ))}
      </select>
    </label>
  )
}
