# Quality gates and test suites

What each gate and suite guards, the detail behind CLAUDE.md §2 and §10. Read it
before adding, loosening or removing a lint rule, a gate or a suite. How to write
tests: `.claude/skills/software-testing.md`. How CI and releases run them:
`.claude/skills/ci-and-release.md`. Incidents behind these: `.claude/decision-log.md`.

## Type-checking

`npm run typecheck` covers four projects (client, server, shared, tests), because
they need different `lib`/`types` and neither build config may compile a test file.
`tsconfig.tests.json` owns `tests/`, `e2e/` and the root config files (DOM + node +
vitest/playwright types, plus `src/**/*.d.ts` for the ambient declarations);
`tsconfig.lint.json` extends it, so ESLint's type-aware rules and the compiler agree
about a test file's types. A fixture asserting a shape the app cannot produce is a
test that passes and proves nothing.

## ESLint (`eslint.config.js`)

Deliberately NOT a style guide: no formatting, no import ordering. Every rule enforces
an invariant in CLAUDE.md or catches a bug class the type system cannot see. Read the
config before adding to it; a rule that is OFF carries its reason there.

- **Project invariants** (`no-restricted-syntax` / `no-restricted-imports`): lucide
  namespace imports; a static import of `lib/export/exporter` or `lib/export/pdfExporter`;
  `process.env` in client code; `transition: all`; `dangerouslySetInnerHTML`;
  `target="_blank"` without `rel`; `lib/export/exportStrings` imported from
  `components/`; redefining a `.pf-*` primitive in a component `<style>` block;
  `font-size` below 11px.
- **A raw control character in a string literal** (`Literal[raw=…]`), matched on the
  RAW source, so `\u0000` is legal and the raw byte is not.
- **Conventions measured at zero violations before switching on**: `eqeqeq` (with
  `{ null: 'ignore' }`), `import-x/no-default-export` in
  `components/`/`lib/`/`store/`, and `consistent-type-imports`, a layering rule: an
  unmarked type-only import is a real runtime module edge, which `no-cycle` and §3 police.
- **The §3 layering** (`import-x/no-restricted-paths`): lib/ may not import
  components/ or store/; types/ imports nothing; store/ may not import components/
  except `ui/ConfirmDialog`. Plus `no-cycle`.
- **Five type-aware rules**, chosen individually (the preset is not enabled):
  `no-floating-promises`, `no-misused-promises`, `await-thenable`, `require-await`,
  `return-await`. `void f()` is the house fire-and-forget marker.
- **Accessibility** (`jsx-a11y`), complementing jest-axe: axe sees only what a test
  mounts; this sees every component.
- **Test correctness** (`@vitest/eslint-plugin`, `testing-library`): a `findBy*`
  without `await` is always truthy and always passes.
- **OFF, with recorded reasons**: the React Compiler rules (no compiler adopted);
  three jsx-a11y interaction rules (enlarged hit-areas next to real controls; adding
  tabIndex would create a duplicate tab stop); three testing-library/vitest rules
  that fight this suite's deliberate style.
- `eslint-plugin-jsx-a11y` still declares a peer of `eslint@<=9`; it runs on 10, so
  `package.json → overrides` pins that peer to `$eslint`. Drop the override once the
  plugin ships an eslint-10 peer.

## The other gates

- `npm run check:text`: a raw control character anywhere git tracks (ESLint covers
  `.ts`/`.tsx` only). `.gitattributes` keeps files textual for `git diff`/`git grep`,
  but plain grep ignores it, so the CI check is the enforcement.
- `npm run check:arch`: `scripts/check-arch-map.mjs` (every module is a bullet under
  its own folder in `.claude/architecture/architecture-map.md`, and every name there
  exists) and `scripts/check-doc-paths.mjs` (every repo path and § reference in the
  agent docs exists; every agent doc is a `knowledge.yaml` unit).
- `npm run check:bundle`: the initial-payload budget and that the heavy chunks stay lazy.
  A first-load module carries everything it imports from, so a small helper living
  beside a large module drags the large one in: move the helper out (data-only
  `styleScales`, `sectionTitles`, `bulkSections`, `agentAttention`) rather than raise
  the budget.
- `npm run test:coverage`: a ratchet set just below current, so it catches decay, not
  noise. The thresholds live in `vite.config.ts`; do not copy the numbers into docs.
