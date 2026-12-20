# Resume Studio: project guide for Claude Code

Read on every session. This file holds the **rules**: each is a bullet, stated
first, with at most one sentence on what it prevents. Detail lives in the doc each
section points to (**Detail:**), and the incident behind a rule lives in
`.claude/decision-log.md`, loaded only when you are about to change that rule.
`knowledge.yaml` indexes every doc.

**Adding a rule:** one or two lines in the right section below. A longer
explanation goes in that section's detail doc; a story of how it was found goes in
the decision log with how the cause was measured. Keep the section numbers: code
comments cite them (`npm run check:arch` fails on a § that does not exist).

## 1. What this is

A web app for keeping **one master resume across languages** and extracting
**targeted variants** (Resume Views) for different audiences. The consultant edits
once, sees any field in two languages side by side, and exports `.docx`, `.pdf`,
ATS text/Markdown, Europass, JSON Resume or HTML through a view.

One line of everything else: multi-resume, 15 locales with dual-column editing,
shared registries, cover letters, BYO-LLM assists in two tiers (§15), imports, a
desktop build with sync and auto-update (§14), accounts (§16) and external agents
over MCP (§17).

- **Router:** hand-rolled History API hook (`src/lib/core/router.ts`, no dependency).
  The URL is canonical; `EditorRoute` syncs URL→store, then store→URL (the order is
  load-bearing).
- **Back restores where you were:** each history entry carries a UI snapshot (scroll +
  expanded card), stamped CONTINUOUSLY, never at `navigate()` time, because
  `setActiveSection` clears `expandedItemId` before navigation runs. Restore uses
  `openItem`, not the toggling `setExpandedItem`.
- **A resume's URL is derived from the header email, never stored**
  (`lib/core/resumeSlug.ts`): `sveins@gmail.com` → `/r/sveins-gmail`, the TLD added
  on collision, the UUID when there is no usable email. The UUID stays a working
  address and is rewritten in place (replace, never push). **An ambiguous slug
  resolves to nothing** (the picker), never to a guess: the wrong person's CV is
  worse than a bounce.
- **Navigation is real links:** every sidebar item is an `<a href>` via `<Link>`, so
  Ctrl/Cmd-click and middle-click open a new tab. `<Link>` intercepts only the plain
  left-click; anything a nav item does besides navigating (closing the mobile drawer)
  must check `isPlainLeftClick` first, or opening a second tab also moves this one.
  Nav items never call `setActiveSection`: the URL⇄store effect owns that.

**Detail:** `.claude/architecture/feature-summary.md` (features, AI wire protocols);
`.claude/feature-map.md` (what exists, by area).

## 2. Stack and conventions

| Layer | Choice | Rule |
|---|---|---|
| Runtime | **Node 24+**, hard floor | `node:sqlite` is flagged on 22 and below; `engines`, CI and `build-desktop.mjs` enforce it |
| Build | Vite 8 (Rolldown) | run `npm run build` after substantial changes: it catches what tsc misses |
| UI | React 19 + TypeScript strict | |
| State | Zustand, one store | `src/store/useStore.ts` (§7) |
| Persistence | Express + `node:sqlite` | `server/persistence/sqlite.ts` is the only module that touches it (§8) |
| Tests | Vitest (+ jsdom), Playwright | §10 |
| Icons | lucide-react | import each icon by name, never `import * as` (~700 kB) |
| DOCX / PDF | `docx` / `pdfmake` | **lazy-loaded**; never import `lib/export/exporter` or `lib/export/pdfExporter` statically |
| Drag-and-drop | `@dnd-kit/core` + `sortable` | pointer + keyboard sensors |
| Styling | inline `<style>` per component + CSS custom properties | no Tailwind, no CSS-in-JS (§6) |

### Code rules
- **No `any`** except at truly unknown shapes (raw imported JSON): use `unknown`, then narrow.
- **No default exports** in `components/`, `lib/`, `store/` (ESLint); `main.tsx` and `App.tsx` are the entry points.
- **No `process.env` in client code.** Server code reads env only through `server/platform/runtimeConfig.ts`.
- **A map lookup on a key that came from DATA goes through `shared/lookup.ts`**, never
  `MAP[key] ?? fallback`: `toString`/`constructor` return a function, which `??` passes
  through. The server uses `Object.hasOwn` (it targets ES2022).
