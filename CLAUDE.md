# Resume Studio: project guide for Claude Code

Read on every session. This file holds the **rules**, one bullet each, with at most
one sentence on what it prevents. Explanation lives in the section's **Detail:** doc;
the incident behind a rule lives in `.claude/decision-log.md` (load it only to change
that rule); `knowledge.yaml` indexes every doc. **Adding a rule:** one or two lines in
the right section, explanation in its detail doc, story in the decision log with how
the cause was measured. Keep the section numbers: code cites them (`npm run check:arch`
fails on a § that does not exist).

## 1. What this is

A web app for keeping **one master resume across languages** and extracting
**targeted variants** (Resume Views). The consultant edits once, sees any field in two
languages side by side, and exports `.docx`, `.pdf`, ATS text/Markdown, Europass, JSON
Resume or HTML through a view. Also: multi-resume, 15 locales, shared registries, cover
letters, BYO-LLM assists (§15), imports, a desktop build with sync and auto-update
(§14), accounts (§16) and external agents over MCP (§17).

- **Router:** hand-rolled History API hook (`src/lib/core/router.ts`). The URL is
  canonical; `EditorRoute` syncs URL→store, then store→URL (the order is load-bearing).
- **Back restores where you were:** the UI snapshot on each history entry is stamped
  continuously, never at `navigate()` time; restore uses `openItem`, not `setExpandedItem`.
- **A resume's URL is derived from the header email, never stored** (`lib/core/resumeSlug.ts`);
  the UUID stays a working address, rewritten in place. **An ambiguous slug resolves to
  nothing** (the picker), never to a guess.
- **Navigation is real links** (`<Link>`): anything a nav item does besides navigating
  checks `isPlainLeftClick` first; nav items never call `setActiveSection`.

**Detail:** `.claude/architecture/feature-summary.md`; `.claude/feature-map.md` (what exists).

## 2. Stack and conventions

| Layer | Choice | Rule |
|---|---|---|
| Runtime | **Node 24+**, hard floor | `node:sqlite` is flagged on 22 and below; `engines`, CI and `build-desktop.mjs` enforce it |
| Build | Vite 8 (Rolldown) | run `npm run build` after substantial changes: it catches what tsc misses |
| UI / State | React 19 + TypeScript strict; Zustand, one store | `src/store/useStore.ts` (§7) |
| Persistence | Express + `node:sqlite` | `server/persistence/sqlite.ts` is the only module that touches it (§8) |
| Tests | Vitest (+ jsdom), Playwright | §10 |
| Icons | lucide-react | import each icon by name, never `import * as` (~700 kB) |
| DOCX / PDF | `docx` / `pdfmake` | **lazy-loaded**; never import `lib/export/exporter` or `lib/export/pdfExporter` statically |
| Drag-and-drop | `@dnd-kit/core` + `sortable` | pointer + keyboard sensors |
| Styling | inline `<style>` per component + CSS custom properties | no Tailwind, no CSS-in-JS (§6) |

### Code rules
- **No `any`** except at truly unknown shapes (raw imported JSON): `unknown`, then narrow.
- **No default exports** in `components/`, `lib/`, `store/` (ESLint); `main.tsx` and `App.tsx` excepted.
- **No `process.env` in client code.** Server code reads env only through `server/platform/runtimeConfig.ts`.
- **A map lookup on a key that came from DATA goes through `shared/lookup.ts`**, never
  `MAP[key] ?? fallback` (`toString` returns a function); the server uses `Object.hasOwn`.
- **No raw control character in a string literal**: write `\u0000` (a raw NUL makes git treat the file as binary).
- **Never regenerate `package-lock.json` with `--legacy-peer-deps` or `--force`**: `npm ci` rejects it.
- **Comments are sparse, WHY-only, never narrate the edit**; no commented-out code, no
  end-of-line comments (`.claude/skills/code-comments.md`).
- **Check a Lucide icon exists** before using it (`IdCard` does not; use `SquareUser`).
- **The `docx` library uses `italics: true`**, not `italic`.
- **Before adding a dependency**, check the bundle size; if it is used in one place, lazy-load it.

