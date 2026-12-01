import { useId } from 'react'
import { DndContext, PointerSensor, KeyboardSensor, useSensor, useSensors, closestCenter, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy, useSortable, arrayMove } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Bold, Eye, EyeOff, GripVertical } from 'lucide-react'
import type { SectionStyle, SummaryLayout, SummarySlot } from '../../../types'
import { slotsFor } from '../../../lib/itemLayout'

const SLOT_NAME: Record<SummarySlot, string> = { title: 'Title', role: 'Role', org: 'Org', date: 'Date' }
const DEFAULT_BOLD: SummarySlot[] = ['title']

/**
 * A summary line's parts as one list: drag to order them, the eye to show or
 * hide one, B to set it in bold. One control rather than a layout dropdown,
 * a bold checkbox row and a visibility setting, because all three describe
 * the same parts and reading them apart meant matching names across three
 * places.
 *
 * Sections without a separate role part (everything but projects and
 * languages) list three parts, and store a three-part layout.
 */
export function SummaryPartsEditor({ style, withRole, inheritedLayout, onChange }: {
  style: SectionStyle
  /** The section's items carry a role part of their own. */
  withRole: boolean
  /** The view-wide layout this section follows until it is reordered. */
  inheritedLayout: SummaryLayout | undefined
  onChange: (patch: SectionStyle) => void
}) {
  const order = slotsFor(style.summary_layout ?? inheritedLayout)
    .filter((s) => withRole || s !== 'role')
  const bold = style.bold_slots ?? DEFAULT_BOLD
  const hidden = style.hidden_slots ?? []
  const headId = useId()

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    const next = arrayMove(order, order.indexOf(active.id as SummarySlot), order.indexOf(over.id as SummarySlot))
    onChange({ summary_layout: next.join('-') as SummaryLayout })
  }

  const toggle = (list: SummarySlot[], slot: SummarySlot): SummarySlot[] =>
    list.includes(slot) ? list.filter((s) => s !== slot) : [...list, slot]

  const setBold = (slot: SummarySlot) => {
    const next = toggle(bold, slot)
    // Title-only is the default, so it is stored as absent.
    onChange({ bold_slots: next.length === 1 && next[0] === 'title' ? undefined : next })
  }
  const setHidden = (slot: SummarySlot) => {
    const next = toggle(hidden, slot)
    onChange({ hidden_slots: next.length ? next : undefined })
  }

  return (
    <div className="rv-parts">
      <span className="rv-parts-head" id={headId}>Item parts</span>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={order} strategy={verticalListSortingStrategy}>
          <ul className="rv-parts-list" aria-labelledby={headId}>
            {order.map((slot) => (
              <PartRow
                key={slot}
                slot={slot}
                shown={!hidden.includes(slot)}
                bold={bold.includes(slot)}
                onToggleShown={() => setHidden(slot)}
                onToggleBold={() => setBold(slot)}
              />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
      <style>{`
        .rv-parts { display: flex; flex-direction: column; gap: 3px; font-size: 12px; color: var(--ink-soft); }
        .rv-parts-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 3px; }
        .rv-part {
          display: flex; align-items: center; gap: 6px; padding: 2px 4px;
          border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--paper);
        }
        .rv-part.is-dragging { box-shadow: var(--shadow-md); position: relative; z-index: 2; }
        .rv-part-grip {
          display: grid; place-items: center; width: 20px; height: 22px; cursor: grab;
          color: var(--ink-faint); background: none; border: none; padding: 0; touch-action: none;
        }
        .rv-part-name { flex: 1; color: var(--ink); }
        .rv-part.is-hidden .rv-part-name { color: var(--ink-faint); text-decoration: line-through; }
        .rv-part-btn {
          display: grid; place-items: center; width: 24px; height: 22px; padding: 0;
          border: 1px solid transparent; border-radius: var(--r-sm); background: none;
          color: var(--ink-faint); cursor: pointer;
          transition: color .12s, background .12s, border-color .12s;
        }
        .rv-part-btn:hover { color: var(--accent); }
        .rv-part-btn[aria-pressed="true"] { color: var(--accent); background: var(--accent-wash); border-color: var(--accent); }
      `}</style>
    </div>
  )
}

function PartRow({ slot, shown, bold, onToggleShown, onToggleBold }: {
  slot: SummarySlot; shown: boolean; bold: boolean
  onToggleShown: () => void; onToggleBold: () => void
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: slot })
  const name = SLOT_NAME[slot]
  return (
    <li
      ref={setNodeRef}
      className={`rv-part${isDragging ? ' is-dragging' : ''}${shown ? '' : ' is-hidden'}`}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      <button type="button" className="rv-part-grip" aria-label={`Move ${name}`} {...attributes} {...listeners}>
        <GripVertical size={13} />
      </button>
      <span className="rv-part-name">{name}</span>
      <button type="button" className="rv-part-btn" aria-pressed={!shown}
        aria-label={`Hide ${name}`} title={shown ? `Hide ${name}` : `Show ${name}`} onClick={onToggleShown}>
        {shown ? <Eye size={13} /> : <EyeOff size={13} />}
      </button>
      <button type="button" className="rv-part-btn" aria-pressed={bold}
        aria-label={`Bold ${name}`} title={bold ? `${name} in bold` : `${name} not bold`} onClick={onToggleBold}>
        <Bold size={13} />
      </button>
    </li>
  )
}
