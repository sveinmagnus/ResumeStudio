import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
// `vitest/config` rather than `vite` so the test block is typed without the
// triple-slash reference; `Plugin` still comes from vite, for the shell worker.
import { defaultExclude, defineConfig, type TestProjectInlineConfiguration } from 'vitest/config'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/** The document `src/sw.js` falls back to for every navigation. */
const SHELL_DOCUMENT = '/index.html'

/** The subset of a bundle entry `shellUrls` reads. */
interface ShellBundleEntry {
  type?: string
  fileName?: string
  isEntry?: boolean
  imports?: readonly string[]
  dynamicImports?: readonly string[]
  facadeModuleId?: string | null
  viteMetadata?: { importedCss?: Iterable<string> }
}

/**
 * The service worker's precache list: the shell document, every entry chunk
 * plus the closure of its STATIC imports, their CSS, and the self-hosted fonts.
 *
 * Static imports are always followed. A dynamic import is followed only into a
 * chunk whose own module is a COMPONENT (`src/components/`): the pages and
 * dialogs that are lazy purely to keep the first paint inside the bundle budget
 * (the view editor, Settings) are app UI, and a page that cannot open offline
 * is a broken offline shell. Everything else reached dynamically — pdfmake, the
 * DOCX exporter, pdfmake's per-family font modules, around 2 MB between them —
 * is a `src/lib` or `node_modules` module and stays out of the cache by
 * construction rather than by an exclusion list that a renamed chunk would slip
 * past. Exports are online-only.
 */
export function shellUrls(
  bundle: Record<string, ShellBundleEntry>,
  fonts: readonly string[],
): string[] {
  const entries = Object.values(bundle)
  const byFileName = new Map(entries.map((entry) => [entry.fileName ?? '', entry]))

  const js = new Set<string>()
  const css = new Set<string>()
  const walk = (fileName: string) => {
    if (js.has(fileName)) return
    const chunk = byFileName.get(fileName)
    if (!chunk || chunk.type !== 'chunk') return
    js.add(fileName)
    for (const sheet of chunk.viteMetadata?.importedCss ?? []) css.add(sheet)
    for (const dep of chunk.imports ?? []) walk(dep)
    for (const dep of chunk.dynamicImports ?? []) {
      const facade = byFileName.get(dep)?.facadeModuleId?.replace(/\\/g, '/') ?? ''
      if (facade.includes('/src/components/')) walk(dep)
    }
  }
  for (const entry of entries) {
    if (entry.type === 'chunk' && entry.isEntry && entry.fileName) walk(entry.fileName)
  }

  return [
    SHELL_DOCUMENT,
    ...[...js].sort().map((f) => `/${f}`),
    ...[...css].sort().map((f) => `/${f}`),
    ...[...fonts].sort().map((f) => `/fonts/${f}`),
  ]
}

/**
 * Emits `dist/sw.js` — `src/sw.js` with the build's precache list prepended.
 *
 * The version stamp is a hash of that list, because a browser reinstalls a
 * worker only when the worker's own bytes change: derived from anything else, a
 * deploy whose chunk hashes moved would leave the previous shell precached
 * behind an identical file.
 */
function shellServiceWorker(): Plugin {
  const root = import.meta.dirname
  return {
    name: 'resume-studio:shell-service-worker',
    apply: 'build',
    generateBundle(_options, bundle) {
      const fonts = readdirSync(path.join(root, 'public', 'fonts')).filter((f) => f.endsWith('.woff2'))
      const shell = shellUrls(bundle, fonts)
      const version = createHash('sha256').update(shell.join('\n')).digest('hex').slice(0, 12)
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: `self.__SW_VERSION__ = ${JSON.stringify(version)}\n`
          + `self.__SHELL__ = ${JSON.stringify(shell)}\n`
          + readFileSync(path.join(root, 'src', 'sw.js'), 'utf8'),
      })
    },
  }
}

const TESTS = 'tests/**/*.test.{ts,tsx}'

/**
 * What a test file may not do and still share a jsdom instance with others.
 *
 * Each is state that outlives the file once modules and the window are no
 * longer rebuilt between files: a hoisted `vi.mock` stays registered, the
 * store singleton keeps its data, Web Storage keeps its keys, the window keeps
 * its history entries, a fake clock or a stubbed global stays installed, a
 * render leaves its DOM, and a file that switches component CSS on would leave
 * it on. Anything that matches is run
 * isolated, so a false match costs a few seconds and a miss costs an
 * order-dependent failure: hence a broad pattern.
 */
const SHARED_STATE = new RegExp([
  String.raw`vi\.(?:mock|doMock|stubGlobal|useFakeTimers)\b`,
  String.raw`\buseStore\b`, String.raw`\bresetStore\b`,
  'localStorage', 'sessionStorage', '@testing-library', 'enableComponentCss',
  String.raw`\bhistory\.(?:pushState|replaceState|back|forward|go)\b`,
  String.raw`\b(?:globalThis|window|document|navigator)\.[\w$]+\s*=[^=]`,
  String.raw`Object\.defineProperty\(\s*(?:globalThis|window|document|navigator)\b`,
].join('|'))

