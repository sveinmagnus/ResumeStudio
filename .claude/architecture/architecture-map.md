# Architecture map

Where a module lives and what it is for: one heading per real folder, one bullet
per module. Read it before adding a module or looking for one. Where a module is
subtle, the named skill or CLAUDE.md section carries the detail.

**This is a gate, not a promise** (`npm run check:arch`, `scripts/check-arch-map.mjs`):

- every `.ts`/`.mjs` module under `shared/`, `src/lib/`, `src/store/`, `server/`,
  `scripts/` and the top of `src/` must be a bullet under the heading of **its own
  folder**, so a module named under the wrong folder fails too;
- every name a bullet opens with must be a file in that folder, so a deleted or
  moved module cannot linger here;
- `src/components/` is grouped by role instead of one bullet per file, so a new
  component needs no line, but every name written there must still exist.

**Adding a module:** add `- \`name\` — the one clause a reader needs to decide
whether to open it` under its folder's heading. A new folder gets a new
`### \`path/\`` heading. Bullet names are basenames without the extension; a
continuation line is indented two spaces.

The layering rules these folders obey are CLAUDE.md §3.

---

## shared/

Imported by BOTH the browser and the server: ES2020, no DOM, no Node
(`tsconfig.shared.json`), imports neither `src/` nor `server/` (ESLint). Server
files import it with a `.js` suffix, client files without.

### `shared/`
- `contracts` — the HTTP API shapes both ends use (ResumeMeta, SnapshotMeta, settings, accounts,
  update status, …); `src/lib/sync/api/types` re-exports them
- `itemTemplates` — each content section's empty item, type-checked, and newItem/newViewBase:
  every editor, assist, bulk add and MCP add_item/create_view starts there
- `cvFields` — per-section text fields: prose vs identity, rich, list (advisors + MCP)
- `agentPatches` — the compare-and-swap patch applier: the server applies, the browser accepts/reverts
- `agentPatchIds` — touchedId alone, so the editor's first load marks additions without the applier
- `viewProfile` — a view's profile PACKAGE (title, introduction, description, competencies),
  overrides per part laid over its master; the v15 lift of the old title/introduction
  fields (exports, migrate, MCP view scope + ops); selectedMasterOf is THE answer to "which
  profile does a view present"
- `plainText` — the one HTML escaper (escapeHtml / escapeText) and the one line-break rule for
  plain text (plainParagraphs / plainToRich)
- `skillKey` — the match key for a registry name, any alphabet, C / C# / C++ apart: `skillKey` for telling skills apart, `registryKeyOf` for the key the instance registry stores, `normalizeKey` (a–z only) for the taxonomy match and for recognising a link the old key made;
  `distinctSkillKey` tells such names apart inside ONE resume and is never stored
- `llmReply` — stripReasoning: what is thinking and what is answer, at both boundaries
- `updateProgress` — an install in progress: its label (no "0%" before a reading) and how
  often a page follows it — the tray, banner and Version tab alike
- `lookup` — the ONLY safe read of a map keyed by DATA; see CLAUDE.md §2
- `languageNames` — how a prompt names each offered locale's language ("Swedish (svenska)"):
  one table for the client assists and `server/ai/llm.ts`; no prompt carries a bare locale code
- `migrate` — THE migration chain (CURRENT_SHAPE_VERSION, migrateStore — the single choke
  point): the editor runs it in loadStore, the server in getResume, so nothing reads a
  document in an old shape; golden fixtures in `tests/fixtures/shapes/`
- `documentShape` — the stored document's STRUCTURE: the server's write check (422) and the
  repair that makes migrateStore total
- `uuid` — the one id generator (crypto.randomUUID with a non-secure-context fallback)
- `payloadLimits` — the resume body limit: the server's parser and the editor's weight readout
- `resumeName` — the record name follows the person's name until someone names it on purpose;
  the server applies it inside each save (`followedName`)

### `shared/types/`
The data model, single source of truth, zero runtime imports. Import via the index.
- `index` — re-exports the three below
- `content` — primitives, section items, registries
- `views` — Resume Views, view sections, styles, cover letters
- `store` — ResumeStore + UI state

---

## src/ (the browser app)

### `src/`
- `App` — routes + the URL⇄store sync (`EditorRoute`, `EditorResolver`)
- `main` — entry; mounts App and `UpdateWatcher`
- `swRegister` — its own index.html entry; registers the service worker in prod,
  unregisters in dev, owns the "new version — reload" prompt
