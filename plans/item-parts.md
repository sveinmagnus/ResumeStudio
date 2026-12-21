# Item parts — one configurable layout for every section

Status: **built** (December 2026), awaiting the owner's review. Adjustments go
here until the design settles; then this file is deleted like every shipped
plan. **Superseded for the full item** by `plans/full-part-groups.md` (also
built): a default-shape full item is laid out in part groups. The single fold
below now applies only to summary lines, quotes and language lines, and the
"Details line above the heading" switch is gone (a stored `details_first` is
read into the group order, never written). Bold and italic are per part on
every part but the long description.

## The problem

A view's look was spread over a dozen separate controls that each described a
slice of the same thing — what an item is made of:

- "Item layout" (summary: six slot orders; full: four title/date placements)
- "Bold" checkboxes, the new parts list (summary only)
- "Optional fields" checkboxes (lead-in, team & allocation, highlights, links…)
- "Hide dates", "Date format", "Short description" placement, "Role separator",
  "Tag style"

The full-mode layout did not even do what its name promised: "title first / org
first" moved the *details line* above or below the heading, when the useful
choice is **which facts make up the heading** — the project name, or the
client, or both.

## The model

Every section has a fixed set of **parts** (`lib/views/itemParts.ts →
SECTION_PARTS`): the facts an item can show. A project has name, client,
roles, industries, dates, location, team size, allocation, lead-in,
description, highlights, skills and further-reading link. Each part is either

- **inline** — a short fact that sits on a line with others (name, client,
  dates, location…), or
- **a block** — something that takes its own lines (lead-in, description,
  highlights, skills, links, contact lines).

A view stores, per section and per mode, an **ordered list** of those parts,
each with **show/hide** and **bold**, and a **fold**:

| Mode | Above the fold | Below the fold |
|---|---|---|
| Full | the **heading** row (one or more inline parts, joined with " — ") | the **details line** (the remaining inline parts, in order, joined with " · "), then the **blocks** in order |
| Summary | **line 1** — the one-line summary | **line 2** — e.g. the short description, or any fact moved down |
| Tabulated | every shown inline part is a column, in order | (blocks are not tabulated) |

Blocks always sit below the fold; the list refuses to drag one above it.

One extra switch survives in full mode: **"Details line above the heading"**
(what the old "Date/org first" options actually did).

Part-specific options sit on the part's own row instead of elsewhere in the
panel: **date format** on Dates, **separator** on Roles, **chips / inline list**
on Skills.

### What happens to the old settings

Nothing stored is migrated or rewritten. A section with no parts list renders
exactly as before: its default list is **derived** from the old settings
(`summary_layout`, `bold_slots`, `hidden_slots`, `short_desc_line`,
`date_position`, `hide_dates`, `extras`, `kq_show_tagline`). The first edit in
the new list stores the full list, which from then on wins. This is the same
render-boundary discipline as everything else in `viewStyle.ts`: the stored
list is untrusted input and is normalised against the section's parts (unknown
keys dropped, missing parts appended with their defaults).

### Sections

All exportable sections get a parts list, including the special shapes:

- **Recommendations** (a quote): heading parts form the attribution, below-fold
  inline parts its trailing meta; the key extract is a part (summary line 2 by
  default, hidden in full).
- **Languages** (one line each): name, level, Europass levels.
- **Profile**: tag line, text, key points (both modes use the full list, as
  the section always did).
- **Skills Showcase**: category name, skills.
- **Skill Matrix** stays a table — it has columns, not parts.

## The view settings screen

The section panel is regrouped into two columns:

- **Left — Item parts**: the list (order, fold, show/hide, bold, per-part
  options), plus "Details line above the heading" in full mode.
- **Right — Section**: *Items* (sort, which items), *Appearance* (density,
  divider, bullets, icon, hide heading); the custom heading stays full-width
  below.

Removed from the panel because the list now owns them: Optional fields, Hide
dates, Date format, Short description, Role separator, Tag style, Item layout,
Bold, and the Profile section's separate "Hide tag line" checkbox (the tag
line is a part). The view-wide "Summary layout" and "Full-item layout"
controls stay: they are the starting order every section derives its list
from until that section is arranged.

## Decisions

1. **The heading row can be un-bolded**, part by part, for a less important
   element. A heading part is bold by default (stored either way once
   arranged); dragging a part into the heading makes it bold, out of it plain.
2. **A fact placed between blocks gets a line of its own at that point**, and
   consecutive facts share that line. Only the facts before the first drawn
   block form the details line; a hidden or empty block does not split it.

3. **A view-wide default, by ROLE.** Sections do not share parts, so the
   default lists the role each part plays — Title, Organisation, Sub-title,
   Dates, Other facts, and the block kinds (Short description, Description,
   Highlights, Skills, Detail lines, Links). Every section that has not been
   arranged takes its order, fold and bold from it (`partsFromRoles`): with
   Organisation in the heading, a project leads with its client, an education
   with its school, a job with its employer. A section's own list still wins.
   Hiding a role hides it everywhere; showing one never switches on an
   optional fact a section keeps off. It replaces the view-wide Summary
   layout, Full-item layout, Date format and Skill tags selects (the last two
   are options on the Dates and Skills rows); a view nobody has arranged
   derives its role list from those old settings, so nothing moves.
   A heading left empty by the order (no client recorded) takes the first
   anchor candidate that has a value.
