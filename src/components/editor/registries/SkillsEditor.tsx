import { lazy, Suspense, useState, useMemo, useEffect } from 'react'
import { useStore, newId } from '../../../store/useStore'
import { useShallow } from 'zustand/react/shallow'
import { loadSkillRelations, relatedSkillSuggestions, loadSkillDomains, loadSkillDomainModel, type SkillRelations, type SkillDomains, type SkillDomainModel } from '../../../lib/skills/skillTaxonomy'
import { autoCategorizeSkills, effectiveSkillCategory, UNCATEGORIZED_LABEL, skillCategoryList, categoryNameIndex, assignSkillCategory, deleteSkillCategory, renameSkillCategory, moveSkillCategory } from '../../../lib/skills/skillCategorize'
import { INFERRED_TIERS } from '../../../lib/skills/skillMatch'
import { DualField } from '../../ui/DualField'
import { EditorCard, AddButton, AddButtons, FieldRow } from '../../ui/EditorCard'
import { confirmDialog } from '../../ui/ConfirmDialog'
import { RegistryCategoryView, RegistryLightbox } from '../RegistryCategoryView'
import { RegistryHygienePanel } from '../../ui/RegistryHygienePanel'
import { useRegistryFilter, type RegistryFilter } from '../useRegistryFilter'
import { UsagePanel, projectGroup, courseGroup, certificationGroup } from '../UsagePanel'
import { resolve } from '../../../lib/core/locales'
import { mergeSkills, countSkillReferences, registryDeleteNote } from '../../../lib/core/merge'
import { usageOfSkill, skillUsageCount } from '../../../lib/core/usage'
import { skillExperience } from '../../../lib/core/experience'
import { registryQueryMatches } from '../../../lib/editor/registryQuery'
import type { Skill, LocalizedString } from '../../../../shared/types'
import { newSkill } from '../../../../shared/itemTemplates'
import { X, Plus, Sparkles, List, LayoutGrid, Wand2 } from 'lucide-react'
import { CategoryField, ExperienceField, FilterBar, MergeRow, MissingTranslationList, RegistrySearch, RegistryStyles, confirmMerge } from './registryFields'

// Its scan of every text is only needed on this page, which loads with the app shell.
const UnlinkedSkillsPanel = lazy(() => import('../../ui/UnlinkedSkillsPanel').then((m) => ({ default: m.UnlinkedSkillsPanel })))

/** Filter-dropdown sentinel for "no category" — never collides with a real category uuid. */
const UNCATEGORIZED_FILTER = '__uncategorized__'

/**
 * Suggested related skills: from the Quadim relatesTo graph,
 * surface library skills related to what the user already has but hasn't added
 * yet. Lazy-loads the relations chunk; renders nothing until there are
 * suggestions. Per-session dismissal keeps the row from nagging.
 */
function RelatedSkillsPanel({ onAdd }: { onAdd: (name: string) => void }) {
  const skills = useStore((s) => s.data.skills)
  const primaryLocale = useStore((s) => s.primaryLocale)
  const [relations, setRelations] = useState<SkillRelations | null>(null)
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set())

  useEffect(() => {
    let alive = true
    void loadSkillRelations().then((r) => { if (alive) setRelations(r) }).catch(() => { /* feature just hides */ })
    return () => { alive = false }
  }, [])

  const have = useMemo(
    () => skills.map((s) => resolve(s.name, primaryLocale)).filter(Boolean),
    [skills, primaryLocale],
  )
  const suggestions = useMemo(() => {
    if (!relations) return []
    return relatedSkillSuggestions(have, relations).filter((s) => !dismissed.has(s.name.toLowerCase()))
  }, [relations, have, dismissed])

  if (suggestions.length === 0) return null
  const dismiss = (name: string) =>
    setDismissed((d) => new Set(d).add(name.toLowerCase()))

  return (
    <div className="rsp" role="group" aria-label="Suggested related skills">
      <span className="rsp-label"><Sparkles size={13} /> Related skills you might add</span>
      <div className="rsp-chips">
        {suggestions.map((s) => (
          <span key={s.name} className="rsp-chip">
            <button type="button" className="rsp-add" onClick={() => onAdd(s.name)}
              title={`Add "${s.name}" to your skill registry`}>
              <Plus size={11} /> {s.name}
            </button>
            <button type="button" className="rsp-x" onClick={() => dismiss(s.name)}
              aria-label={`Dismiss ${s.name}`} title="Not relevant">
              <X size={10} />
            </button>
          </span>
        ))}
      </div>
    </div>
  )
}

