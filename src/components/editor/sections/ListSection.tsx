import type { ReactNode } from 'react'
import type { SectionKey } from '../../../../shared/types'
import { SortBar } from '../../ui/SortBar'
import { SortableList } from '../../ui/SortableList'
import { SectionIntro } from '../../ui/SectionIntro'

interface Props<T extends { id: string }> {
  section: SectionKey
  /** What belongs in this section, shown above the list. */
  intro: ReactNode
  /** The section's items in display order (sorted and filtered by the caller). */
  items: readonly T[]
  addLabel: string
  onAdd: () => void
  /** One EditorCard per item. */
  children: (item: T) => ReactNode
}

/**
 * The shell every list section shares: intro, sort/filter bar, and the
 * drag-and-drop list with its Add button. A section with something between
 * those (Profiles' generator, Key Competencies' by-profile view) composes the
 * parts itself.
 */
export function ListSection<T extends { id: string }>({ section, intro, items, addLabel, onAdd, children }: Props<T>) {
  return (
    <div className="section-pane">
      <SectionIntro>{intro}</SectionIntro>
      <SortBar section={section} />
      <SortableList section={section} ids={items.map((x) => x.id)} addLabel={addLabel} onAdd={onAdd}>
        {items.map(children)}
      </SortableList>
    </div>
  )
}