### Accessibility (hold these when touching UI)
- Every form control has a programmatic name; `DualField`/`RichField` name each column
  `"<label> (<locale name>)"` and set `lang`.
- Async status is a live region (`role="status"` progress, `role="alert"` failure), never
  conditionally unmounted (`SaveStatus` stays mounted).
- A titled dialog is `components/ui/ModalShell` through `components/ui/useDialog.ts`, with
  `aria-modal` and `overscroll-behavior: contain`.
- No `transition: all`. Reduced motion, the focus ring and the `forced-colors` outline are
  global in `index.css`; never a per-component copy.

### Gates
- All must be clean before a commit: `lint`, `check:text`, `check:arch`, `check:env`,
  `typecheck`, `test`, `build`, `check:bundle`; `npm run verify` runs them in CI order, the
  suite under coverage. Mutation testing is a pre-release audit, not a gate.
- Lint fails on any warning and on an unused disable directive; every ESLint rule enforces
  a rule here or a bug class types cannot see, and a rule that is OFF says why in
  `eslint.config.js`.

**Detail:** `.claude/architecture/quality-gates.md` (what each rule, gate and suite guards).

### Naming
- `PascalCase.tsx` components, `camelCase.ts` libraries; types `PascalCase`, no `I` prefix.
- Store actions are imperative verbs (`addItem`, `moveItem`, `replaceData`).
- Locale codes follow CVpartner where compatible (`en`, `no`, `se`, `dk`); `int` becomes `en` on import.

## 3. Architecture

Read **`.claude/architecture/architecture-map.md`** before adding or looking for a module.
A new module under `shared/`, `src/lib/`, `src/store/`, `server/`, `scripts/` or the top
of `src/` needs a bullet under its own folder there, or `npm run check:arch` fails.

### Layers (ESLint enforces them)
1. **`shared/types/`** has zero runtime imports.
2. **`shared/`** imports neither `src/` nor `server/`, and no DOM or Node API (ES2020).
3. **`lib/`** is pure logic, no React (`core/router` excepted); it may not import
   `components/` or `store/`.
4. **`store/`** owns mutable state; it may not import `components/` except `ui/ConfirmDialog`.
5. **`components/`** read the store and call actions. **A computation longer than one
   line goes in `lib/`.**

## 4. The data model

`shared/types/` is the source of truth. Do not change a shape without reading the detail doc.

- **Every translatable field is a `LocalizedString`.** **Never read `value[locale]` in a
  component; go through `resolve()`** (`lib/core/locales.ts`).
- **Dates:** `YearMonth = { year, month | null }`; `end: null` = ongoing.
- **Editor-only fields are never exported:** the shared `category` vocabulary
  (`lib/editor/courseCategories.ts`) and every section's type **Filter** stay in the editor.
- **Rich text has ONE kind of line break:** after `sanitizeRich` the root holds only `<p>`,
  `<ul>`, `<ol>`, and a break is a paragraph boundary except inside an `<li>`. Enter and
  Shift+Enter both go through `exec('insertParagraph')`; the gap is one number, `PARA_GAP_LINES`.
- **Registries** (`skills`, `roles`, `industries`, `skill_categories`) are per resume,
  referenced by id. **Deleting an entry removes every reference in one undo step**
  (`removeRegistryEntry`). Link names are snapshots taken at link time. Skill category =
  showcase group: one concept, never split.
- **The shared registry's match key is derived from the name, never read from a file**
  (`shared/skillKey.ts → registryKeyOf`), and two entries that share one both stay: resumes
  link to them by id.
- **A profile (`KeyQualification`) is one package** (title, introduction, description,
  ordered competency bundle). **A view presents exactly ONE profile**
  (`shared/viewProfile.ts → selectedMasterOf`) in bundle order; the profile section never
  prints the introduction.
- **A view overrides its profile part by part** (`ResumeView.profile`), each override
  keeping its `base` so profile changes are shown, never applied silently. Read it through
  `shared/viewProfile.ts`.
- **Resume Views** select, order and exclude; they never rewrite text.
  `lib/views/viewFilter.ts → applyView()` produces the store every renderer uses.
- **Sub-collections bound to a parent are embedded arrays**, never tables; competencies are
  the exception (a shared library referenced by id).