- `npm run test:mutation`: Stryker over `src/lib`, `server/` and `shared/`, ONE module
  at a time (`scripts/mutation-run.mjs` generates a scoped config per module;
  `stryker.config.json` is only for a bare `npx stryker run`). An audit before a
  release, not a CI gate: it reports which assertions are not there. Arguments
  go after `--` (npm keeps a flag before it; a swallowed `--force` is honoured
  and announced): module names, `--force` (the whole tree = a resumable sweep),
  `--from`, `--limit`, `--budget`, `--timeout <minutes>`,
  `--mutant-timeout <seconds>`, `--tests` (print the suites a module is measured
  against, run nothing), `--report` (also `npm run test:mutation:report`) and
  `--survivors [module] [--skip Mutator,…]`. Results land in
  `reports/mutation/summary.json`, each module's mutants in
  `reports/mutation/files/`. The script's header is the reference.
- CI also runs CodeQL (`security-extended`), gitleaks, an advisory depcheck and the
  Playwright suites on three engines.

## What the suites cover

- **`tests/lib/`**: every pure-logic library. Security-regression suites:
  `tests/lib/views/viewFilter.test.ts` (XSS escaping, `<style>`/attribute breakout),
  `tests/lib/views/viewStyle.test.ts` (`sanitizeHexColor`),
  `tests/lib/views/viewHeader.test.ts` (boundary validators).
- **The store**: generic CRUD, `moveItem`/`reorderItem`, `mutationCount` semantics.
- **`tests/components/`** (RTL): every editor, shell and ui primitive: render →
  interact → assert through the store.
- **`tests/server/`** (node env): db, translate, settings, config, backup, auth (bearer +
  cookie matrix), and route suites via supertest against `createApp()` with
  `RESUME_DB_PATH=':memory:'`. `tests/server/scoping.test.ts` is the authorization matrix.
- **E2E smoke** (`e2e/smoke.spec.ts`): the REAL prod server, create → edit/auto-save/
  reload → view preview → unknown-id bounce. Keep it thin.
- **E2E accessibility** (`e2e/a11y.spec.ts`): axe with real layout (contrast actually
  evaluated, unlike jsdom) plus keyboard journeys: skip link, reaching a field by Tab,
  a visible focus ring on every stop.
- **Export integrity** (`tests/exportIntegrity.test.ts`): the DOCX is a valid OOXML
  package (well-formed parts, no dangling relationship ids, every content type
  declared), which decides whether Word offers to "recover" it. Its negative-control
  block corrupts a real archive to prove the checks can fail.
- **Scale** (`tests/scale.test.ts`, `tests/server/scale.test.ts`): a large CV
  (`tests/helpers/largeStore.ts`) against payload-weight thresholds and render budgets;
  snapshots stay image-free. Read the printed number before changing a budget.
- **Not covered**: the live LibreTranslate round-trip (proxy paths are unit-tested with
  a mocked `fetch`).

## The CLAUDE.md rules in full

CLAUDE.md keeps each rule in a line or two. This is the fuller wording, with
the reason for each, as it stood before that file was tightened (December 2026).
When the two disagree, CLAUDE.md is current.

### CLAUDE.md §2, Stack and conventions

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

#### Code rules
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

#### Accessibility (hold these when touching UI)
- Every form control has a programmatic name (`htmlFor`/`useId` or `aria-label`).
  `DualField`/`RichField` name each column `"<label> (<locale name>)"` and set `lang`.
- Async status is a live region: `role="status"` for progress, `role="alert"` for
  failures. Never conditionally unmount a live region (`SaveStatus` stays mounted).
- A titled dialog is `components/ui/ModalShell` and goes through
  `components/ui/useDialog.ts` (initial focus, Tab trap, Esc, focus restore) +
  `aria-modal` + `overscroll-behavior: contain`.
- No `transition: all`; list properties. Reduced motion, the focus ring and the
  `forced-colors` outline are global in `index.css`; never add a per-component copy.

#### Gates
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

#### Naming
- Files: `PascalCase.tsx` components, `camelCase.ts` libraries. Types `PascalCase`, no `I` prefix.
- Store actions are imperative verbs (`addItem`, `moveItem`, `replaceData`).
- Locale codes follow CVpartner where compatible (`en`, `no`, `se`, `dk`); `int` becomes `en` on import.

### CLAUDE.md §10, Testing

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
