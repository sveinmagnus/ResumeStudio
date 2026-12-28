---
name: software-testing
description: How to test code and run quality assurance so the output is genuinely trustworthy, not just green. Use when asked to test, verify, QA, add test coverage, review test quality, harden a change, or confirm something works. Covers the typecheck/test/build gate, writing high-signal tests that find real bugs, regression tests, live verification discipline, and telling real failures apart from environment noise.
---

# Software Testing & QA

Goal: make the QA output *trustworthy*. A green test run that asserts the wrong
thing, or a "works!" claim based on a misread, is worse than no QA — it
launders a bug into "verified." Everything below is in service of: **does this
change actually do what it's supposed to, and will I know if it later breaks?**

---

## 1. The quality gate — run it whole, every time

Order matters; each step catches what the previous one misses, and this is the
same order `.github/workflows/ci.yml` runs, so a local pass predicts a green CI.
**`npm run verify` runs steps 1–7 in this order** and stops at the first
failure; it runs the tests under coverage (`npm run test:coverage`) instead of
`npm test`, so the ratchet is checked in the same pass for about the same time.

1. **Lint** (`npm run lint`) — not a style pass. Every rule in
   `eslint.config.js` either encodes a CLAUDE.md invariant or catches a bug the
   type system can't see, so a lint failure is usually a real defect. Warnings
   fail it too (`--max-warnings 0`), and so does a disable directive that no
   longer suppresses anything. `tests/lintRules.test.ts` shows every custom
   rule a breach and fails if it stops firing: a green lint only proves nothing
   matched, and the `shared/` layering rule had in fact matched nothing for a
   week because the import resolver was not configured for that block. Adding a
   custom rule means adding its breach there.
2. **Control characters** (`npm run check:text`) — a raw NUL makes git and grep
   treat the whole file as binary, which is how an edit escapes review.
3. **Architecture map** (`npm run check:arch`) — every module under `shared/`,
   `src/lib`, `src/store`, `server/`, `scripts/` and the top of `src/` is a bullet
   under its own folder in `.claude/architecture/architecture-map.md` (CLAUDE.md §3),
   and every path and § the agent docs name exists. It fires when you added a
   module or a doc reference, and the fix is one line.
   **Environment names** (`npm run check:env`) run next: every variable `server/`
   reads is documented in `.env.example`.
4. **Typecheck** (`npm run typecheck` / `tsc --noEmit`) — covers *all four*
   tsconfig projects (client, server, shared, tests). Clean types are table
   stakes, not done.
5. **Tests** (`npm test`) — the behavioural contract.
6. **Build** (`npm run build`) — the prod bundler catches what `tsc` cannot:
   missing exports from third-party packages, broken dynamic imports, lazy-chunk
   problems. *Never skip the build because typecheck was clean.*
