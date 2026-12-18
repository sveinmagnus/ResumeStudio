import { lazy, Suspense, useState } from 'react'
import { useStore, newId } from '../../../store/useStore'
import { useShallow } from 'zustand/react/shallow'
import { useSortedItems } from '../../../store/useSortedItems'
import { DualField } from '../../ui/DualField'
import { RichField } from '../../ui/RichField'
import { EditorCard } from '../../ui/EditorCard'
import { SortableList } from '../../ui/SortableList'
import { SortBar } from '../../ui/SortBar'
import { SectionIntro } from '../../ui/SectionIntro'
import { resolve } from '../../../lib/core/locales'
import type { KeyQualification, KeyCompetency } from '../../../../shared/types'
import { X, ChevronUp, ChevronDown, Plus, GripVertical } from 'lucide-react'
import { DndContext, PointerSensor, KeyboardSensor, useSensor, useSensors, closestCenter, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy, useSortable, arrayMove } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { WritingAssist } from '../../ui/WritingAssist'
import { CompetencyFields, bundlesContaining } from './sectionFields'

// Both loaded with the Profiles page rather than with the app shell.
const ProfileGeneratorPanel = lazy(() => import('../../ui/ProfileGeneratorPanel').then((m) => ({ default: m.ProfileGeneratorPanel })))
const ProfileVariants = lazy(() => import('./ProfileVariants').then((m) => ({ default: m.ProfileVariants })))

/**
 * One draggable competency row inside a profile bundle. Mirrors the EditorCard
 * grip pattern (useSortable) so the bundle can be reordered by drag; the up/down
 * buttons stay as the accessible, non-pointer fallback.
 */
function SortableCompetencyRow({
  competency: c, index, count, isOpen, primaryLocale, otherBundleLabels,
  onToggle, onMove, onRemove,
}: {
  competency: KeyCompetency
  index: number
  count: number
  isOpen: boolean
  primaryLocale: string
  otherBundleLabels: string[]
  onToggle: () => void
  onMove: (dir: -1 | 1) => void
  onRemove: () => void
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: c.id })
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.5 : 1,
  }
  return (
    <li ref={setNodeRef} style={style} className={`pcb-item ${isDragging ? 'is-dragging' : ''}`}>
      <div className="pcb-row">
        <button type="button" className="pcb-grip" {...attributes} {...listeners}
          title="Drag to reorder" aria-label="Drag competency to reorder">
          <GripVertical size={14} />
        </button>
        <button type="button" className="pcb-title" aria-expanded={isOpen} onClick={onToggle}>
          {isOpen ? <ChevronDown size={14} /> : <ChevronUp size={14} style={{ transform: 'rotate(90deg)' }} />}
          <span>{resolve(c.title, primaryLocale) || 'Untitled competency'}</span>
        </button>
        <div className="pcb-actions">
          <button type="button" className="pcb-icon" aria-label="Move up" disabled={index === 0} onClick={() => onMove(-1)}><ChevronUp size={15} /></button>
          <button type="button" className="pcb-icon" aria-label="Move down" disabled={index === count - 1} onClick={() => onMove(1)}><ChevronDown size={15} /></button>
          <button type="button" className="pcb-icon pcb-remove" aria-label="Remove from profile" onClick={onRemove}><X size={15} /></button>
        </div>
      </div>
      {isOpen && (
        <div className="pcb-fields">
          <CompetencyFields competency={c} />
          {otherBundleLabels.length > 0 && (
            <p className="pcb-shared" role="note">
              Also used by: {otherBundleLabels.join(', ')}. Edits apply everywhere.
            </p>
          )}
        </div>
      )}
    </li>
  )
}

/**
 * The "bundle" editor inside a profile card: the ordered set of competencies
 * this profile presents. A view showing this profile shows exactly these, in
 * this order. Create new competencies, pull in existing ones (reuse across
 * profiles), reorder (drag handle OR up/down buttons), or remove (removing only
 * unlinks — the competency stays in the library). Membership lives on the
 * profile (`competency_ids`).
 */
