# Part groups for the full item

Status: **built** (21 December 2026), awaiting the owner's review in the app.
All four phases shipped, plus per-part italic (`italic`) and the group drag
that carries the whole group; the stored shape below is as built.
The owner's answers are in the last section. Builds on `plans/item-parts.md`;
once the design settles, both files are deleted.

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

Each group has a **show/hide** eye like a part's. A hidden group draws none of
its parts. **More details starts hidden**; dropping a part into a hidden, empty
group turns it on, so a dragged part never silently vanishes. A group with no
shown part that has a value draws nothing either. Blocks may only sit in Content, just as a block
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
full_parts?: Array<{ key; show; bold?; italic?; head?; group?: FullGroupId; br?: boolean }>
full_groups?: FullGroupSetting[]  // { id: FullGroupId; show?; sep?; size?: SizeStep }: order, eye, separator, size
type FullGroupId = 'heading' | 'details' | 'details2' | 'content'
// ViewStyle: the same for the view-wide role default
default_full_parts?: Array<{ role; show; bold?; italic?; head?; group?; br? }>
default_full_groups?: FullGroupSetting[]
// Summary mode's two lines take a size too
summary_sizes?: SummarySizes      // { line1?: SizeStep; line2?: SizeStep }; ViewStyle.default_summary_sizes alike
type SizeStep = -2 | -1 | 0 | 1 | 2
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

## Text sizes per group

### What the exports do today (body size Normal, 11 pt)

| | Preview | PDF | Word |
|---|---|---|---|
| Summary line one | 10 | 10 | 10 |
| Summary line two (short description) | 9 | **11** | **11** |
| Full heading | 11 | 11 | 11 |
| Full details line | 9 | **11** | **11** |
| Full content (lead-in, description, highlights) | 10 | **11** | **11** |

The preview already has the intended order: the heading is largest, the
content one step smaller, and the details smaller still. PDF and Word print
everything below a summary line, and everything in a full item, at body size.
That is why the content reads larger than its heading in summary mode and the
same size in full mode.

### The model: a step from the view's body size

Each group (and each of the summary's two lines) gets a **Size** setting of
**−2 to +2 steps** from the view's body size, one point per step and never
below 7 pt. A step is chosen rather than a free point size because:

- **The view's Body size keeps working.** Small, Normal and Large still scale
  every section together; a free per-group point size would pin a group and
  break that.
- **The hierarchy survives a global change.** A heading set one step above its
  content stays one step above it at any body size.
- **It is no harder to build.** Every adapter reads a group's size from the
  same helper either way; only the stored value differs. A five-value step is
  also trivial to validate at the render boundary, where an import can carry
  anything.

The menu shows the resulting size ("10 pt, one smaller"), so it reads like an
absolute choice. The defaults are the preview's current sizes:

| Group | Default step | Normal (11) | Small (9) | Large (12) |
|---|---|---|---|---|
| Heading | 0 | 11 | 10 | 12 |
| Details, More details | −2 | 9 | 7 | 10 |
| Content | −1 | 10 | 8 | 11 |
| Summary line one | −1 | 10 | 8 | 11 |
| Summary line two | −2 | 9 | 7 | 10 |

Step 0 for the heading is the item-heading size the view already has (`h3Pt`), which is one point above the body at Small; the other groups step from the body size.

**This changes the default PDF and Word output**, as asked: the content and
details now print smaller than the heading in both modes, matching the
preview. The preview's own sizes do not move. The capability test table gains
one row per size setting.

## Rendering

`buildFull` (`lib/views/itemParts.ts`) gains one output, `ItemView.rows`: the
item as an ordered list of rows, decided once for every adapter.

```ts
// as built (lib/views/sectionCatalog.ts): a size STEP and the group's separator per row
type ItemRow =
  | { kind: 'heading'; lines: TextRun[][]; sep: string; size: number }
  | { kind: 'details'; lines: TextRun[][]; sep: string; size: number; second?: boolean }  // More details: second
  | { kind: 'block'; block: BlockKind; size: number }      // drawn from the existing ItemView fields
  | { kind: 'facts'; segs: TextRun[]; sep: string; size: number }  // a fact line between blocks, as today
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

Each row carries its size step; `viewStyle.stepPt` is the one place a step
becomes points, so no adapter works out a size of its own. That ends the drift
shown above.

Spacing: each row keeps the gap its kind has today (heading, then meta
`2px 0 5px`, then blocks). A **More details** row takes the Details gap. A
heading that is not first gets the details gap above it rather than none.

## The editor

`PartsEditor` in full mode, for default-shape sections:

- **Group headers replace the fold row.** Each is a sortable row with a grip,
  the group's name, its eye, a **Size** menu, its **Separator** menu (Heading
  and the two Details groups), and a quiet "empty: drop parts here" line when
  it has no parts. The summary list's two line headers get the Size menu too.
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
2. **Rendering and sizes.** `buildFull` emits `rows` with their sizes, and the
   four adapters draw them; summary lines take their two sizes. Apart from the
   PDF and Word font sizes that this plan deliberately changes, the existing
   parity, capability and `viewFilter` suites must pass **unchanged**; any other
   edit to an expected string there is a regression to explain, not a fix.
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

## Decisions (owner, 21 December 2026)

1. **More details is always listed.** Every group has a show/hide eye like the
   parts; More details is hidden by default.
2. **Inline facts may sit in Content**, as today. Blocks stay in Content.
3. **A split heading's second line keeps the heading styling.** The B toggle on
   its parts gives a lighter line.
4. **More details uses the Details styling** by default.
5. **Group text sizes** (owner's question, answered in "Text sizes per group"):
   content is smaller than its heading by default in both modes, and each group
   takes a step up or down from the view's body size.