- **No raw control character in a string literal**: write `\u0000`. A raw NUL makes git
  and grep treat the whole file as binary, hiding the change from review.
- **Never regenerate `package-lock.json` with `--legacy-peer-deps` or `--force`**: `npm ci`
  rejects the result and CI fails at Install. The jsx-a11y peer is pinned in `overrides`.
- **Comments are sparse, WHY-only, never narrate the edit**, no commented-out code, no
  end-of-line comments. Full rules: `.claude/skills/code-comments.md`.
- **Lucide icons:** check the icon exists before using it (`IdCard` does not; use `SquareUser`).
- **The `docx` library uses `italics: true`**, not `italic`.
- **Before adding a dependency**, check the bundle size; if it is used in one place, lazy-load it.

### Accessibility (hold these when touching UI)
- Every form control has a programmatic name (`htmlFor`/`useId` or `aria-label`).
  `DualField`/`RichField` name each column `"<label> (<locale name>)"` and set `lang`.
- Async status is a live region: `role="status"` for progress, `role="alert"` for
  failures. Never conditionally unmount a live region (`SaveStatus` stays mounted).
- A titled dialog is `components/ui/ModalShell` and goes through
  `components/ui/useDialog.ts` (initial focus, Tab trap, Esc, focus restore) +
  `aria-modal` + `overscroll-behavior: contain`.
- No `transition: all`; list properties. Reduced motion, the focus ring and the
  `forced-colors` outline are global in `index.css`; never add a per-component copy.

### Gates
All must be clean before a commit: `npm run lint`, `check:text`, `check:arch`,
`check:env`, `typecheck`, `test`, `build`, `check:bundle` (§11 has the order;
`npm run verify` runs them all, the suite under coverage). Lint fails on any warning and
on a disable directive that suppresses nothing; `tests/lintRules.test.ts` proves each
custom rule still fires. The bundle check weighs everything `dist/index.html` loads.
`check:env` fails on an environment variable `server/` reads that `.env.example` does not
document. ESLint is not a
style guide: every rule enforces a rule in this file or a bug class the type system
cannot see, and a rule that is OFF carries its reason in `eslint.config.js`.
`check:arch` checks the architecture map (§3) and that every path and § in the agent
docs exists. Mutation testing is a pre-release audit, not a gate.

**Detail:** `.claude/architecture/quality-gates.md` (what each lint rule, gate and
suite guards).

### Naming
- Files: `PascalCase.tsx` components, `camelCase.ts` libraries. Types `PascalCase`, no `I` prefix.
- Store actions are imperative verbs (`addItem`, `moveItem`, `replaceData`).
- Locale codes follow CVpartner where compatible (`en`, `no`, `se`, `dk`); `int` becomes `en` on import.

## 3. Architecture

Read **`.claude/architecture/architecture-map.md`** before adding or looking for a
module: one heading per folder, one bullet per module. A new module under `shared/`,
`src/lib/`, `src/store/`, `server/`, `scripts/` or the top of `src/` needs a bullet
under its own folder, or `npm run check:arch` fails.

```
shared/          imported by BOTH browser and server: ES2020, no DOM, no Node; types/ is the data model,
                 migrate (the shape chain), itemTemplates (every new item), plainText (the one escaper)
src/lib/         pure logic: core, editor, insights, sync (+ api/), views, export, import, skills,
                 ai (+ advanced/), agents
src/store/       the Zustand store and hooks: the only place data lives
src/components/  shell, account/, layout/, ui/, settings/, editor/ (sections/, registries/, views/)
server/          app + index + version; auth/, persistence/, sync/, platform/, ai/, agents/, mcp/,
                 update/, desktop/, webhost/, http/, routes/
scripts/         build, gates, codegen, recovery
```

### Layers (ESLint enforces them)
1. **`shared/types/`** has zero runtime imports.
2. **`shared/`** imports neither `src/` nor `server/`, and no DOM or Node API.
3. **`lib/`** is pure logic, no React (`core/router` excepted); it may not import
   `components/` or `store/`. A few modules touch browser APIs but stay jsdom-testable.