- `sw.js` — shell-only service worker: precaches index.html, the entry chunk and the fonts
  from a build-injected list. Has NO `cache.put`, so an /api response cannot be stored
  even in principle (CLAUDE.md §16)
- `index.css` — self-hosted @font-face, design tokens, global a11y rules, the shared
  utility classes (CLAUDE.md §6)
- `pdfmake.d.ts` + `vite-env.d.ts` — ambient module declarations
- `generated` — build output of the two codegen scripts (section icons, skill taxonomy JSON); never hand-edit

### `src/store/`
The only place data lives. Read `.claude/skills/store-and-persistence.md` before changing it.
- `useStore` — Zustand + generic CRUD, currentResumeId, loadStore/replaceData/unloadStore, `mutate()`
- `useUndoRedo` — the undo/redo stacks keyed off mutationCount
- `useResumePersistence` — boot, auto-save, offline queue drain, 409 → three-way merge → conflict
- `saveState` — the save status the one live region renders
- `useTranslation` — translation-assist state per field
- `useSortedItems` — a section's items in the chosen display sort
- `useReorderGuard` — asks before a hand reorder replaces a computed order
- `useStableExpanded` — pins the expanded card in place while the list re-sorts
- `sortSync` — the section sort modes stored with the resume on the server; the browser copy
  is cache + offline fallback (CLAUDE.md §7)
- `useCanonicalRegistrySync` — debounced rename → canonical registry push
- `useAdvisors` + `useAdvisorRun` — AI assist runs; a SEPARATE store, never saved/synced/undone (§15)
- `useFillLanguage` — starts, reports and stops a Fill a language run; the drafts live in `useAdvisors`
- `useAgentInbox` — the open resume's MCP changesets, polled; also a separate store (§17)
- `useSidePane` — which pane the side dock shows (one at a time) and its width; layout, never data
- `useUpdateReload` — follows a desktop update's restart, then reloads the tab

### `src/lib/`
Pure logic, no React (`core/router` excepted). A few modules touch browser APIs but stay
jsdom-testable.

### `src/lib/core/`
Building blocks every other area uses.
- `locales` — resolve (the fallback chain), bcp47, detectLocalesInData
- `sections` — SECTIONS, GROUP_ORDER, canonicalSectionKey
- `router` — the hand-rolled History API router: useRoute, navigate, `<Link>`, isPlainLeftClick
- `resumeSlug` — the readable `/r/` address DERIVED from the header email, never stored;
  the UUID stays a valid alias, an ambiguous slug resolves to nothing
- `freshStore` — emptyStore + freshStore
- `merge` — generic mergeRegistry + removeRegistryEntry (a delete takes every reference along)
- `usage` — registry reference counts
- `richText` — sanitizeRich (allowlist, canonical paragraphs), parseRichBlocks, plainParagraphs; SECURITY-CRITICAL
- `termMatch` — whole-word, Unicode-aware search for a name in text, with snippets
- `nameMask` — replaces hidden names wherever prose writes them (any case, genitive, longest first); the one matcher behind every prompt's client mask
- `image` — canvas downscale; rejects SVG
- `coerce` — defensive JSON narrowing
- `settingsBus` — settings change notifications across components
- `sectionRows` — sectionItemsOf + SectionRow: reading any section's items without a cast
- `appPrefs` — app-wide default fonts, localStorage
- `pageNotice` — a one-line message carried across an in-app redirect (why an unknown resume
  address landed you on the picker)
- `onceOnScreen` — show a shared notice once per page, from the earliest mounted claimant
- `uuid` — re-exports `shared/uuid`
- `localeDate` — day-precision dates shown/typed in the PRIMARY locale's order; stored ISO
- `countries` — ISO codes + Intl names for the project country picker
- `experience` — months/years arithmetic
- `undoHistory` — the pure burst-undo rule
- `download` — blob → file
- `wipeLocale` — remove one language from every LocalizedString
- `projectContacts` — a project's client contact persons for bid references; never exported on an
  anonymized project, never to a view-scoped agent
- `updateReload` — pure poll/reload decisions for following a desktop update, plus the outage
  clock that offers a manual download

