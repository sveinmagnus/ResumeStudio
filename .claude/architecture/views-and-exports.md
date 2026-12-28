<!-- Moved out of CLAUDE.md §7 so it loads only when the work needs it. -->

# How a Resume View reaches every export

**Every export states the same facts (July 2026).** The catalog used to carry a
different set of fields per target: the DOCX shape printed a project's team
size, allocation and highlights, and the HTML preview dropped them — so the
preview could not show a consultant what their PDF contained — while the ATS
text export, which asked for the same shape as the preview, shipped less than
either. Eight more fields (employment headcounts, project case-study URL and
country, award "awarded for", recommendation link, reference LinkedIn, study
abroad) were editable but reached no export at all.

The fix is one rule: **content is identical in the preview, the PDF, the Word
file and the ATS text; anything optional is chosen per view, not per target.**
`lib/views/sectionExtras.ts` declares the switchable groups per section (`links`,
`metrics`, `contact`, …); `SectionStyle.extras` stores which are on, normalised
against the declared keys at the render boundary (untrusted-import surface, as
in step 8). **Every group defaults OFF**, including the ones that used to ship
unconditionally in DOCX/PDF — a view that wants them says so. Two suites hold
the line: `tests/lib/views/sectionCatalog.test.ts` pins the descriptor data as equal
across targets, and `tests/exportParity.test.ts` renders one view through all
five outputs and asserts each fact reaches every one of them. A group that
changes no output fails the "checkbox that lies" test.

**Every export also LOOKS the way the view asked (August 2026).** The same
defect, one layer up: seven of the view editor's style controls moved the
preview and nothing else — Skill tags (chips vs inline), Item dividers (eight
choices), Summary layout (six slot orders), Full-item layout (four), Summaries
(free-flowing vs aligned columns), Section icons, and, in Word alone, density's
line height. Two of the four full-item layouts rendered identically in the PDF
and the Word file, because both hung the date off the end of the title line
instead of placing it in the details line the control reorders.

The rule extends: **a style control reaches every target that can express it,
and the description of the effect lives in ONE module, not in each adapter.**
`lib/views/itemLayout.ts` owns slot ordering (summary + full item) for all four
renderers; `viewStyle.dividerSpec` describes the between-items rule in terms
CSS, pdfmake and Word can each draw; `viewStyle.tagChipHex` is the one chip
fill; `lib/export/sectionIcon.ts` builds the one heading glyph. Format differences are
fine and expected — a short rule is a background gradient in CSS, a
fixed-`widths` table in pdfmake and a one-cell table in Word — but they are
three renderings of one spec, never three opinions.