4. **`store/`** owns mutable state; it may not import `components/` except `ui/ConfirmDialog`.
5. **`components/`** read the store and call actions. **A computation longer than one
   line goes in `lib/`.**

## 4. The data model

`shared/types/` is the source of truth. Do not change a shape without reading the
detail doc.

- **Every translatable field is a `LocalizedString`** (`Record<locale, string>`).
  **Never read `value[locale]` in a component; go through `resolve()`**
  (`lib/core/locales.ts`): requested → fallback (`en`) → first non-empty.
- **Dates:** `YearMonth = { year, month | null }`; `end: null` = ongoing. Courses and
  Presentations use `start`/`end` ranges like the other ranged sections.
- **Editor-only fields are never exported:** `category` on Course / Certification /
  Presentation / Publication is ONE shared vocabulary (`lib/editor/courseCategories.ts`),
  orthogonal to the exported `Publication.publication_type`. Every section's type
  **Filter** hides rows in the editor only, never in views or exports.
- **Rich text has ONE kind of line break:** after `sanitizeRich` the root holds only
  `<p>`, `<ul>`, `<ol>`; every break becomes a paragraph boundary, except inside an
  `<li>`, where it stays a `<br>`. Enter and Shift+Enter both go through
  `exec('insertParagraph')`, because Chrome ignores the paragraph-separator command at
  focus time and its `<div>` gets unwrapped, merging lines. The paragraph gap is one
  number, `PARA_GAP_LINES`, used by editor, HTML, DOCX and PDF.
- **Registries** (`skills`, `roles`, `industries`, `skill_categories`) are shared per
  resume and referenced by id. **Deleting an entry removes every reference in one undo
  step** (`merge.ts → removeRegistryEntry`). Link names (`ProjectSkill.name` etc.) are
  snapshots taken at link time, so a rename does not rewrite history. Skill category =
  showcase group: one concept, never split.
- **A profile (`KeyQualification`) is one package:** title (`tag_line`), introduction
  (`summary_short`), description (`summary`) and an ordered competency bundle
  (`competency_ids`; a competency may be in several bundles). **A view presents exactly
  ONE profile** — the first in the profiles' sort order that is neither disabled nor
  excluded (`shared/viewProfile.ts → selectedMasterOf`, never subject to the star filter) —
  and renders its bundle in bundle order. The profile section never prints
  the introduction.
- **A view overrides its profile part by part** (`ResumeView.profile`): a present part
  is the view's own (empty included), an absent part follows the profile; each override
  keeps its `base` so profile changes are shown, never applied silently. There is no
  other per-view title or introduction. Read it through `shared/viewProfile.ts`.
- **Resume Views** select, order and exclude; they never rewrite text.
  `lib/views/viewFilter.ts → applyView()` produces the filtered store every renderer uses.
- **Sub-collections bound to a parent are embedded arrays**; do not promote them to
  tables. Competencies are the exception: a shared library referenced by id.
- **`disabled: true`** excludes from all exports (soft delete); **`starred: true`** is
  featured ordering (`starred_only`).

**Detail:** `.claude/architecture/data-model.md`.

## 5. Multi-language UI: the dual-view pattern

The most important UX requirement: **every translatable field renders as two inputs
side by side**, primary left, secondary right.

- **Every component that touches a `LocalizedString` uses `DualField`** (or `RichField`).
  Never a single input bound to one locale.
- `primaryLocale` / `secondaryLocale` (null = one column) live in the store; `DualField`
  reads them, callers pass only the value and a setter.
- The visible pair is independent of `resume.supported_locales`; the switcher (one
  header button, a popover) can swap, hide the secondary, and re-detect locales.
- The secondary column has a cyan tint (`--secondary-tint`) and the translation assists:
  **Copy** (no network) and, when a backend is configured, **Draft** (review required;
  editing clears the annotation).
- In two-language mode the open card widens (`.ec-wide` on `EditorCard`).

## 6. Design tokens and styling