/**
 * Auto-categorize the skill registry from the Quadim library (fully offline).
 * Lazy-loads the domain map, the relations graph and the semantic token model,
 * previews how many uncategorized skills the layered matcher (exact → token →
 * fuzzy → semantic → graph) would place, and applies via replaceData so the
 * change is undoable + auto-saved. Only fills blanks — a category set by hand is
 * never overwritten. Renders null when nothing applies.
 */
function AutoCategorizePanel() {
  const data = useStore((s) => s.data)
  const replaceData = useStore((s) => s.replaceData)
  const [domains, setDomains] = useState<SkillDomains | null>(null)
  const [relations, setRelations] = useState<SkillRelations | null>(null)
  const [model, setModel] = useState<SkillDomainModel | null>(null)
  const [justRan, setJustRan] = useState<number | null>(null)

  useEffect(() => {
    let alive = true
    void loadSkillDomains().then((d) => { if (alive) setDomains(d) }).catch(() => { /* feature just hides */ })
    void loadSkillRelations().then((r) => { if (alive) setRelations(r) }).catch(() => { /* graph tier skips */ })
    void loadSkillDomainModel().then((m) => { if (alive) setModel(m) }).catch(() => { /* semantic tier skips */ })
    return () => { alive = false }
  }, [])

  // Preview only — nothing is applied until the user clicks. Wait for the model
  // too so the first preview already reflects the semantic tier.
  const preview = useMemo(() => {
    if (!domains || !model) return null
    return autoCategorizeSkills(data, domains, { relations: relations ?? undefined, model })
  }, [data, domains, relations, model])

  const pending = preview?.changed ?? 0
  if (pending === 0 && justRan === null) return null

  const apply = () => {
    if (!preview || preview.changed === 0) return
    replaceData(preview.store)
    setJustRan(preview.changed)
  }

  // fuzzy/semantic/graph matches are best-effort — surface them as "review".
  const inferred = preview?.assignments.filter((a) => INFERRED_TIERS.has(a.tier)).length ?? 0

  return (
    <div className="acp" role="group" aria-label="Auto-categorize skills">
      {pending > 0 ? (
        <>
          <span className="acp-text">
            <Wand2 size={13} /> {pending} skill{pending === 1 ? '' : 's'} can be categorized
            from the skill library{inferred > 0 ? ` (${inferred} inferred — worth a review)` : ''}.
          </span>
          <button type="button" className="acp-btn" onClick={apply}>
            Auto-categorize {pending}
          </button>
        </>
      ) : (
        <span className="acp-text acp-done" role="status">
          <Wand2 size={13} /> Categorized {justRan} skill{justRan === 1 ? '' : 's'} — undo with Ctrl+Z.
        </span>
      )}
    </div>
  )
}

/**
 * A skill's edit fields — shared by the list-view card and the category-view
 * lightbox so both surfaces show the same editor.
 */
function SkillEditBody({ skill, allSkills, categories, catNamesById, onMerge }: {
  skill: Skill
  allSkills: Skill[]
  /** Resolved category NAMES for the CategoryField's suggestion list. */
  categories: string[]
  /** category id → resolved name, for showing this skill's current value. */
  catNamesById: Map<string, string>
  onMerge: (sourceId: string, targetId: string) => void
}) {
  const { data, primaryLocale, updateItem, replaceData } = useStore(useShallow((s) => ({ data: s.data, primaryLocale: s.primaryLocale, updateItem: s.updateItem, replaceData: s.replaceData })))
  const u = usageOfSkill(data, skill.id)
  const currentCategoryName = skill.category_id ? catNamesById.get(skill.category_id) ?? null : null
  return (
    <>
      <DualField label="Skill name" value={skill.name} onChange={(v) => updateItem('skills', skill.id, { name: v })} />
      <FieldRow>
        <div className="pf-wrap">
          <span className="pf-label">Category</span>
          <CategoryField
            value={currentCategoryName}
            categories={categories}
            ariaLabel="Category"
            // assignSkillCategory resolves the typed text to an existing category
            // (case-insensitively) or creates a new one, so it persists if emptied.
            onChange={(v) => replaceData(assignSkillCategory(data, skill.id, v, primaryLocale))}
          />
        </div>
        <label className="pf-wrap">
          <span className="pf-label">Proficiency (0–5)</span>
          <input className="pf-input" type="number" min={0} max={5} value={skill.proficiency}
            onChange={(e) => updateItem('skills', skill.id, { proficiency: parseInt(e.target.value) || 0 })} />
        </label>
      </FieldRow>
      <ExperienceField
        summary={skillExperience(data, skill)}
        onChangeOffsetYears={(y) => updateItem('skills', skill.id, { experience_offset_years: y })}
      />
      <UsagePanel
        groups={[
          projectGroup(u.projects, primaryLocale),
          courseGroup(u.courses, primaryLocale),
          certificationGroup(u.certifications, primaryLocale),
        ]}
        emptyNote="no project, course or certification references this skill yet." />
      <MergeRow
        kind="skill"
        sourceId={skill.id}
        allItems={allSkills.filter((x) => x.id !== skill.id).map((x) => ({ id: x.id, label: resolve(x.name, primaryLocale) }))}
        onMerge={onMerge}
      />
    </>
  )
}

