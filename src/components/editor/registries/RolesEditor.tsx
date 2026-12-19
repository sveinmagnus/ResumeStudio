import { useState, useMemo } from 'react'
import { useStore, newId } from '../../../store/useStore'
import { useShallow } from 'zustand/react/shallow'
import { useSortedItems } from '../../../store/useSortedItems'
import { DualField } from '../../ui/DualField'
import { EditorCard, AddButton, FieldRow } from '../../ui/EditorCard'
import { SortableList } from '../../ui/SortableList'
import { SortBar } from '../../ui/SortBar'
import { confirmDialog } from '../../ui/ConfirmDialog'
import { RegistryCategoryView, RegistryLightbox, categoriesOf } from '../RegistryCategoryView'
import { useRegistryFilter, type RegistryFilter } from '../useRegistryFilter'
import { UsagePanel, projectGroup, employmentGroup, positionGroup } from '../UsagePanel'
import { resolve } from '../../../lib/core/locales'
import { mergeRoles, countRoleReferences, registryDeleteNote } from '../../../lib/core/merge'
import { usageOfRole } from '../../../lib/core/usage'
import { roleExperience } from '../../../lib/core/experience'
import { registryQueryMatches } from '../../../lib/editor/registryQuery'
import type { Role } from '../../../../shared/types'
import { List, LayoutGrid } from 'lucide-react'
import { CategoryField, ExperienceField, FilterBar, MergeRow, MissingTranslationList, RegistrySearch, RegistryStyles, REGISTRY_STAR_HINT, confirmMerge } from './registryFields'

/**
 * The role's edit fields — shared by the list-view card and the category-view
 * lightbox so both surfaces show the same editor.
 */
function RoleEditBody({ role, allRoles, categories, onMerge }: {
  role: Role
  allRoles: Role[]
  categories: string[]
  onMerge: (sourceId: string, targetId: string) => void
}) {
  const { data, primaryLocale, updateItem } = useStore(useShallow((s) => ({ data: s.data, primaryLocale: s.primaryLocale, updateItem: s.updateItem })))
  const u = usageOfRole(data, role.id)
  return (
    <>
      <DualField label="Role name" value={role.name} onChange={(v) => updateItem('roles', role.id, { name: v })} />
      <ExperienceField
        summary={roleExperience(data, role)}
        onChangeOffsetYears={(y) => updateItem('roles', role.id, { years_of_experience_offset: y })}
      />
      <FieldRow>
        <div className="pf-wrap">
          <span className="pf-label">Category</span>
          <CategoryField
            value={role.category ?? null}
            categories={categories}
            ariaLabel="Category"
            onChange={(v) => updateItem('roles', role.id, { category: v })}
          />
        </div>
      </FieldRow>
      <UsagePanel
        groups={[
          projectGroup(u.projects, primaryLocale),
          employmentGroup(u.work_experiences, primaryLocale),
          positionGroup(u.positions, primaryLocale),
        ]}
        emptyNote="no projects, employments or other roles reference this role yet." />
      <MergeRow
        kind="role"
        sourceId={role.id}
        allItems={allRoles.filter((x) => x.id !== role.id).map((x) => ({ id: x.id, label: resolve(x.name, primaryLocale) }))}
        onMerge={onMerge}
      />
    </>
  )
}