7. **Bundle budget** (`npm run check:bundle`, needs step 6's output) — asserts
   the initial payload and that the heavy chunks are still lazy. The payload is
   read off `dist/index.html`: every module script, `modulepreload` and
   stylesheet it loads, gzipped, so weight that lands in a preloaded side chunk
   counts. A static import of `lib/export/exporter` or `lib/export/pdfExporter`
   fails here, not earlier. Over budget: find what moved into the first paint
   and make it lazy (`src/components/lazyModals.tsx` is the pattern for a
   dialog, `React.lazy` in `App.tsx` for a page); the service worker precaches
   lazy chunks whose module is a component, so they still open offline.

For user-facing changes, add an **8th step: live verification** (§5). "Tests
pass" ≠ "the feature works."

CI additionally runs the Playwright suites on three engines, CodeQL and
gitleaks in parallel jobs. Those are worth reaching for when you've touched UI
or anything security-shaped, but they are not part of the fast local loop.

The coverage ratchet measures the client, `src/store`, `server/` and `shared/`
(not only `src/lib` and components, as it once did), with a floor per area set
just under the last measurement. A failing test no longer hides the table
(`reportOnFailure`), so a per-area figure can always be re-read.

Run the gate **before declaring done and before committing**, not just at the
end of a long edit.

---

## 2. Write tests that can actually find bugs

A test only has value if it could fail for a real reason. High-signal habits:

- **Pin the documented contract.** When a comment / README / guide says "X
  happens," write a test that asserts X. Divergence between doc and code is a
  rich bug seam. *(This session: the importer's doc said the work-experience id
  map is built before projects so links resolve — the code built it after, so
  every link was silently `null`. A contract test caught it.)*
- **Assert the no-op.** For every mutation, also test that an *unobservable*
  change does **not** happen: unknown id → no state change, no counter bump;
  same-position move → no-op. Over-eager mutation hides here. *(Caught
  `updateItem`/`moveItem` bumping a mutation counter when nothing changed.)*
- **Test the fallback chain, including empties.** Resolution/precedence logic
  must be tested with empty strings, missing keys, and "first non-empty wins" —
  not just present/absent. *(A `resolve()` returned `''` when the primary key
  held an empty string instead of falling through.)*
- **Table-driven tests for parsers, importers, formatters.** One row per
  documented edge case (alternate input shapes, normalisation, malformed input
  that must not throw, ID stability, ordering, dedup).
- **Round-trip / identity tests for serializers.** `import(export(x))` deep-equals
  `x`; survive a real `JSON.parse(JSON.stringify(...))` cycle, not just an
  in-memory object.
- **Smoke tests for binary / heavy artifacts.** Don't assert exact bytes. Check
  structure: a `.docx` starts with the ZIP magic `PK\x03\x04` and contains
  `word/document.xml` + `[Content_Types].xml`; a bigger input yields a bigger
  file; excluded items are absent. Enough to prove "it produced a real, correct
  document" without brittleness.

---

## 3. Test at the right altitude

If a piece of logic is hard to test, that is a **design signal**, not a reason
to skip the test.

- **Extract tricky logic out of React hooks / IO / the DOM into a pure module,
  then unit-test the pure module.** The bug-prone part becomes deterministic and
  fast to test; the hook/component shrinks to thin glue. *(Burst-undo logic
  lived tangled inside a `useEffect` with timers and refs and had zero coverage
  — that's exactly where the bug hid. Extracting a pure `UndoHistory` class made
  the burst rule testable and the regression obvious.)*
- **Test through the seam the app actually uses.** For a Zustand/Redux app the
  store is a clean seam — drive actions, assert state. For pure libs, call the
  function. Reach for full component/E2E tests only for behaviour you can't
  reach more cheaply.
- **Mock at the boundary.** Stub `fetch`, pass an `AbortSignal`, fake timers —
  test the error matrix (404, 500, abort, network-down) without a live backend.

---

## 4. When a bug is fixed, leave a tripwire

- **Every bug fix ships with a regression test** that fails before the fix and
  passes after. Name it after the symptom, reference the commit/issue in a
  comment. The fix is not done until that test exists.
- **Coverage is a discovery tool, not a target.** Don't chase a percentage. *Do*
  read the report for **0%-covered files** — they're often dead code (this
  session found an orphaned module that way) or an untested risk surface.

---

## 5. Live / manual verification discipline

Unit tests prove logic; only running the app proves the feature. When you
verify by hand (browser, CLI, API):

- **Control the environment.** Start from known state: clean/seeded DB, a server
  you know is up, caches cleared. Stale persisted state from earlier experiments
  will masquerade as a bug (a leftover `resume: null` row made an editor render
  blank — not a code defect).
- **Wait for async to settle; don't query mid-boot.** Poll for a readiness
  signal (an element exists, content length > N) before asserting. A "blank
  page" is often "you looked before load finished."
- **Re-derive the EXPECTED result *before* you look at the actual.** State the
  prediction, then observe. Rationalising whatever you see is how a bug passes
  review: *typing "Hello" then one undo should yield `""` (whole burst); I
  earlier saw `3→2` on a list and called it "works" when it was the bug —
  reverting only the last change.*
- **Exercise the failure path, not just the happy path.** Save-failure banner +
  retry, offline fallback, pop-up-blocked export, empty/again-empty states.

---

## 6. Real failure vs. environment noise

Before filing something as a bug, rule out the harness. Common false alarms:

- **HMR / Fast-Refresh artifacts** after editing a hook: "React has detected a
  change in the order of Hooks" comparing the *old* module's hook sequence to
  the *new* one. A full reload (or restart the dev server) clears it. If the
  production **build** is clean and unit tests pass, the code is fine.
- **Port collisions** between the dev server and the API are *not* a free pass
  any more: `scripts/dev-server.mjs` pins the API to `RESUME_SERVER_PORT ?? 3001`
  before handing off, so an injected `PORT` (the in-app preview sends 5173) moves
  the CLIENT only. If `/api` calls fail against the wrong port today, treat it as
  real — you started the server some other way, or set `PORT` expecting it to
  move the API. `RESUME_SERVER_PORT` is the lever.
- **Stale local/persisted state** — localStorage cache, a DB row from a prior
  manual `PUT`, a service worker. Clear it and retry.
- **Pop-up blockers / permissions** for print/export/clipboard flows.
- **A worktree's own `node_modules`** can lag `package-lock.json`. It survives
  lint, typecheck and build, then fails at runtime — a stale pdfmake once left
  the 0.3 font containers resolving to the parent install while the core
  resolved to a 0.2 copy in the worktree, and the only symptom was
  `addFontContainer is not a function` in the browser. `npm ci` there before
  believing anything else.
