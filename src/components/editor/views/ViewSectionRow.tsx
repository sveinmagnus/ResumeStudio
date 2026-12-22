/**
 * One section of a view's section list: its controls, its mode, its overview
 * chips and — expanded — its style panel and item list. Lifted out of
 * ViewEditor, where it was a 250-line body inside one .map; the edits it makes
 * are the pure functions in lib/views/viewEdits, and the items it lists come
 * from lib/views/viewSectionPlan → sectionCandidates.
 */
import { useRef, type ReactNode, type CSSProperties } from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ChevronUp, ChevronDown, ChevronRight, Eye, GripVertical, Star } from 'lucide-react'
import { canStarSection, viewSectionLabel } from '../../../lib/core/sections'
import { sortItems } from '../../../lib/editor/sectionSort'
import { moveId, supportsViewOrder, VIEW_ORDER } from '../../../lib/views/viewOrder'
import { getItemTitle, getItemSubtitle } from '../../../lib/views/itemTitle'
import { selectedViewProfile, selectedMasterProfile } from '../../../lib/views/viewFilter'
import { rebaseVariant, viewVariant } from '../../../lib/views/viewProfile'
import { reorderViewSections, sectionCandidates } from '../../../lib/views/viewSectionPlan'
import { normalizeFullLayout, resolveSectionStyle } from '../../../lib/views/viewStyle'
import { summaryLayoutLabel } from '../../../lib/views/itemLayout'
import { selectOnly, isSingleSelectSection, matchesItemQuery } from '../../../lib/views/viewItemSelect'
import { sectionModes, sectionModeOf, withSectionMode } from '../../../lib/views/sectionMode'
import { withSectionOrder, withSectionSort, withSectionStyle, toggledExclusion } from '../../../lib/views/viewEdits'
import { isTextEntry, itemJumpCandidates } from '../../../lib/views/previewJump'
import { lookup } from '../../../../shared/lookup'
import type { ResumeStore, ResumeView, ViewStyle, SectionStyle, ViewSection, SortMode, DateFormat } from '../../../../shared/types'
import { ViewOrderList, ViewOrderRow } from './ViewOrderList'
import { ItemSelectTools } from './ItemSelectTools'
import {
  DetailToggle, SectionStylePanel, ShowItemsSelect,
  SUMMARY_LAYOUT_OPTIONS, FULL_LAYOUT_OPTIONS,
} from './SectionStylePanel'

// Compact labels for the collapsed-section overview chips.
const LAYOUT_LABEL = new Map<string, string>(SUMMARY_LAYOUT_OPTIONS)
const FULL_LAYOUT_LABEL = new Map<string, string>(FULL_LAYOUT_OPTIONS)
const DATE_FORMAT_LABEL: Record<DateFormat, string> = {
  'month-year': 'Mar 2021', 'month-year-full': 'March 2021', 'year-month': '2021 Mar',
  'month-year-num': '03/2021', 'month-year-dot': '03.2021', 'year-month-num': '2021/03', 'year-only': '2021',
}
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)


/**
 * Short chips summarising a section's chosen options, shown on the collapsed
 * row so the whole section list reads as an overview. Only non-default choices
 * appear; an untouched section shows nothing (caller renders "Default styling").
 */