function ProfileBundleEditor({ kq }: { kq: KeyQualification }) {
  const { data, primaryLocale, addItem, updateItem } = useStore(useShallow((s) => ({ data: s.data, primaryLocale: s.primaryLocale, addItem: s.addItem, updateItem: s.updateItem })))
  const [expanded, setExpanded] = useState<string | null>(null)
  const [addingExisting, setAddingExisting] = useState(false)
  // Ids ticked in the "Add existing" multi-select panel (batch add).
  const [picked, setPicked] = useState<Set<string>>(new Set())

  const ids = kq.competency_ids ?? []
  const byId = new Map(data.key_competencies.map((c) => [c.id, c]))
  const members = ids.map((id) => byId.get(id)).filter((c): c is KeyCompetency => !!c)
  const available = data.key_competencies.filter((c) => !c.disabled && !ids.includes(c.id))

  // A dnd context local to this bundle — reorders `competency_ids`, independent
  // of the outer Profiles SortableList (nested dnd-kit contexts are fine; each
  // grip only activates its own). Same sensor config as SortableList.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const setIds = (next: string[]) => updateItem('key_qualifications', kq.id, { competency_ids: next })

  const addNew = () => {
    const c: KeyCompetency = {
      id: newId(), resume_id: data.resume!.id, title: {}, description: {},
      sort_order: data.key_competencies.length, starred: false, disabled: false,
    }
    // Create the competency without stealing focus from this profile card, then
    // append it to the bundle and open it inline for editing.
    addItem('key_competencies', c, { open: false })
    setIds([...ids, c.id])
    setExpanded(c.id)
  }

  const move = (id: string, dir: -1 | 1) => {
    const i = ids.indexOf(id)
    const j = i + dir
    if (i < 0 || j < 0 || j >= ids.length) return
    const next = [...ids]
    ;[next[i], next[j]] = [next[j], next[i]]
    setIds(next)
  }

  const onDragEnd = (e: DragEndEvent) => {
    const { active, over } = e
    if (!over || active.id === over.id) return
    const from = ids.indexOf(String(active.id))
    const to = ids.indexOf(String(over.id))
    if (from === -1 || to === -1) return
    setIds(arrayMove(ids, from, to))
  }

  return (
    <div className="pcb">
      <div className="pcb-head">
        <span className="pf-label" style={{ margin: 0 }}>Competencies in this profile</span>
        <span className="pcb-hint">Shown, in this order, by any view that presents this profile. Drag to reorder.</span>
      </div>

      {members.length === 0 && <p className="pcb-empty">No competencies yet — add one below.</p>}

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <ul className="pcb-list">
            {members.map((c, i) => (
              <SortableCompetencyRow
                key={c.id}
                competency={c}
                index={i}
                count={members.length}
                isOpen={expanded === c.id}
                primaryLocale={primaryLocale}
                otherBundleLabels={bundlesContaining(data.key_qualifications, c.id)
                  .filter((q) => q.id !== kq.id)
                  .map((q) => resolve(q.tag_line, primaryLocale) || '(unnamed profile)')}
                onToggle={() => setExpanded(expanded === c.id ? null : c.id)}
                onMove={(dir) => move(c.id, dir)}
                onRemove={() => setIds(ids.filter((x) => x !== c.id))}
              />
            ))}
          </ul>
        </SortableContext>
      </DndContext>

      <div className="pcb-add">
        <button type="button" className="pcb-addbtn" onClick={addNew}><Plus size={14} /> Add competency</button>
        {available.length > 0 && !addingExisting && (
          <button type="button" className="pcb-addbtn pcb-addbtn-alt"
            onClick={() => { setPicked(new Set()); setAddingExisting(true) }}>Add existing…</button>
        )}
      </div>

      {addingExisting && (
        <div className="pcb-existing" role="group" aria-label="Add existing competencies to this profile">
          <div className="pcb-existing-head">
            <span>Add existing competencies</span>
            <span className="pcb-existing-tools">
              <button type="button" onClick={() => setPicked(new Set(available.map((c) => c.id)))}>All</button>
              <button type="button" onClick={() => setPicked(new Set())}>None</button>
            </span>
          </div>
          <ul className="pcb-existing-list">
            {available.map((c) => {
              const inBundles = bundlesContaining(data.key_qualifications, c.id)
                .map((q) => resolve(q.tag_line, primaryLocale) || '(unnamed profile)')
              return (
                <li key={c.id}>
                  <label className="pcb-existing-row">
                    <input type="checkbox" checked={picked.has(c.id)}
                      onChange={() => setPicked((prev) => {
                        const next = new Set(prev)
                        if (next.has(c.id)) next.delete(c.id)
                        else next.add(c.id)
                        return next
                      })} />
                    <span className="pcb-existing-title">{resolve(c.title, primaryLocale) || 'Untitled competency'}</span>
                    {inBundles.length > 0 && <span className="pcb-existing-in">in {inBundles.join(', ')}</span>}
                  </label>
                </li>
              )
            })}
          </ul>
          <div className="pcb-existing-actions">
            <button type="button" className="pcb-addbtn" disabled={picked.size === 0}
              onClick={() => {
                // Preserve library order; append the ticked ones not already in the bundle.
                const add = available.filter((c) => picked.has(c.id)).map((c) => c.id)
                setIds([...ids, ...add])
                setAddingExisting(false)
                setPicked(new Set())
              }}>
              Add selected ({picked.size})
            </button>
            <button type="button" className="pcb-cancel" onClick={() => setAddingExisting(false)}>Cancel</button>
          </div>
        </div>
      )}

      <style>{`
        .pcb { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--line); }
        .pcb-head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
        .pcb-hint { font-size: 12px; color: var(--ink-faint); }
        .pcb-empty { margin: 8px 2px; font-size: 13px; color: var(--ink-soft); }
        .pcb-list { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
        .pcb-item { border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--paper-raised); }
        .pcb-item.is-dragging { box-shadow: var(--shadow-md); border-color: var(--secondary-line); }
        .pcb-row { display: flex; align-items: center; gap: 6px; padding: 6px 8px; }
        .pcb-grip { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 26px; border: none; background: none; color: var(--ink-faint); cursor: grab; touch-action: none; }
        .pcb-grip:hover { color: var(--ink-soft); }
        .pcb-grip:active { cursor: grabbing; }
        .pcb-title { flex: 1; display: flex; align-items: center; gap: 6px; background: none; border: none; padding: 2px; text-align: left; cursor: pointer; color: var(--ink); font: inherit; font-size: 13px; }
        .pcb-title:hover { color: var(--accent); }
        .pcb-actions { display: flex; gap: 2px; }
        .pcb-icon { display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; border: 1px solid transparent; border-radius: var(--r-sm); background: none; color: var(--ink-soft); cursor: pointer; }
        .pcb-icon:hover:not(:disabled) { background: var(--paper-sunken); color: var(--ink); }
        .pcb-icon:disabled { opacity: 0.35; cursor: default; }
        .pcb-remove:hover:not(:disabled) { color: var(--err-ink); background: var(--err-wash); }
        .pcb-fields { padding: 4px 10px 12px; border-top: 1px solid var(--line); }
        .pcb-shared { margin: 8px 0 0; font-size: 12px; color: var(--ink-soft); }
        .pcb-add { display: flex; align-items: center; gap: 10px; margin-top: 10px; flex-wrap: wrap; }
        .pcb-addbtn { display: inline-flex; align-items: center; gap: 5px; padding: 5px 10px; border: 1px solid var(--accent); border-radius: var(--r-sm); background: var(--accent-wash); color: var(--accent); font-size: 13px; font-weight: 600; cursor: pointer; }
        .pcb-addbtn:hover { background: var(--accent); color: #fff; }
        .pcb-addbtn-alt { border-color: var(--line-strong); background: none; color: var(--ink-soft); font-weight: 500; }
        .pcb-addbtn-alt:hover { background: var(--paper-sunken); color: var(--ink); }
        .pcb-cancel { background: none; border: none; color: var(--ink-soft); font-size: 12px; cursor: pointer; text-decoration: underline; }
        .pcb-existing { margin-top: 10px; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--paper); overflow: hidden; }
        .pcb-existing-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 10px; background: var(--paper-sunken); border-bottom: 1px solid var(--line); font-size: 12px; font-weight: 600; color: var(--ink-soft); }
        .pcb-existing-tools { display: inline-flex; gap: 4px; }
        .pcb-existing-tools button { border: 1px solid var(--line-strong); border-radius: var(--r-sm); background: var(--paper); font-size: 11.5px; font-weight: 600; padding: 2px 8px; color: var(--ink-soft); cursor: pointer; }
        .pcb-existing-tools button:hover { border-color: var(--accent); color: var(--accent); background: var(--accent-wash); }
        .pcb-existing-list { list-style: none; margin: 0; padding: 4px; max-height: 220px; overflow-y: auto; display: flex; flex-direction: column; gap: 1px; }
        .pcb-existing-row { display: flex; align-items: center; gap: 8px; padding: 5px 7px; border-radius: var(--r-sm); cursor: pointer; font-size: 13px; }
        .pcb-existing-row:hover { background: var(--paper-sunken); }
        .pcb-existing-title { color: var(--ink); }
        .pcb-existing-in { color: var(--ink-faint); font-size: 11.5px; }
        .pcb-existing-actions { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-top: 1px solid var(--line); }
        .pcb-addbtn:disabled { opacity: 0.5; cursor: default; }
        .pcb-addbtn:disabled:hover { background: var(--accent-wash); color: var(--accent); }
      `}</style>
    </div>
  )
}