- **Only Firefox failing, only locally, only on Windows** is the
  `PLAYWRIGHT_BROWSERS_PATH` trap (see `playwright.config.ts`), not a product
  bug. Note the converse: a failure that reproduces on Chromium *and* WebKit is
  not engine-specific no matter which engine reported it first — check a second
  engine before theorising about the first.

Conversely, **don't dismiss a real failure as "flaky."** If you can't explain
*why* it's environmental, treat it as real until proven otherwise.

### A test that times out only under load

Raising the timeout is the last move, not the first. Two causes produced every
intermittent red build this suite had, and neither was a slow machine:

- **jsdom resolves the whole CSS cascade for `getComputedStyle`**, and a
  `getByRole(…, { name })` asks it about nearly every element on the page. With
  the components' inline `<style>` blocks in the document that was 74% of the
  slowest file's CPU. So component CSS is **inert in jsdom by default**
  (`tests/setup-rtl.ts`); a file whose assertions depend on what CSS hides — an
  axe run, a `toBeVisible()` against a class rule — calls
  `enableComponentCss()` from `tests/helpers/componentCss.ts` before its first
  render. A hidden-by-class element IS visible to queries everywhere else.
- **A fake clock with `shouldAdvanceTime` also runs on real time**, so a loaded
  runner fits extra timer ticks into any `await`. A mock that answers by call
  count (`reads[i++]`) is then already past the reading the test asserts on.
  Make the mock answer with state the TEST sets, and change that state between
  assertions.

To find out which it is, profile instead of guessing: start
`node:inspector`'s `Profiler` in a temporary `beforeAll` in the setup file and
write the profile in `afterAll` (Vitest's `--cpu-prof` exec flag loses it when
the worker is torn down).

The budgets are tight on purpose: 8s per test (`vite.config.ts`), 20s for
`ResumeViewsEditor.test.tsx` and 10s for `ItemSelectTools.test.tsx`, the two
files that mount the whole view editor. Measured under coverage on a quiet
Windows desktop (2026-12-20): the slowest test elsewhere takes 5.5s (under 2s on
the CI runner), the view editor's slowest 7.4s in the full suite and 8.6s alone
(1.8s on CI), the item picker's 3.0s.
A budget eight times the need hides a test that has really become slow. The flip side: on a desktop that is also
running other heavy work (several sessions' gates at once), tests DO time out
at these budgets, a different one each run. That is the machine, not the
suite; re-run when it is quiet, or measure with `--testTimeout=60000` on the
command line and leave the config alone.

### The two Vitest projects

`vite.config.ts` splits the suite into `isolated` (every file gets a fresh
environment, as Vitest does by default) and `shared-dom`: jsdom files outside
`tests/components/` that share one window per worker (`isolate: false`), so
jsdom is loaded once per worker rather than once per file. Membership is
computed from each file's text (`sharedDomTests`): a jsdom pragma and none of
`vi.mock`, the store, Web Storage, Testing Library, fake timers, a stubbed or
assigned global, history navigation or `enableComponentCss`. A file that
passes only in isolation, or that breaks the file after it, is touching state
that pattern missed; add the pattern rather than special-casing the file.
`tests/setup-rtl.ts` runs once per FILE in both projects, which is why its
`createElement` patch is installed once and the component-CSS flag reset each
time.

---

## 7. When a test fails: triage, don't reflex-fix

A red test means *something* disagrees. Decide **which side is right**:

- **Code bug** → fix the code, keep the test.
- **Test encodes an outdated contract** that changed *intentionally* → update
  the test to the new contract, with a comment saying why it changed. *(When
  detection was deliberately loosened to accept any version envelope, the old
  "rejects future version" assertion was updated, not deleted.)*
- **Ambiguous/over-specified test** → tighten the scenario so it tests one clear
  thing.

**Never** make a test pass by deleting it, loosening it to meaninglessness, or
weakening an assertion you don't understand. That converts a signal into a lie.

---

## 8. Reporting QA honestly

Distinguish, explicitly, between:

- **Verified** — you ran it and observed the expected result (say how).
- **Covered by tests** — automated, and what they assert.
- **Assumed / not exercised** — be upfront (e.g. "the live third-party
  round-trip isn't in CI; only the mocked error paths are").
- **Environmental** — failures you've attributed to the harness, with the reason.

State counts that matter (N tests passing, gate green) and what changed since
the last run. A precise "X is verified, Y is covered, Z is assumed" is far more
useful than a blanket "all good."

---

## Anti-patterns (don't)

- Skipping the build because `tsc` was clean.
- Asserting implementation details instead of observable behaviour.
- Tests that merely restate the code (they lock in shape, not correctness, and
  break on every refactor).
- Constructing entities inline in every test instead of shared fixtures/factories
  (one shape change → dozens of edits).
- Forgetting to reset a singleton store/state between tests (leakage → false
  pass/fail).
- Calling a feature "verified" from one happy-path click, or from a misread.
- Treating a green suite as proof the *feature* works — run the app too.