export function sectionConfigChips(vs: ViewSection, viewStyle: ViewStyle): string[] {
  const s = vs.style ?? {}
  const chips: string[] = []
  if (vs.detail === 'summary') {
    // 'Tabulated' belongs to the mode button, so it never doubles as a chip.
    if (s.summary_parts) chips.push('Arranged parts')
    else if (s.summary_layout) chips.push(LAYOUT_LABEL.get(s.summary_layout) ?? summaryLayoutLabel(s.summary_layout))
    if (s.summary_groups && !(s.tabulate ?? viewStyle.tabulate)) chips.push('Arranged groups')
  } else if (vs.detail === 'full') {
    if (s.full_parts) chips.push('Arranged parts')
    else if (s.date_position) {
      const fl = normalizeFullLayout(s.date_position)
      chips.push(FULL_LAYOUT_LABEL.get(fl) ?? fl)
    }
    // details_first only seeds the group order; once groups are stored it is
    // never read again, and the editor no longer offers it as a switch.
    if (s.full_groups) chips.push('Arranged groups')
    else if (s.details_first) chips.push('Details group first')
  }
  if (s.page_break_before) chips.push('New page')
  if (s.hide_heading) chips.push('No heading')
  else if (s.heading_text && Object.values(s.heading_text).some((v) => (v ?? '').trim())) chips.push('Custom heading')
  if (s.note_text && Object.values(s.note_text).some((v) => (v ?? '').trim())) chips.push('Note')
  if (s.hide_dates && vs.key === 'skill_matrix') chips.push('No last-used column')
  if (s.item_bullets !== undefined) chips.push(s.item_bullets ? 'Bullets' : 'No bullets')
  if (s.date_format) chips.push(lookup(DATE_FORMAT_LABEL, s.date_format, s.date_format))
  if (s.density) chips.push(cap(s.density))
  if (s.item_divider === false) chips.push('No divider')
  else if (s.divider_style) chips.push(`${cap(s.divider_style)} rule`)
  if (s.tag_style) chips.push(s.tag_style === 'chips' ? 'Chip tags' : 'Inline tags')
  // Read from the part list this detail prints with — the Title part's own
  // switch, which the older tag-line setting only seeds.
  if (vs.key === 'key_qualifications') {
    const r = resolveSectionStyle(viewStyle, s, 'key_qualifications')
    const parts = vs.detail === 'summary' ? r.summary_parts : r.full_parts
    if (parts?.parts.some((p) => p.key === 'tagline' && p.show)) chips.push('Title shown')
  }
  return chips
}

/**
 * A draggable section row in the view's section list. Provides a grip handle to
 * the children via render-prop; the accessible up/down buttons stay too.
 */
function SortableSecRow({ id, off, children }: {
  id: string; off: boolean; children: (handle: ReactNode) => ReactNode
}) {
  const { setNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id })
  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform), transition,
    opacity: isDragging ? 0.5 : 1, position: 'relative', zIndex: isDragging ? 5 : undefined,
  }
  const handle = (
    <button type="button" className="rv-sec-grip" {...attributes} {...listeners}
      title="Drag to reorder" aria-label="Drag section to reorder">
      <GripVertical size={14} />
    </button>
  )
  return (
    <div ref={setNodeRef} style={style} className={`rv-sec-row ${off ? 'rv-sec-off' : 'rv-sec-on'}${isDragging ? ' rv-sec-dragging' : ''}`}>
      {children(handle)}
      <style>{`
        .rv-sec-grip { color: var(--ink-faint); cursor: grab; display: grid; place-items: center; padding: 2px; touch-action: none; }
        .rv-sec-grip:active { cursor: grabbing; }
        .rv-sec-grip:hover { color: var(--accent); }
        .rv-sec-dragging { box-shadow: var(--shadow-md); }
      `}</style>
    </div>
  )
}

export interface ViewSectionRowProps {
  vs: ViewSection
  idx: number
  /** The view's normalized section list, which every edit writes back whole. */
  sections: ViewSection[]
  view: ResumeView
  data: ResumeStore
  primaryLocale: string
  viewStyle: ViewStyle
  /** The sort mode this section uses in the editor (not the view's). */
  editorSort: SortMode | undefined
  isOpen: boolean
  onToggle: () => void
  query: string
  onQuery: (q: string) => void
  onUpdate: (patch: Partial<ResumeView>) => void
  /**
   * A change to this section's config: the preview shows the section once
   * rebuilt, unless it is in view already; `now` also shows it at once, for
   * typing committed on blur. `items` (an item turned on or off, then its
   * neighbours) shows that item instead.
   */
  onEdited: (now?: boolean, items?: readonly string[]) => void
  /** Jump the preview to this section without changing anything. */
  onShowInPreview: () => void
}