export function SkillsEditor() {
  const { data, primaryLocale, addItem, updateItem, removeItem, replaceData } = useStore(useShallow((s) => ({ data: s.data, primaryLocale: s.primaryLocale, addItem: s.addItem, updateItem: s.updateItem, removeItem: s.removeItem, replaceData: s.replaceData })))
  const [filter, setFilter] = useState<RegistryFilter>('all')
  const [categoryFilter, setCategoryFilter] = useState<string>('all')
  const [query, setQuery] = useState('')
  const [view, setView] = useState<'list' | 'category'>('list')
  const [editingId, setEditingId] = useState<string | null>(null)

  const allItems = useMemo(
    () => [...data.skills].sort(
      (a, b) => resolve(a.name, primaryLocale).localeCompare(resolve(b.name, primaryLocale)),
    ),
    [data.skills, primaryLocale],
  )

  // All known categories (persisted + in-use) — empty ones included so a
  // category survives until it's explicitly deleted.
  const knownCats = useMemo(
    () => skillCategoryList({ skill_categories: data.skill_categories }),
    [data.skill_categories],
  )
  const catNamesById = useMemo(() => categoryNameIndex(knownCats, primaryLocale), [knownCats, primaryLocale])

  // Per-category skill counts (empty categories show as 0), plus Uncategorized
  // last when any skill lacks a category — drives the filter dropdown.
  const categoryCounts = useMemo(() => {
    const m = new Map<string, number>()
    for (const c of knownCats) m.set(c.id, 0)
    let uncat = 0
    for (const s of allItems) {
      if (s.category_id) m.set(s.category_id, (m.get(s.category_id) ?? 0) + 1)
      else uncat++
    }
    const entries = [...m.entries()]
      .map(([id, n]): [string, string, number] => [id, catNamesById.get(id) ?? UNCATEGORIZED_LABEL, n])
      .sort((a, b) => a[1].localeCompare(b[1]))
    if (uncat > 0) entries.push([UNCATEGORIZED_FILTER, UNCATEGORIZED_LABEL, uncat])
    return entries
  }, [knownCats, allItems, catNamesById])

  // Skills layers its category dropdown on top of the shared all/unused/
  // missing-translation filter; the counts and batch rows stay whole-registry.
  const categoryOf = (sk: Skill) => (sk.category_id ? catNamesById.get(sk.category_id) : null)
  const { counts, displayItems, batchRows, matched } = useRegistryFilter(
    'skills', allItems, countSkillReferences, filter,
    (sk) => categoryFilter === 'all'
      || (categoryFilter === UNCATEGORIZED_FILTER ? !sk.category_id : sk.category_id === categoryFilter),
    { query, also: (sk) => [categoryOf(sk)] },
  )
  // The By-category board filters the same way; a category with no hit is
  // hidden while searching, or the board is a wall of empty headers.
  const boardItems = useMemo(
    () => allItems.filter((sk) => registryQueryMatches(sk.name, query, [sk.category_id ? catNamesById.get(sk.category_id) : null])),
    [allItems, query, catNamesById],
  )
  const boardCats = useMemo(() => {
    if (!query.trim()) return knownCats
    const hit = new Set(boardItems.map((sk) => sk.category_id))
    return knownCats.filter((c) => hit.has(c.id))
  }, [knownCats, boardItems, query])

  // A real (non-Uncategorized) category is selected → offer to DELETE it.
  const canDeleteFilteredCat = categoryFilter !== 'all' && categoryFilter !== UNCATEGORIZED_FILTER
  // Asks first when the category holds skills, as the board's trash does.
  const deleteFilteredCategory = () => {
    const n = data.skills.filter((sk) => sk.category_id === categoryFilter).length
    const go = () => {
      replaceData(deleteSkillCategory(data, categoryFilter))
      setCategoryFilter('all')
    }
    if (!n) { go(); return }
    void confirmDialog({
      title: `Delete category “${catNamesById.get(categoryFilter) ?? ''}”?`,
      message: `Its ${n} skill${n === 1 ? '' : 's'} become${n === 1 ? 's' : ''} Uncategorized; ${n === 1 ? 'it is' : 'they are'} not deleted.`,
      confirmLabel: 'Delete category', danger: true, undoHint: true,
    }).then((ok) => { if (ok) go() })
  }
  const deleteCategory = (categoryId: string) => replaceData(deleteSkillCategory(data, categoryId))
  const setSkillCategory = (id: string, categoryId: string | null) =>
    replaceData(assignSkillCategory(data, id, categoryId, primaryLocale))
  const renameCategory = (categoryId: string, name: LocalizedString) =>
    replaceData(renameSkillCategory(data, categoryId, name))
  const moveCategory = (categoryId: string, dir: 'up' | 'down') =>
    replaceData(moveSkillCategory(data, categoryId, dir))

  const onMerge = (sourceId: string, targetId: string) => void (async () => {
    if (!await confirmMerge('skill', sourceId, targetId, data.skills, primaryLocale, countSkillReferences(data, sourceId))) return
    // replaceData (not loadStore) so the merge enters the undo stack and is
    // picked up by the auto-save effect.
    replaceData(mergeSkills(data, sourceId, targetId))
  })()

  const makeSkill = (name: Skill['name']): Skill => newSkill(newId(), name, new Date().toISOString())
  // Datalist for the editor: every known category's resolved name (empty
  // categories included).
  const categories = useMemo(
    () => knownCats.map((c) => catNamesById.get(c.id) ?? '').filter(Boolean),
    [knownCats, catNamesById],
  )
  const editingSkill = editingId ? data.skills.find((s) => s.id === editingId) ?? null : null
  const add = () => addItem('skills', makeSkill({}))
  // From the By-category view: create a skill and open its editor lightbox
  // (rather than dropping an empty chip into Uncategorized).
  const addInCategory = () => {
    const sk = makeSkill({})
    addItem('skills', sk, { open: false })
    setEditingId(sk.id)
  }
  const deleteEditingSkill = () => void (async () => {
    if (!editingSkill) return
    if (!await confirmDialog({
      title: 'Delete skill?',
      message: `Delete "${resolve(editingSkill.name, primaryLocale) || '(unnamed skill)'}" from the registry? ${registryDeleteNote(data, 'skills', editingSkill.id)}`,
      confirmLabel: 'Delete', danger: true, undoHint: true,
    })) return
    removeItem('skills', editingSkill.id)
    setEditingId(null)
  })()
  // Add a library-suggested skill under the primary locale (matches the
  // autocomplete add path); the user translates via the normal workflow.
  const addNamed = (name: string) => addItem('skills', makeSkill({ [primaryLocale]: name }))

  return (
    <div className="section-pane">
      <p className="registry-note">
        Each skill is defined once here, then reused across projects, courses
        and certifications. Years of experience are computed from the projects
        that use it.
      </p>
      <div className="reg-view-toggle" role="group" aria-label="Skill view">
        <button type="button" className={`rvt-btn ${view === 'list' ? 'active' : ''}`} onClick={() => setView('list')} aria-pressed={view === 'list'}>
          <List size={14} /> List
        </button>
        <button type="button" className={`rvt-btn ${view === 'category' ? 'active' : ''}`} onClick={() => setView('category')} aria-pressed={view === 'category'}>
          <LayoutGrid size={14} /> By category
        </button>
      </div>

      <RegistrySearch query={query} onChange={setQuery} noun="skills"
        matched={view === 'list' ? matched : boardItems.length} total={allItems.length} />
      {view === 'list' ? (
        <>
          <FilterBar filter={filter} onChange={setFilter} counts={counts}
            extra={filter !== 'missing-translation' && categoryCounts.length > 0 ? (
              <>
                <label htmlFor="skill-cat-filter-select" className="scf-label">Category</label>
                <select id="skill-cat-filter-select" className="scf-select"
                  value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
                  <option value="all">All categories ({allItems.length})</option>
                  {categoryCounts.map(([id, label, n]) => <option key={id} value={id}>{label} ({n})</option>)}
                </select>
                {canDeleteFilteredCat && (
                  <button type="button" className="scf-clear" onClick={deleteFilteredCategory}
                    title="Delete this category; its skills become Uncategorized">
                    Delete category and all skill assignments
                  </button>
                )}
              </>
            ) : undefined} />
          {filter === 'missing-translation' ? (
            <MissingTranslationList label="Skill name" missing={batchRows} all={allItems}
              onSet={(id, name) => updateItem('skills', id, { name })}
              renderEditor={(id) => {
                const s = allItems.find((x) => x.id === id)
                return s ? <SkillEditBody skill={s} allSkills={allItems} categories={categories} catNamesById={catNamesById} onMerge={onMerge} /> : null
              }} />
          ) : (
          <>
          {filter === 'all' && categoryFilter === 'all' && !query.trim() && <RelatedSkillsPanel onAdd={addNamed} />}
          <AddButtons label="Add skill" onClick={add} hasItems={displayItems.length > 0}>
          {displayItems.length === 0 && (
            <div className="registry-empty">
              {query.trim()
                ? `No skills match “${query.trim()}”${filter === 'all' && categoryFilter === 'all' ? '' : ' with the current filters'}.`
                : categoryFilter !== 'all'
                ? 'No skills in this category (with the current filter).'
                : filter === 'unused'
                  ? 'No unused skills — every skill is referenced somewhere.'
                  : 'No skills yet — add your first above.'}
            </div>
          )}
          {displayItems.map((s) => {
            const n = skillUsageCount(usageOfSkill(data, s.id))
            return (
              <EditorCard key={s.id} section="skills" id={s.id}
                title={resolve(s.name, primaryLocale)}
                subtitle={effectiveSkillCategory(s, catNamesById)}
                meta={`used in ${n} item${n === 1 ? '' : 's'}${s.is_highlighted ? ' | showcased' : ''}`}
                starred={s.is_highlighted} starField="is_highlighted"
                starHint="A starred skill is highlighted: the Skills Showcase and compact skill summaries print it."
                disabled={s.disabled}
                hideHint="A hidden skill is retired: no skill picker offers it, and the skill matrix and showcase leave it out."
                sortable={false}>
                <SkillEditBody skill={s} allSkills={allItems} categories={categories} catNamesById={catNamesById} onMerge={onMerge} />
              </EditorCard>
            )
          })}
          </AddButtons>
          </>
          )}
        </>
      ) : (
        <>
          <p className="registry-note rcv-hint">Drag a skill onto a category — it follows the cursor and a quick-drop panel appears on the right. The trash button in a header deletes that category (its skills become Uncategorized); the × on a chip just removes that one skill's category. Click a skill to edit it. Categories stay until you delete them, even when empty.</p>
          <AutoCategorizePanel />
          <RegistryCategoryView
            items={boardItems.map((s) => ({
              id: s.id,
              name: s.name,
              category: s.category_id ?? null,
              removable: !!s.category_id,
            }))}
            categories={boardCats.map((c) => ({ key: c.id, label: catNamesById.get(c.id) ?? '', name: c.name }))}
            unnamed="(unnamed skill)"
            noun={{ one: 'skill', many: 'skills' }}
            onOpen={setEditingId}
            onRecategorize={setSkillCategory}
            onRemove={(id) => updateItem('skills', id, { category_id: null })}
            onDeleteCategory={deleteCategory}
            onRenameCategory={renameCategory}
            onMoveCategory={moveCategory}
          />
          <AddButton label="Add skill" onClick={addInCategory} />
        </>
      )}

      {/* Covers all three registries, so it sits on the busiest one rather
          than being repeated. Proposals only — see RegistryHygienePanel.
          After the list it acts on: above it, an open prompt box pushed the
          first skill to the bottom of the screen. */}
      <div style={{ marginTop: 20 }}><RegistryHygienePanel /></div>
      <div style={{ marginTop: 14 }}><Suspense fallback={null}><UnlinkedSkillsPanel /></Suspense></div>

      {editingSkill && (
        <RegistryLightbox
          title={resolve(editingSkill.name, primaryLocale) || '(unnamed skill)'}
          ariaLabel="Edit skill"
          onClose={() => setEditingId(null)}
          onDelete={deleteEditingSkill}
        >
          <SkillEditBody skill={editingSkill} allSkills={allItems} categories={categories} catNamesById={catNamesById} onMerge={onMerge} />
        </RegistryLightbox>
      )}
      <RegistryStyles />
    </div>
  )
}