- **`disabled: true`** excludes from all exports (soft delete); **`starred: true`** is
  featured ordering (`starred_only`).

**Detail:** `.claude/architecture/data-model.md`.

## 5. Multi-language UI: the dual-view pattern

The most important UX requirement: **every translatable field renders as two inputs side
by side**, primary left, secondary right.

- **Every component that touches a `LocalizedString` uses `DualField`** (or `RichField`),
  never a single input bound to one locale. Callers pass only the value and a setter.
- `primaryLocale` / `secondaryLocale` (null = one column) live in the store, independent
  of `resume.supported_locales`.
- The secondary column has the cyan tint and the translation assists: **Copy** (no
  network) and, with a backend, **Draft** (review required).
- In two-language mode the open card widens (`.ec-wide` on `EditorCard`).

## 6. Design tokens and styling

- **Tokens are CSS custom properties in `src/index.css`**; do not introduce colours
  casually (brand: `.claude/skills/cartavio-brand.md`).
- **Each component owns its CSS in an inline `<style>` block** (pattern: `DualField.tsx`).
  The only shared classes live in `index.css` (`.check-row`, `.skip-link`, `.sr-only`,
  `.pf-*`, `.ta-*`, and the editor scaffolding `.section-pane`, `.editor-block*`,
  `.sub-*`, `.skill-chip*`), and `.pf-*` must stay there.
- **Text colours come from AA-verified tokens**, checked on all three surfaces. Never
  `--secondary-ink` for text (use `--secondary-ink-text`), **never dim text with
  `opacity`**, and `--gold` is an indicator colour only.
- **Minimum text size is 11px** (ESLint). **Fonts are self-hosted**; never a fonts CDN.
- **View fonts** are a catalog id or `'inherit'`, resolved at each export boundary
  (`viewStyle.withResolvedFonts`). **Do not bundle new font binaries** without asking the owner.

**Detail:** `.claude/skills/cartavio-brand.md` (contrast, surfaces);
`.claude/architecture/views-and-exports.md` (view fonts in PDF and Word).

## 7. The store

> Before changing `src/store/**`, `lib/sync/localCache.ts`, or the auto-save / boot /
> undo flow, read `.claude/skills/store-and-persistence.md`.

- **Use the generic CRUD actions** (`addItem`, `updateItem`, `removeItem`, `moveItem`,
  `reorderItem`), never a custom mutation per section. `addItem` opens the new card;
  pass `{ open: false }` for a registry entry created from inside another editor.
- **`loadStore` is I/O** (resets `mutationCount`, runs `migrateStore()`); **`replaceData`
  is an in-app rewrite** (bumps `mutationCount`, never migrates). `loadStore` for an in-app
  rewrite silently skips undo and may never save.
- **Every mutating action goes through the private `mutate()` helper** (return `null` for
  a no-op); a raw `set()` is invisible to auto-save and undo.
- **The undo stack clears whenever `mutationCount` goes backwards** (a load) **or a
  document merges in another side's changes** (`replaceData(doc, { rebase: true })`).
- **The editor's sort mode is a persisted display preference**, never in `data`; a save
  writes ONE section, never the tab's whole map.
- **A reorder that cannot move anything changes nothing**, and **a reorder index is a
  position in the list the user is LOOKING at** (pass `visibleIds`).

**Detail:** the store skill; `.claude/architecture/editor-sort-and-reorder.md`.

### Adding a new section
1. Add the array to `ResumeStore` in `shared/types/store.ts`.
2. Add the empty array to `emptyStore()` and `freshStore()` in `lib/core/freshStore.ts`, and
   its empty item to `shared/itemTemplates.ts` (every new item is `newItem(section, id)`).
3. Add an entry to `SECTIONS` in `lib/core/sections.ts`; if it is edited on another
   section's page, extend `canonicalSectionKey()`.
4. Add its icon to `Sidebar.tsx`'s `ICON_MAP`.
5. Wire the editor into `App.tsx`'s `EditorRoute` switch; new modules need their map bullet (§3).
6. Sortable by `sort_order`: wrap the cards in `<SortableList>`; otherwise pass
   `sortable={false}` to each `EditorCard`.