### `src/lib/editor/`
Editor behaviour and vocabularies. The category vocabulary and the type filters
are never exported; a type a view can print carries a word per export language.
- `courseCategories` — the ONE category vocabulary shared by courses/certs/presentations/publications
- `employmentTypes` · `positionTypes` · `publicationTypes` · `recommendationRelationships` · `cefr`
  — the other editor vocabularies (the three type tables are localized: an export prints the pick)
- `sectionSort` — the sort modes and comparators per section
- `sortPrefs` — the sort mode's browser copy per resume (a DISPLAY preference, never in `data`; §7)
- `registryQuery` — the registry editors' free-text filter: every language, accent-folded, all terms
- `contentSearch` — global content search
- `cardFacts` — the short facts a COLLAPSED card shows (country, team size, grade)
- `lineFit` — how much of a short description fits one printed line at the master font and margins, at a full item's content size
- `paneLayout` — dock and preview widths; the preview hides before the form gets too narrow

### `src/lib/insights/`
Read-only analyses of the CV shown on the Overview.
- `completeness` (+ the shared collectTrackedFields) — what is missing per section
- `drift` — cross-language divergence; reuses collectTrackedFields
- `freshness` — stale/expiring warnings, incl. reference consent
- `claimEvidence` — claims the CV's own structure doesn't back; drift's sibling
- `redundancy` — near-duplicate prose across items, offline
- `terminology` — one term spelled or translated in more than one way, offline
- `careerTimeline` — the overlap-packed timeline model

### `src/lib/sync/`
Client persistence and sync. Read the store-and-persistence skill first.
- `api` — the one `api` object, composed from `src/lib/sync/api/`
- `localCache` — the per-id pending record: offline fallback + outbound queue
- `connectivity` — health-poll-confirmed online/offline
- `syncEngine` — PURE boot/drain/409/resolve/retry decisions
- `threeWayMerge` — base/mine/theirs reconciliation, so a 409 over non-overlapping edits never asks;
  per-side preference for the modal; the orphaned-reference sweep
- `diffResume` — the whole-document diff the conflict modal falls back to
- `storage` — payload-weight thresholds (under the shared save limit) and byte formatting
- `backup` — the per-resume BackupV1 download/upload
- `snapshotDiff` — what changed between two snapshots
- `snapshotImages` — strip images from a snapshot, re-attach on restore

### `src/lib/sync/api/`
- `http` — fetch, CSRF and the error types
- `types` — the client-side request/response types
- `accountApi` · `resumesApi` · `assistApi` · `adminApi` — the endpoints, by area

### `src/lib/views/`
Resume Views: filtering, the section plan and catalog, style. Read
`.claude/architecture/views-and-exports.md` before changing a renderer.
- `viewFilter` — applyView: which items, which profile, the title and introduction — the filter
  every export reads