- **Tokens are CSS custom properties in `src/index.css`**; use them, do not introduce
  colours casually. Brand: white paper, navy `--accent` (#002E6E), cyan `--secondary-*`
  (#00B8DE), Open Sans Condensed 300 headings, Ubuntu body. Brand skill:
  `.claude/skills/cartavio-brand.md`.
- **Each component owns its CSS in an inline `<style>` block** (copy the pattern from
  `DualField.tsx`). The only shared utility
  classes are in `index.css`: `.check-row`, `.skip-link`, `.sr-only`, `.pf-*`, `.ta-*`.
- **`.pf-*` must stay in `index.css`**: a component `<style>` exists only while that
  component is mounted, so a page using a bare `.pf-input` elsewhere renders unstyled.
- **Text colours come from AA-verified tokens.** Never `--secondary-ink` (cyan, 2.4:1)
  for text; use `--secondary-ink-text`. Status text uses `--ok/warn/err-ink` on its `-wash`.
- **Contrast is verified on all three surfaces** (`--paper`, `--paper-raised`,
  `--paper-sunken`), not just white. **Never dim text with `opacity`**: the real ratio
  becomes whatever the blend lands on. `--gold` is an indicator colour only (fails 4.5:1).
  Only `e2e/a11y.spec.ts` enforces contrast; jsdom has no layout.
- **Minimum text size is 11px** (ESLint).
- **Fonts are self-hosted** (`public/fonts/*.woff2`); never reintroduce a fonts CDN.
- **View fonts** (`lib/views/fonts.ts`): a catalog id or `'inherit'` (the app-wide
  default in `lib/core/appPrefs.ts`), resolved at each export boundary by
  `viewStyle.withResolvedFonts`. PDF maps each family to a standard-14 font, and any
  text outside Windows-1252 falls back to the embedded Roboto (`lib/export/pdfFontFallback.ts`);
  Word only names it. **Do not bundle new font binaries** without asking the owner.

## 7. The store

> Before changing `src/store/**`, `lib/sync/localCache.ts`, or the auto-save / boot /
> undo flow, read `.claude/skills/store-and-persistence.md`.

- **Use the generic CRUD actions**, never a custom mutation per section: `addItem`,
  `updateItem` (shallow merge), `removeItem` (no-op on an unknown id), `moveItem`,
  `reorderItem`. They are typed per section.
- `addItem` puts the new item at the top of custom order and opens its card; pass
  `{ open: false }` for a registry entry created from inside another editor.
- **`loadStore(store, locales?)` is I/O** (server/file load): resets `mutationCount`,
  runs `migrateStore()`. **`replaceData(store)` is an in-app rewrite** (undo, merges,
  restores, bulk add): bumps `mutationCount`, never migrates. Using `loadStore` for an
  in-app rewrite silently skips undo and may never save.
- **Every mutating action goes through the private `mutate()` helper**; auto-save and
  undo key off `mutationCount`, so a raw `set()` is invisible to both. Return `null`
  from the updater for a no-op. **The undo stack clears whenever `mutationCount` goes
  backwards** (a load) **or a document merges in another side's changes**
  (`replaceData(doc, { rebase: true })`), so undo never writes their work away.
- **The editor's sort mode is a display preference that persists**: never in `data`
  (no save, snapshot, version bump or undo), stored per resume with the server row as
  authority and localStorage as cache. A save writes ONE section, never the tab's whole
  map, or it erases sorts chosen in other tabs.
- **A reorder that cannot move anything changes nothing** (no rewrite, no mode flip, no
  `mutationCount` bump).
- **A reorder index is a position in the list the user is LOOKING at** (sorted, filtered,
  expanded card pinned): pass `visibleIds` to `moveItem`/`reorderItem`, so a hidden item
  keeps its absolute position.

**Detail:** the store skill above; `.claude/architecture/editor-sort-and-reorder.md`.

### Adding a new section
1. Add the array to `ResumeStore` in `shared/types/store.ts`.
2. Add the empty array to `emptyStore()` and `freshStore()` in `lib/core/freshStore.ts`,
   and its empty item to `shared/itemTemplates.ts`: every new item is built with
   `newItem(section, id)`, never an inline literal.
3. Add an entry to `SECTIONS` in `lib/core/sections.ts` (sidebar groups follow
   `GROUP_ORDER`; SECTIONS order is the view editor's default). If it is edited on
   another section's page, extend `canonicalSectionKey()`.
4. Add its icon to `Sidebar.tsx`'s `ICON_MAP`.
5. Create the editor and wire it into `App.tsx`'s `EditorRoute` switch. New `lib/`,
   `store/`, `server/` or `scripts/` modules also need their map bullet (§3).
6. Sortable by `sort_order`: wrap the cards in `<SortableList section="…" ids={…}>`;
   otherwise pass `sortable={false}` to each `EditorCard`.
7. Exportable: add **one descriptor** to `lib/views/sectionCatalog.ts`. Descriptors
   return **data only** and never know which adapter renders them; adapters escape
   (`shared/plainText.ts → escapeHtml`). Optional facts are per view, in
   `lib/views/sectionExtras.ts`. What a section prints is decided once
   (`lib/views/sectionBody.ts`); each adapter serialises it with an exhaustive switch.
   A synthetic section is declared once in `lib/views/viewSectionPlan.ts`, never as a
   `key === '…'` check in a renderer. Read the export-pipeline and security skills.
8. A configurable style/header field on a view is untrusted-import surface: sanitise it
   at the render boundary (`viewStyle.ts → deriveTokens`, `viewHeader.ts →
   withHeaderDefaults`) and add a breakout regression test.
9. Sortable by something other than `sort_order`: wire it into `lib/editor/sectionSort.ts`.

### Exports: one set of facts, one set of looks
Optional facts are chosen per VIEW, never per target; a style control reaches every
target that can express it; an item is a list of PARTS whose defaults derive from the
older settings; page breaks and the spill fit measure on the real PDF layout.
**Detail:** `.claude/architecture/views-and-exports.md` (read it before changing a renderer).

## 8. Persistence

> The store skill carries the route grammar, the boot and save sequences and the
> offline/conflict machinery.

- **Source of truth is SQLite** (`server/persistence/db.ts`): `resumes` (one row per CV,
  with a `version` concurrency token) + `resume_snapshots`. **localStorage** holds one
  pending record per resume (`lib/sync/localCache.ts`): offline fallback and outbound
  queue. The Zustand store holds one resume at a time.
- **A 409 is not a conflict by itself.** It first tries a three-way merge
  (`lib/sync/threeWayMerge.ts`); non-overlapping edits apply via `replaceData` and
  re-save silently. Only a value both sides changed differently reaches `ConflictModal`, whose
  choices apply per contested value on top of the merged document.
- **One save is in flight at a time**: an edit during a save is sent after it, never by
  aborting it (an aborted PUT can still land and the next save then conflicts with
  itself). A 409 merges against the store as it is NOW; a successful save clears the
  pending record only if nothing changed since it was sent; failed saves retry with
  backoff, a 413 never. The resume routes take a larger body (`shared/payloadLimits.ts`).
- **The merge base is held in memory only**: persisting it would double a pending
  record that already carries images, against a ~5 MB cap. No base → whole-document diff.
- **Array order is not merged**: sections display by `sort_order`, so merging position
  would invent conflicts nobody can see.
- Sync decisions are pure functions in `lib/sync/syncEngine.ts`; reconnection is
  health-poll-confirmed (`lib/sync/connectivity.ts`).
- **Snapshots** are stored image-free: one per author per 10-minute window (50 kept per
  resume), plus up to 20 states that something REPLACED (a sync merge, the other side of a
  409, a History restore) under their own cap. A restore re-attaches current images and goes through `replaceData`, so it is undoable.
- **A backup download carries no identity**: loading it creates a new resume. The sync
  folder's files carry identity and merge by id (§14).
- **Shape versioning:** `migrateStore()` (`shared/migrate.ts`) is the single choke point
  for data from outside: the editor runs it in `loadStore`, the server in `getResume`. It
  is total: structure is repaired first and a throwing step is skipped; the server
  answers a malformed write with 422 (`shared/documentShape.ts`); migrations are idempotent shape-sniffers; newer-build data loads best-effort
  and the stamp is never downgraded; **bump the shape only for structural migrations**.
  The version history is the migration module's header; never copy the number into docs.
- **Translation:** the client never calls a backend directly (`POST /api/translate`
  proxies; keys stay server-side; drafts are review-required). Per-provider locale maps
  must track all 15 locales. In the `llm` provider, pin the target in the user turn and
  in the target language, and **never name the wrong language in the prompt**.

**Detail:** `.claude/architecture/data-model.md` (shapes), `.claude/architecture/translation.md`.

## 9. Imports

> Read `.claude/skills/cvpartner-import.md` before touching `importer.ts` or `migrate.ts`.

- CVpartner localized values come in two shapes (object AND interleaved array;
  `localized()` handles both; `int` → `en`), and `language_codes` is unreliable, so
  locales are detected by content scan. **Never change that detection casually.**
- Changing the importer means adding a row to `tests/lib/import/importer.test.ts`.
- **Bulk add** (`lib/import/bulkImport.ts`) adds items to ONE section: one spec per
  section drives everything; the file names its section and is checked against the
  current one; content sections only; apply through `replaceData`.

## 10. Testing

> Before writing tests or doing QA, read `.claude/skills/software-testing.md`.

- Pure logic → `tests/lib/<area>/`; store → `tests/store.test.ts` (include a no-op
  assertion); component → `tests/components/<Name>.test.tsx`; server → `tests/server/<area>/`.
- Default env is `node`; component tests opt in with `// @vitest-environment jsdom`.
  `tests/setup-rtl.ts` (jest-dom matchers, `afterEach(cleanup)`) loads under jsdom only.
- **Component `<style>` blocks are inert under jsdom** unless the file calls
  `enableComponentCss()` (`tests/helpers/componentCss.ts`); only assertions on what CSS
  hides need it, because the cascade was most of the suite's CPU.
- **A test that times out only under load: profile it before touching any timeout.**
- The store is a singleton: `resetStore()` (`tests/helpers/store-reset.ts`) in
  `beforeEach`, seed with `useStore.setState(...)`.
- **Use the fixtures in `tests/fixtures.ts`**, including `makeProjectSkill()` /
  `makeProjectRole()` / `makeProjectIndustry()`, never inline link literals.
- Server tests: `createResumeDb(':memory:')`, `vi.stubEnv`, supertest over `createApp()`;
  server modules read env lazily, so `createApp()` has no import-time side effects.
- Keep E2E thin: happy paths only.

**Detail:** `.claude/architecture/quality-gates.md` (what each suite guards).

## 11. Operations

```
npm run dev            # client (Vite, 5173) + server (Express, 3001)
npm run build          # production build to dist/      npm start   # production server
npm test               # vitest run                     npm run test:e2e  # build + Playwright
npm run typecheck      # client + server + shared + tests
npm run lint           # eslint (CI gate)
npm run check:text     # raw control characters anywhere git tracks
npm run check:arch     # the architecture map + every path and § in the agent docs
npm run check:bundle   # initial-payload budget (needs a build first)
npm run check:env      # every env variable server/ reads is in .env.example
npm run verify         # every gate above, in CI order, the suite under coverage
npm run clean          # every generated folder, Stryker sandboxes included
npm run test:coverage  # coverage ratchet
npm run test:mutation  # Stryker, pre-release audit (flags after --)
npm run desktop        # build client + run the desktop launcher from source
npm run build:desktop  # the portable release/ folder
npm run gen:icons      # section-icon SVGs       npm run gen:taxonomy  # skill-taxonomy JSON
```

**Verifying a change:** `npm run verify` (lint → check:text → check:arch → check:env →
typecheck → test:coverage → build → check:bundle), then click through the affected UI. Before committing anything touching
HTML/string templating, the server, auth, persistence, imports or exports, run the
security skill (`.claude/skills/security-review.md`).

- Copy `.env.example` to `.env`. An injected `PORT` is the CLIENT's port; move the API
  with `RESUME_SERVER_PORT`, never `PORT` (`scripts/dev-server.mjs`).
- `data/resume.db` is gitignored, WAL and foreign keys on (snapshot CASCADE needs them);
  a file DB is chmodded `0600`, `data/` `0700` (no-op on Windows).
- Every response carries CSP and the security headers (`server/app.ts`); fonts and
  scripts are `'self'`. The auth-gated API has a failure-counting rate limiter
  (`RESUME_RATE_LIMIT_MAX`, `RESUME_RATE_LIMIT_WINDOW_MS`), keyed by user for a signed-in
  request and by IP otherwise. `RESUME_API_TOKEN` protects a
  deployed instance without accounts; empty disables it (fine for local dev only). A
  production server runs open only with `RESUME_REQUIRE_ACCOUNTS=0`, and then on loopback
  unless `RESUME_HOST` says otherwise. `RESUME_SESSION_IDLE_DAYS` (30; `0` = never) ends
  an unused sign-in.
- Translation is optional and not part of `npm run dev` (`npm run dev:translate`).
- CVpartner project skills may have proficiency 0 throughout; don't assume non-zero.

**Do not change without good reason:** the dual-view pattern (§5), the shared registry
design, the CVpartner locale detection, the `loadStore`/`replaceData` split (§7), the
lazy export chunks.

## 12. Future work

**Everything not built is in `plans/open-items.md`**, including the decisions that are
CLOSED. Read it before proposing anything. `plans/` holds that file plus the plan for
work in flight; a plan whose work has shipped is deleted. What has shipped is in
`.claude/feature-map.md`; don't re-propose it.

**Settled, not open questions:**
- **UI chrome is English-only, permanently** (July 2026). No `t()` layer; an English
  literal in a component is not a defect. **Export chrome is localized** for all 15
  locales: a string is localized if it lands in an exported file. ESLint keeps
  `lib/export/exportStrings.ts` out of `src/components/**`.
- **No application/tender log** or other pipeline features: this stays a resume tool.
- **No native SQLite driver**: storage stays `node:sqlite`.

## 13. Working in this repo

- **Read the file before editing it.** `shared/types/` is the answer to "what fields exist".
- `knowledge.yaml` is a KCP manifest of every doc (intent, triggers, dependencies). It
  has no hand-kept dates or versions; `check:arch` verifies every unit path and that
  every agent doc is declared. Add a unit when you add a doc.
- **Don't reach for `loadStore` to apply an in-app computed store**; use `replaceData`.
- `useSortable` is a no-op outside a `<SortableContext>`, but `<EditorCard>` still shows
  a drag handle: pass `sortable={false}` for cards that cannot be reordered.
- A large or many-file request: propose a plan first.

## 14. Desktop build and cross-computer sync

Read **`.claude/architecture/desktop-and-sync.md`** before touching `server/desktop/`,
`server/sync/`, `server/update/`, `server/webhost/` or `server/platform/settings.ts`.
User docs: `DESKTOP.md`, `WEBHOSTING.md`.

- **Two server entries, one app**: `server/index.ts` and `server/desktop/launcher.ts`
  both call `createApp()`; they differ only in env and wiring.
- **The launcher is bundled to CJS**: no `import.meta`/`__dirname` in launcher code; keep
  the `import.meta.url ? … : process.cwd()` guards in app.ts/db.ts.
- **Sync = one JSON file per resume; identity is the id INSIDE the file**, newest wins by
  `saved_at`; every inbound path merges by id; deletions travel as tombstones, kept in
  SQLite too; a write pass pulls first, writes only what differs, never over a newer or
  unreadable file, and never deletes a file for an id it does not hold. `saved_at` is
  stamped monotonically and inbound stamps are clamped (`server/persistence/stamps.ts`). **Never put the live SQLite DB
  in a sync folder.**
- Live sync runs in both directions while the app runs (`backupScheduler` out,
  `backupWatcher` in); the open editor offers a reload (`RemoteUpdateNotice`) when a
  merge moved its resume and it has no local edits; with local edits the next save
  409s into the conflict path instead.
- **Machine settings are desktop-only**; a hosted owner edits `OWNER_EDITABLE_KEYS`. On a
  server `settings.json` is a sparse overlay: read presence from the RAW parse.
- **Settings reach code through the environment** (`applyToEnv`), read at call time
  through `server/platform/runtimeConfig.ts`.
- **Every update is signed** (Ed25519 over the `.sha256` sidecar); an unsigned release
  installs nowhere. A staged build must be the advertised version and newer than the
  running one, and nothing run elevated is read from disk without a hash check. Each
  build installs through its own `UpdateInstaller`; never branch the runtime per build.
- **A release is published only when complete**: it is built as a draft, signed in one
  job that holds the key and runs no `npm ci`, and published after every asset checks
  out. A failed job is re-run, never re-tagged (`RELEASING.md`).
- **A published version is the git tag**; only CI may set `RESUME_BUILD_CHANNEL=release`.
  Display sites render the server's version label verbatim.
- Shutdown order: `tray.kill()` → `flushBackup()` → `closeDefaultDb()` → `server.close()`.
  Tray Quit is the only quit control.

## 15. The advanced assists

Read **`.claude/architecture/advanced-assists.md`** before adding or changing an assist.

- **The gate is declared, never sniffed** (`llm_high_end`): enforced in
  `AdvancedAssistCard` and by a 403 on `POST /api/llm/complete` with `advanced: true`.
  Without it the Run button is absent (never disabled); copy-prompt / paste-reply remains.
- Build advisors on `shared/cvFields.ts` (prose vs identity; identity is never rewritten)
  and `lib/ai/advanced/cvDigest.ts` (raw locale slots, never `resolve()`).
- **Drafts never save**: review, tick, apply through `replaceData` as one undo step;
  re-check at apply time and skip a field edited since the run.
- **No invented facts**: unknown references are dropped with a note; quotes are evidence.
- Runs live in `store/useAdvisors.ts` (never saved, synced or undone), keep the RAW reply,
  and are read through `store/useAdvisorRun.ts`.
- Registry hygiene is proposal-only by construction; the ATS audit's pass 1 needs no model.

## 16. Accounts and authorization

Read **`.claude/architecture/accounts-and-authorization.md`** before touching
`server/auth/`, the query layer in `server/persistence/db.ts`, or any route returning
resume data.

- **Auth mode is derived from state, never declared**: open / token / accounts / setup.
  The desktop build is `open` and must stay so. **A production server starts in `setup`**
  (accounts required unless `RESUME_REQUIRE_ACCOUNTS=0`); an open SERVER refuses settings
  writes (`notOnOpenServer`) and listens on loopback. Owner-only routes use `ownerOnly`.
- **The accounts store is per app**: `createApp` builds its own auth from its own
  database, and `authMode(accounts)` takes the store it is asked about. Never reintroduce a
  module-level one.
- **`server/auth/access.ts` is the ONE place that decides read/write.** Every `ResumeDb`
  method takes a `Viewer`; a row that exists but is not visible answers like a missing
  one (404, never 403). `tests/server/scoping.test.ts` is the matrix: never weaken it.
- Four reset triggers, **one redemption** (`POST /api/users/reset`), which ends every session.
- `/forgot` answers identically in every case and has its own success-counting limiter.
- The `Secure` cookie flag follows the CONNECTION (`server/auth/cookies.ts`), never `NODE_ENV`.
- scrypt is async-only; the bootstrap check and insert share one transaction; a locked
  hash costs what a real one does; a password change clears recovery codes.
- Mail is optional; addresses are rejected, not sanitised; no CV content is ever
  emailed. `author` on an import is descriptive, never authorising.

## 17. External agents over MCP

Read **`.claude/architecture/mcp-agents.md`** before touching `server/mcp/`,
`server/agents/`, `server/routes/agents.ts` or the inbox.

- **An agent may ADD; only a person may REPLACE or REMOVE.** `server/mcp/ops.ts` classes
  every op; the token tier decides (`read` / `propose` default / `apply`); a replacement
  always waits in the person's inbox. An item counts as the agent's own only while it
  is as the agent left it (`agent_values`); once a person edits it, it is theirs.
- **What is absent is the point**: no tool deletes a resume or an item outright, changes
  ownership/visibility/opt-out, restores a snapshot or changes settings. Removing an item
  and removing or merging a registry entry are proposal-only. `tests/server/mcp.test.ts`
  pins the tool list.
- No whole-document writes; every patch is compare-and-swap (`shared/agentPatches.ts`,
  one applier for server and browser); plain text in, never markup.
- `/mcp` takes agent tokens only (hashed, expiring, revoked with the issuer's password);
  off unless `mcp_enabled`. A grant narrows, never widens (intersected in `access.ts`).
- Applied-but-unreviewed additions stay flagged until a person looks, including a
  warning on any view that would export one.
