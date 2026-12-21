# Part groups for the full item

Status: **proposed** (21 December 2026), waiting for the owner's go-ahead on the
decisions at the end. Builds on `plans/item-parts.md`; when it ships, both
files are deleted.

## What the owner asked for

In a full view, an item is laid out today as one ordered parts list cut by a
single **fold**. Above it is the heading row; below it are the details line and
then the blocks. A checkbox, "Details line above the heading", swaps the first
two. That is too rigid:

- The heading and details lines cannot be split over two lines with the same
  styling.
- There is only one details line, and its separator (` · `) cannot be set.
- The three regions (heading, details, content) cannot be put in any other
  order than the two the checkbox allows.

The ask is: visual **groups** in the parts list (at least Heading, Details and
Content, and possibly a second Details), each with a drag handle that moves the
group and every part in it above or below the other groups. Parts still keep
their order within a group and can still be dragged from one group to another.
Each part gets a **line-break** toggle (like the summary's tab stop) so a group
can run over several lines with one styling. The Heading and Details groups each
get their own separator setting. This replaces the checkbox and the single fold.

## The model

### Groups

A full item is drawn as an ordered list of **groups**. There are four, each
always present:

| Group | Holds | Drawn as | Separator |
|---|---|---|---|
| **Heading** | inline parts | the item heading (h3 weight; each part bold unless un-bolded, as today) | own setting; default `' • '` (today's `heading_separator`) |
| **Details** | inline parts | the subtle meta line (small, grey; italic in PDF/Word, as today) | own setting; default `' · '` |
| **More details** | inline parts | a second meta line, same styling as Details | own setting; default `' · '` |
| **Content** | blocks, and inline parts | the blocks in order; a fact (or several in a row) between blocks gets a line of its own, as today | — |

A group with no shown part that has a value draws nothing, so an empty
**More details** costs nothing. Blocks may only sit in Content, just as a block
may not go above the fold today. The list refuses the drop.

### Line breaks

Every inline part in Heading, Details or More details gets a **line-break**
toggle (`br`). When it is on, that part starts a new line of the same group,
with the same styling and no separator in front of it. A heading split this way
stays one heading: one `<h3>`, with `<br>` in the HTML, a line break inside the
same paragraph in Word, and a `\n` in the PDF text node. That keeps the gaps
around it the same and stops a page break from landing between its lines. In
the text exports each line is a line of its own. A break on the first part of a
group means nothing and is ignored.

### Stored shape (all additive, all optional)

```ts
// SectionStyle (shared/types/views.ts)
full_parts?: Array<{ key; show; bold?; head?; group?: FullGroupId; br?: boolean }>
full_groups?: Array<{ id: FullGroupId; sep?: string }>   // order + per-group separator
type FullGroupId = 'heading' | 'details' | 'details2' | 'content'
// ViewStyle: the same for the view-wide role default
default_full_parts?: Array<{ role; show; bold?; head?; group?; br? }>
default_full_groups?: Array<{ id: FullGroupId; sep?: string }>
```

Nothing stored is rewritten. **A part without `group` is read from the old
fields:** `head: true` means Heading, any other inline part before the first
block means Details, and the rest means Content. **A section without
`full_groups` is read from `details_first`:** `[details, heading, details2,
content]` when it is set, otherwise `[heading, details, details2, content]`. The
Heading separator falls back to `heading_separator` (section, then view). A view
nobody re-arranges therefore renders byte-for-byte as today. The existing
export suites are the proof, and must pass unchanged. The first edit in the new
list stores `group` on every part and the full `full_groups`. From then on those
win, and `details_first` / `head` are no longer written for full mode. They stay
readable for older builds and other views.

All of it is untrusted view config. It is normalised at the render boundary in
`lib/views/itemParts.ts` (`normalizeParts`, plus a new `normalizeGroups`):

- unknown group ids are dropped, and missing ones are appended in default order;
- a block stored outside Content moves to Content;
- `br` is a strict boolean;
- separators go through `normalizeWording`, like the role and heading
  separators (control characters stripped, length capped).

### Shapes that keep the fold

The **quote** (Recommendations) and **inline** (Languages) shapes keep the
single fold. Their "heading" is an attribution or a one-line entry, not a
heading row, and groups would mean nothing there. Summary and tabulated modes
are unchanged, including the summary's line one and line two.

## Rendering

`buildFull` (`lib/views/itemParts.ts`) gains one output, `ItemView.rows`: the
item as an ordered list of rows, decided once for every adapter.

```ts
type ItemRow =
  | { kind: 'heading'; lines: TextRun[][] }        // runs already joined with the group's separator
  | { kind: 'details'; lines: TextRun[][] }        // Details and More details alike
  | { kind: 'block'; block: BlockKind }            // drawn from the existing ItemView fields
  | { kind: 'facts'; segs: TextRun[] }             // a fact line between blocks, as today
```

The four adapters (`viewHtml`, `pdfExporter`, `exporter`, `viewText`) draw the
full default-shape item by walking `rows` instead of composing
`title` / `titleSegs` / `meta` / `date` / `metaFirst` / `factLines` themselves.
That removes the per-adapter "details first?" branching that exists today. The
old fields stay filled for the quote and inline shapes and for summary lines,
which do not change.

The `date` special case (a date at either end of the details line, carried
separately) has no distinct look in any adapter today (`fullItemLayout` only
re-joins it), so a date becomes an ordinary run in its group.

Spacing: each row keeps the gap its kind has today (heading, then meta
`2px 0 5px`, then blocks). A **More details** row takes the Details gap. A
heading that is not first gets the details gap above it rather than none.

## The editor

`PartsEditor` in full mode, for default-shape sections:

- **Group headers replace the fold row.** Each is a sortable row with a grip,
  the group's name, its **Separator** menu (Heading and the two Details
  groups), and a quiet "empty: drop parts here" line when it has no parts.
  Dragging a header moves the header and the parts under it as one unit.
  dnd-kit: the header is the drag item, and on drop the list is rebuilt
  group by group.
- **Parts drag as today**, within a group or into another one. A block dropped
  outside Content snaps back, the same refusal the fold makes now.
- **A line-break toggle** sits in each inline part's tools, beside B (lucide
  `WrapText`; checked to exist before use). It works like the summary's tab
  stop button and is hidden on the first part of a group.
