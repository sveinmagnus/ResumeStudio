/**
 * Whether a component's inline `<style>` block is a real stylesheet in the
 * test file that is running. Off unless the file asks.
 *
 * jsdom resolves the full cascade for `getComputedStyle`: every rule of every
 * sheet in the document, matched against the element, for each element asked
 * about — and it throws the result away on any DOM mutation. A `getByRole`
 * with a `name` asks about nearly every element on the page (the accessible
 * name algorithm checks each node for `display`/`visibility`), so one query
 * against the view editor, which mounts ~45 style blocks over ~1000 elements,
 * cost seconds. Measured on `ResumeViewsEditor.test.tsx`: 74% of the file's
 * CPU was that cascade, and it is what pushed its tests past a 40-second
 * budget on a loaded runner while every one of them passed alone.
 *
 * The work bought nothing. `index.css` is never loaded under Vitest, so the
 * global rules were already absent, and of ~9500 tests exactly one depended on
 * a component rule: the axe pass, which must not report a `display: none`
 * file input as an unlabelled control. Layout, visibility and contrast are the
 * Playwright suite's job (`e2e/a11y.spec.ts`), where there is a real engine.
 *
 * The flag is per test file: each file runs in its own isolated environment,
 * so nothing has to switch it back.
 */
const LIVE = Symbol.for('resume-studio.tests.componentCss')

type Flagged = typeof globalThis & { [LIVE]?: boolean }

export function componentCssIsLive(): boolean {
  return (globalThis as Flagged)[LIVE] === true
}

/**
 * Call at the top of a test file whose assertions depend on what component
 * CSS hides or shows — an axe run, a `toBeVisible()` against a class rule.
 * Must run before the first `render`: a style block already mounted stays inert.
 */
export function enableComponentCss(): void {
  (globalThis as Flagged)[LIVE] = true
}