export function ViewSectionRow({
  vs, idx, sections, view, data, primaryLocale, viewStyle, editorSort,
  isOpen, onToggle, query: typedQuery, onQuery, onUpdate: commit, onEdited, onShowInPreview,
}: ViewSectionRowProps) {
  // Every edit this row makes shows the section in the preview; typing in one
  // of its text fields does so once, when the field loses focus.
  const typedRef = useRef(false)
  const onUpdate = (patch: Partial<ResumeView>, items?: readonly string[]) => {
    commit(patch)
    if (isTextEntry(document.activeElement)) typedRef.current = true
    else onEdited(false, items)
  }
  const onFieldBlur = () => {
    if (!typedRef.current) return
    typedRef.current = false
    onEdited(true)
  }
  const label = viewSectionLabel(vs.key)
  // "Custom (this view)": the list shows, and drags into, the view's own order.
  const ordering = vs.sort === VIEW_ORDER && supportsViewOrder(vs.key)
  const storeItems = sectionCandidates(data, view, vs, editorSort, primaryLocale)
  const off = vs.detail === 'off'
  const hasStyle = !!vs.style && Object.keys(vs.style).length > 0
  const chips = off ? [] : sectionConfigChips(vs, viewStyle)
  const searchable = !ordering && !isSingleSelectSection(vs.key) && storeItems.length > 5
  const query = searchable ? typedQuery : ''

  const setSectionMode = (key: string, mode: ReturnType<typeof sectionModeOf>) =>
    onUpdate({ sections: sections.map((s) => (s.key === key ? withSectionMode(s, mode, view.style?.tabulate) : s)) })
  const setSectionStyle = (key: string, patch: SectionStyle | null) => onUpdate({ sections: withSectionStyle(sections, key, patch) })
  const setSectionSort = (key: string, sort: SortMode, seed?: string[]) => onUpdate({ sections: withSectionSort(sections, key, sort, seed) })
  const setSectionOrder = (key: string, order: string[] | undefined) => onUpdate({ sections: withSectionOrder(sections, key, order) })
  const moveSection = (key: string, dir: 'up' | 'down') => onUpdate({ sections: reorderViewSections(sections, key, dir) })
  const toggleSection = (_key: string) => onToggle()
  const toggleItem = (itemId: string) => onUpdate(
    { excluded_item_ids: toggledExclusion(view.excluded_item_ids, itemId) },
    itemJumpCandidates(storeItems.map((it) => it.id), itemId),
  )
  const modeOf = (s: ViewSection) => sectionModeOf(s, view.style?.tabulate)
  // Radio single-select (Profile): keep exactly `keepId` of this section's ids.
  // Picking another profile carries what this view wrote for itself along.
  const selectOnlyItem = (sectionIds: string[], keepId: string) => {
    const next = data.key_qualifications.find((k) => k.id === keepId)
    const variant = viewVariant(view)
    const carry = next && variant && variant.source_id !== null && sectionIds.includes(variant.source_id)
    onUpdate({ excluded_item_ids: selectOnly(view.excluded_item_ids, sectionIds, keepId), ...(carry ? { profile: rebaseVariant(variant, next) } : {}) })
  }

  return (
      <SortableSecRow id={vs.key} off={off}>
        {(handle) => (
        <>
        <div className="rv-sec-controls">
          {handle}
          <button className="rv-ord-btn" aria-label={`Move ${label} up`} onClick={() => moveSection(vs.key, 'up')} disabled={idx === 0}>
            <ChevronUp size={14} />
          </button>
          <button className="rv-ord-btn" aria-label={`Move ${label} down`} onClick={() => moveSection(vs.key, 'down')} disabled={idx === sections.length - 1}>
            <ChevronDown size={14} />
          </button>
        </div>

        <div
          className="rv-sec-content rv-sec-clickable"
          onBlur={onFieldBlur}
          onClick={(e) => {
            const t = e.target as HTMLElement
            // The detail toggle owns its own clicks; and when expanded, a
            // click inside the item list / style-override / KQ-parts panel
            // must not collapse the section.
            if (t.closest('.rv-detail-toggle')) return
            if (isOpen && t.closest('.rv-secstyle, .rv-item-frame')) return
            toggleSection(vs.key)
          }}
        >
          <div className="rv-sec-top">
            <div className="rv-sec-title-line">
              <span className="rv-sec-title">{label}</span>
              <span className="rv-sec-count">
                {off
                  ? 'omitted'
                  : `${storeItems.filter((it) => !view.excluded_item_ids.includes(it.id)).length}/${storeItems.length}`}
              </span>
            </div>
            {/* Grouped + pushed flush right (margin-left: auto on the
                group, not space-between on the row) so the toggle sits
                right next to the expand arrow on every row, regardless
                of the title's length or whether this section's toggle
                has 2 or 4 buttons (key_qualifications / skill_matrix
                offer fewer modes than the rest). */}
            <div className="rv-sec-mode-group">
              {/* aria-disabled, not disabled: the reason stays readable on
                  hover and to a screen reader. */}
              <button
                type="button"
                className="rv-sec-locate"
                aria-disabled={off || undefined}
                aria-label={`Show ${label} in preview`}
                title={off ? 'Off: this section is not printed, so there is nothing to show' : 'Show in preview'}
                onClick={(e) => { e.stopPropagation(); if (!off) onShowInPreview() }}
              >
                <Eye size={15} />
              </button>
              <DetailToggle
                value={modeOf(vs)}
                modes={sectionModes(vs.key)}
                onChange={(m) => setSectionMode(vs.key, m)}
              />
              {/* The expander is ALWAYS present (even when Off) so the
                  Off/Summary/Full group never shifts. An Off section still
                  expands — to preview which items it holds — but shows no
                  style overrides (there's nothing to style when hidden). */}
              <button
                type="button"
                className="rv-sec-expand"
                aria-expanded={isOpen}
                aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${label}${off ? ' items' : ' settings'}`}
                onClick={(e) => { e.stopPropagation(); toggleSection(vs.key) }}
              >
                <ChevronRight size={16} className={isOpen ? 'rv-chev-open' : ''} />
              </button>
            </div>
          </div>

          {/* Collapsed: a one-line overview of the chosen options so the
              whole section list can be scanned and sorted at a glance. */}
          {!off && !isOpen && (
            <div className="rv-sec-config">
              {chips.length
                ? chips.map((c, i) => <span key={i} className="rv-sec-chip">{c}</span>)
                : <span className="rv-sec-config-empty">Default styling</span>}
            </div>
          )}

          {/* Expanded: the item list (always), plus — when the section
              is ON — the KQ parts and style overrides. */}
          {isOpen && (
            <>
              {!off && (
                <SectionStylePanel
                  sectionKey={vs.key}
                  detail={vs.detail}
                  style={vs.style}
                  onChange={(patch) => setSectionStyle(vs.key, patch)}
                  onReset={() => setSectionStyle(vs.key, null)}
                  hasStyle={hasStyle}
                  sort={vs.sort ?? 'custom'}
                  onSortChange={(m) => setSectionSort(vs.key, m, m === VIEW_ORDER
                    ? sortItems(vs.key, storeItems,
                        vs.sort ?? view.style?.sort ?? 'custom', primaryLocale).map((it) => it.id)
                    : undefined)}
                  viewStyle={viewStyle}
                />
              )}

              <div className="rv-item-frame" role="group" aria-label={`${label} items`}>
              {storeItems.length > 0 ? (
                <>
                {/* Which items can show (starred or all), then the
                    bulk selection — both decide what the list holds. */}
                <div className="rv-item-frame-head">
                  {!off && !isSingleSelectSection(vs.key) && canStarSection(vs.key) && (
                    <ShowItemsSelect
                      style={vs.style}
                      onChange={(patch) => setSectionStyle(vs.key, patch)}
                      defaultLabel={vs.key === 'promoted_projects' ? 'Default (starred)' : undefined}
                    />
                  )}
                  <ItemSelectTools
                    sectionKey={vs.key}
                    items={storeItems}
                    excludedIds={view.excluded_item_ids}
                    locale={primaryLocale}
                    roles={data.roles}
                    sectionLabel={label}
                    onChange={(excluded_item_ids) => onUpdate({ excluded_item_ids })}
                  />
                  {/* Quick find hides rows only; it is off while dragging
                      a view order, where every row must stay in place. */}
                  {searchable && (
                    <input
                      type="search"
                      className="rv-item-search"
                      placeholder="Find…"
                      aria-label={`Find ${label} items`}
                      value={query}
                      onChange={(e) => onQuery(e.target.value)}
                    />
                  )}
                </div>
                <div className="rv-item-list">
                  {(() => {
                    // Profile is single-select: exactly one block shows,
                    // so its rows are radios. If a saved view excludes
                    // ALL of them (or none is marked), default the visible
                    // radio to the first item so the control never reads
                    // as "nothing chosen" for a section that must show one.
                    const single = isSingleSelectSection(vs.key)
                    const radioSelected = single ? (selectedMasterProfile(data, view)?.id ?? storeItems[0]?.id) : null
                    const rows = storeItems.flatMap((item) => {
                    const excluded = view.excluded_item_ids.includes(item.id)
                    const title = getItemTitle(vs.key, item, primaryLocale)
                    const subtitle = getItemSubtitle(vs.key, item, primaryLocale)
                    if (searchable && !matchesItemQuery(query, [title, subtitle])) return []
                    const checked = single ? item.id === radioSelected : !excluded
                    const row = (
                      <label key={item.id} className={`rv-item-row ${checked ? '' : 'rv-item-hidden'}`}>
                        <input
                          type={single ? 'radio' : 'checkbox'}
                          name={single ? `rv-profile-${view.id}` : undefined}
                          checked={checked}
                          onChange={() => single ? selectOnlyItem(storeItems.map((i) => i.id), item.id) : toggleItem(item.id)}
                          className="rv-item-check"
                        />
                        <span className="rv-item-info">
                          <span className="rv-item-title">{title}</span>
                          {item.starred && <Star size={11} className="rv-item-star" />}
                          {subtitle && <span className="rv-item-sub">{subtitle}</span>}
                        </span>
                      </label>
                    )
                    return ordering
                      ? <ViewOrderRow key={item.id} id={item.id} label={title}>{row}</ViewOrderRow>
                      : row
                    })
                    if (!ordering) {
                      return rows.length ? rows : <div className="rv-item-empty">No items match “{query.trim()}”</div>
                    }
                    const ids = storeItems.map((it) => it.id)
                    return (
                      <>
                        <div className="rv-order-head">
                          <span>Drag to arrange this view’s order — the master order is unchanged.</span>
                          <button type="button" className="rv-link" onClick={() => setSectionOrder(vs.key, undefined)}>
                            Reset to master order
                          </button>
                        </div>
                        <ViewOrderList ids={ids} onMove={(id, overId) => setSectionOrder(vs.key, moveId(ids, id, overId))}>
                          {rows}
                        </ViewOrderList>
                      </>
                    )
                  })()}
                </div>
                </>
              ) : vs.key === 'key_competencies' ? (
                <div className="rv-item-empty">
                  {selectedViewProfile(data, view)
                    ? 'This profile has no competencies yet — add them on the Profile page.'
                    : 'Pick a profile for this view to show its competencies.'}
                </div>
              ) : (
                <div className="rv-item-empty">No items in master CV</div>
              )}
              </div>
            </>
          )}
        </div>
        </>
        )}
      </SortableSecRow>
  )
}