- **Removed in full mode:** the "Details line above the heading" checkbox
  (section and view-wide) and the separate heading-separator control (now on
  the Heading group's header).
- **The view-wide default list** (`partsFromRoles`) gets the same groups,
  breaks and separators. A section not arranged by itself takes its groups from
  there, as it takes its order today.

Accessibility: each group is a `role="group"` with its name. The group grip's
accessible name is "Move Details group". Keyboard sorting is unchanged, because
dnd-kit's keyboard sensor already moves a header, and so the whole group.

## Phases

1. **Model.** Add `FullGroupId`, `group` / `br` on the part settings,
   `full_groups` / `default_full_groups`, `normalizeGroups`, and the reading of
   the old fields. Unit tests check that every legacy shape (head flags,
   `details_first`, the role defaults, both separators) resolves to the groups
   that draw today's layout, and add breakout tests for the separators.
2. **Rendering.** `buildFull` emits `rows`, and the four adapters draw them. The
   existing parity, capability and `viewFilter` suites must pass **unchanged**;
   any edit to an expected string there is a regression to explain, not a fix.
   New parity cases cover a split heading, More details, and Details above the
   heading reached by group order. PDF page-break fit checks a two-line heading.
3. **Editor.** Group headers, cross-group drag, the break toggle and per-group
   separators. Remove the checkbox and the fold in full mode. Component tests:
   moving a group moves its parts, a block cannot leave Content, and the break
   toggle is stored.
4. **Docs.** `views-and-exports.md` (the rows contract), the data-model doc,
   the feature map, `plans/item-parts.md` (the fold now applies to summary,
   quote and inline only), and the `knowledge.yaml` unit. Then the owner
   reviews it in the app.

Estimate: phase 1 is small; phase 2 is the bulk (four adapters, but each loses
code); phase 3 is medium (the dnd-kit group drag is the fiddly part). It is the
size of the original item-parts work, roughly two thirds of it.

## Decisions for the owner

1. **The second details group: always listed, or added on demand?**
   Recommended: always listed and empty by default. It draws nothing until a
   part goes in, and an "Add group" button would be a second way to reach the
   same state.
2. **May inline facts sit in Content?** Recommended: yes, as today (a fact
   between blocks gets a line of its own). Blocks stay out of Heading and
   Details.
3. **A split heading's second line: the same weight, or plain?** Recommended:
   the same styling, as asked. Un-bolding the parts on that line (the existing
   B toggle) gives a lighter second line without a new setting.
4. **Should More details have its own look** (for example not italic in
   PDF/Word)? Recommended: not now; it uses the Details styling. A per-group
   style can come later if a real CV needs it.