7. Exportable: add **one descriptor** to `lib/views/sectionCatalog.ts` (`partsDescriptor`:
   part VALUES only, **data only**), declare its parts in `lib/views/itemParts.ts →
   SECTION_PARTS` and its title in `lib/views/sectionTitles.ts`; adapters escape
   (`shared/plainText.ts`). What a section prints is decided once
   (`lib/views/sectionBody.ts`); a synthetic section is declared once in
   `lib/views/viewSectionPlan.ts`. Read the export-pipeline and security skills.
8. A configurable style/header field on a view is untrusted-import surface: sanitise it at
   the render boundary (`deriveTokens`, `withHeaderDefaults`) and add a breakout test.
9. Sortable by something other than `sort_order`: wire it into `lib/editor/sectionSort.ts`.
10. Offer it to agents (§17): text fields in `shared/cvFields.ts`, plain fields in
    `server/mcp/scalars.ts`, the empty item in `server/mcp/itemSpecs.ts`, part keys in
    `server/mcp/viewFormat.ts → PART_KEYS`; `tests/mcpMirrors.test.ts` fails on a field or
    part offered nowhere.

### Exports: one set of facts, one set of looks
Optional facts are chosen per VIEW, never per target; a style control reaches every target
that can express it; page breaks measure on the real PDF layout.
- **A Word export's look lives in named styles** (`lib/export/docxStyles.ts`): build every
  paragraph and run through `styledPara` / `styledRun`, never `new TextRun` with its own
  font, size or colour, or the file can no longer be restyled in Word.
**Detail:** `.claude/architecture/views-and-exports.md` (read it before changing a renderer).

## 8. Persistence

> The store skill carries the route grammar, the boot and save sequences and the
> offline/conflict machinery.

- **Source of truth is SQLite** (`server/persistence/db.ts`, a `version` token per row);
  **localStorage** holds one pending record per resume (`lib/sync/localCache.ts`).
- **A 409 is not a conflict by itself**: a three-way merge (`lib/sync/threeWayMerge.ts`)
  applies non-overlapping edits silently; only a value both sides changed reaches
  `ConflictModal`, decided per value on top of the merged document.
- **One save is in flight at a time**, never aborted; a 409 merges against the store as it
  is NOW; failed saves retry with backoff, a 413 never.
- **The merge base is held in memory only**, and **array order is not merged**.
- Sync decisions are pure functions in `lib/sync/syncEngine.ts`.
- **Snapshots** are stored image-free, with a separate cap for states something REPLACED;
  a restore goes through `replaceData`, so it is undoable.
- **A backup download carries no identity** (loading it creates a new resume); sync-folder
  files carry identity and merge by id (§14).
- **`migrateStore()` (`shared/migrate.ts`) is the single choke point** for outside data
  (editor `loadStore`, server `getResume`); it is total and idempotent, a malformed write
  gets 422, and **the shape is bumped only for structural migrations**. Never copy the
  version number into docs.
- **Translation goes through `POST /api/translate`** (keys stay server-side; drafts are
  review-required); locale maps track all 15 locales, and **the `llm` prompt never names
  the wrong language**.

**Detail:** `.claude/architecture/data-model.md`, `.claude/architecture/translation.md`.

## 9. Imports

> Read `.claude/skills/cvpartner-import.md` before touching `importer.ts` or `migrate.ts`.

- CVpartner locales are detected by content scan (two value shapes, unreliable
  `language_codes`). **Never change that detection casually.**
- Changing the importer means adding a row to `tests/lib/import/importer.test.ts`.
- **Bulk add** (`lib/import/bulkImport.ts`) adds to ONE content section, checked against
  the current one, applied through `replaceData`.

## 10. Testing

> Before writing tests or doing QA, read `.claude/skills/software-testing.md`.

- Pure logic → `tests/lib/<area>/`; store → `tests/store.test.ts` (with a no-op
  assertion); component → `tests/components/<Name>.test.tsx`; server → `tests/server/<area>/`.