export function RolesEditor() {
  const { data, primaryLocale, addItem, updateItem, removeItem, replaceData } = useStore(useShallow((s) => ({ data: s.data, primaryLocale: s.primaryLocale, addItem: s.addItem, updateItem: s.updateItem, removeItem: s.removeItem, replaceData: s.replaceData })))
  const [filter, setFilter] = useState<RegistryFilter>('all')
  const [query, setQuery] = useState('')
  const [view, setView] = useState<'list' | 'category'>('list')
  // Category view opens the full editor in a lightbox for the clicked role.
  const [editingId, setEditingId] = useState<string | null>(null)

  const sortedItems = useSortedItems('roles')
  const categories = useMemo(() => categoriesOf(sortedItems), [sortedItems])

  const { counts, displayItems, batchRows, matched } = useRegistryFilter(
    'roles', sortedItems, countRoleReferences, filter, undefined, { query, also: (r) => [r.category] },
  )
  const categoryItems = useMemo(
    () => sortedItems.filter((r) => registryQueryMatches(r.name, query, [r.category])),
    [sortedItems, query],
  )

  const makeRole = (): Role => ({
    id: newId(), resume_id: data.resume!.id, name: {}, years_of_experience: 0,
    years_of_experience_offset: 0, starred: false, sort_order: sortedItems.length, disabled: false, category: null,
  })
  const add = () => addItem('roles', makeRole())
  // From By-category: create the role and open its editor lightbox.
  const addInCategory = () => {
    const r = makeRole()
    addItem('roles', r, { open: false })
    setEditingId(r.id)
  }
  // Deleting a category clears it off every role that had it (roles don't
  // persist empty categories the way skills do).
  const deleteCategory = (category: string) => {
    const target = category.trim().toLowerCase()
    replaceData({
      ...data,
      roles: data.roles.map((r) => ((r.category ?? '').trim().toLowerCase() === target ? { ...r, category: null } : r)),
    })
  }
  // Rename a role category: rewrite the free-text `category` on every role that
  // carries the old value (case-insensitive) to the new one. Roles have no
  // category ENTITY (unlike skills), so this is a plain string rewrite.
  const renameCategory = (category: string, newName: string) => {
    const target = category.trim().toLowerCase()
    const next = newName.trim()
    if (!next || next.toLowerCase() === target) return
    replaceData({
      ...data,
      roles: data.roles.map((r) => ((r.category ?? '').trim().toLowerCase() === target ? { ...r, category: next } : r)),
    })
  }

  const onMerge = (sourceId: string, targetId: string) => void (async () => {
    if (!await confirmMerge('role', sourceId, targetId, data.roles, primaryLocale, countRoleReferences(data, sourceId))) return
    replaceData(mergeRoles(data, sourceId, targetId))
  })()

  const editingRole = editingId ? data.roles.find((r) => r.id === editingId) ?? null : null
  const deleteEditingRole = () => void (async () => {
    if (!editingRole) return
    if (!await confirmDialog({
      title: 'Delete role?',
      message: `Delete "${resolve(editingRole.name, primaryLocale) || '(unnamed role)'}" from the registry? ${registryDeleteNote(data, 'roles', editingRole.id)}`,
      confirmLabel: 'Delete', danger: true, undoHint: true,
    })) return
    removeItem('roles', editingRole.id)
    setEditingId(null)
  })()

  return (
    <div className="section-pane">
      <p className="registry-note">Reusable role titles like "Solution Architect", defined once here and linked from projects, employments and other roles. Years of experience are computed from the assignments that link each role.</p>
      <div className="reg-view-toggle" role="group" aria-label="Role view">
        <button type="button" className={`rvt-btn ${view === 'list' ? 'active' : ''}`} onClick={() => setView('list')} aria-pressed={view === 'list'}>
          <List size={14} /> List
        </button>
        <button type="button" className={`rvt-btn ${view === 'category' ? 'active' : ''}`} onClick={() => setView('category')} aria-pressed={view === 'category'}>
          <LayoutGrid size={14} /> By category
        </button>
      </div>

      {/* The filter bar belongs to the list view in either of its two states,
          so it sits above the branch rather than being repeated inside both. */}
      <RegistrySearch query={query} onChange={setQuery} noun="roles"
        matched={view === 'list' ? matched : categoryItems.length} total={sortedItems.length} />
      {view === 'list' && <FilterBar filter={filter} onChange={setFilter} counts={counts} />}

      {view === 'list' && filter === 'missing-translation' ? (
        <MissingTranslationList label="Role name" missing={batchRows} all={sortedItems}
          onSet={(id, name) => updateItem('roles', id, { name })}
          renderEditor={(id) => {
            const r = sortedItems.find((x) => x.id === id)
            return r ? <RoleEditBody role={r} allRoles={sortedItems} categories={categories} onMerge={onMerge} /> : null
          }} />
      ) : view === 'list' ? (
        <>
          <SortBar section="roles" />
          {/* SortableList only wraps the rendered slice; reordering with a filter
              active still bakes into sort_order against the visible items, which
              is the intuitive behaviour. */}
          <SortableList section="roles" ids={displayItems.map((x) => x.id)} addLabel="Add role" onAdd={add}>
          {displayItems.length === 0 && (
            <div className="registry-empty">
              {query.trim()
                ? `No roles match “${query.trim()}”${filter === 'all' ? '' : ' with the current filter'}.`
                : filter === 'unused'
                ? 'No unused roles — every role is referenced somewhere.'
                : 'No roles yet — add your first above.'}
            </div>
          )}
          {displayItems.map((r) => {
            const u = usageOfRole(data, r.id)
            // Every kind that links a role, as the usage panel and a delete count them.
            const counts = ([
              [u.projects.length, 'project'], [u.work_experiences.length, 'employment'], [u.positions.length, 'other role'],
            ] as const).map(([n, noun]) => `${n} ${noun}${n === 1 ? '' : 's'}`)
            return (
              <EditorCard key={r.id} section="roles" id={r.id}
                title={resolve(r.name, primaryLocale)}
                subtitle={r.category ?? undefined}
                meta={counts.join(' | ')}
                starred={r.starred} starHint={REGISTRY_STAR_HINT}
                disabled={r.disabled} hideHint="A hidden role is retired: no role picker offers it. Links already made keep their names.">
                <RoleEditBody role={r} allRoles={sortedItems} categories={categories} onMerge={onMerge} />
              </EditorCard>
            )
          })}
          </SortableList>
        </>
      ) : (
        <>
          <p className="registry-note rcv-hint">Drag a role onto a category — it follows the cursor and a quick-drop panel appears on the right. The trash button in a header deletes that category (its roles become Uncategorized); the × on a chip removes one role's category. Click a role to edit it.</p>
          <RegistryCategoryView
            items={categoryItems.map((r) => ({ ...r, removable: !!(r.category && r.category.trim()) }))}
            unnamed="(unnamed role)"
            noun={{ one: 'role', many: 'roles' }}
            onOpen={setEditingId}
            onRecategorize={(id, cat) => updateItem('roles', id, { category: cat })}
            onRemove={(id) => updateItem('roles', id, { category: null })}
            onDeleteCategory={deleteCategory}
            onRenameCategoryText={renameCategory}
          />
          <AddButton label="Add role" onClick={addInCategory} />
        </>
      )}

      {editingRole && (
        <RegistryLightbox
          title={resolve(editingRole.name, primaryLocale) || '(unnamed role)'}
          ariaLabel="Edit role"
          onClose={() => setEditingId(null)}
          onDelete={deleteEditingRole}
        >
          <RoleEditBody role={editingRole} allRoles={sortedItems} categories={categories} onMerge={onMerge} />
        </RegistryLightbox>
      )}
      <RegistryStyles />
    </div>
  )
}
