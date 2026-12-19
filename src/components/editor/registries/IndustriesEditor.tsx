import { useState } from 'react'
import { useStore, newId } from '../../../store/useStore'
import { useShallow } from 'zustand/react/shallow'
import { useSortedItems } from '../../../store/useSortedItems'
import { DualField } from '../../ui/DualField'
import { EditorCard } from '../../ui/EditorCard'
import { SortableList } from '../../ui/SortableList'
import { SortBar } from '../../ui/SortBar'
import { useRegistryFilter, type RegistryFilter } from '../useRegistryFilter'
import { UsagePanel, projectGroup } from '../UsagePanel'
import { resolve } from '../../../lib/core/locales'
import { mergeIndustries, countIndustryReferences } from '../../../lib/core/merge'
import { usageOfIndustry } from '../../../lib/core/usage'
import type { Industry } from '../../../../shared/types'
import { FilterBar, MergeRow, MissingTranslationList, RegistrySearch, RegistryStyles, REGISTRY_STAR_HINT, confirmMerge } from './registryFields'

export function IndustriesEditor() {
  const { data, primaryLocale, addItem, updateItem, replaceData } = useStore(useShallow((s) => ({ data: s.data, primaryLocale: s.primaryLocale, addItem: s.addItem, updateItem: s.updateItem, replaceData: s.replaceData })))
  const [filter, setFilter] = useState<RegistryFilter>('all')
  const [query, setQuery] = useState('')

  const sortedItems = useSortedItems('industries')

  const { counts, displayItems, batchRows, matched } = useRegistryFilter(
    'industries', sortedItems, countIndustryReferences, filter, undefined, { query },
  )

  const add = () => {
    const ind: Industry = {
      id: newId(), resume_id: data.resume!.id, name: {},
      sort_order: sortedItems.length, disabled: false,
    }
    addItem('industries', ind)
  }

  const onMerge = (sourceId: string, targetId: string) => void (async () => {
    if (!await confirmMerge('industry', sourceId, targetId, data.industries, primaryLocale, countIndustryReferences(data, sourceId))) return
    replaceData(mergeIndustries(data, sourceId, targetId))
  })()

  return (
    <div className="section-pane">
      <p className="registry-note">
        Reusable industry / sector labels referenced by projects. Define
        "Finance" once here, then merge duplicates ("finance", "Banking") into it.
      </p>
      <RegistrySearch query={query} onChange={setQuery} noun="industries" matched={matched} total={sortedItems.length} />
      <FilterBar filter={filter} onChange={setFilter} counts={counts} />
      {filter === 'missing-translation' ? (
        <MissingTranslationList label="Industry name" missing={batchRows} all={sortedItems}
          onSet={(id, name) => updateItem('industries', id, { name })}
          renderEditor={(id) => {
            const ind = sortedItems.find((x) => x.id === id)
            if (!ind) return null
            const u = usageOfIndustry(data, ind.id)
            return (
              <>
                <DualField label="Industry name" value={ind.name} onChange={(v) => updateItem('industries', ind.id, { name: v })} />
                <UsagePanel groups={[projectGroup(u.projects, primaryLocale)]}
                  emptyNote="no projects reference this industry yet." />
                <MergeRow
                  kind="industry"
                  sourceId={ind.id}
                  allItems={sortedItems.filter((x) => x.id !== ind.id).map((x) => ({ id: x.id, label: resolve(x.name, primaryLocale) }))}
                  onMerge={onMerge}
                />
              </>
            )
          }} />
      ) : (
      <>
      <SortBar section="industries" />
      <SortableList section="industries" ids={displayItems.map((x) => x.id)} addLabel="Add industry" onAdd={add}>
      {displayItems.length === 0 && (
        <div className="registry-empty">
          {query.trim()
            ? `No industries match “${query.trim()}”${filter === 'all' ? '' : ' with the current filter'}.`
            : filter === 'unused'
            ? 'No unused industries — every industry is referenced by a project.'
            : 'No industries yet — they appear as you set a project industry, or add one above.'}
        </div>
      )}
      {displayItems.map((ind) => {
        const u = usageOfIndustry(data, ind.id)
        const projectCount = u.projects.length
        return (
          <EditorCard key={ind.id} section="industries" id={ind.id}
            title={resolve(ind.name, primaryLocale)}
            meta={`${projectCount} project${projectCount === 1 ? '' : 's'}`}
            starred={ind.starred} starHint={REGISTRY_STAR_HINT}
            disabled={ind.disabled} hideHint="A hidden industry is retired: no industry picker offers it. Links already made keep their names.">
            <DualField label="Industry name" value={ind.name} onChange={(v) => updateItem('industries', ind.id, { name: v })} />
            <UsagePanel groups={[projectGroup(u.projects, primaryLocale)]}
              emptyNote="no projects reference this industry yet." />
            <MergeRow
              kind="industry"
              sourceId={ind.id}
              allItems={sortedItems.filter((x) => x.id !== ind.id).map((x) => ({ id: x.id, label: resolve(x.name, primaryLocale) }))}
              onMerge={onMerge}
            />
          </EditorCard>
        )
      })}
      </SortableList>
      </>
      )}
      <RegistryStyles />
    </div>
  )
}