- Default env is `node`; component tests opt in with `// @vitest-environment jsdom`.
- **Component `<style>` blocks are inert under jsdom** unless the file calls `enableComponentCss()`.
- **A test that times out only under load: profile it before touching any timeout.**
- `resetStore()` (`tests/helpers/store-reset.ts`) in `beforeEach`; **use the fixtures in
  `tests/fixtures.ts`**, never inline link literals.
- Server tests: `createResumeDb(':memory:')`, `vi.stubEnv`, supertest over `createApp()`.
- Keep E2E thin: happy paths only.

**Detail:** `.claude/architecture/quality-gates.md`.

## 11. Operations

```
npm run dev            # client (Vite, 5173) + server (Express, 3001)
npm run verify         # every gate, in CI order, the suite under coverage
npm test               # vitest run                npm run test:e2e   # build + Playwright
npm run build          # production build          npm start          # production server
npm run test:mutation  # Stryker, pre-release audit (module names after --)
npm run desktop        # desktop launcher from source; build:desktop = the release/ folder
```

- **Verifying a change:** `npm run verify`, then click through the affected UI. Before
  committing HTML/string templating, server, auth, persistence, import or export changes,
  run the security skill (`.claude/skills/security-review.md`).
- An injected `PORT` is the CLIENT's port; move the API with `RESUME_SERVER_PORT`.
- Every response carries CSP and the security headers (`server/app.ts`). A production
  server runs open only with `RESUME_REQUIRE_ACCOUNTS=0`, and then on loopback.
- CVpartner project skills may have proficiency 0 throughout; don't assume non-zero.

**Do not change without good reason:** the dual-view pattern (§5), the shared registry
design, the CVpartner locale detection, the `loadStore`/`replaceData` split (§7), the lazy
export chunks.

**Detail:** `package.json` scripts; `.claude/architecture/accounts-and-authorization.md`
(deployment env, rate limits, sessions); `.claude/skills/store-and-persistence.md` (dev server).

## 12. Future work

**Everything not built is in `plans/open-items.md`**, including the CLOSED decisions:
read it before proposing anything. A plan whose work has shipped is deleted; what shipped
is in `.claude/feature-map.md`.

- **UI chrome is English-only, permanently**; **export chrome is localized** for all 15
  locales (ESLint keeps `lib/export/exportStrings.ts` out of `src/components/**`).
- **No application/tender log** or pipeline features; **no native SQLite driver**.

## 13. Working in this repo

- **Read the file before editing it.** `shared/types/` answers "what fields exist".
- `knowledge.yaml` declares every doc (no hand-kept dates); add a unit when you add a doc.
- Pass `sortable={false}` to an `EditorCard` that cannot be reordered (it shows a handle anyway).
- A large or many-file request: propose a plan first.

## 14. Desktop build and cross-computer sync

Read **`.claude/architecture/desktop-and-sync.md`** before touching `server/desktop/`,
`server/sync/`, `server/update/`, `server/webhost/` or `server/platform/settings.ts`.

- **Two server entries, one app**: `server/index.ts` and `server/desktop/launcher.ts` both
  call `createApp()`. **The launcher is bundled to CJS**: no `import.meta`/`__dirname` in
  launcher code; keep the guards in app.ts/db.ts.
- **Sync = one JSON file per resume; identity is the id INSIDE the file**, newest
  `saved_at` wins, every inbound path merges by id, deletions travel as tombstones, and a
  write pass never writes over a newer or unreadable file. **Never put the live SQLite DB
  in a sync folder.**
- Live sync runs both ways while the app runs; the open editor offers a reload only when it
  has no local edits.
- **Machine settings are desktop-only** (a hosted owner edits `OWNER_EDITABLE_KEYS`); on a
  server read presence from the RAW `settings.json` parse. Settings reach code through the
  environment, read at call time (`runtimeConfig.ts`).
- **Every update is signed**; a staged build must be the advertised version and newer, and
  nothing run elevated is read without a hash check. Never branch the runtime per build.
- **A release ships the platforms that built, each whole or absent**; a failed job is re-run,
  which adds its platform, never re-tagged (`RELEASING.md`). **A published version is the git tag**; only CI may set
  `RESUME_BUILD_CHANNEL=release`.
- Shutdown order: `tray.kill()` → `flushBackup()` → `closeDefaultDb()` → `server.close()`.