**An item is a list of PARTS (December 2026).** The dozen controls that each
described a slice of an item — slot order, bold slots, optional-field groups,
hide dates, short-description placement, title/date placement — became one
list per section and mode (`lib/views/itemParts.ts`): each part ordered, shown or
hidden, bold or not, and placed above or below a FOLD (the quote and inline
shapes) or in a GROUP (everything else, below). Descriptors
in `sectionCatalog` now declare part VALUES only; `buildFull`/`buildSummary`
assemble the views. Two rules hold it together: a section with no stored list
DERIVES its list from the older settings (`defaultFullParts` /
`defaultSummaryParts`), which is why every pre-parts view and every older test
renders unchanged; and a stored list is untrusted (`normalizeParts`), like
every other style field. Part-specific options (date format, role separator,
tag style, team wording, country display, the link's and the highlights'
lead-in: `PartDef.option`) live on the part's row in the editor but are stored
in `SectionStyle` fields of their own, so the adapters read them as before.
**A lead-in is wording, not a part.** `link_lead` ("Read more:") and
`highlights_lead` ("Results:", a line above the list) hold a preset token,
worded in the export locale by `exportStrings.linkLeadText` /
`highlightsLeadText`, or the user's own text (`viewStyle.normalizeLinkLead` /
`normalizeHighlightsLead`: untrusted, 40 characters). Each has its own bold and
italic and reaches every adapter as `ItemView.linkLine` / `pointsLead`, only on
an item that has links or highlights; which link presets a section offers is
`viewStyle.linkLeadChoices`. The date formats are one enum (`DateFormat`, seven
values) read by every target through the resolved style. A VIEW-WIDE
default exists too, by ROLE rather than by part (`PART_ROLES`, `partsFromRoles`)
because sections share roles — title, organisation, dates, description — not
parts: precedence is the section's own list, then the view's role list, then
the derivation from the old settings. The role list may hide a role
everywhere but never switches on an optional fact a section keeps off.
**The old "Hide dates" switch is a derivation input only** (`hide_dates`): it
starts the Dates part (and a certificate's expiry, glued to it) hidden in a
derived list, and descriptors never blank dates themselves — they used to, so
ticking Dates back on an older view stored `show: true` and still printed
nothing. The skill matrix, which has no part list, keeps it as its "last used"
column switch. Descriptors also no longer know which adapter asks
(`ctx.target` is gone): the paged layout hints are carried for every target.
**A full item of the default shape is drawn in GROUPS**:
Heading, Details, More details and Content, each with an order, an eye, a size
step and (line groups) a separator (`SectionStyle.full_groups`, normalised by
`normalizeGroups`), every part carrying its `group` and an optional `br`
(start a new line of the group). A list stored before groups is READ into them
(`assignGroups`: heading parts to Heading, facts before the first shown block to
Details, the rest to Content; `details_first` sets the order), so it draws as it
did. `buildFull` emits `ItemView.rows` — heading and details rows of one or more
lines, blocks, and fact lines, each with its size step — and every adapter
draws a full item from `rows` alone, and there is no second way to draw one:
the older title-then-details drawing was removed from every adapter once
nothing reached it. `title` and `meta` are what the inline shape draws, and a
quote draws its own slots; for the default shape they are the catalog's data
view, which prints nothing. A descriptor asked without a view's layout
resolves one (`sectionCatalog.layoutFor`), so the rows are always there.
**Sizes are steps from
the body size, turned into points only by `viewStyle.stepPt`** (a heading from
`h3Pt`), so the targets cannot drift apart again; the defaults (heading 0,
content -1, details -2, summary lines -1 / -2) are the preview's, and the preview
only adds per-section CSS for a size that differs from them. A break inside a
heading is a line break within the one heading node in every target, never a
second heading. **Italic is per part, like bold** (`PartSetting.italic`): in a
grouped item a part off the heading is italic unless stored `false`, so a
details line reads as it always printed, and a line whose parts are ALL italic
is set italic as a whole (joiners included) in every target. A block part's
emphasis travels as `ItemView.blockLook` / `lineLooks`; the long description
has none (rich text carries its own). The editor's drag decision is `moveInGroups` (pure).
**A block may leave Content for a details group, never for the Heading.** Four
places have to agree on that or the part springs back: `moveInGroups`,
`groupFor` (which reads a stored list back), `groupRows` (a block splits the
group's lines and is a row of its own) and each adapter's block size
(`ItemRow.small`, and the preview's `.ve-in-<group>` wrapper). A detail-line
row names its slice of `extraLines`, so two parts of that kind can sit in
different groups. A part dropped on an EMPTY group's header goes into that
group; on a filled one's, dragged upward, into the group above.
**A summary has the same groups without More details** (`groupKind`: `line`,
or `block` for the profile, whose Summary is drawn as a full item;
`SectionStyle.summary_groups`). `buildSummary` emits `SummaryView.rows`: the
Heading's lines as semantic parts, then Details and Content as lines of text;
adapters read them through `itemLayout.summaryRows`. Everything a summary offers
is text, so any part may sit in any group and a move keeps its weight. A list
stored before summaries had groups is read from its fold
(`assignSummaryGroups`): line one is the Heading, line two the Details, and a
short description alone on line two the Content; `summary_sizes` seeds the group
sizes. A group separator joins every part of its line; without one, the
heading separator follows the title and a dot joins the rest, as before. A grid
ignores the groups: its columns are the list in order.
**A quote is the one shape whose text crosses the fold.** Recommendations
render as a quote in BOTH details (`summaryAsFull` on the descriptor: summary
detail goes through `full()` with the SUMMARY part list, and `ctx.itemMode`
tells it which list): Full quotes the testimonial, Summary the key extract —
the same look, the shorter text. The quoted text is the only block allowed
above the fold (`quoteBlock`); above it the quote prints first, below it the
attribution leads (`ItemView.quoteFirst`, honoured by the preview, PDF, Word,
ATS text and read-through alike, pinned in `previewParity`). The derived
default puts it above — how a quote always printed — and the view-wide role
list does not move it, so what the list shows is what every target prints.
**A quote section always quotes something.** The quoted texts are NOT rows of
the part list (hiding the testimonial makes the section meaningless, and
dragging it was where a bug lived: `normalizeParts` stripped "above the fold"
from every block on re-read, so a testimonial once moved below the name could
never return). The editor offers two choices instead — which text (testimonial,
key extract, or both) and above or below the name — read and written through
`quoteChoice` / `withQuoteChoice` on the same stored list. `normalizeParts`
(`settleQuote`) keeps the quoted texts on one side and shows the detail's own
text if a list hides them all, and `buildFull` quotes the other text on an item
where the chosen one is empty.
**A section whose Summary is drawn in the full shape takes its Summary
defaults FROM its Full ones** (`SectionParts.summaryFromFull`): the profile and
the recommendation. Two separately derived defaults drifted — the same name
line read "Acme (Manager)" in one detail and "Acme · (Manager)" in the other.
The quote's name line is one reading everywhere (`itemLayout.attributionRuns`:
the name's parts joined with ", ", the rest after " · ", each part with its own
B), and the parts editor offers B on it, since every target now draws it.
**A control is listed only where it changes the document.** The parts editor's
options reach every detail they are shown in: a showcase's chips print on a
Summary line and in a grid cell (`SummaryPart.list`), a language's Europass
levels can join a plain Summary line (`PartDef.gridOnly` keeps them off it by
default), and the skill matrix — a table in every detail, Summary being the
highlighted skills — reads the section's sort, density (cell padding) and
divider (the rule between rows: `skillMatrix.matrixRowStyle`). A section
inheriting the view's "Tabulated" shows as Tabulated (`lib/views/sectionMode`).
An item with nothing to name it by takes the next fact of its anchor chain,
the same chain in both details, and only then a localized "Untitled"
(`xs('untitled')`); a missing description is filled by the short description
unless the view prints that too (`itemParts.withBodyFallback`).
A part on the first line of a summary's Heading can also carry a **tab stop** (`tab`, off by
default): what follows starts in a column that lines up across the section's
items. Columns come from the LIST, not the item, so an item missing a part
still lands the next one in the right column. It is visual only — the ATS
text is unchanged (`tests/summaryTabStops.test.ts` pins that). The preview
lays the columns out for real (a CSS subgrid); the PDF and Word need a number
before layout, so `itemLayout.tabStopsEm` estimates each stop from the widest
entry, erring wide.

`tests/exportVisualParity.test.ts` holds the line: flip each control and assert
the EXACT set of targets whose output moved, so a purely visual choice leaking
into the ATS text fails as loudly as a missing one. Known format limits, both
deliberate: Word draws the section icon from Office 2016 on (its required
raster fallback is blank, because an older Word cannot draw a vector glyph and
a missing icon beats a wrong bitmap), and the ATS text has no chips, so it
keeps the "Skills:" label the chip drops — pick "Inline list" if a Word file
headed for an ATS needs that label too.

**Shared rules for the small things (December 2026).** Reading the adapters
side by side found places where they still disagreed; each is now one rule in
one module: a summary with nothing to print is skipped by all four
(`itemLayout.isEmptySummary` — the section then drops everywhere instead of
leaving an empty heading in PDF/Word and a bare dash in text); a key point's
name and text are joined by `itemLayout.POINT_LABEL_SEP`; a list inside a key
point keeps its markers when folded onto one line (`richText.inlineListMarker`);
the text export places the footer note through `footerLines` like the others;
the PDF prints every run of a summary's text lines; Word puts the photo beside
the name and title only for the `…_of_name` placements; and the languages
summary is one line per language in the preview too (Summary columns lay items
side by side in every target). `tests/exportDivergences.test.ts` pins them.

**A view can order a section its own way (December 2026).** Sort mode
`'view'` ("Custom (this view)", views only — the editor never offers it)
reads `ViewSection.order`, a list of the section's item ids (`lib/views/viewOrder.ts`).
The master order (`sort_order`) stays the default every view inherits, and it
is still needed: Profiles, Key competencies, Languages, References and the
Showcase have no dates to sort by. The list holds every item, excluded ones
too, so re-including one restores its place; an item it does not know goes
right after its nearest master-order neighbour, and a stale id is ignored. It
is untrusted (`normalizeOrder`), and on a section that cannot be hand-arranged
(the bundle- or category-ordered ones) `'view'` reads as the master order.
Arranging a view moves no `sort_order`, so it never renumbers a section the
way a master drag does. `sectionItems` is the one place it applies, so every
export follows it.

**Page breaks and the spill fit (December 2026).** A section can start on a new
page (`SectionStyle.page_break_before`); the text exports have no pages and
ignore it. With the break on, the SPILL FIT (`lib/views/pageBreaks.ts`, on unless
`spill_fit: false`) keeps the sections before it from ending on a page of a few
stray lines: it tightens their spacing a step at a time (`fit_step` on the
resolved style — line height and gaps, never text or font size, at most
`MAX_FIT_STEP`) and keeps a step only if it actually saves the page. Measuring
needs a real layout, and pdfmake's is the only one this app can read back: the
break runs through `pageBreakBefore`, which reports the page each break lands
on. So the PDF fit is exact, and the preview, the HTML file and the Word file
are handed the same steps. Word lays out its own pages and takes only the gaps
(paragraph line spacing there is document-wide), so it is close, not exact. A
section's line height reaches the PDF on a wrapping stack, only when it differs
from the document's. `tests/pdfPageBreaks.test.ts` runs the real pdfmake.

## Word: the look lives in named styles

A `.docx` whose every run states its own font, size and colour cannot be
restyled: changing "Heading 1" in Word does nothing when each heading overrides
it. So the exporter writes the look ONCE, as styles, and a paragraph or run
states only what differs.

- `lib/export/docxStyles.ts` builds the sheet from the VIEW's tokens
  (`cvStyleSheet`) or a letter's (`letterStyleSheet`): Title, Subtitle,
  Heading 1 (section), Heading 2 (item), Body Text, List Bullet, List Number,
  Quote, Hyperlink, and "CV …" / "Letter …" styles for everything Word has no
  name for. It holds data only; `exporter.ts` is its one caller.
- The exporter builds every paragraph and run through `styledPara` /
  `styledRun`, giving the WHOLE look it wants. `paraOptions` / `runOptions`
  return the difference from the style: nothing in the common case, an explicit
  "off" where the style turns something on (the note beside a heading is not
  bold), the document default where the style sets a colour.
- **A section that overrides the view** (its own density, a resized group) gets
  direct formatting on that section alone. That is correct: the style is the
  view's, the override is the section's.
- Section headings are stored as written; capitals are the style's (`w:caps`),
  so they can be switched off in Word. Headings keep with the next paragraph.
- Secondary grey text takes its colour from the character style "CV Subtle
  Text" unless its paragraph style is already that grey (`greyStyle`).
- List markers and item bullets are still text. Real Word numbering would
  remove the markers from the text the parity suites compare; it is a separate
  change if wanted.
- `docProps/core.xml` is replaced (`corePropertiesXml`): a title, the app as
  creator, whole-second timestamps as Word writes them.

**Testing a look** reads the EFFECTIVE document
(`tests/helpers/docxEffective.ts`): each paragraph and run with its style chain
resolved. A test about the styles themselves reads the stored parts. When you
change the exporter, export a set of views before and after and diff the
effective documents: that is how the move to styles was shown to change
nothing visible.
