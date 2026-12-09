import type { ReactNode } from 'react'
import { GripVertical } from 'lucide-react'
import { DndContext, PointerSensor, KeyboardSensor, useSensor, useSensors, closestCenter, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'

/**
 * A section's item rows in a view, draggable into the view's own order
 * ("Custom (this view)"). Its own drag context, inside the section list's: a
 * drag here moves an item within this view's section and never a section.
 */
export function ViewOrderList({ ids, onMove, children }: {
  ids: string[]
  /** Item `id` was dropped where `overId` stood. */
  onMove: (id: string, overId: string) => void
  children: ReactNode
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const onDragEnd = (e: DragEndEvent) => {
    if (e.over && e.active.id !== e.over.id) onMove(String(e.active.id), String(e.over.id))
  }
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        {children}
      </SortableContext>
    </DndContext>
  )
}

/** One draggable row: a grip, then the row as it would render anyway. */
export function ViewOrderRow({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id })
  return (
    <div
      ref={setNodeRef}
      className={`rv-order-row${isDragging ? ' is-dragging' : ''}`}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      <button type="button" className="rv-order-grip" aria-label={`Move ${label} in this view`} {...attributes} {...listeners}>
        <GripVertical size={13} />
      </button>
      {children}
    </div>
  )
}