## 15. The advanced assists

Read **`.claude/architecture/advanced-assists.md`** before adding or changing an assist.

- **The gate is declared, never sniffed** (`llm_high_end`, enforced in `AdvancedAssistCard`
  and by a 403); without it the Run button is absent and copy-prompt / paste-reply remains.
- Build advisors on `shared/cvFields.ts` (identity is never rewritten) and
  `lib/ai/advanced/cvDigest.ts` (raw locale slots, never `resolve()`).
- **Drafts never save**: review, tick, apply through `replaceData` as one undo step,
  skipping a field edited since the run STARTED (the run's own baseline, never the live store).
- **A rewrite is offered only for text the model saw in full**, in the language it is
  working on; a recommendation's words are never rewritten.
- **A prompt never names a client the document hides**, and names its language in words
  (`shared/languageNames.ts`), never by a locale code.
- **No invented facts**: unknown references are dropped with a note, and a quote is
  evidence only if it occurs in the text the run was SENT (`quoteCheck.quoteOccurs`).
- **Findings never carry replacement text**; a finding's Suggest a fix is its own writing pass,
  shown only that item and validated as proposals (`lib/ai/advanced/findingFix.ts`).
- Runs live in `store/useAdvisors.ts` (never saved, synced or undone) and keep the RAW reply;
  a run can be cancelled, and a reply the provider cut off says so (`truncated`).
- **"Local" is where the text goes**: derived from the endpoint host AND the model (an
  Ollama `-cloud` model is not local), failing closed.
- Registry hygiene is proposal-only; the ATS audit's pass 1 needs no model.

## 16. Accounts and authorization

Read **`.claude/architecture/accounts-and-authorization.md`** before touching
`server/auth/`, the query layer in `server/persistence/db.ts`, or any route returning
resume data.

- **Auth mode is derived from state, never declared** (open / token / accounts / setup).
  The desktop build is `open`; **a production server starts in `setup`**; an open SERVER
  refuses settings writes. Owner-only routes use `ownerOnly`.
- **The accounts store is per app** (`createApp` builds its own); never a module-level one.
- **`server/auth/access.ts` is the ONE place that decides read/write**; a row that is not
  visible answers 404, never 403. Never weaken `tests/server/scoping.test.ts`.
- **One reset redemption** (`POST /api/users/reset`), which ends every session; `/forgot`
  answers identically in every case.
- The `Secure` cookie flag follows the CONNECTION, never `NODE_ENV`.
- scrypt is async-only; a locked hash costs what a real one does; a password change clears
  recovery codes.
- No CV content is ever emailed; `author` on an import is descriptive, never authorising.

## 17. External agents over MCP

Read **`.claude/architecture/mcp-agents.md`** before touching `server/mcp/`,
`server/agents/`, `server/routes/agents.ts` or the inbox.

- **An agent may ADD; only a person may REPLACE or REMOVE.** `server/mcp/ops.ts` classes
  every op and the token tier decides; an item is the agent's own only while it is as the
  agent left it.
- **What is absent is the point**: no tool deletes a resume or an item outright, changes
  ownership, visibility or settings, removes a language, or restores a snapshot. `tests/server/mcp.test.ts`
  pins the tool list.
- **Every tool description stays under 2,048 characters**: Claude Code cuts the rest silently, and
  an op past the cut does not exist for the agent. A new op is one entry in `server/mcp/opDocs.ts`.
- **Every field the editor shows is offered to agents**; `tests/mcpMirrors.test.ts` fails on a
  template field, part key or view setting offered nowhere.
- No whole-document writes; every patch is compare-and-swap (`shared/agentPatches.ts`);
  plain text in, never markup.
- `/mcp` takes agent tokens only, off unless `mcp_enabled`; a grant narrows, never widens.
- Applied-but-unreviewed additions stay flagged until a person looks.
- **Every inbox change can be decided by itself**; one that builds on an undecided earlier
  change waits, never goes stale. A decision lands only after the server's list is re-read,
  and an acceptance the server refuses is taken out of the resume again.
- **A view-scoped token reads what the view shows, never the owner's notes on it** (purpose,
  exclusions, style, header, footer).