/**
 * The jsdom test files outside `tests/components/` that touch none of the
 * state above — most of them only need `DOMParser` to read the HTML an
 * exporter or `richText` produced. Read off disk, so a new file joins (or
 * stays out) by what it does rather than by someone remembering a list.
 */
function sharedDomTests(): string[] {
  const root = import.meta.dirname
  const out: string[] = []
  const walk = (rel: string) => {
    for (const entry of readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const child = `${rel}/${entry.name}`
      if (entry.isDirectory()) {
        if (child !== 'tests/components') walk(child)
      } else if (/\.test\.tsx?$/.test(entry.name)) {
        const text = readFileSync(path.join(root, child), 'utf8')
        if (/@vitest-environment\s+jsdom\b/.test(text) && !SHARED_STATE.test(text)) out.push(child)
      }
    }
  }
  // A production build loads this config too, and the container image and the
  // web-host package build from a tree without tests/.
  if (existsSync(path.join(root, 'tests'))) walk('tests')
  return out.sort()
}

const SHARED_DOM = sharedDomTests()

export default defineConfig({
  plugins: [react(), shellServiceWorker()],
  // Asset URLs must be absolute: with a relative base, a hard load of a deep
  // route (/r/:id — bookmark or reload) resolves ./assets/* against /r/, the
  // SPA catch-all answers HTML, and strict MIME checking refuses to boot the
  // app. Both the VPS and desktop builds serve the client at the origin root,
  // so '/' is correct everywhere. (Caught by e2e/smoke.spec.ts.)
  base: '/',
  server: {
    // An injected PORT names the CLIENT's port (see scripts/dev-server.mjs,
    // which pins the API elsewhere for exactly that reason). Honouring it lets
    // a launcher place the dev client on a free port when 5173 is taken by
    // another checkout; unset, Vite's own default holds.
    port: Number(process.env.PORT) || 5173,
    proxy: {
      '/api': {
        // Kept in step with scripts/dev-server.mjs, which pins the API port to
        // the same variable. Deliberately NOT `PORT`: launchers inject that to
        // choose the CLIENT's port, and having both processes read it is what
        // made the dev API unreachable from the in-app browser preview.
        // 127.0.0.1, not localhost: an open dev API listens on IPv4 loopback only,
        // and `localhost` may resolve to ::1 first.
        target: `http://127.0.0.1:${process.env.RESUME_SERVER_PORT ?? 3001}`,
        changeOrigin: true,
      },
      // External agents (MCP + its OAuth). The Host is kept as the CLIENT's, so
      // the discovery links the server builds point back here, where the
      // consent page (an SPA route) is actually served in dev.
      ...Object.fromEntries(['/mcp', '/.well-known/oauth-', '/oauth/register', '/oauth/token'].map((p) => [p, {
        target: `http://127.0.0.1:${process.env.RESUME_SERVER_PORT ?? 3001}`,
        changeOrigin: false,
      }])),
    },
  },
  test: {
    // Default env is node; component tests opt into jsdom via the
    // `@vitest-environment jsdom` pragma (see tests/components/*.test.tsx).
    environment: 'node',
    /**
     * Two projects, split by what a file costs to set up rather than by area.
     *
     * Every jsdom file used to build its own window and import jsdom (about 3s
     * on Windows) — 122 files, 54 of them not component tests at all: they
     * render an export and read it back with `DOMParser`. Those share one
     * window per worker (`isolate: false`), so jsdom is paid once per worker
     * instead of once per file. Which files qualify is decided by
     * `sharedDomTests` above; everything else runs isolated as before.
     *
     * `include` lives on each project, never here: a project `extends` the
     * root, and arrays concatenate on the way, so a root include would put
     * every file in both projects. scripts/mutation-run.mjs drops `projects`
     * from its scoped configs for the same reason.
     */
    projects: [
      {
        extends: true,
        test: { name: 'isolated', include: [TESTS], exclude: [...defaultExclude, ...SHARED_DOM] },
      },
      ...(SHARED_DOM.length ? [{
        extends: true,
        test: { name: 'shared-dom', include: SHARED_DOM, environment: 'jsdom', isolate: false },
      } satisfies TestProjectInlineConfiguration] : []),
    ],
    /**
     * 8s per test, against a slowest test of 1.82s under coverage and 1.13s
     * without it on the 4-vCPU CI runner (CI run of 99834b2, 2026-12-20): more
     * than four times the worst real case, so a slow runner still passes and a
     * test that has genuinely become slow (or hangs) fails instead of hiding
     * inside a budget eight times its need, as it could at 15s. RTL's own
     * `asyncUtilTimeout` (tests/setup-rtl.ts) sits inside this at 3s.
     */
    testTimeout: 8000,
    /**
     * Cap worker concurrency.
     *
     * Vitest defaults to one worker per core. On a 12-core machine that put
     * ~370s of jsdom environment setup against ~100s of wall clock, and the
     * heavier component tests missed even a 15s budget — the suite failed
     * intermittently with a DIFFERENT test each run (ResumeViewsEditor's
     * pop-out, Autocomplete's debounce), every one of which passed in
     * isolation.
     *
     * Most of that turned out not to be contention at all: each role query
     * made jsdom resolve the CSS cascade over every style block mounted, which
     * tests/setup-rtl.ts now switches off, and the shared-dom project above
     * pays for jsdom once per worker rather than once per file. The cap stays
     * because each isolated jsdom file still loads jsdom itself, which is pure
     * CPU, and a desktop shared with other work should not hand the suite every
     * core. CI runners have fewer cores than the cap, so it never binds there.
     */
    maxWorkers: 4,
    /**
     * Undo spies and env stubs between tests automatically, rather than relying
     * on every file remembering an afterEach.
     *
     * 23 files use `vi.spyOn`; three of them never restored — and one
     * (ImportScreen) left `HTMLInputElement.prototype.click` permanently
     * neutered for every later test in the file, which is the kind of thing
     * that silently passes until a new test depends on a real click.
     *
     * Both options run before each test, so a `beforeEach` that installs a spy
     * (exporter.test.ts) still works. No spy is installed in `beforeAll`, so
     * nothing depends on one surviving between tests.
     */
    restoreMocks: true,
    unstubEnvs: true,
    // Registers @testing-library/jest-dom matchers on Vitest's `expect`.
    // Safe to load in either env — registration has no DOM-side effects.
    setupFiles: ['tests/setup-rtl.ts'],
    coverage: {
      provider: 'v8',
      /**
       * Everything the suite is meant to exercise: the client, the store, the
       * server and shared/. The store and the server were outside this list,
       * so useResumePersistence.ts (the save and conflict path) and the whole
       * authorization layer could lose every test without the ratchet moving.
       * Left out: declarations (shared/types, *.d.ts), which have nothing to
       * run, and the two process entry points no test boots (the same two the
       * mutation audit leaves out).
       */
      include: ['src/**/*.{ts,tsx}', 'server/**/*.ts', 'shared/**/*.ts'],
      exclude: [
        '**/*.d.ts', 'shared/types/**', 'src/main.tsx',
        'server/index.ts', 'server/desktop/launcher.ts',
      ],
      reporter: ['text', 'html', 'json-summary'],
      // A run with one failing test still writes the table. Without this a
      // single flake made the per-directory figures impossible to re-measure,
      // which is how the src/lib thresholds sat unraised for months.
      reportOnFailure: true,
      /**
       * A ratchet, not a target.
       *
       * Each number sits a point or two BELOW what the suite actually achieves
       * today, so the gate fires on decay rather than on noise. Raise them when
       * coverage genuinely improves; do not lower them to make a red build
       * green — that is the one move that turns this into decoration.
       *
       * `src/lib` is held to a much higher bar than the global figure because
       * it is the pure logic: importers, exporters, the merge engine, the view
       * filter. It is cheap to test and expensive to get wrong. Components are
       * deliberately not chased to the same number — they are also covered by
       * the Playwright suite and the jest-axe pass, and tests written purely to
       * move a component coverage number tend to assert that render() rendered.
       */
      /*
       * Measured 2026-12-20 over the widened include (statements / branches /
       * functions / lines): all 86.57 / 81.99 / 81.23 / 88.72; src/lib 96.84 /
       * 92.40 / 97.85 / 97.81; src/components 71.03 / 65.63 / 64.20 / 74.63;
       * src/store 73.20 / 65.98 / 79.60 / 76.42; server 89.51 / 86.75 / 90.19 /
       * 92.04; shared 99.77 / 92.50 / 100 / 100. Each floor sits a point or so
       * under its figure. The old floors (78 global, 86 for src/lib) let about
       * ten points decay before anything fired, and measured neither the store
       * nor the server.
       */
      thresholds: {
        statements: 85,
        branches: 80,
        functions: 80,
        lines: 87,
        'src/lib/**/*.ts': { statements: 95, branches: 91, functions: 96, lines: 96 },
        'src/components/**/*.{ts,tsx}': { statements: 70, branches: 64, functions: 63, lines: 73 },
        'src/store/**/*.ts': { statements: 72, branches: 65, functions: 78, lines: 75 },
        'server/**/*.ts': { statements: 88, branches: 85, functions: 89, lines: 91 },
        'shared/**/*.ts': { statements: 99, branches: 91, functions: 99, lines: 99 },
      },
    },
  },
})
