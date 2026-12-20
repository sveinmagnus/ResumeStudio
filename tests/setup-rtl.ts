/**
 * Vitest global setup — runs for every test file regardless of environment.
 *
 * Everything here concerns the DOM, so under the `node` environment it does
 * nothing at all — including not importing Testing Library. Two thirds of the
 * suite is node-only, and loading RTL and the jest-dom matchers into each of
 * those files cost about half a second apiece for code they cannot use.
 *
 * Under jsdom it:
 *
 * 1. Registers the jest-dom matchers on Vitest's `expect`.
 *
 * 2. Cleans up React Testing Library renders between tests. RTL ships
 *    auto-cleanup that runs in `afterEach`, but only when `afterEach` is
 *    a global. Vitest does not register globals by default, so we wire
 *    cleanup up explicitly here. Without this, DOM from one test bleeds
 *    into the next and queries like `getAllByRole` return stale nodes.
 *
 * 3. Aligns RTL's async timeout with the raised `testTimeout`.
 *
 * 4. Restores jsdom's Web Storage over Node's built-in one (Node 25+).
 *
 * 5. Keeps component `<style>` blocks out of jsdom's cascade unless the file
 *    opted in (`tests/helpers/componentCss.ts` has the measurements).
 */
import { afterEach } from 'vitest'
import { componentCssIsLive, resetComponentCss } from './helpers/componentCss'

const PATCHED = Symbol.for('resume-studio.tests.inertStylePatch')

type JsdomWindow =Pick<Window, 'localStorage' | 'sessionStorage'> & { Document: typeof Document }

const dom = (globalThis as { jsdom?: { window: JsdomWindow } }).jsdom

if (dom) {
  const { cleanup, configure } = await import('@testing-library/react')
  await import('@testing-library/jest-dom/vitest')

  /**
   * `findBy*` and `waitFor` do NOT honour Vitest's `testTimeout` — they use RTL's
   * own `asyncUtilTimeout`, which is still at its 1s default. vite.config.ts's
   * testTimeout governs the test as a whole: a `findByRole` inside one still
   * gave up after 1s, well before a loaded runner had rendered.
   *
   * 3s keeps a real "element never appears" bug failing fast and stays inside
   * the 8s testTimeout, so a failed query reports itself instead of the test
   * timing out around it.
   */
  configure({ asyncUtilTimeout: 3000 })

  /**
   * Node 25+ ships its own `localStorage`/`sessionStorage` globals, and Vitest's
   * jsdom environment only copies a window key onto the global when the global
   * does not already have it. So under jsdom the tests got Node's storage, which
   * is `undefined` unless Node was started with `--localstorage-file` — 215
   * component tests failed on Node 26 while CI, on Node 24, stayed green. Point
   * both names back at jsdom's own storage. A no-op on Node 24 (the values are
   * already jsdom's).
   */
  for (const key of ['localStorage', 'sessionStorage'] as const) {
    Object.defineProperty(globalThis, key, {
      value: dom.window[key],
      configurable: true,
      writable: true,
    })
  }

  /**
   * A `<style>` whose `type` is not CSS is, by the HTML spec, not a stylesheet:
   * jsdom never parses it and the cascade never sees it, while its text stays
   * in the DOM for any test that reads it. Marked at creation because the sheet
   * is built the moment the element is connected.
   *
   * Only elements made through `createElement` — which is how React makes them
   * — are touched. A document that was PARSED (an export's HTML, the preview
   * iframe's srcdoc) keeps its styles, since those are the thing under test.
   */
  const INERT_STYLE_TYPE = 'text/x-inert-in-tests'
  const documentProto = dom.window.Document.prototype as Document & { [PATCHED]?: true }
  // In the shared-dom project this file runs once per test FILE against the
  // same window, so the patch is installed once and the flag reset each time.
  resetComponentCss()
  if (!documentProto[PATCHED]) {
    const createElement = documentProto.createElement
    documentProto.createElement = function createElementWithInertStyles(
      this: Document,
      ...args: Parameters<Document['createElement']>
    ) {
      const el = createElement.apply(this, args)
      if (el.localName === 'style' && !componentCssIsLive()) el.setAttribute('type', INERT_STYLE_TYPE)
      return el
    } as Document['createElement']
    documentProto[PATCHED] = true
  }

  afterEach(() => {
    cleanup()
  })
}
