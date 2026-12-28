---
name: export-pipeline
description: How Resume Studio renders a Resume View — HTML preview, one-click PDF (pdfmake), DOCX, and ATS text/Markdown — and the rules that keep the paths in agreement. Use before changing src/lib/views/viewFilter.ts, src/lib/export/viewHtml.ts, src/lib/export/pdfExporter.ts, src/lib/export/exporter.ts, src/lib/export/viewText.ts, the live preview, or the Export controls in ViewEditor — or when adding a section/field to exports. Covers the section-descriptor catalog, render-path parity, the lazy-load discipline, the `italics` gotcha, and the escaping cross-check.
---

# Export pipeline (HTML preview, PDF, DOCX, text/Markdown)

A Resume View is exported through **independent render paths** that must stay
visually and structurally in agreement. The whole class of export bugs is
"changed one path, forgot the other." Read this before touching any renderer
or the export UI. Pairs with CLAUDE.md §7 (adding a section) and the
security-review skill (escaping).

## 1. The render paths (keep them in sync)

All consume the **filtered** store from `applyView(store, view)` (drops hidden
sections, excluded items, and — if set — non-starred items). Then:

- **HTML** → `lib/export/viewHtml.ts → buildViewHtml()` builds an HTML string, rendered
  two ways: the live preview pane (`<iframe srcDoc={previewHtml}>` in
  `ViewEditor`) and an optional pop-out preview window (`win.document.write`,
  kept in sync while it's open).
- **PDF** → `pdfExporter.ts → exportPdf()` builds a pdfmake document — a
  one-click vector `.pdf` download, no print dialog. Its own render engine, so
  it applies every style control (see visual parity below) without being
  pixel-identical to the HTML preview.
- **DOCX** → `exporter.ts → exportDocx()` builds a `docx` `Document`.
- **Text / Markdown** → `viewText.ts → buildViewText()` / `buildViewMarkdown()`
  for ATS-safe plain formats.
- **Cover letters** → `coverLetter.ts` builds a letter (its own entity, not a
  view section): `resolveLetterParts` is the one shared resolver, feeding the
  plain-text export in that file and the PDF/DOCX letter builders that live in
  the already-lazy `pdfExporter.ts` (`buildCoverLetterPdfDef` /
  `exportCoverLetterPdf`) and `exporter.ts` (`exportCoverLetterDocx`) so they
  ride the pdfmake / docx chunks. It's a **letter layout**, not the CV
  renderer — it reuses only the linked view's resolved fonts/accent, never the
  section catalog. Grounded AI draft in `buildCoverLetterPrompt`.
- **Europass XML** → `exporterEuropass.ts → exportEuropassXml()` emits a
  `SkillsPassport` document, the round-trip partner of `importerEuropass.ts`.
  It is a **targeted-format** path, NOT a general render path: Europass only
  models identity / work / education / languages, so it deliberately covers
  just those and does not read the section catalog. Don't "fix" that by
  mapping projects/courses onto `<WorkExperience>` — it would misrepresent
  them and break the import round-trip. It builds a **DOM tree serialized by
  XMLSerializer**, never XML strings, so escaping is structural (see the
  security note in the file); its regression net is the export→import
  round-trip in `tests/lib/export/exporterEuropass.test.ts`.

Every full render path (plus one more consumer — `getItemTitle` /
`getItemSubtitle` in `lib/views/itemTitle.ts`, which feed the View-editor's item-toggle
list) is driven by a **single section-descriptor catalog**
(`lib/views/sectionCatalog.ts`, one descriptor per section: a `partsDescriptor`
whose `values()` returns the section's part values, **data only**;
`itemParts.buildSummary` / `buildFull` turn them into the `summary()` /
`full()` views through the view's part list). The per-path adapters own
escaping and layout — there are no per-section switch statements left. So
"support a section in exports" means **adding one descriptor and its part
declarations** (`itemParts.SECTION_PARTS`), not editing four renderers. Descriptors do not know which adapter asks — there is no
`ctx.target` (retired December 2026): the layout hints only the paged exports
draw (`titleStyle`, `spacingBefore`) are carried for every target and the
preview and text ignore them. See CLAUDE.md §7 step 7.
(Europass is the exception — a fixed external schema, not the catalog.)

**Content parity is the rule, and it is mechanically enforced.** Every
catalog-driven path states the SAME FACTS — the preview, the PDF, the Word file
and the ATS text differ in how they look, never in what they say. This was
broken in both halves at once: the catalog handed the paged targets fields it
withheld from the HTML shape (team size, allocation, highlights, grades,
credential URLs, referee contact details), and the HTML renderer separately
never drew `plainBody`/`extraLines` at all. A consultant checking the preview
was therefore reading a document that was not the one they sent.

Optional content is now a **per-view choice**: `lib/views/sectionExtras.ts` declares
the groups a section offers, `SectionStyle.extras` records which are on
(normalised at the render boundary), and every group defaults OFF. Two suites
hold it — `tests/lib/views/sectionCatalog.test.ts` (descriptor data equal across targets)
and `tests/exportParity.test.ts` (one view through all five outputs, every fact
found in each). Adding an optional field means adding a group, never a
per-target branch.

**Visual parity is the same rule for STYLE, and it broke the same way.** A view
style control must reach every target that can express it. Seven did not: Skill
tags (chips vs inline), Item dividers (eight choices), Summary layout (six slot
orders), Full-item layout (four), Summaries (free-flowing vs aligned columns),
Section icons, and — Word only — density's line height. All seven moved the
preview alone, which is the worst place for the discrepancy to sit: the preview
is what gets checked before the file is sent.

The structural cause was that each effect was described inside ONE adapter.
The fix puts each description in one module the adapters read:

| Effect | Owner | Adapters read it as |
|---|---|---|
| Summary slot order, quote attribution | `lib/views/itemLayout.ts` | runs / paragraphs / lines |
| A full item's groups, line breaks and emphasis | `itemParts.buildFull` → `ItemView.rows` | each adapter walks the rows, never re-composes the item |
| A summary's groups and lines | `itemParts.buildSummary` → `SummaryView.rows` (read through `itemLayout.summaryRows`) | the same: one line or paragraph per row |
| Text size of a group or summary line | `viewStyle.stepPt` (a step from the body size) | pt / pdfmake `fontSize` / Word half-points |
| Between-items rule | `viewStyle.dividerSpec` | CSS border, pdfmake table hairline, Word paragraph border |
| Skill-chip fill | `viewStyle.tagChipHex` | CSS background, pdfmake run `background`, Word run shading |
| Section heading glyph | `lib/export/sectionIcon.ts` | inline `<svg>`, pdfmake `svg` node, Word SVG picture |

Targets that cannot do alpha take the composited colour (`flattenOnWhite`), so
a rule is the same shade everywhere rather than each adapter guessing. Format
differences BELOW the spec are expected and fine — a short rule is a background
gradient in CSS, a fixed-`widths` table in pdfmake and a one-cell table in Word.
What is not fine is a target having its own opinion about whether the control
applies.

`tests/exportVisualParity.test.ts` enforces it: flip each control, assert the
EXACT set of targets whose output moved. Asserting the exact set (not merely
"something changed") also catches the reverse leak — a purely visual choice
altering the ATS text.

Two deliberate format limits, both commented at the code: Word draws the
section icon from Office 2016 on, its required raster fallback deliberately
blank; and the ATS text cannot draw chips, so it keeps the `Skills:` label a
chip drops. A Word file headed for an ATS should use "Inline list".

**Corollary:** if a section/field renders in one *catalog-driven* path, it renders
in the others (or there's a deliberate, commented reason it doesn't — e.g. the
`skills`/`roles` *registries* are intentionally never exported as their own
sections). Europass is exempt by design — its schema, not our catalog, decides
what it carries.

**Rule: no English literal in a render path.** Anything the *app* supplies
around the user's content is chrome, and chrome is localized — it lands in a
file a client reads. Take the word from `lib/export/exportStrings.ts` (`xs` / `xt` /
`fmtYears`) or from the vocabulary's own home: months + "Present"
(`lib/core/locales.ts`), section headings (`lib/core/sections.ts`), CEFR words
(`lib/editor/cefr.ts`), header field labels (`lib/views/viewHeader.ts`), and the
publication / position / relationship label sets. Never hardcode `'Skills: '`
or `` `${n} yrs` `` inline — that class of literal is exactly what left the app
offering 19 languages while translating 4, and it fails silently because
`resolve()` falls back to English rather than throwing. `tests/localeCoverage.
test.ts` pins every surface against every offered locale; a new locale fails the
suite until it is translated everywhere. Note the plural trap: a count needs
`fmtYears`-style `Intl.PluralRules` handling, not `${n} + unit` (Polish/Russian
inflect the noun by count).

The **editor** is the other side of that boundary and stays English — see
CLAUDE.md §12. Don't import `exportStrings.ts` from `components/`.

## 2. DOCX + PDF specifics

- **Both are lazy-loaded.** `useViewExport` (and `CoverLettersEditor`) does
  `await import('…/lib/export/exporter')` / `…/lib/export/pdfExporter` on click. The
  `docx` library is ~378 kB; pdfmake is ~950 kB plus one module per font family
  (Roboto alone is ~835 kB — 0.3 dropped the single `vfs_fonts` bundle, so each
  family is its own chunk and any one of them folding into the entry is a bigger
  regression than the whole library was). **Never statically import
  `exporter.ts`, `pdfExporter.ts`, or `pdfmake` from an always-loaded module** or
  they rejoin the initial bundle. `npm run check:bundle` asserts exactly this
  after a build — it lists each chunk that must stay lazy and fails if one is
  gone, which is stricter than eyeballing `npm run build`'s output.
- **`italics: true`, not `italic`.** The `docx` `TextRun` option is `italics`.
  Easy typo; `tsc` catches it, but know it.
- **`docx` XML-escapes `TextRun` text automatically** — the DOCX path is
  XSS-safe as long as content goes through `TextRun`. Do **not** hand-roll an
  XML/OOXML string emitter; if you ever do, it needs its own escaping. The PDF
  path likewise consumes a pdfmake object tree, never markup strings.
- **Style comes from `viewStyle.ts`, not constants.** All three document paths
  resolve the view's style through `withDefaults` → `withResolvedFonts` →
  `deriveTokens` (colors sanitised, enums coerced, fonts from the catalog).
  PDF can't embed arbitrary fonts, so each family maps onto a pdfmake
  standard-14 base font; brand defaults are the Cartavio tokens (see the
  cartavio-brand skill). **A standard-14 font encodes Windows-1252 only**, so
  every PDF doc definition goes through `pdfFontFallback.withUnicodeFallback`,
  which sets any text node it cannot encode in the embedded Roboto (Polish,
  Russian and Ukrainian printed as garbage under twelve of fourteen fonts
  before). A new glyph in export chrome (a bullet, a separator) must exist in
  Roboto — `▪` does not, which is why the square bullet is `■`.
  `tests/pdfUnicodeFonts.test.ts` pins both.
- `view.template_id` seeds a named **export template** (`lib/views/viewTemplates.ts`)
  — style/header/footer + section detail presets. It's applied at view-edit
  time, not at render; the renderers see only the resulting concrete config.

## 3. HTML specifics (`lib/export/viewHtml.ts`) — escaping is mandatory

This path builds HTML by **string concatenation**, so every interpolated value
MUST be escaped. This is a security boundary, not a nicety — see the
security-review skill for the full rationale (imported content → preview/export
→ XSS → drive the API as the user via the session cookie).

- Every `${...}` that lands inside `<...>` goes through `escapeHtml(...)`
  (from `shared/plainText.ts`; `viewHtml.ts` re-exports it, but a first-load
  module imports it from `shared/` so it does not pull the renderer into the
  initial bundle), and description-shaped fields through
  `renderRichHtml`. `resolve()` returns raw text and does **not** escape.
- `buildViewHtml` emits a `<meta http-equiv="Content-Security-Policy">`
  defence-in-depth header. Keep it. Any *new* document/popup/iframe you open
  gets the same escape + CSP treatment.
- The **pop-out preview** is `window.open()` + `document.write(previewHtml)` →
  pop-ups must be allowed; the user gets an inline error if blocked. (PDF is a
  plain download — no popup involved.)

## 4. Adding a section or field to exports

1. Add (or extend) the **one descriptor** in `lib/views/sectionCatalog.ts` —
   a `partsDescriptor` whose `values()` returns the part values — and declare
   the section's parts in `lib/views/itemParts.ts → SECTION_PARTS` (the
   default part list is derived from that entry; without it the descriptor has
   nothing to render from) and its title/subtitle in `lib/views/sectionTitles.ts`.
   `buildFull` / `buildSummary` assemble the views. Descriptors return
   **data only**; never build markup in a descriptor (the adapters own
   escaping). A descriptor never knows which adapter asks; a field that only
   some views should carry is an `extras` group, and an item's arrangement is
   its part list (`itemParts`). The MCP side mirrors the part keys
   (`server/mcp/viewFormat.ts → PART_KEYS`) and must offer every template
   field; `tests/mcpMirrors.test.ts` fails until it does.
2. Confirm the section is in `SECTIONS` with a `storeKey` and reaches views
   via `isExportableSection` + `normalizeViewSections`; give it a
   `defaultViewDetail` if it shouldn't start as `full`.
3. A new *localized chrome string* goes in `lib/export/exportStrings.ts` (or the
   vocabulary's own home) with all 15 locales — `localeCoverage.test.ts`
   fails otherwise.
4. Respect `disabled`, exclusion, and `starred_only` by consuming the
   filtered store from `applyView` — don't re-read `store` directly.
5. Eyeball all four outputs (preview, PDF, DOCX, text) — one descriptor
   feeds them, but layout quirks are per-adapter.
6. Added a view STYLE control (or a section-style, header or footer key)?
   Describe its effect in one shared module and wire all four adapters to it.
   `tests/exportCapabilities.test.ts` holds a table TYPED against
   `ViewStyle`, `SectionStyle`, `ViewHeaderConfig` and `ViewFooterConfig`:
   the typecheck fails until the new key has an entry saying which targets it
   must move (or which suite covers it, and why this harness cannot). A control
   that moves only the preview is the defect that suite exists for.

## 5. Test discipline

- `tests/lib/export/exporter.test.ts` (jsdom) — **structural smoke**, not byte-exact:
  the blob starts with the ZIP magic `PK\x03\x04`, contains `word/document.xml`
  + `[Content_Types].xml`, a bigger input yields a bigger file, excluded items
  are absent, and only `include_in_exports` references appear. Stub
  `URL.createObjectURL` and mock the anchor `click`.
- `tests/lib/views/viewFilter.test.ts` — `applyView` filtering (sections/exclusions/
  starred), `buildViewHtml` content, and the **HTML-escaping (XSS) canary**.
  That XSS test is the regression net for the whole string-HTML class — never
  delete or weaken it.
- `tests/lib/export/pdfExporter.test.ts` + `tests/lib/export/viewText.test.ts` — same
  structural-smoke idea for the other two paths.
- `tests/exportParity.test.ts` — one view through all five outputs; every
  fact reaches every one. `tests/exportVisualParity.test.ts` — the same idea
  for STYLE, with the cases whose shape is worth naming; `tests/exportCapabilities.test.ts`
  is the exhaustive, typed floor under it (every config key, the exact set of
  targets it moves). The section lists in `previewParity` and
  `viewContentCoverage` are DERIVED from `SECTIONS`, with a guard that the
  fixture prints something in each.
- After any change: `npm run typecheck && npm test && npm run build` (the build
  is the only check that proves the lazy chunks are still split).

## 6. When you touch this — checklist

1. Changed one render path's layout? Mirror it in the others (or comment why
   not). If it is driven by a view STYLE control, the description belongs in
   one shared module (`itemLayout` / `viewStyle` / `sectionIcon`) that all
   four adapters read — not in the adapter you happened to be editing — and
   it needs a row in `exportVisualParity.test.ts`.
2. Added a section? One descriptor in the catalog + the §4 steps.
3. Touched `viewHtml` string HTML? Every interpolation escaped? Run the XSS
   test.
4. Touched `exporter.ts`/`pdfExporter.ts` imports? Re-run `npm run build`;
   confirm the `exporter-*.js`/`pdfmake-*.js` chunks are still separate and
   initial JS didn't balloon.
