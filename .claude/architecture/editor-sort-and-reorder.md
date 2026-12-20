# Editor sort modes and reordering

The detail behind the sort and reorder rules in CLAUDE.md §7. Read it before
changing `lib/editor/sortPrefs.ts`, `store/sortSync.ts`, `lib/editor/sectionSort.ts`,
`moveItem`/`reorderItem`, `useReorderGuard`, `useStableExpanded`, `SortableList` or
`EditorCard`'s arrows. The incidents behind these rules: `.claude/decision-log.md`.

## The sort mode is a display preference, and it persists

- `sectionSort` never enters `data`. Nothing about it is resume content, so it must
  not auto-save, snapshot, bump `version` or land on the undo stack.
- It is stored per resume (`lib/editor/sortPrefs.ts`), restored inside `loadStore`
  (so also after a remote-update reload and a snapshot restore), and written by BOTH
  `setSectionSort` and the flip-to-Custom that `moveItem` performs. Persisting one
  without the other resurrects a stale mode over a hand-made order.
- **A save writes ONE section into the stored record, never the tab's whole map**
  (`saveSortPref`). Other tabs adopt the change through the `storage` event
  (`watchSortPrefs`, wired in `useResumePersistence`). Sections are routinely open
  side by side in several tabs; writing the whole map erases sorts chosen elsewhere.
- **The server row is the authority**: `section_sort` + `section_sort_at` beside the
  document, `PUT /api/resumes/:id/sort`, `store/sortSync.ts`. localStorage is its
  cache and the offline fallback, because localStorage is per address and the desktop
  app does not always open at the same one.
- The write bumps neither `version` nor `saved_at`, so a sort change can never 409 a
  save. The sync file carries the record on its OWN timestamp, newest wins, because a
  content-gated merge would never move a sort-only change.
- A resume the viewer cannot write is sorted in their browser only.
- The type Filter is deliberately NOT persisted: it hides rows, and silently restoring
  a filtered view is worse than re-picking it.
- Every hand reorder control goes through `useReorderGuard`, which asks before a
  computed order is replaced.
- A section sortable by something other than `sort_order` is wired into
  `lib/editor/sectionSort.ts`.

## A reorder that cannot move anything changes nothing

No `sort_order` rewrite, no mode flip, no `mutationCount` bump:

- `moveItem` treats `from === to` as a no-op in every mode;
- `reorderItem` refuses to run off either end;
- the card's arrows are disabled at the list boundaries.

## A reorder index is a position in the list the user is looking at

That list is the section sorted, then type-filtered, then reordered by the
expanded-card pin. The pin lives in a React ref inside `useStableExpanded`, so the
store cannot rebuild it. Therefore:

- `moveItem`/`reorderItem` take an optional `visibleIds`, which `SortableList` (its
  `ids` prop) and `EditorCard` (`useSortable`'s `items`) already hold;
- the store rearranges only those rows, writing them back into the slots they
  already occupied, so a **hidden item keeps its absolute position**;
- omit `visibleIds` and the full sorted order is assumed, which is correct when no
  filter is on.

## Where new items land

`addItem` places a new item at the **top** of custom (`sort_order`) order (editors
render Add above the list), and in date-sort modes an **undated item floats to the
top** until dated.