export function ProfileEditor() {
  const { data, primaryLocale, addItem, updateItem } = useStore(useShallow((s) => ({ data: s.data, primaryLocale: s.primaryLocale, addItem: s.addItem, updateItem: s.updateItem })))
  const items = useSortedItems('key_qualifications')
  const add = () => {
    const k: KeyQualification = {
      id: newId(), resume_id: data.resume!.id, label: {}, tag_line: {}, summary: {},
      key_points: [], competency_ids: [], sort_order: items.length, starred: false, disabled: false, internal_notes: null,
    }
    addItem('key_qualifications', k)
    // A view shows exactly ONE profile. So a new profile must not silently
    // appear in views that already picked a different one — exclude it from
    // every existing view (the user opts a view into it explicitly), so each
    // view's selection stays sticky as the profile library grows.
    for (const v of data.views) {
      if (!v.excluded_item_ids.includes(k.id)) {
        updateItem('views', v.id, { excluded_item_ids: [...v.excluded_item_ids, k.id] })
      }
    }
  }

  // Per-KQ key_points are deprecated UI: the standalone "Key Competencies"
  // section owns those (see migrate.extractKeyPointsToCompetencies +
  // KeyCompetenciesEditor). The Profile block stays focused on the prose
  // summary and tag line.
  return (
    <div className="section-pane">
      <SectionIntro>
        The opening statement of your CV — a tag line plus a short and a long
        summary, together with the <strong>key competencies</strong> this
        profile presents. The tag line names the profile and, by default,
        becomes the resume title in each view. Each Resume View picks one
        profile and shows exactly its competencies, in the order set here, so a
        compact view can lead with the short summary and a detailed one with the
        long. Add several profiles and pick one per view.
      </SectionIntro>
      {/* Above the list: a generated profile is a starting point for the list
          below, and it needs the brief typed before it can do anything. Hidden
          entirely unless the model is declared high-end. */}
      <Suspense fallback={null}><ProfileGeneratorPanel /></Suspense>
      <SortBar section="key_qualifications" />
      <SortableList section="key_qualifications" ids={items.map((x) => x.id)} addLabel="Add profile" onAdd={add}>
      {items.map((kq) => (
        <EditorCard key={kq.id} section="key_qualifications" id={kq.id}
          title={resolve(kq.tag_line, primaryLocale) || 'Profile'}
          preview={resolve(kq.summary, primaryLocale)}
          starred={kq.starred} disabled={kq.disabled}>
          {/* In the order a view prints them: the title under the name, the
              introduction that opens the document, then the description. A
              view presenting this profile can make any of them its own. */}
          <DualField label="Title" value={kq.tag_line} onChange={(v) => updateItem('key_qualifications', kq.id, { tag_line: v })} placeholder="e.g. Senior Cloud Architect — printed under your name" />
          <RichField label="Introduction" value={kq.summary_short ?? {}} onChange={(v) => updateItem('key_qualifications', kq.id, { summary_short: v })} placeholder="A short opening paragraph — printed at the top of the document, above the sections" />
          <RichField label="Profile description" value={kq.summary} onChange={(v) => updateItem('key_qualifications', kq.id, { summary: v })} />
          <WritingAssist
            section="key_qualifications" item={kq} source={kq.summary ?? {}} locale={primaryLocale} noun="profile"
            onApply={(html) => updateItem('key_qualifications', kq.id, { summary: { ...kq.summary, [primaryLocale]: html } })}
          />
          <ProfileBundleEditor kq={kq} />
          <Suspense fallback={null}><ProfileVariants kq={kq} /></Suspense>
        </EditorCard>
      ))}
      </SortableList>
    </div>
  )
}
