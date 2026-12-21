import { useState } from 'react'
import { ArrowDownUp, ListPlus, Filter } from 'lucide-react'
import { useStore } from '../../store/useStore'
import { availableSortModes, SORT_LABELS, type SortMode } from '../../lib/editor/sectionSort'
import { isBulkSection, BULK_SECTION_LABELS } from '../../lib/import/bulkSections'
import { BulkImportModal } from '../lazyModals'
import { SummarizeAllButton } from './SummarizeAllButton'
import { SectionAdviceButton } from './SectionAdviceButton'
import { summaryFields } from '../../lib/ai/summarizeBatch'
import { typeGroups, typeFilterKey } from '../../lib/views/viewItemSelect'
import { asFieldRows, sectionItemsOf } from '../../lib/core/sectionRows'
import type { SectionKey } from '../../../shared/types'

type ArraySection = SectionKey

/**
 * The bar above a section's item list: sort selector left, bulk-add right.
 *
 * Sort switches the editor's display order between Custom (the persisted
 * sort_order) and the computed modes (alphabetical / dates). Selecting a mode
 * never mutates data; only a manual reorder does (see useReorderGuard /
 * store.moveItem).
 *
 * The two halves appear independently: sorting needs two items to be
 * meaningful, but bulk-adding is MOST useful on an empty section, so the bar
 * renders whenever either half applies. Bulk is offered per `bulkImport`'s spec
 * table (content sections only — not Languages, not the registries).
 */
export function SortBar({ section }: { section: ArraySection }) {
  const mode = useStore((s) => s.sectionSort[section] ?? 'custom')
  const setSectionSort = useStore((s) => s.setSectionSort)
  // Editor type filter (UI-only, never touches views/exports).
  const items = asFieldRows(useStore((s) => sectionItemsOf(s.data, section)))
  const locale = useStore((s) => s.primaryLocale)
  const roles = useStore((s) => s.data.roles)
  const filterKey = useStore((s) => s.sectionTypeFilter[section] ?? '')
  const setSectionTypeFilter = useStore((s) => s.setSectionTypeFilter)
  const [bulkOpen, setBulkOpen] = useState(false)

  // Sort/Filter visibility keys off the count of ALL items in the section —
  // NEVER the sorted/filtered view. Keying off the filtered count is the bug
  // that lets a filter narrowing the list to one item hide the Filter control
  // itself: the selection persists in the store (`sectionTypeFilter`) with no
  // way to reach "All types" and clear it, so the user is stranded.
  const total = items.length
  const modes = availableSortModes(section)
  const showSort = total >= 2 && modes.length >= 2
  const bulk = isBulkSection(section) ? section : null

  // Facet groups for the type filter (only those with actual values), built off
  // the UNFILTERED items so options don't vanish once a filter is applied. The
  // control also stays visible whenever a filter is active (`|| !!filterKey`),
  // so "All types" is always reachable — a filter can never trap the user.
  const facetSets = (total >= 2 ? typeGroups(section, items, locale, { roles }) : [])
    .filter((s) => s.groups.length > 0)
  const showFilter = facetSets.length > 0 || !!filterKey

  if (!showSort && !showFilter && !bulk && !summaryFields(section)) return null

  return (
    <div className="sortbar">
      {showSort && (
        <>
          <ArrowDownUp size={13} className="sortbar-icon" />
          <label className="sortbar-label" htmlFor={`sort-${section}`}>Sort</label>
          <select
            id={`sort-${section}`}
            className="sortbar-select"
            value={mode}
            onChange={(e) => setSectionSort(section, e.target.value as SortMode)}
          >
            {modes.map((m) => (
              <option key={m} value={m}>{SORT_LABELS[m]}</option>
            ))}
          </select>
          {mode !== 'custom' && (
            <span className="sortbar-hint">Reordering switches back to Custom</span>
          )}
        </>
      )}
      {showFilter && (
        <>
          <Filter size={13} className="sortbar-icon" />
          <label className="sortbar-label" htmlFor={`filter-${section}`}>Filter</label>
          <select
            id={`filter-${section}`}
            className={`sortbar-select${filterKey ? ' sortbar-select-active' : ''}`}
            value={filterKey}
            onChange={(e) => setSectionTypeFilter(section, e.target.value)}
            title="Show only items of one type (editor view only — never affects exports)"
          >
            <option value="">All types</option>
            {facetSets.map((set) => (
              <optgroup key={set.name} label={set.name}>
                {set.groups.map((g) => (
                  <option key={g.value || '_untyped'} value={typeFilterKey(set.name, g.value)}>
                    {g.label} ({g.ids.length})
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </>
      )}
      {/* Right-hand group. Bulk add is anchored last so the summarize button —
          which comes and goes with the empty count — never shifts it. */}
      <div className="sortbar-actions">
        <SectionAdviceButton section={section} />
        <SummarizeAllButton section={section} />
        {bulk && (
          <button
            className="sortbar-bulk"
            onClick={() => setBulkOpen(true)}
            title={`Add many ${BULK_SECTION_LABELS[bulk].toLowerCase()} at once, with help from your own AI`}
          >
            <ListPlus size={13} /> Bulk add
          </button>
        )}
      </div>
      {bulkOpen && bulk && <BulkImportModal section={bulk} onClose={() => setBulkOpen(false)} />}
      <style>{`
        .sortbar {
          display: flex; align-items: center; gap: 8px; margin-bottom: 12px;
          padding: 7px 11px; background: var(--paper-raised);
          border: 1px solid var(--line); border-radius: var(--r-md);
          flex-wrap: wrap; /* a summarize error must not blow the bar out */
        }
        .sortbar-actions { margin-left: auto; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .sortbar-icon { color: var(--ink-faint); flex-shrink: 0; }
        .sortbar-label {
          font-size: 11px; font-weight: 600; letter-spacing: .06em;
          text-transform: uppercase; color: var(--ink-faint);
        }
        .sortbar-select {
          padding: 5px 9px; border: 1px solid var(--line); border-radius: var(--r-sm);
          background: var(--paper); font-size: 13px; font-weight: 500; cursor: pointer;
        }
        .sortbar-select:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-wash); }
        .sortbar-select-active { border-color: var(--accent); background: var(--accent-wash); color: var(--accent); }
        .sortbar-hint { font-size: 11.5px; color: var(--ink-faint); font-style: italic; }
        .sortbar-bulk {
          display: inline-flex; align-items: center; gap: 5px;
          padding: 5px 10px; border-radius: var(--r-sm);
          border: 1px solid var(--line-strong); background: var(--paper);
          font-size: 12px; font-weight: 600; color: var(--ink-soft);
          transition: color .13s, background .13s, border-color .13s;
        }
        .sortbar-bulk:hover { border-color: var(--accent); color: var(--accent); background: var(--accent-wash); }
      `}</style>
    </div>
  )
}