- `itemTitle` — the EDITOR's item title/subtitle: item lists, search, completeness
- `sectionTitles` — every section's item title/subtitle; the catalog spreads them in, the editor reads them on first load
- `styleScales` — DEFAULT_VIEW_STYLE, the body-size and margin scales and the groups' default text sizes (data only; viewStyle, itemParts and lineFit read them)
- `viewEdits` — the view editor's section edits as pure functions, and countPrintedItems
- `previewJump` — scrolling the editor's preview to a section (`data-section`) or an item
  (`data-item`); what counts as typing (a jump waits for the field's blur)
- `sectionBody` — planSectionBody: what one section prints, decided once; each adapter
  serialises it with an exhaustive switch
- `newView` — a new Resume View as the browser makes it, list and tailor alike
- `viewSectionPlan` — planViewSections + sectionItems + renderKeyFor, the section PLAN all
  render adapters share; owns isExportableSection/defaultViewDetail/promotedProjectItems, and
  sectionCandidates — the editor's item list per section, beside sectionItems
- `sectionCatalog` — one descriptor per section feeds ALL render adapters; data only
- `sectionExtras` — the OPTIONAL fact groups a view switches on, per section
- `sectionMode` — the Off/Tabulated/Summary/Full control over detail + tabulate
- `itemLayout` — summary slot order, the fold layout of the shapes without groups (quote, inline),
  the quote attribution and tab stops, shared by all adapters
- `itemParts` — every section's PARTS + a view's per-mode part list; defaults DERIVED from the
  older settings so un-arranged views render unchanged; a full item's GROUPS and its `rows`
- `partGroupsEdit` — the parts editor's grouped list: its flat order, what a drag does, the role
  list's groups (editor-only, so it stays out of the first load)
- `viewStyle` — tokens, deriveTokens (sanitises at the render boundary), dividerSpec, tagChipHex,
  stepPt (the one place a group or line size step becomes points)
- `viewHeader` — the header/footer render-boundary sanitisers (withHeaderDefaults)
- `safeUrl` — exportHref, the ONE gate before a stored URL becomes a link in an export; SECURITY-CRITICAL
- `socialSite` — the platform a URL names (curated map + hostname fallback)
- `viewProfile` — a view's profile package part by part: override, reset, changes since, carry along
- `viewProfileDraft` — the profile generator's draft written into a view's copy
- `viewOrder` — "Custom (this view)": a view section's own item order
- `viewItemSelect` — the editor type Filter + view item selection
- `viewTemplates` — named export templates (presets)
- `pageBreaks` — "start on a new page" + the spill fit, measured on the real PDF layout
- `pageFit` — page-limit fitting
- `duration` — the "(3y 2m)" after a date range, in the export language
- `fonts` — the font catalog + pdfFont mapping (§6)
- `fontDetect` — is a font installed HERE (measured in a blank iframe)
- `readThrough` — read-through mode's flags: per-(resume, view) localStorage, never store data
- `skillMatrix` — the Skill Matrix view section
- `showcase` — showcaseGroups for the Skills Showcase
- `anonCheck` — what an anonymized view would still leak
- `printedText` — which stored texts, dates and refused links a view prints, asked of the text
  renderer by marking them
- `preSendCheck` — the findings behind "Check before sending"; no model

### `src/lib/export/`
File exporters. `exporter` and `pdfExporter` are LAZY-loaded: never import them statically.
- `exporter` — DOCX (docx package); SECURITY: TextRun escapes
- `docxStyles` — the named Word styles of an export, and what a paragraph or run still has to
  state itself; data only (types from `docx`, no runtime import)
- `pdfExporter` — the vector .pdf (pdfmake), same catalog
- `pdfFontFallback` — text a standard-14 font cannot encode (outside Windows-1252) set in the
  embedded Roboto, per node
- `viewHtml` — buildViewHtml: the HTML for the preview, print and .html export; escapeHtml +
  isDataImage; SECURITY-CRITICAL
- `viewText` — ATS plain text and Markdown
- `htmlExport` — the single-file standalone .html (fonts inlined, CSP rewritten for file://)
- `exporterEuropass` — Europass XML via DOM + XMLSerializer, never string XML
- `exporterJsonResume` — jsonresume.org v1 over a VIEW (applyView first, so exclusions hold)
- `coverLetter` — the letter prompt, resolveLetterParts, text export
- `exportStrings` — localized EXPORT chrome; never imported from components (§12)
- `exportFilename` — the download file name
- `sectionIcon` — the heading glyph as a standalone SVG for PDF + DOCX

### `src/lib/import/`
Importers. Read `.claude/skills/cvpartner-import.md` before touching `importer`.
- `importer` — CVpartner JSON
- `importerLinkedIn` — LinkedIn CSV/zip export
- `importerEuropass` — Europass XML + JSON
- `importerJsonResume` — jsonresume.org v1; a POSITIVE detector that never claims our own or CVpartner files
- `aiImport` — resumestudio-ai/v1
- `bulkImport` — resumestudio-bulk/v1, one spec per section (CLAUDE.md §9)
- `bulkSections` — which sections take a bulk add and their labels (the sort bar's first-load part)
- `skillNormalize` — canonicalise imported skill names against the taxonomy

### `src/lib/skills/`
The skill taxonomy and cross-resume registries.
- `skillTaxonomy` — the Quadim library (lazy JSON): suggestions, related skills, classifications
- `skillMatch` — exact/token/fuzzy/semantic match tiers
- `skillCategorize` — SkillCategory CRUD + auto-categorization; effectiveSkillCategory
- `registrySync` — overlayCanonicalNames: the canonical name wins at load
- `registryPublish` — the picker's "Share…" orchestrator
- `registryReintern` — re-point a resume's registry links at canonical entries
- `whoKnowsWhat` — the skill × person grid
- `unlinkedSkills` — registry skills an item's text names but does not link, and linking the picked ones
- `competencyBundles` — pure profile-bundle reassignment

### `src/lib/ai/`
The ordinary assist tier.
- `llmClient` — memoized LLM availability + the high-end probe
- `translateClient` — memoized translation status + draft requests
- `llmAssist` — looksHighEnd + the shared prompt scaffolding
- `pastedJson` — a pasted LLM reply → value | schema issues | message
- `replyShape` — every reply validator's opening object/array checks
- `summarizeBatch` — SUMMARY_FIELDS, emptySummaryTargets, summarizableSource (the ONE "has a source" rule)
- `skillExtract` · `keyPoints` · `writingCoach` — single-field assists
- `debrief` — the project debrief interview; pass 1 needs no model; applyDebrief is one replaceData
- `viewTailor` — BYO-LLM view tailoring
- `glossary` — term pairs harvested from the registries (not gated)
- `modelPicker` + `cloudModelCatalog` + `ollamaCatalog` — choosing a model
- `translateLanguages` — which Argos languages to install (forced pivot + editing pair)

### `src/lib/ai/advanced/`
The advanced tier (CLAUDE.md §15). Build new advisors on `cvDigest` and `shared/cvFields`.
- `cvDigest` — the raw-locale digest every advisor reads
- `assistFindings` (A1/A3/D3) + `assistProposals` (A2) — the two result shapes
- `findingFix` — "Suggest a fix" for one review finding: a proposals pass narrowed to its item
- `cvReview` · `voicePass` · `semanticDrift` · `achievementMining` · `achievementTranslate`
  — the whole-CV advisors
- `profileGenerator` · `introDraft` · `sectionAdvice` · `jobFit` · `letterAdvice` — targeted advisors
- `atsAudit` — the ATS keyword audit; pass 1 needs no model
- `postingWords` — word lists and lightStem that let atsAudit tell a posting's terms from its prose
- `registryHygiene` — registry merge/category proposals, proposal-only
- `hygieneLastRun` — the ids the last hygiene run saw, per resume
- `quoteCheck` — whether a sentence the model quoted occurs in the text it was shown; the one
  matcher every advisor uses
- `fillLanguage` — Fill a language: which slots are missing, the paced run, the review and apply rules
- `interviewBrief` — B3: the view as printed, the brief's prompt and validator, its text/Markdown export
- `viewRetailor` — re-tailor an existing view: the tailor's reply as reviewable changes and one patch

### `src/lib/agents/`
The person's side of external agents (CLAUDE.md §17).
- `agentInbox` — accept/revert, the entry previews, the view-export warning
- `agentAttention` — pending/unreviewed counts and ids (the store's first-load part of the inbox)
- `agentApi` — `/api/agents` + `/api/oauth`

### `src/components/`
Grouped by role, not one line per file. Components read the store and call actions;
logic longer than a line goes to `src/lib/`.
- `AppHeader` · `ResumeList` · `ImportScreen` · `AIImportModal` · `AuthGate` · `ErrorBoundary`
  — the shell and the picker
- `ConflictModal` · `NewerDataNotice` · `RemoteUpdateNotice` · `RegistryConflictNotice` · `ReadOnlyNotice`
  — sync and conflict notices
- `SnapshotHistory` — restores via replaceData
- `SyncPanel` · `SettingsModal` · `UpdateBanner` · `UpdateStalledNotice` · `GlobalSearch` · `WhoKnowsWhatPanel`
- `OAuthConsent` — an MCP client asking the person for a grant

### `src/components/account/`
- `AccountScreens` · `AccountPage` · `AccountMenu` · `AuthShell` — sign-in, setup, the account page
- `TeamScreen` · `OwnerControl` · `OwnerDialog` · `owners` · `ProfileScreen` · `RecoveryCodesPanel` · `SetupNotice`

### `src/components/layout/`
- `Sidebar` (GROUP_ORDER) · `LanguageSwitcher` (popover) · `SaveStatus` (the persistent live region) · `headerSlot`
- `SideDock` — the right-hand dock that narrows the editor (and the SidePane frame each pane uses); page panes portal into it

### `src/components/ui/`
- `DualField` — THE key component (CLAUDE.md §5); `lineFit` makes it a short description's growing one-liner
  with `LineFitCounter` under each column
- `RichField` · `Fields` · `CountryField` · `ImageField` + `ImageCropperModal` · `Autocomplete` (ARIA combobox)
- `EditorCard` · `SortableList` · `SortBar` · `SectionIntro` · `CollapsibleSection`
- `ModalShell` + `useDialog` — every titled dialog (focus, Tab trap, Esc, restore)
- `ConfirmDialog` — imperative; the one component the store may import
- `BulkImportModal` · `TranslationPopover` · `AssistControls` · `useTranslationAssist` · `WritingAssist`
- `AssistRun` · `AdvisorToast` · `AdvancedAssistCard` — the assist frame (§15)
- `AssistFindingsPanel` · `AssistProposalsPanel` · `JobFitPanel` · `AtsAuditPanel` · `IntroDraftPanel`
  · `ProfileGeneratorPanel` · `RegistryHygienePanel` · `LetterAdvicePanel` · `KeyPointsPanel`
  · `SectionAdviceButton` · `SummarizeAllButton` · `FindingFix` — the advisor result panels
- `AgentInbox` — MCP proposals + unreviewed agent additions (§17)
- `ResizeHandle` — the keyboard-operable drag handle on a right-hand pane's edge
- `useCopyFlash` · `useDismiss` · `signOut` — small shared hooks/helpers

### `src/components/settings/`
- `SettingsTabs` · `sections` · `context` — the tab frame and shared context
- `TranslationTab` · `AiAssistTab` (+ `ModelField`) · `SyncTab` (+ `FolderPicker`) · `AddressTab`
  · `AgentsTab` · `DesktopTab` · `VersionTab`

### `src/components/editor/`
- `Overview` · `HeaderEditor` · `ProjectsEditor` · `CareerTimeline` · `UsagePanel`
- `CvAdvisors` — the whole-CV advisors (§15), shown in `AdvisorsPane` (the side pane)
- `EvidencePanels` — the claim-evidence + repetition Overview cards
- `DebriefModal` — the debrief interview
- `ResumeViewsEditor` · `CoverLettersEditor` · `RegistryCategoryView` · `useRegistryFilter`

### `src/components/editor/sections/`
- `ListSection` + `sectionFields` — the shared list-section shell
- `ProfileEditor` · `ProfileVariants` · `KeyCompetenciesEditor` — profiles and their bundles
- `WorkEditor` · `PositionsEditor` · `EducationEditor` · `CoursesEditor` · `CertificationsEditor`
  · `PresentationsEditor` · `PublicationsEditor` · `AwardsEditor` · `RecommendationsEditor`
  · `ReferencesEditor` · `SpokenLanguagesEditor`

### `src/components/editor/registries/`
- `SkillsEditor` · `RolesEditor` · `IndustriesEditor` + `registryFields`

### `src/components/editor/views/`
- `ViewEditor` — the view editor page; `useViewPreview` + `useViewExport` (lazy exporters)
- `ViewProfilePanel` · `PartsEditor` · `ViewOrderList` · `ItemSelectTools` · `SectionStylePanel`
  · `ViewStyleControls` · `ViewHeaderControls` · `ViewFooterControls` · `Styles` · `styleOptions`
  · `OptionMenu` · `Select` · `ExportMenu`
- `PageFitPanel` · `AnonCheckPanel` · `TailorViewModal`
- `ReadThroughMode` — the full-screen reading overlay with flags

---

## server/

Express API + SQLite. Two entries, one app (CLAUDE.md §14).

### `server/`
- `index` — VPS/dev entry: loads .env, refuses a damaged DB, prints the bootstrap code
- `app` — createApp: security headers, routers, static serving
- `version` — APP_VERSION + APP_VERSION_LABEL

### `server/auth/`
Read `.claude/architecture/accounts-and-authorization.md` first (CLAUDE.md §16).
- `access` — THE read/write rule (canRead/canWrite/readableWhere); the ONE place authorization is decided
- `auth` — session cookie OR Bearer service token; four modes derived from state: open / token / accounts / setup
- `accounts` — users, sessions, grants, recovery codes
- `passwords` — node:crypto scrypt, async, self-describing so cost is raisable
- `bootstrap` — the one-time first-account code, held in memory so a restart re-issues it
- `csrf` — double-submit token; the exempt list is exact paths, never prefixes
- `cookies` — THE `Secure` decision (follows req.secure, never NODE_ENV); every Set-Cookie is built here

### `server/persistence/`
- `sqlite` — THE connection: node:sqlite behind a better-sqlite3-shaped facade
- `db` — createResumeDb + lazy singleton; the Viewer-scoped query layer; snapshots; dump/restore
- `stamps` — `saved_at` rules: a local write never stamps at or before the row it replaces; an
  inbound stamp is parsed, canonicalised and clamped
- `registryDb` — the instance-level cross-resume registry (canonical entries, promote, merge)
- `resumeId` — isValidResumeId, the ONE charset rule for an inbound id (it also becomes a filename)
- `storage` — payloadStats

### `server/sync/`
The sync folder: one JSON file per resume (CLAUDE.md §14).
- `backupFiles` — THE sync-folder layout: `<slug>__<id>.json` per resume + registry file + tombstones
- `backupZip` — the same files as one manual-export archive
- `backup` — LEGACY combined StoreBackupV1: still read, never written
- `backupScheduler` — writes our edits OUT
- `backupWatcher` — fs.watch + fingerprint poll; merges other machines' edits IN while running
- `backupRuntime` — owns the scheduler and the watcher
- `folders` — the sync-folder browser behind Settings' picker

### `server/platform/`
- `runtimeConfig` — EVERY env variable the server reads, typed, read at call time; ESLint refuses
  a `process.env.X` read anywhere else but the env writers
- `env` — reads `.env` for the server build; the real environment always wins
- `config` — PURE paths; resolvePaths is THE answer to where the data folder, database, log and
  sync folder are, for every entry point (the database default differs by build)
- `diagnostics` — the last sync / update / server failure per area, in memory; the report text
- `settings` — settings.json: a desktop SNAPSHOT, a server sparse OVERLAY; applyToEnv; OWNER_EDITABLE_KEYS
- `localHost` — the `.localhost`/`.local` name: validation, the hosts-file transform, the loopback predicate
- `mail` — optional outbound mail (sendmail argv-only or SMTP); addresses REJECTED, not sanitised
- `psQuote` — the ONE single-quoted literal for PowerShell this app generates (updater, popups, the
  elevated hosts write); doubles every character PowerShell reads as a quote, U+2018 to U+201B included

### `server/ai/`
- `llm` — THE LLM layer: providers, two wire protocols, chatComplete, the high-end flag
- `llmModels` — asks the provider what it offers; no hardcoded hosted model ids
- `summarize` — the one-line short description, on top of llm
- `translate` — the pluggable translation proxy (libretranslate/deepl/google/azure/llm)
- `glossary` — the glossary per provider: prompt block / DeepL resource / notranslate spans
- `translateDocker` · `ollamaDocker` — app-driven local LibreTranslate / Ollama
- `dockerCli` — the spawn/compose/availability calls both Docker modules share

### `server/agents/`
- `agentTokens` — the AGENT credential: hashed, scoped, expiring, revoked with the issuer's password
- `agentStore` — changesets + the read-inclusive audit log
- `oauthStore` — OAuth clients + single-use codes

### `server/mcp/`
The MCP endpoint (CLAUDE.md §17, `.claude/architecture/mcp-agents.md`).
- `protocol` — stateless JSON-RPC at `/mcp`; agent tokens ONLY
- `tools` — the whole tool surface; what is absent is the point
- `ops` — validate, resolve, classify add/replace
- `registryOps` — remove/merge a registry entry: proposal-only, every reference rewritten
- `opDocs` — what each op does: the one-line list in the tool descriptions, the full text for `describe_ops`
- `viewFormat` — every view style, header and footer setting an agent may propose, and its validation
- `submit` — the tier table, budgets, apply
- `fields` — shared/cvFields + agent-only localized fields + the date/starred rules
- `scalars` — every plain field per section: kinds, vocabularies, validation
- `itemSpecs` — shared/itemTemplates + the dates a new item takes
- `viewScope` · `digest` — narrow copies of applyView and the bilingual digest
- `prompts` — the MCP prompts
- `oauth` — discovery, registration, consent, PKCE exchange
- `rec` — the loose-record readers the modules above share

### `server/update/`
Updates, shared by every build that installs one (CLAUDE.md §14).
- `releases` — the release feed: asset names, host allowlist, check, install target
- `verify` — download + SHA-256 + signature; downloadVerified is the ONE path both installers use
- `releaseSignature` — the Ed25519 public keys
- `versionName` — the ONE version rule; zero imports so the web-host loader can bundle it
- `runtime` — the update state machine; installs through an UpdateInstaller, state is PER PROCESS
- `activity` — when a résumé last changed (the auto-install's quiet spell)

### `server/desktop/`
The desktop launcher, bundled to CJS: no `import.meta`, no `__dirname` (CLAUDE.md §14).
- `launcher` — the desktop entry
- `installer` — the desktop UpdateInstaller: stage, per-OS swap script, relaunch
- `integration` — the app-menu entry + launch at sign-in on all three OSes
- `tray` · `trayIcon` · `notify` · `openBrowser` · `freePort`

### `server/webhost/`
The web-host bundle (`WEBHOSTING.md`).
- `webhost` + `webhostEnv` — the entry and the defaults a hosted package needs
- `webhostLoader` — the package's app.js: picks the version and starts it; NEVER replaced by an update
- `webhostLayout` — the versions/ layout and current.json; change it only additively
- `webhostUpdate` — the web-host UpdateInstaller

### `server/http/`
- `body` — bodyOf / objectBody / trimmedString: how every route reads a JSON body

### `server/routes/`
Router factories taking the db.
- `auth` — login/logout/bootstrap/me
- `users` — invites, the four reset triggers, profiles, owner administration
- `resume` · `registry` · `translate` · `llm` · `summarize` · `backup` · `settings` · `update`
- `agents` — the person's side of MCP: tokens, inbox decisions
- `diagnostics` — the owner-only plain-text report behind Settings → Version → Copy diagnostics

---

## scripts/

### `scripts/`
- `build-desktop` — assembles the portable release/ folder per target OS
- `build-webhost` — the upload-ready web-host zip
- `buildInfo` — the version/channel/commit both builds bake in; only CI declares `release`
- `smoke-webhost` — starts that package as a host would, incl. the rollback path
- `sign-release` — signs each .sha256 in CI's sign job; fails without the key or with one the app does not trust
- `check-release-assets` — which platforms of a release are whole (files, checksums, signatures), what to upload, what is missing
- `release-notes` — the tag's CHANGELOG section; fails without one
- `smoke-desktop` — starts release/ with its own Node: serves, opens the DB, logs, shuts down
- `smokeServer` — what both smoke scripts share: a port free on every interface, requests that
  cannot hang, a health wait that reports what it last saw
- `third-party-notices` — the dependency closure and THIRD-PARTY-NOTICES.txt both bundles ship
- `check-env-names` — every environment variable `server/` reads is in `.env.example`
- `clean` — `npm run clean`: every generated folder, Stryker's sandboxes included
- `check-bundle-size` · `check-control-chars` — CI gates; the bundle check weighs everything `dist/index.html` loads
- `check-arch-map` — this map is complete and true
- `check-doc-paths` — every repo path and § reference in the agent docs exists (CLAUDE.md §2)
- `start` — `npm start`: sets NODE_ENV in-process
- `dev-server` — pins the API port (CLAUDE.md §11)
- `recover` — mints a reset link from the machine itself
- `mutation-run` — Stryker, one module at a time
- `mcp-bridge` — stdio ↔ `/mcp` for clients that only launch commands
- `gen-section-icons` · `build-skill-taxonomy` — the two codegen steps

---

## tests/ and e2e/

Not gated here. `tests/` mirrors the source tree (`tests/lib/<area>/`, `tests/server/<area>/`,
`tests/components/`, `tests/shared/`, helpers in `tests/helpers/`); `e2e/` holds the Playwright
smoke and accessibility suites. See CLAUDE.md §10.

## The CLAUDE.md rules in full

CLAUDE.md keeps each rule in a line or two. This is the fuller wording, with
the reason for each, as it stood before that file was tightened (December 2026).
When the two disagree, CLAUDE.md is current.

### CLAUDE.md §3, Architecture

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

#### Layers (ESLint enforces them)
1. **`shared/types/`** has zero runtime imports.
2. **`shared/`** imports neither `src/` nor `server/`, and no DOM or Node API.
3. **`lib/`** is pure logic, no React (`core/router` excepted); it may not import
   `components/` or `store/`. A few modules touch browser APIs but stay jsdom-testable.
4. **`store/`** owns mutable state; it may not import `components/` except `ui/ConfirmDialog`.
5. **`components/`** read the store and call actions. **A computation longer than one
   line goes in `lib/`.**
