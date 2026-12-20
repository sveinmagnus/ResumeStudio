/**
 * Reading a section's items without knowing which section it is — what the generic list code
 * (sorting, reordering, the view editor's candidate lists) does on every render.
 *
 * Each such reader used to cast the array through `unknown` to `{ id, sort_order }[]`, because
 * `ResumeStore[K]` for a generic `K` hides that every item has an id. Indexing the ELEMENT type
 * (`ResumeStore[K][number]`) keeps that visible: its constraint is the union of every item type,
 * and every one of them is a `SectionRow`, so no cast is needed and a section whose items stop
 * carrying an id becomes a compile error instead of a lie the casts would have kept telling.
 */
import type { ResumeStore, SectionKey } from '../../../shared/types'

/** An item of `section`. */
export type SectionItem<K extends SectionKey> = ResumeStore[K][number]

/**
 * What generic code may read off ANY item. `sort_order` is optional because registry skills
 * have none and views written before they had one lack it; `sortItems` ranks those by position.
 * A type alias, not an interface: only an alias is assignable to `Record<string, unknown>`,
 * which is what the field-by-name readers (`viewItemSelect`, `sectionSort.field`) take.
 */
export type SectionRow = {
  id: string
  sort_order?: number
  disabled?: boolean
  starred?: boolean
}

const NO_ITEMS: readonly never[] = []

/**
 * The items of `section`, empty when the array is missing (an old backup can lack one). The
 * empty value is one shared constant, so this is safe inside a store selector.
 */
export function sectionItemsOf<K extends SectionKey>(
  store: Partial<Pick<ResumeStore, K>>,
  section: K,
): readonly SectionItem<K>[] {
  return store[section] ?? NO_ITEMS
}
