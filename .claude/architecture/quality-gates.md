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
- `npm run test:coverage`: a ratchet set just below current, so it catches decay, not
  noise. The thresholds live in `vite.config.ts`; do not copy the numbers into docs.
- `npm run test:mutation`: Stryker over `src/lib`, `server/` and `shared/`, ONE module
  at a time (`scripts/mutation-run.mjs` generates a scoped config per module;
  `stryker.config.json` is only for a bare `npx stryker run`). An audit before a
  release, not a CI gate: it reports which assertions are not there.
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
