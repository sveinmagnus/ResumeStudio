<!-- Moved out of CLAUDE.md §3 so it loads only when the work needs it. CLAUDE.md §3 keeps the summary. -->

# Architecture map

One-line-per-file navigation aid. Where a file is subtle, the noted skill or
CLAUDE.md section carries the detail.

**This is a gate, not a promise.** `npm run check:arch` fails if a module under
`src/lib`, `src/store`, `server/` or `scripts/` is not named below, so adding
one means adding its line here. `src/components` is grouped by role instead —
folding a family into one phrase is the right altitude for ~80 files, so that
half stays a matter of review.

```
shared/              ← imported by BOTH the browser and the server: ES2020, no DOM, no Node
│                      (tsconfig.shared.json), may import neither src/ nor server/ (ESLint).
│                      Server files import it with a .js suffix, client files without.
├── types/           ← the data model, single source of truth (zero runtime imports): content
│                      (primitives, section items, registries), views (Resume Views, cover
│                      letters), store (ResumeStore + UI state); import via the index
├── contracts.ts     ← the HTTP API shapes both ends use (ResumeMeta, SnapshotMeta, …)
├── itemTemplates.ts ← each content section's empty item, type-checked; bulk add and MCP add_item
├── cvFields.ts      ← per-section text fields: prose vs identity, rich, list (advisors + MCP)
├── agentPatches.ts  ← the CAS patch applier: the server applies, the browser accepts/reverts
├── viewProfile.ts   ← a view's profile PACKAGE (title, introduction, description, competencies),
│                      overrides per part laid over its master; the v15 lift of the old
│                      title/introduction fields (exports, migrate, MCP view scope + ops)
├── skillKey.ts      ← the skill match key both the editor and registry promotion intern on
├── llmReply.ts      ← stripReasoning: what is thinking and what is answer, at both boundaries
├── updateProgress.ts ← an install in progress: its label (no "0%" before a reading) and how
│                      often a page follows it — the tray, banner and Version tab alike
└── lookup.ts        ← lookup — the ONLY safe read of a map keyed by DATA; see §2

src/
├── store/           ← useStore (Zustand + generic CRUD, currentResumeId, unloadStore),
│                      useUndoRedo, useResumePersistence (boot+auto-save+3-way merge),
│                      saveState (the status one live region renders), useTranslation,
│                      useSortedItems, useReorderGuard, useStableExpanded,
│                      sortSync (the section sort modes stored with the resume on
│                      the server; the browser copy is cache + offline fallback),
│                      useCanonicalRegistrySync (debounced rename→canonical push),
│                      useAdvisors + useAdvisorRun (AI runs; a SEPARATE store — never
│                      saved/synced/undone), useAgentInbox (the open resume's MCP
│                      changesets, polled; also a separate store), useUpdateReload
│                      (follows a desktop update's restart, then reloads the tab).
│                      See the store-and-persistence skill
├── lib/             ← PURE logic (no React); a few touch browser APIs but stay jsdom-testable
│   │ — core: locales (resolve/bcp47/detectLocalesInData), sections (GROUP_ORDER,
│   │   canonicalSectionKey), router (hand-rolled History API), resumeSlug (the
│   │     readable /r/ address DERIVED from the person's email — never stored;
│   │     uuid stays a valid alias forever, ambiguity resolves to nothing, not
│   │     to a guess), freshStore, migrate
│   │   (CURRENT_SHAPE_VERSION; single migration choke point), usage, merge (generic
│   │   mergeRegistry + removeRegistryEntry — a delete takes every reference along), completeness (+ shared collectTrackedFields), drift
│   │   (cross-language divergence; reuses collectTrackedFields), wipeLocale,
│   │   contentSearch, careerTimeline, experience (months/years arithmetic),
│   │   freshness (incl. reference-consent warnings), claimEvidence (claims the
│   │     CV's own structure doesn't back — expert ratings with no dated usage,
│   │     showcased-but-unused skills, unmentioned competencies; drift's sibling),
│   │   redundancy (near-duplicate prose across items — the same sentence sold
│   │     twice; sentence + whole-field passes, offline),
│   │   readThrough (read-through mode's flags: per-(resume,view) localStorage
│   │     annotations — deliberately NOT store data, so they never sync/undo),
│   │   undoHistory (the pure burst-undo rule), download (blob → file),
│   │   coerce (defensive JSON narrowing), settingsBus, uuid (the one id generator —
│   │   crypto.randomUUID with a non-secure-context fallback; no `uuid` package),
│   │   localeDate (day-precision dates shown/typed in the PRIMARY locale's order —
│   │     a native type=date follows the browser, not the CV; stored ISO),
│   │   countries (ISO codes + Intl names for the project country picker)
│   │   updateReload (the open tab follows a desktop update's restart and
│   │     reloads onto the new build; pure poll/reload decisions, plus the
│   │     outage clock that offers a manual download when it never returns),
│   │   cardFacts (the short facts a COLLAPSED editor card shows — a set country,
│   │     team size, grade — so a list can be scanned for them),
│   │   projectContacts (a project's client contact persons for bid references:
│   │     one primary — the first when none is marked — narrowed from untrusted
│   │     data; never exported on an anonymized project, never to a view-scoped agent),
│   │ — editor-only vocabularies (never exported): courseCategories (the ONE
│   │   category vocabulary, shared by courses/certs/presentations/publications),
│   │   employmentTypes,
│   │   positionTypes, publicationTypes, recommendationRelationships, cefr
│   │ — persistence/sync: api (the one `api` object, composed from api/: http —
│   │     fetch, CSRF and the error types — types, and accountApi / resumesApi /
│   │     assistApi / adminApi by area), localCache (per-id fallback+queue), connectivity,
│   │   syncEngine (PURE boot/drain decisions), diffResume, threeWayMerge (base/mine/
│   │   theirs reconciliation so a 409 over non-overlapping edits never asks the user),
│   │   storage (weight thresholds), backup (per-resume JSON), snapshotDiff, snapshotImages
│   │ — render/export: exportStrings (localized EXPORT chrome + xs/xt/fmtYears;
│   │   export-only by design — see §12), sectionCatalog (one descriptor feeds ALL render adapters),
│   │   sectionExtras (the OPTIONAL fact groups a view switches on — links/metrics/
│   │     contact/…; declared per section, normalised at the render boundary),
│   │   viewFilter (applyView + buildViewHtml; escapeHtml; SECURITY-CRITICAL),
│   │   safeUrl (exportHref — the ONE gate before a stored URL becomes a link in
│   │     an export: http(s) only, re-serialised; SECURITY-CRITICAL),
│   │   viewSectionPlan (planViewSections + sectionItems + renderKeyFor — the
│   │     section PLAN all four render adapters share; owns isExportableSection/
│   │     defaultViewDetail/promotedProjectItems, re-exported by viewFilter),
│   │   sectionMode (the Off/Tabulated/Summary/Full control over detail + tabulate,
│   │     reading the view's inherited "Tabulated" as the exports do),
│   │   itemLayout (summary slot order + full-item date placement — the LAYOUT all
│   │     four adapters share, as viewSectionPlan is the plan they share),
│   │   itemParts (every section's PARTS + a view's per-mode part list — order,
│   │     show/hide, bold, the fold; the builders that turn part values into the
│   │     Item/SummaryView every adapter renders; defaults DERIVED from the older
│   │     settings so un-arranged views render unchanged — see §7),
│   │   sectionIcon (the heading glyph as a standalone SVG, for PDF + DOCX),
│   │   exporter (LAZY-LOADED docx; SECURITY: TextRun escapes),
│   │   pdfExporter (LAZY-LOADED pdfmake; the vector .pdf, same catalog),
│   │   viewText (ATS text/MD),
│   │   htmlExport (the single-file standalone .html: buildViewHtml with the six
│   │     brand fonts inlined as data: URIs and the CSP rewritten for file:// —
│   │     its tests pin the exact font paths + CSP literals so viewFilter can't
│   │     drift under it silently),
│   │   exporterEuropass (SkillsPassport XML; DOM+XMLSerializer, NOT string XML; round-trips importerEuropass),
│   │   exporterJsonResume (jsonresume.org v1 over a VIEW: applyView first, so
│   │     exclusions + anonymization hold — the anonymized-customer rule is
│   │     regression-tested; round-trips importerJsonResume),
│   │   coverLetter (letter prompt + resolveLetterParts + text export; PDF/DOCX letter builders ride the lazy exporter/pdfmake chunks),
│   │   viewStyle (tokens + dividerSpec/tagChipHex — one description per visual
│   │     effect) + viewHeader (render-boundary sanitisers) + socialSite (the
│   │     platform a URL names — curated map + hostname fallback; feeds the
│   │     social header label and JSON Resume's network), richText (allowlist;
│   │   SECURITY-CRITICAL), image (canvas downscale; rejects SVG), sectionSort,
│   │   viewItemSelect (editor type Filter + view item selection), pageFit,
│   │   duration (the "(3y 2m)" after a date range — inclusive months,
│   │     Intl year/month units in the export language; view default, section wins),
│   │   viewProfile (a view's profile package, part by part: override, reset, the
│   │     profile's changes since, carry along on a switch, promote, merge back) + viewProfileDraft
│   │     (the profile generator's draft written into a view's copy),
│   │   viewOrder ("Custom (this view)": a view section's own item order —
│   │     ids on the ViewSection, new items placed by master neighbour),
│   │   pageBreaks (section "start on a new page" + the spill fit: tightens the
│   │     sections before a break, spacing only, when they spill a few lines —
│   │     measured on the real PDF layout, the same steps handed to HTML + Word),
│   sortPrefs (the section sort mode's browser copy, per resume in localStorage —
│     a DISPLAY preference, so never in `data`; see §7 and store/sortSync),
│   registryQuery (the registry editors' free-text filter: every language of a
│     name, accent-folded, every term must match),
│   │   exportFilename, fonts (catalog + pdfFont mapping) + fontDetect (is a font
│   │     installed HERE — measured in a blank iframe; hides an install link only
│   │     when sure) + appPrefs (app-wide
│   │   default fonts, localStorage), viewTemplates, viewTailor (BYO-LLM),
│   │   skillMatrix, showcase (showcaseGroups), anonCheck
│   │ — skills/taxonomy: skillTaxonomy (Quadim lazy JSON), skillNormalize (imports only),
│   │   skillMatch (exact/token/fuzzy/semantic tiers), skillCategorize (SkillCategory
│   │   CRUD + auto-categorization; effectiveSkillCategory)
│   │ — cross-resume registries: registrySync (overlayCanonicalNames — canonical
│   │   name wins at load), registryPublish (the picker's "Share…" orchestrator),
│   │   registryReintern, whoKnowsWhat (the skill × person grid),
│   │   competencyBundles (pure profile-bundle reassignment)
│   │ — AI assist (ordinary tier): translateClient + llmClient (memoized availability
│   │   + high-end probe), llmAssist (looksHighEnd + the shared prompt scaffolding),
│   │   pastedJson (a pasted LLM reply → value | schema issues | message, for the paste boxes),
│   │   summarizeBatch (SUMMARY_FIELDS source→target per section; emptySummaryTargets
│   │   work list; summarizableSource — the ONE "has a source" rule, shared with DualField),
│   │   skillExtract, keyPoints, writingCoach, debrief (the project debrief
│   │     interview: structural questions derived from what the project lacks —
│   │     NO model needed for pass 1 — then answers reshaped via the
│   │     resumestudio-debrief/v1 contract into highlights/skills/summary;
│   │     applyDebrief is one replaceData batch; debriefCandidates drives the
│   │     Overview "recently finished" nudge), modelPicker + cloudModelCatalog,
│   │   ollamaCatalog (curated open-weight models + sizes; merged with installed),
│   │   translateLanguages (which Argos langs to install; forced pivot + editing pair),
│   │   glossary (C3 — term pairs harvested from the registries; NOT gated),
│   │   replyShape (every reply validator's opening object / array checks)
│   │ — AI assist (advanced tier, §15): cvDigest + shared/cvFields (the shared vocabulary —
│   │   build new advisors on these), assistFindings (A1/A3/D3) + assistProposals (A2),
│   │   cvReview, voicePass, semanticDrift, achievementMining + achievementTranslate,
│   │   profileGenerator, introDraft, sectionAdvice, jobFit, letterAdvice,
│   │   atsAudit (pass 1 needs no model) + postingWords (the function / posting /
│   │   compound-noise word lists and lightStem that let pass 1 tell a posting's terms
│   │   from its prose; eight languages), registryHygiene (proposal-only) +
│   │   hygieneLastRun (the ids its last run saw, per resume — folds the Tidy card)
│   │ — external agents (MCP, §17): agentInbox (pending/unreviewed logic, accept/revert, the view-export
│   │   warning), agentApi (the person's side: /api/agents + /api/oauth)
│   └ — importers: importer (CVpartner), importerLinkedIn (CSV/zip), importerEuropass
│       (XML+JSON), importerJsonResume (jsonresume.org v1; POSITIVE detector that
│       can never claim our own or CVpartner files; skills-with-keywords become a
│       SkillCategory + member skills), aiImport (resumestudio-ai/v1), bulkImport
│       (resumestudio-bulk/v1;
│       ONE spec per section drives instructions+validation+mapping+preview), translateClient
├── components/
│   ├── shell: App (routes + URL⇄store sync), AppHeader, ErrorBoundary, ResumeList (picker),
│   │   OAuthConsent (an MCP client asking the person for a grant),
│   │   ImportScreen, AIImportModal, AuthGate, SnapshotHistory (restores via replaceData),
│   │   ConflictModal, NewerDataNotice, RemoteUpdateNotice, RegistryConflictNotice,
│   │   SyncPanel, SettingsModal, UpdateBanner, UpdateStalledNotice (+ UpdateWatcher,
│   │   mounted beside App in main.tsx), GlobalSearch, WhoKnowsWhatPanel
│   ├── layout/      ← Sidebar (GROUP_ORDER), LanguageSwitcher (popover), SaveStatus (live region)
│   ├── ui/          ← DualField (THE KEY COMPONENT), EditorCard, Fields, RichField,
│   │                  ImageField + ImageCropperModal, Autocomplete (ARIA combobox),
│   │                  SortableList, SortBar, SectionIntro, CollapsibleSection,
│   │                  ConfirmDialog, BulkImportModal, TranslationPopover (here to avoid
│   │                  a circular import), useDialog (shared modal focus behaviour),
│   │                  AssistRun + AdvisorToast + AdvancedAssistCard (§15) and the
│   │                  advisor result panels (AssistFindings/AssistProposals/JobFit/
│   │                  AtsAudit/IntroDraft/ProfileGenerator/RegistryHygiene/LetterAdvice/
│   │                  KeyPoints/WritingCoach/SectionAdviceButton/SummarizeAllButton),
│   │                  AgentInbox (MCP proposals + unreviewed agent additions, §17)
│   ├── settings/    ← SettingsTabs + the tabs (Translation, AiAssist incl. ModelField,
│   │                  Sync, Address, Agents, Version) + FolderPicker + a shared context
│   └── editor/      ← Overview, HeaderEditor, ProjectsEditor, sections/ (one file per
│                      list section INCLUDING Profiles + Key Competencies and their
│                      bundles, on the shared ListSection shell + sectionFields),
│                      registries/ (Skills, Roles, Industries + registryFields),
│                      RegistryCategoryView, CareerTimeline,
│                      UsagePanel, CvAdvisors (§15), EvidencePanels (the claim-evidence
│                      + repetition Overview cards), DebriefModal (the debrief
│                      interview, opened from a project card + the Overview nudge),
│                      ResumeViewsEditor,
│                      CoverLettersEditor (own entity referencing a view; letter exports),
│                      views/ (ViewEditor + the style/header/footer/item-select panels
│                      + ReadThroughMode, the full-screen reading overlay with flags)
├── sw.js            ← shell-only service worker: precaches index.html + the entry
│                      chunk + the fonts from a build-injected list. Has NO
│                      `cache.put` at all, so an /api response cannot be stored
│                      even in principle — see §16
├── swRegister.ts    ← its own index.html entry; registers in prod, unregisters in
│                      dev, owns the "new version — reload" prompt
└── index.css        ← self-hosted @font-face + design tokens + global a11y rules + utilities

server/              ← Express API + SQLite persistence
├── index.ts (VPS/dev entry: loads .env, refuses a damaged DB, prints the
│   bootstrap code) + app.ts (createApp: security headers, routers, static serving)
├── webhost.ts + webhostEnv.ts (the WEB-HOST bundle's entry: defaults a hosted
│   package needs — data dir outside the upload, trust proxy, locked until the
│   owner exists — applied only where neither env nor .env says otherwise;
│   then index.ts, then the self-updater. See WEBHOSTING.md)
├── webhostLoader.ts (the package's app.js: picks the version and starts it;
│   NEVER replaced by an update) + webhostLayout.ts (the versions/ layout and
│   current.json: trial starts, rollback, confirm — a contract between an old
│   loader and a newer installer, so change it only additively) +
│   webhostUpdate.ts (the web-host UpdateInstaller: where it may run, unpack
│   beside the running version, DB copy, switch, restart; the owner's
│   automatic-install choice and going back). See §14
├── env.ts (reads `.env` for the server build — the REAL environment always
│   wins, so a stray file cannot override a systemd unit or a Docker -e)
│   + runtimeConfig.ts (EVERY env variable the server reads, typed, read at
│   call time so Settings' applyToEnv still takes effect live; ESLint refuses a
│   process.env.X read anywhere else but the env writers; scripts/check-env-names
│   gates that every name read is in .env.example)
│   + config.ts (resolvePaths — THE answer to where the data folder, database,
│   log and sync folder are, for every entry point; the database default differs
│   by build: desktop data folder, checkout data/, web-host via RESUME_DB_PATH)
│   + diagnostics.ts (last sync / update / server failure per area, in memory;
│   the plain-text report behind Settings → Version → Copy diagnostics)
├── auth.ts (session cookie OR Bearer service token; three modes derived from
│   state, never declared: open / token / accounts) · accounts.ts (users,
│   sessions, grants, recovery codes — the identity half) · passwords.ts
│   (node:crypto scrypt, async, self-describing so cost is raisable) ·
│   access.ts (THE read/write rule — canRead/canWrite/readableWhere; the ONE
│   place authorization is decided) · bootstrap.ts (the one-time first-account
│   code, held in memory so a restart re-issues it) · csrf.ts (double-submit
│   token; exempt list is exact paths, never prefixes) · mail.ts (optional
│   outbound: sendmail argv-only or a hand-rolled SMTP client; addresses are
│   REJECTED not sanitised)
├── db.ts (createResumeDb +
│   lazy singleton; snapshots; dump/restore; close checkpoints WAL) · config.ts (PURE paths)
├── sqlite.ts (THE connection: node:sqlite behind a better-sqlite3-shaped facade —
│   adds pragma()/transaction(), copies null-prototype rows. No native addon)
├── registryDb.ts (instance-level cross-resume registry: canonical entries,
│   promoteFromResumes, mergeRegistry for desktop sync)
├── resumeId.ts (isValidResumeId — the ONE charset rule for an inbound id, which
│   is also the only untrusted field that becomes a FILENAME. Zero imports so
│   both inbound parsers can share it without a cycle)
├── backupFiles.ts (THE sync-folder layout: one `<slug>__<id>.json` per resume +
│   resume-studio-registry.json + tombstones; scan/reconcile/write/recordDeletion) ·
│   backupZip.ts (the same files as one manual-export archive) ·
│   backup.ts (LEGACY combined StoreBackupV1 — still read, never written) +
│   backupScheduler (writes edits OUT) + backupWatcher (fs.watch+fingerprint poll;
│   merges other machines' edits IN while running, not just at launch, and applies
│   tombstones) + backupRuntime (owns both)
├── settings.ts (settings.json: a desktop SNAPSHOT, a server sparse OVERLAY;
│   applyToEnv/applyServerSettings; OWNER_EDITABLE_KEYS) · storage.ts (payloadStats) ·
│   folders.ts (the sync-folder browser behind Settings' picker)
├── cookies.ts (THE `Secure` decision — follows req.secure, never NODE_ENV; see
│   §16. Every Set-Cookie in the app is built here)
├── localHost.ts (the `.localhost`/`.local` name: validation, the PURE hosts-file
│   text transform, the elevated write, and the loopback predicate app.ts guards on)
├── translate.ts (pluggable proxy: libretranslate/deepl/google/azure/llm) · translateDocker.ts
├── llm.ts (THE LLM layer: 7 providers, 2 wire protocols, chatComplete, high-end flag) ·
│   llmModels.ts (asks the provider what it offers — no hardcoded hosted model ids) ·
│   summarize.ts (one FEATURE on top of it: the one-line short description) ·
│   glossary.ts (C3 per provider: prompt block / DeepL resource / notranslate spans) ·
│   ollamaDocker.ts (app-driven local Ollama, like translateDocker) ·
│   dockerCli.ts (the spawn/compose/availability calls both Docker modules share)
├── agentTokens.ts (the AGENT credential: hashed, scoped, expiring, revoked with
│   the issuer's password) · agentStore.ts (changesets + the read-inclusive
│   audit log) · oauthStore.ts (OAuth clients + single-use codes) — see §17
├── mcp/             ← the MCP endpoint (§17): protocol (hand-rolled stateless JSON-RPC
│                      at /mcp; agent tokens ONLY) · tools (the whole tool surface —
│                      what is absent is the point) · ops (validate + resolve +
│                      classify add/replace) · registryOps (remove/merge a registry
│                      entry — proposal-only, every reference rewritten) ·
│                      submit (tier table, budgets, apply) ·
│                      fields (shared/cvFields + agent-only localized fields + the
│                      date/starred rules) · scalars (every plain field per section:
│                      kinds, vocabularies, validation for set_field and add_item) ·
│                      itemSpecs (shared/itemTemplates + the dates a new item takes) ·
│                      viewScope / digest (narrow copies of applyView and the
│                      bilingual digest — both render rich text through the DOM) · prompts ·
│                      oauth (discovery, registration, consent, PKCE exchange) ·
│                      rec (the loose-record readers the modules above share)
├── update/          ← UPDATES, shared by every build that installs one (§14):
│                      releases (the release feed: asset names, host allowlist,
│                      check, install target) · verify (download + SHA-256 +
│                      signature — downloadVerified is the ONE path both installers
│                      use) · releaseSignature (the Ed25519 public keys) ·
│                      versionName (the ONE version rule; zero imports, so the
│                      web-host loader can bundle it) · runtime (state machine,
│                      status, tray view; installs through an UpdateInstaller and
│                      knows no build's mechanics; state is PER PROCESS) · activity
│                      (when a résumé last changed — the auto-install's quiet spell)
├── version.ts (APP_VERSION + APP_VERSION_LABEL) · desktop/ (launcher, freePort,
│   openBrowser, notify, tray, trayIcon, installer (the desktop UpdateInstaller:
│   stage the .tar.gz, the per-OS swap script, relaunch), integration (the
│   app-menu entry + launch at sign-in on all three OSes; the OS is the record) —
│   CJS-bundled, see §14)
├── http/            ← body (bodyOf / objectBody / trimmedString — how every route reads
│                      a JSON body: absent reads as {}, a required object answers 400)
└── routes/          ← auth (login/logout/bootstrap/me), users (invites, the four
                        reset triggers, profiles, owner administration), resume,
                        registry, translate, llm, summarize, backup, settings, update,
                        diagnostics (owner-only plain-text report),
                        agents (the person's side of MCP: tokens, inbox decisions)

scripts/             ← build-desktop (assembles the portable release/ folder, per target
                        OS), build-webhost (the upload-ready web-host zip — the
                        loader app.js + versions/<v>/ with the bundled server and
                        dist, no npm install on the host) + buildInfo (the version /
                        channel / commit both bake in — only CI declares `release`) + smoke-webhost (starts
                        that package as a host would: serves, starts locked, and
                        a version that will not start is rolled back) + smoke-desktop
                        (starts release/ with its own Node: serves, opens the DB, logs,
                        shuts down on SIGTERM) + smoke-image.sh (starts the container
                        before it is pushed), third-party-notices (the dependency
                        closure + THIRD-PARTY-NOTICES.txt both bundles ship; also
                        computes the systray2 closure build-desktop vendors),
                        sign-release (signs each .sha256 in CI's sign job; fails without
                        the key or with a key the app does not trust),
                        check-release-assets (the 19-asset set, checksums and
                        signatures, checked before the release is published) +
                        release-notes (the tag's CHANGELOG section; fails without one),
                        check-bundle-size + check-control-chars + check-arch-map +
                        check-env-names (CI gates — check-arch-map asserts this very map
                        is complete, check-env-names that .env.example documents every
                        variable server/ reads), clean (npm run clean: every generated
                        folder, Stryker's sandboxes included), start (npm start: sets
                        NODE_ENV in-process so it works from any shell), dev-server
                        (pins the API port — see §11), recover (mints a reset link from
                        the machine itself — the owner's floor when nobody can issue one),
                        mutation-run, mcp-bridge (stdio ↔ /mcp for clients that only
                        launch commands; shipped in the desktop build), and the two
                        codegen steps: gen-section-icons, build-skill-taxonomy
tests/               ← Vitest (lib/store/components/server); e2e/ holds the Playwright
                        smoke + accessibility suites. See §10
```

### Layered design — these layers must stay clean
1. **`types/`** has zero runtime imports. Pure type definitions.
2. **`lib/`** is pure logic. No React. A few touch DOM/browser APIs but stay unit-testable (jsdom): `exporter.ts`, `viewFilter.ts`, `localCache.ts`, `richText.ts`, `image.ts`.
3. **`store/`** owns mutable state. Only place where data lives.
4. **`components/`** read from the store and call store actions. **No business logic in components — if a computation is more than one line, it goes in `lib/`** (see `lib/insights/completeness.ts`).

---
