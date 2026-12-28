#!/usr/bin/env node
/**
 * Incremental mutation testing — one source file at a time.
 *
 * A plain `stryker run` is unusable here, and the reason is the DRY RUN: before
 * trying a single mutant, Stryker executes the whole test suite once per runner
 * process to learn which tests cover what. This suite is ~6,900 tests, so that
 * alone blew past Stryker's timeout and the run died having measured nothing.
 * Raising the timeout only converts a crash into a long wait.
 *
 * The fix is to stop making it read the whole suite. This runs Stryker once per
 * source file against ONLY the tests that exercise it — its own
 * `tests/x.test.ts` where that exists, plus whichever test files import it. The
 * dry run drops from minutes to about a second, and the mutants that survive are
 * the ones those tests should have killed.
 *
 * SCOPE: `src/lib/**`, `server/**` and `shared/**` (what both of them import). Both are logic whose failure is silent —
 * in src/lib a wrong branch is a data defect, in server/ it is a wrong answer to
 * "may this person read this row" (access.ts, db.ts), a credential that verifies
 * when it should not (passwords.ts, csrf.ts, auth.ts), or two machines deleting
 * each other's work (backupFiles.ts). Components stay out: mutating one mostly
 * proves that a rendered string changed, which the RTL suite already asserts.
 *
 * The module list is READ OFF DISK every run — there is no checked-in list to
 * fall out of date — and anything no test touches is reported by name rather
 * than quietly left out of the numbers.
 *
 * Modules are keyed by PATH (`lib/core/richText`, `server/auth/access`,
 * `server/routes/users`), never by basename. Three basenames collide between
 * src/lib and server (backup, glossary, storage) and six more collide inside
 * server itself (auth, backup, llm, settings, summarize, translate), so a
 * basename key would have had two modules overwriting each other's score and
 * mutant detail with no sign that anything was wrong.
 *
 * Properties that matter, each learned the hard way:
 *  - **One file per process.** A crash costs that file, not the run.
 *  - **A hard per-file timeout.** Nothing hangs the batch.
 *  - **Results are written after EVERY file.** A batch interrupted halfway
 *    still leaves everything it measured — the earlier whole-directory attempts
 *    produced nothing at all when they died.
 *  - **Resumable, including a --force sweep.** A plain run measures what has no
 *    result. A whole-tree `--force` starts a SWEEP, which records what it has
 *    finished, so a plain run continues an interrupted one rather than finding
 *    the not-yet-reached modules still holding the previous run's results and
 *    concluding there is nothing to do. `--from` starts at a given module.
 *  - **The surviving mutants are kept, not just the score.** Stryker's json
 *    report lands in reports/mutation/files/<name>.json per file. A score of
 *    62% tells you nothing you can act on; the mutant list is the actual
 *    output, and the first full run produced only the score.
 *
 * Usage:
 *   node scripts/mutation-run.mjs                 # every module with a test
 *   node scripts/mutation-run.mjs richText access # just these (bare name is fine
 *                                                 #   when it is unambiguous;
 *                                                 #   otherwise server/sync/backup)
 *   node scripts/mutation-run.mjs --limit 10      # the next 10 unmeasured
 *   node scripts/mutation-run.mjs --force         # re-measure everything (a sweep)
 *   node scripts/mutation-run.mjs                 # …and this resumes that sweep
 *   node scripts/mutation-run.mjs --from 52       # start at the 52nd queued
 *   node scripts/mutation-run.mjs --from lib/sync/api  # …or name it
 *   node scripts/mutation-run.mjs --force server/persistence/db --budget 20
 *                                                 # a true figure for a module
 *                                                 #   the default budget caps
 *   node scripts/mutation-run.mjs --force lib/export/exporter --timeout 240
 *                                                 # a module the hour cap stops
 *   node scripts/mutation-run.mjs --report        # print what's been measured
 *   node scripts/mutation-run.mjs --survivors x   # print x's UNKILLED mutants
 *   node scripts/mutation-run.mjs --tests x       # print the suites x is measured against
 *   node scripts/mutation-run.mjs --force x --mutant-timeout 10
 *                                                 # a fast module whose mutants hang
 *   node scripts/mutation-run.mjs --survivors --skip StringLiteral
 *                                                 # …minus the prompt wording
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync, rmSync } from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const REPORT = path.join(ROOT, 'reports', 'mutation', 'summary.json')
/** A module key contains slashes; flatten so the detail stays one flat directory. */
const reportName = (key) => key.replace(/\//g, '__')
/** Per-file mutant detail, written by Stryker's own json reporter. */
const detailPath = (key) => path.join(ROOT, 'reports', 'mutation', 'files', `${reportName(key)}.json`)
/**
 * Generous on purpose: richText measures ~1,995s (33 min), so anything near the
 * half-hour mark is already too tight. A file that trips the timeout is recorded
 * as an error and loses its mutant detail, so the ceiling has to sit clear of
 * the worst real file rather than near it.
 */
const argv = process.argv.slice(2)
/**
 * `--timeout 240` — minutes before one module is given up on (default 60).
 *
 * The hour is right for a whole-tree run, where one hung module must not hold
 * up the rest. It is wrong for the three largest export modules (exporter,
 * pdfExporter, itemParts): each is reached by the heaviest suites in the repo
 * (the parity and preview suites), Stryker re-runs those per surviving mutant,
 * and all three hit the cap in the 2026-12 run and recorded nothing. Like
 * --budget, this makes the figure obtainable for one module at a time.
 */
const timeoutIdx = argv.indexOf('--timeout')
const PER_FILE_TIMEOUT_MS = (timeoutIdx >= 0 && Number(argv[timeoutIdx + 1]) > 0 ? Number(argv[timeoutIdx + 1]) : 60) * 60 * 1000

/**
 * --mutant-timeout <seconds>: how long ONE mutant may run past its expected
 * time before Stryker calls it a timeout (Stryker's timeoutMS; default 60).
 *
 * A mutant that loops forever, or turns a regex catastrophic, costs this much
 * every time, plus a worker restart. Sixty seconds is a safe default for a
 * module behind slow supertest suites, and ruinous for one whose suites finish
 * in a third of a second: lib/ai/advanced/atsAudit, a tokenizer full of loops
 * and regexes over posting text, ran past three hours on 2026-12-20 and
 * recorded nothing.
 */
const mutantTimeoutIdx = argv.indexOf('--mutant-timeout')
const MUTANT_TIMEOUT_MS = (mutantTimeoutIdx >= 0 && Number(argv[mutantTimeoutIdx + 1]) > 0 ? Number(argv[mutantTimeoutIdx + 1]) : 60) * 1000

/**
 * `npm run test:mutation --force` never passes --force to this script: npm takes
 * a flag before `--` as its OWN option and hands the script no arguments, only
 * `npm_config_force=true` in the environment. The 2026-12 "full run" was typed
 * exactly that way and quietly ran as a resume, measuring only modules with no
 * result — so everything that kept its path through the regroup (every route,
 * version, tray, notify) still showed August numbers. The intent is not in
 * doubt, so it is honoured, and said out loud.
 */
const npmForce = process.env.npm_config_force === 'true' && !argv.includes('--force')
if (npmForce) {
  console.log('npm swallowed --force (it must come after `--`: npm run test:mutation -- --force); running as --force.\n')
}
const force = argv.includes('--force') || npmForce
const reportOnly = argv.includes('--report')
const survivorsOnly = argv.includes('--survivors')
// Print the test set each module would be measured against, and run nothing.
const testsOnly = argv.includes('--tests')
const limitIdx = argv.indexOf('--limit')
const limit = limitIdx >= 0 ? Number(argv[limitIdx + 1]) : Infinity
/**
 * `--from 52` or `--from lib/views/anonCheck` — start the queue at that module.
 *
 * For the module that hangs, or the one a crash landed on: everything before it
 * keeps its result, and the run picks up from there rather than being restarted
 * whole. A position is 1-based and refers to the queue this run prints, which
 * is why a NAME is the stable way to say it.
 */
const fromIdx = argv.indexOf('--from')
const from = fromIdx >= 0 ? String(argv[fromIdx + 1] ?? '') : ''
/**
 * `--budget 20` — raise the per-tier ceiling on how many test files one module
 * may be measured against.
 *
 * The default exists so a whole-tree run terminates, and the run summary names
 * every module that hit it. But the cut within a tier is alphabetical, which is
 * arbitrary: `server/persistence/db` is reached by 17 suites, takes 8, and the ones it
 * drops include `scoping.test.ts` — the route × role matrix, i.e. exactly the
 * suite that exercises the authorization rule this module turns into SQL. Its
 * number is therefore not what a reader assumes it is.
 *
 * Rather than guess at a better ranking, this makes the true figure obtainable
 * for one module at a time: `--force server/persistence/db --budget 20`. Slow on purpose,
 * which is why it is not the default.
 */
const budgetIdx = argv.indexOf('--budget')
const budgetOverride = budgetIdx >= 0 ? Number(argv[budgetIdx + 1]) : null
/**
 * `--skip StringLiteral,Regex` hides those mutators from a --survivors listing.
 *
 * The audit still RECORDS them — this filters the reading, not the run. That
 * matters: a big share of the surviving mutants in the prompt-building modules
 * are the wording of instructions to a model, which no test should pin, and
 * they bury the conditionals worth acting on. Muting them in the source with
 * `// Stryker disable` would hide them permanently, including from a future
 * reader checking whether an assertion that DOES exist has since been deleted.
 */
const skipIdx = argv.indexOf('--skip')
const skipMutators = new Set(
  skipIdx >= 0 ? String(argv[skipIdx + 1] ?? '').split(',').map((s) => s.trim()).filter(Boolean) : [],
)
const names = argv.filter((a, i) => !a.startsWith('--')
  && !(limitIdx >= 0 && i === limitIdx + 1)
  && !(skipIdx >= 0 && i === skipIdx + 1)
  && !(fromIdx >= 0 && i === fromIdx + 1)
  && !(budgetIdx >= 0 && i === budgetIdx + 1)
  && !(timeoutIdx >= 0 && i === timeoutIdx + 1)
  && !(mutantTimeoutIdx >= 0 && i === mutantTimeoutIdx + 1))

/**
 * Every mutable module, read off disk each run — never a checked-in list.
 *
 * Keys are paths (`lib/core/richText`, `server/routes/users`); see the header for the
 * nine basename collisions that forces.
 */
function sourceModules() {
  const out = []
  const walk = (dir, prefix, skip = []) => {
    const entries = readdirSync(path.join(ROOT, dir), { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name))
    for (const e of entries) {
      if (e.isDirectory()) {
        if (!skip.includes(e.name)) walk(`${dir}/${e.name}`, `${prefix}/${e.name}`)
        continue
      }
      if (!e.name.endsWith('.ts') || e.name.endsWith('.d.ts') || e.name.endsWith('.test.ts')) continue
      out.push({ key: `${prefix}/${e.name.replace(/\.ts$/, '')}`, file: `${dir}/${e.name}` })
    }
  }
  walk('src/lib', 'lib')
  walk('server', 'server')
  // Code both trees run, moved out of src/lib and server/ on 2026-12-14 — and out
  // of this audit with it, since only those two were walked: the agent-patch
  // applier and the prototype-safe lookup went unmeasured from that day. Its
  // types/ holds declarations only, which have nothing to mutate.
  walk('shared', 'shared', ['types'])
  return out.sort((a, b) => a.key.localeCompare(b.key))
}

const moduleKeys = () => sourceModules().map((m) => m.key)
let keySet = null
/** moduleKeys() as a set, cached until the next rereadTree (testsFor asks once per module). */
const moduleKeySet = () => (keySet ??= new Set(moduleKeys()))
const fileFor = (key) => sourceModules().find((m) => m.key === key)?.file
const baseOf = (key) => key.slice(key.lastIndexOf('/') + 1)
const bytesOf = (key) => { try { return statSync(path.join(ROOT, fileFor(key))).size } catch { return -1 } }

/**
 * Which supertest files exercise a route module.
 *
 * A route file is almost never imported by a test — the suites drive it through
 * `createApp()` and a URL. The import scan therefore finds nothing, and would
 * report `server/routes/users.ts` (573 lines, the largest module the accounts
 * work added) as having no test at all, which is the opposite of true.
 *
 * The link between them is the mount path, and app.ts is where it is declared.
 * Parsed rather than listed here, so a route mounted tomorrow is picked up
 * without anyone remembering this file: `import xRouter from './routes/x.js'`
 * or `import { createXRouter } from './routes/x.js'` gives the module,
 * `app.use('/api/…', …, xRouter)` or `…, createXRouter(db))` gives its prefix,
 * and a test that boots the app and mentions that prefix is a test of that route.
 *
 * Both import shapes, because the routers that take the database became named
 * factories (2026-12-14) and a default-import-only pattern stopped seeing them:
 * routes/agents and routes/resume were reported as having no test at all, and
 * four others lost every suite that reaches them by URL.
 *
 * Not only `/api/…`, and not only the mounted file. The MCP endpoint is mounted
 * at `/mcp`, and the modules behind it (tools, submit, registryOps, ops, …) are
 * reached by every MCP suite through that URL and imported by almost none, so
 * the scan paired them with nothing: registryOps scored 0% and submit.ts, which
 * holds the agent tier table, was reported as untested. So a mount also covers
 * what its module imports from ITS OWN folder, transitively — the router's
 * private helpers. Shared infrastructure in other folders (persistence, auth)
 * is left to the suites that import it, or every supertest file would land on
 * every server module.
 */
let mounts = null
function routeMounts() {
  if (mounts) return mounts
  const text = readFileSync(path.join(ROOT, 'server', 'app.ts'), 'utf8')
  const byIdent = new Map()
  for (const m of text.matchAll(/import\s+(?:(\w+)|\{([^}]*)\})\s+from\s+'\.\/([\w/-]+)\.js'/g)) {
    const idents = m[1] ? [m[1]] : m[2].split(',').map((s) => s.trim().split(/\s+as\s+/).pop()).filter(Boolean)
    for (const ident of idents) byIdent.set(ident, `server/${m[3]}`)
  }
  mounts = new Map()
  // `/api/<name>` or a top-level prefix such as `/mcp` — never the bare `/api`,
  // which is middleware for every route and would pair csrf with every suite.
  for (const m of text.matchAll(/app\.use\(\s*'(\/api\/[\w-]+|\/(?!api')[\w-]+)'([^\n]*)/g)) {
    const idents = new Set(m[2].split(/[^\w]+/))
    for (const [ident, key] of byIdent) {
      if (idents.has(ident)) mounts.set(key, m[1])
    }
  }
  for (const [key, prefix] of [...mounts]) {
    for (const dep of sameFolderClosure(key)) if (!mounts.has(dep)) mounts.set(dep, prefix)
  }
  return mounts
}

/** Server modules `key` imports from its own folder, directly or through each other. */
function sameFolderClosure(key) {
  const folder = path.posix.dirname(key)
  const seen = new Set()
  const visit = (k) => {
    let text
    try { text = readFileSync(path.join(ROOT, `${k}.ts`), 'utf8') } catch { return }
    for (const m of text.matchAll(/from\s+'\.\/([\w-]+)\.js'/g)) {
      const dep = `${folder}/${m[1]}`
      if (!seen.has(dep) && dep !== key) { seen.add(dep); visit(dep) }
    }
  }
  visit(key)
  return seen
}

/**
 * Test files that must never enter a mutation test set.
 *
 * `loginTimingRevealsALockedAccount` decides pass/fail from wall clock. A
 * mutation run is the one place that means nothing: the code is instrumented,
 * two runners compete for the same cores, and the mutant may have removed the
 * derivation being timed. The dangerous direction is a FALSE KILL — noise trips
 * the ratio, Stryker records the mutant as caught, and the report claims an
 * assertion nobody wrote, which is worse than no report.
 *
 * `vitest.mutation.config.ts` drops the same file for a bare `npx stryker run`.
 * One reason, two entry points.
 */
const NEVER_MEASURE_WITH = new Set(['tests/server/loginTimingRevealsALockedAccount.test.ts'])

/**
 * Every tests/**\/*.test.ts(x), with its text — cached, and re-read before each
 * module by `rereadTree`.
 *
 * Once per PROCESS was wrong for a sweep, which runs for most of a day while
 * work continues in the tree. Stryker mutates each module as it stands when its
 * turn comes, but the test list came from the start of the sweep: the 2026-12
 * sweep measured server/desktop/installer and server/mcp/ops at their latest
 * versions against test sets that predated updateInstallSafety.test.ts and
 * mcpPlainFields.test.ts, the suites written for exactly those changes, and
 * reported their survivors as untested. A module added mid-sweep with only a
 * new test to reach it (server/mcp/scalars) was never queued at all.
 */
let testFiles = null
/** Forget the cached test files and route mounts, so the next lookup sees the tree as it is now. */
function rereadTree() {
  testFiles = null
  mounts = null
  importedBy = null
  keySet = null
}

/**
 * Which source modules import each module at runtime, keyed both ways by path.
 *
 * Needed for a module SPLIT OUT of another one: server/mcp/registryOps is
 * imported only by ops.ts, and every suite drives it through ops' resolveOp.
 * The import scan saw one test that imports registryOps for a constant, and the
 * 2026-12 sweep reported the module at 0% — 194 mutants "unkilled" by a suite
 * that never calls it, while mcpRegistryOps.test.ts exercised every branch.
 */
let importedBy = null
/** Entry points: importing one of these says nothing about which module a suite is for. */
const APP_ENTRIES = new Set(['server/app', 'server/index', 'server/desktop/launcher', 'server/webhost/webhost', 'server/webhost/webhostLoader'])
/**
 * Entry points that only wire other modules together and start them. They hold
 * no logic of their own to mutate (server/app does, and is measured), so they
 * are named apart from the modules no test reaches rather than among them.
 */
const NOTHING_TO_MEASURE = new Set(['server/index', 'server/desktop/launcher', 'server/webhost/webhost', 'server/webhost/webhostLoader'])

/**
 * Suites that drive a module no scan can pair them with: a module imported by
 * SEVERAL others (so it inherits no parent's suites) and exercised only through
 * them. Each entry names the suites that assert on its behaviour.
 */
/**
 * Modules measured against their own suite alone, never their one importer's.
 *
 * A data module behind a heavy parent inherits that parent's suites: the Word
 * style sheet has one importer, the exporter, whose suites build whole
 * documents. Every one of its 400 mutants then ran them all, and the module
 * timed out after an hour with a complete suite of its own sitting unused.
 */
const OWN_SUITE_ONLY = new Set(['lib/export/docxStyles'])

const EXERCISED_BY = {
  // What each section prints, decided once and serialised by every adapter.
  'lib/views/sectionBody': ['tests/exportParity.test.ts', 'tests/exportIntegrity.test.ts', 'tests/exportCapabilities.test.ts'],
  // The one reasoning stripper, re-exported by both reply boundaries.
  'shared/llmReply': ['tests/reasoningReply.test.ts'],
  // Imported by ops, tools and opDocs, and driven only through resolveOp: the
  // view ops' own suite imports ops, so no scan paired it with this module and
  // half its mutants read as uncovered.
  'server/mcp/viewFormat': ['tests/server/mcpViewOps.test.ts'],
  'server/mcp/scalars': ['tests/server/mcpEveryField.test.ts', 'tests/server/mcpOps.test.ts'],
  // Tables and a one-function helper, each behind several importers, so neither
  // inherits a parent's suites and both were reported as untested.
  'lib/views/sectionTitles': ['tests/lib/views/sectionCatalog.test.ts', 'tests/lib/editor/sectionSort.test.ts', 'tests/lib/views/viewFilter.test.ts'],
  'shared/agentPatchIds': ['tests/shared/agentPatches.test.ts', 'tests/lib/agents/agentInbox.test.ts'],
}
function sourceImporters(key) {
  if (!importedBy) {
    importedBy = new Map()
    const keys = new Set(moduleKeys())
    for (const m of sourceModules()) {
      const text = readFileSync(path.join(ROOT, m.file), 'utf8')
      const dir = path.posix.dirname(m.file)
      for (const im of text.matchAll(/^import\s+(type\s+)?[^'"]*from\s+'(\.{1,2}\/[^']+)'/gm)) {
        if (im[1]) continue
        const file = path.posix.normalize(`${dir}/${im[2]}`).replace(/\.js$/, '')
        const target = file.replace(/^src\/lib\//, 'lib/')
        if (!keys.has(target) || target === m.key) continue
        if (!importedBy.has(target)) importedBy.set(target, new Set())
        importedBy.get(target).add(m.key)
      }
    }
  }
  return [...(importedBy.get(key) ?? [])]
}
function allTestFiles() {
  if (testFiles) return testFiles
  const out = []
  const walk = (rel) => {
    for (const e of readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
      const child = `${rel}/${e.name}`
      if (e.isDirectory()) walk(child)
      else if (/\.test\.tsx?$/.test(e.name)) out.push({ path: child, text: readFileSync(path.join(ROOT, child), 'utf8') })
    }
  }
  walk('tests')
  testFiles = out
  return out
}

/**
 * How many test files one module may be measured against — a budget on COST,
 * not on count.
 *
 * A flat six-file ceiling under-measured exactly the modules the whole suite
 * leans on: `viewFilter` is imported by 18 node test files and was measured
 * against 6 of them. Same for `locales`, `viewStyle` and `viewHeader`, all of
 * whose importers are cheap.
 *
 * Measured, so nobody has to guess at the payoff: widening viewFilter from 6 to
 * 19 files moved its score to 84.8% and removed ONE actionable survivor (28 →
 * 27). Most of what the extra suites killed was StringLiteral wording, which a
 * reader filters out anyway. The value here is that the number now means what it
 * says — not that it moves a lot.
 *
 * What made the ceiling necessary was never the number of files — it was the
 * jsdom ones. Stryker re-runs the covering tests per surviving mutant, and a
 * component suite that mounts React costs one to two orders of magnitude more
 * per run than a node suite. So: every cheap importer is included, and only the
 * expensive ones are rationed. `coverageAnalysis: perTest` means the extra
 * cheap files cost one dry run, not a re-run per mutant.
 */
const MAX_COMPONENT_TEST_FILES = budgetOverride ?? 2
/**
 * Adding server/ needed a THIRD tier, not a second use of the second.
 *
 * `tests/server/` was priced as "expensive" only to break ties against the
 * root-level lib suites. Against a server module it is the ONLY kind of test
 * there is, so a ceiling of two would have measured access.ts against two of
 * the eight suites that exercise it and reported the rest of its mutants as
 * survivors. Supertest over an in-memory DB is genuinely cheaper than mounting
 * React, but a login suite pays for scrypt on nearly every request, so it is
 * rationed too — just far higher.
 */
const MAX_SERVER_TEST_FILES = budgetOverride ?? 8
/** A backstop for a module half the suite imports, so a run still terminates. */
const MAX_TEST_FILES = budgetOverride !== null ? Math.max(24, budgetOverride) : 24

/** Modules whose importer list was truncated this run (see testsFor). */
const capped = new Set()

/**
 * The test files that exercise a module: its own same-name test FIRST
 * (tests/<base>.test.ts for lib, tests/server/<base>.test.ts for server), then
 * whichever other test files import it — or, for a route, drive it by URL.
 *
 * Both halves matter, for opposite reasons.
 *
 * The same-name test is what makes a run cheap, and 27 of the 101 lib modules
 * have none (the whole advanced-assist family: cvReview, jobFit, atsAudit, …).
 * Measuring only same-name tests skipped those SILENTLY — a "full" run
 * reported 74 files and never mentioned the 27 it had not touched.
 *
 * The importers matter because a mutant killed by a DIFFERENT suite was being
 * reported as surviving. Most of cefr's 143 "survivors" and most of locales'
 * 245 are label tables that tests/localeCoverage.test.ts covers completely —
 * the run just never loaded it. Reading that report meant re-deriving, by
 * hand, which entries were real; this makes the number mean what it says.
 */
/**
 * Roughly what a test file costs to run, so the MAX_TEST_FILES budget is spent
 * on cheap files first.
 *
 * A jsdom component test is one to two orders of magnitude slower than a node
 * one: it mounts React, and the heaviest of them (ResumeViewsEditor, which
 * drives the live preview) takes ~50s on its own. Stryker re-runs the covering
 * tests once per surviving mutant, so a single such file inside the cut is the
 * difference between a module finishing and a module timing out — which is
 * exactly what happened to viewFilter, whose 739 mutants were being measured
 * against the slowest file in the suite because it sorted sixth by path.
 *
 * Cheap files also lose nothing in coverage terms: an importer that mounts a
 * component touches a lib module incidentally, while a node test that imports
 * it is usually asserting on it directly.
 */
function testCost(p) {
  if (p.startsWith('tests/components/')) return 2
  if (p.startsWith('tests/server/')) return 1
  return 0
}

function testsFor(key) {
  const base = baseOf(key)
  /*
   * The same-name test, and NOT `tests/server/<base>.test.ts` for a route.
   *
   * Six basenames exist in both server/ and server/routes/ (auth, backup, llm,
   * settings, summarize, translate), so for a route that path names the suite
   * for a DIFFERENT module. The keys were made path-shaped to fix exactly this
   * collision and this lookup was left behind: server/routes/summarize was
   * measured against server/ai/summarize.ts's suite alone and died with "No tests
   * were executed", while routes/auth and routes/settings quietly carried an
   * unrelated suite into their numbers.
   *
   * The house convention is `<name>Routes.test.ts`, but it is not derivable in
   * every case (routes/users is covered by userRoutes.test.ts, singular), so
   * where there is no match the mount scan below is what finds the coverage.
   */
  // Tests are grouped in folders that mirror the source, so the same-name test
  // is found by name: under tests/server/ for a server module, elsewhere for lib.
  const wanted = key.startsWith('server/routes/') ? [`${base}Routes.test.ts`] : [`${base}.test.ts`, `${base}.test.tsx`]
  const own = [...allTestFiles().map((t) => t.path)
    .filter((p) => wanted.includes(p.slice(p.lastIndexOf('/') + 1)))
    .filter((p) => p.startsWith('tests/server/') === key.startsWith('server/')),
  ...(Object.hasOwn(EXERCISED_BY, key) ? EXERCISED_BY[key] : [])]
  // The key IS the tail of the import specifier, so one pattern serves all
  // three shapes: '…/src/lib/richText', '…/server/access', '…/server/routes/
  // users'. The closing quote is what stops `server/sync/backup` also matching
  // server/sync/backupFiles, backupZip, backupWatcher and the rest.
  //
  // A module inside a folder named after a module (`lib/sync/api/http` beside
  // `lib/sync/api.ts`) sits behind that facade, and the suites import the
  // facade: matching only its own path reported all six `lib/sync/api/*`
  // modules as having no test. The facade's specifier counts as theirs.
  const facade = path.posix.dirname(key)
  const alternatives = [key, ...(moduleKeySet().has(facade) ? [facade] : [])]
    .map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const spec = new RegExp(`['"][^'"]*(?:${alternatives.join('|')})['"]`, 'g')
  /**
   * Does this test file import the module AT RUNTIME?
   *
   * `import type { AccountsStore } from '…/server/accounts'` is erased by the
   * compiler and covers nothing — but it matched the old specifier test, so a
   * type-only importer took a slot in the budget and pushed out a suite that
   * actually drives the module. Measured: two of server/auth/accounts' nine slots
   * were type-only, and userRoutes.test.ts fell off the end because of it, which
   * showed up as sixteen mutants going from covered to no-coverage.
   */
  const importsAtRuntime = (text) => {
    // matchAll starts at the pattern's lastIndex, and `references` has just left
    // that after the first match: without this reset the only import in a file
    // was never looked at, and every suite that imports the module once was
    // filed as type-only and ranked last.
    spec.lastIndex = 0
    for (const m of text.matchAll(spec)) {
      const before = text.slice(Math.max(0, m.index - 200), m.index)
      const start = before.lastIndexOf('import')
      // Not an import at all (a URL, a fixture path): treat as runtime.
      if (start === -1) return true
      if (!/^import\s+type\b/.test(before.slice(start))) return true
    }
    return false
  }
  const mount = routeMounts().get(key)
  const references = (text) => { spec.lastIndex = 0; return spec.test(text) }
  const count = (text, needle) => text.split(needle).length - 1
  /*
   * A module imported by exactly one other module is tested through it, so
   * that parent's suites count as its own, ranked after the direct ones. One
   * importer only: a helper shared by many modules is reached incidentally by
   * all of their suites, and inheriting those would spend the budget on noise.
   * Never through the app itself: every module app.ts alone wires in would
   * inherit every suite that boots it — routes/agents was handed csrfGuard and
   * the recovery-budget suites, none of which touch /api/agents.
   */
  const parents = sourceImporters(key)
  const parentSpec = parents.length === 1 && !APP_ENTRIES.has(parents[0]) && !OWN_SUITE_ONLY.has(key)
    ? new RegExp(`['"][^'"]*${parents[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]`)
    : null
  // tests/ mirrors the source tree, so a suite in the module's own folder
  // (tests/server/persistence/ for server/persistence/db) is about that folder's
  // code, not reaching it in passing.
  const mirror = `tests/${key.slice(0, key.lastIndexOf('/') + 1)}`
  const inMirror = (p) => p.startsWith(mirror) && !p.slice(mirror.length).includes('/')
  const typeOnly = new Set()
  const inherited = new Set()
  const imported = new Set()
  const relevance = new Map()
  const importers = allTestFiles()
    .filter((f) => {
      if (references(f.text)
        // A route is reached through createApp() and a URL, never an import.
        || (mount !== undefined && f.text.includes('server/app') && f.text.includes(mount))) return true
      if (parentSpec && parentSpec.test(f.text)) { inherited.add(f.path); return true }
      return false
    })
    .map((f) => {
      if (references(f.text)) (importsAtRuntime(f.text) ? imported : typeOnly).add(f.path)
      spec.lastIndex = 0
      const hits = (f.text.match(spec) ?? []).length + (mount === undefined ? 0 : count(f.text, mount))
      relevance.set(f.path, hits || (parentSpec ? (f.text.match(new RegExp(parentSpec.source, 'g')) ?? []).length : 0))
      return f.path
    })
    .filter((p) => !own.includes(p) && !NEVER_MEASURE_WITH.has(p))
    /*
     * Cheapest tier first; within a tier a suite that imports the module before
     * one that imports its only parent, and both before a suite that reaches it
     * by URL alone; then a suite from the module's mirror folder before one from
     * elsewhere, a RUNTIME importer before a type-only one, then the suite that
     * mentions the module most. Path order last, only to keep runs stable.
     *
     * An importer outranks a URL because a helper behind a mount (everything in
     * server/mcp/) has both kinds, and the URL suites mention the mount dozens of
     * times: server/mcp/ops was measured against oauth, protocol and the bridge
     * while mcpOps, mcpViewOps and mcpRegistryOps, which call resolveOp on every
     * line, were cut, and it read 48% with 753 mutants uncovered. A route itself
     * is imported by nobody, so its suites all tie here and rank as before.
     *
     * Relevance, not path, decides who fills a rationed tier. With path order the
     * eight server slots for routes/resume went to appDeps, authRoutes,
     * backupRoutes, csrfExemptPathsNeverMatch, hostGuard and three rate-limit
     * suites, each touching /api/resumes once or twice; routes.test.ts (84
     * requests to it) and scoping.test.ts (55) sorted after them and were cut,
     * and the module read 17%. The mirror folder ranks first for the same
     * reason: server/persistence/db lost tests/server/persistence/sectionSort
     * .test.ts to the budget, and its whole sort write path read as untested.
     */
    .sort((a, b) => testCost(a) - testCost(b)
      || reach(a) - reach(b)
      || (inMirror(a) ? 0 : 1) - (inMirror(b) ? 0 : 1)
      || (typeOnly.has(a) ? 1 : 0) - (typeOnly.has(b) ? 1 : 0)
      || (relevance.get(b) ?? 0) - (relevance.get(a) ?? 0)
      || a.localeCompare(b))
  function reach(p) {
    return imported.has(p) ? 0 : inherited.has(p) ? 1 : 2
  }
  // Every cheap importer, then as much of each rationed tier as the budget allows.
  const lib = importers.filter((p) => testCost(p) === 0)
  const server = importers.filter((p) => testCost(p) === 1)
  const components = importers.filter((p) => testCost(p) === 2)
  const all = [
    ...own.filter((p) => !NEVER_MEASURE_WITH.has(p)),
    ...lib,
    ...server.slice(0, MAX_SERVER_TEST_FILES),
    ...components.slice(0, MAX_COMPONENT_TEST_FILES),
  ]
  if (server.length > MAX_SERVER_TEST_FILES
    || components.length > MAX_COMPONENT_TEST_FILES
    || all.length > MAX_TEST_FILES) capped.add(key)
  return all.slice(0, MAX_TEST_FILES)
}

/** Modules that can be measured, i.e. some test somewhere touches them. */
function candidates() {
  return moduleKeys().filter((key) => testsFor(key).length > 0)
}

/**
 * Resolve what was typed on the command line to a module key.
 *
 * Bare basenames stay usable — `richText`, `access` — because typing the full
 * key for the ~170 modules that have no twin would be ceremony. The nine that DO
 * have one (backup, glossary and storage across src/lib and server; auth,
 * backup, llm, settings, summarize and translate inside server) are refused
 * with both candidates named, rather than resolved to whichever sorts first
 * and quietly measuring the wrong file.
 */
function resolveName(name) {
  const keys = moduleKeys()
  if (keys.includes(name)) return name
  const hits = keys.filter((k) => baseOf(k) === name)
  if (hits.length === 1) return hits[0]
  console.log(hits.length
    ? `Ambiguous: "${name}" is ${hits.join(' and ')} — name one of them in full.`
    : `Unknown module: "${name}".`)
  return null
}

/**
 * One-time migration of a report written before keys carried paths.
 *
 * Every entry that predates server/ being in scope is a src/lib module, so
 * `richText` maps to `lib/core/richText` unambiguously. Migrating rather than
 * re-measuring matters because those 105 files cost hours to produce, and the
 * alternative is a resumable runner that silently isn't.
 */
function migrateBareKeys(report) {
  const files = {}
  for (const [k, v] of Object.entries(report.files ?? {})) {
    files[k.includes('/') ? k : `lib/${k}`] = v
  }
  const dir = path.dirname(detailPath('x'))
  if (existsSync(dir)) {
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.json') || f.includes('__')) continue
      const key = `lib/${f.replace(/\.json$/, '')}`
      if (fileFor(key)) renameSync(path.join(dir, f), detailPath(key))
    }
  }
  return { ...report, files }
}

const loadReport = () => {
  try { return migrateBareKeys(JSON.parse(readFileSync(REPORT, 'utf8'))) } catch { return { files: {} } }
}
const saveReport = (report) => {
  mkdirSync(path.dirname(REPORT), { recursive: true })
  writeFileSync(REPORT, JSON.stringify(report, null, 2) + '\n')
}

/**
 * Two generated configs per run, both deleted afterwards:
 *
 *  - a vitest config including ONLY this file's own test — what makes the dry
 *    run cheap, and what disables the coverage thresholds (a whole-suite
 *    property; a one-file run always falls short, exits non-zero, and Stryker
 *    reports that as "something went wrong in the initial test run");
 *  - a stryker config pointing at it, because `vitest.configFile` is a config
 *    key with no CLI equivalent.
 */
function writeScopedConfigs(key, tests) {
  // reportName, not the key: a key contains slashes and this is a filename.
  const vitestFile = path.join(ROOT, `vitest.mutation.${reportName(key)}.config.ts`)
  writeFileSync(vitestFile, [
    "/// <reference types=\"vitest\" />",
    "import { defineConfig } from 'vite'",
    "import baseConfig from './vite.config'",
    '',
    '// Generated by scripts/mutation-run.mjs — safe to delete.',
    '//',
    "// Spread, NOT mergeConfig: mergeConfig CONCATENATES arrays, so `include`",
    '// became the base glob PLUS this one file and the dry run still discovered',
    '// all ~161 test files. That silently undid the whole point of the scoped',
    '// config — the run worked, it just took minutes per file instead of',
    '// seconds. Every other setting (plugins, environment, setupFiles,',
    '// testTimeout, maxWorkers) is inherited unchanged; only `include` and',
    '// `coverage` are replaced outright.',
    'export default defineConfig({',
    '  ...baseConfig,',
    '  test: {',
    '    ...baseConfig.test,',
    '    // The base config splits the suite into projects that each carry their',
    '    // OWN include, which would replace this one and turn every dry run back',
    '    // into the whole suite. One project, these files.',
    '    projects: undefined,',
    `    include: [${tests.map((t) => `'${t}'`).join(', ')}],`,
    '    // Replaces the base coverage block entirely, thresholds included: a',
    '    // one-file run can never meet whole-suite thresholds, and the non-zero',
    '    // exit reads as "something went wrong in the initial test run".',
    '    coverage: { enabled: false },',
    '  },',
    '})',
    '',
  ].join('\n'))

  const strykerFile = path.join(ROOT, `stryker.mutation.${reportName(key)}.json`)
  writeFileSync(strykerFile, JSON.stringify({
    packageManager: 'npm',
    testRunner: 'vitest',
    vitest: { configFile: path.basename(vitestFile) },
    // The json report is the only record of WHICH mutants survived. Without it
    // a finished run leaves a score and nothing to act on — you know richText
    // is at 62% and not one thing to write a test about.
    reporters: ['clear-text', 'json'],
    jsonReporter: { fileName: `reports/mutation/files/${reportName(key)}.json` },
    coverageAnalysis: 'perTest',
    mutate: [fileFor(key)],
    // `.claude` is load-bearing, not tidiness: Stryker copies the project into
    // a sandbox per file, and `.claude/worktrees/*` holds full checkouts that
    // OTHER live sessions are editing. A file that vanishes between the scan
    // and the copy fails the whole run with `ENOENT … copyfile`, which is what
    // killed competencyBundles mid-batch. Worktrees are excluded through
    // .git/info/exclude, which Stryker does not read.
    // `data` is the same hazard: a live SQLite DB with WAL files being written.
    // `test-results` is the same class of hazard as the two below, by volume
    // rather than by races: Playwright leaves ~40 MB of traces there, and
    // this config is used once per module, so copying it is gigabytes of
    // pointless I/O across a whole-tree run.
    // `corpus` holds real people's CVs (gitignored for that reason): a copy in
    // every sandbox spread them across .stryker-tmp, which a killed run never
    // cleaned. The one suite that reads it skips when it is absent.
    ignorePatterns: ['dist', 'release', 'release-dist', 'coverage', 'reports', '.stryker-tmp',
      '.claude', 'data', 'test-results', 'playwright-report', 'corpus'],
    // This module's sandbox lives under a directory named for THIS process, so
    // runOne can delete it whether Stryker finished, crashed or was killed at
    // the timeout, and a later run can tell an orphan from a live sandbox.
    tempDirName: path.relative(ROOT, tempDirFor(key)).replace(/\\/g, '/'),
    concurrency: 2,
    timeoutMS: MUTANT_TIMEOUT_MS,
    // A CEILING, not a delay — it costs nothing when the dry run is quick.
    // Five was set when every measurable module was a lib module with one or
    // two node suites. A server module can pull in eight supertest files that
    // each pay for scrypt, and a module that trips this is recorded as an
    // ERROR and loses its mutant detail — the worst outcome for a run left
    // going overnight.
    dryRunTimeoutMinutes: 10,
    thresholds: { high: 80, low: 60, break: null },
  }, null, 2) + '\n')

  return { vitestFile, strykerFile }
}

// Built with fromCharCode so the pattern holds no literal control character
// (which no-control-regex would flag, rightly, in hand-written source).
const ANSI = new RegExp(String.fromCharCode(27) + '\\[[0-9;]*m', 'g')
const stripAnsi = (s) => s.replace(ANSI, '')

/** Pull the score row out of Stryker's clear-text table. */
function parseScore(output) {
  const line = stripAnsi(output).split('\n').find((l) => /^\s*All files\s*\|/.test(l))
  if (!line) return null
  const c = line.split('|').map((x) => x.trim())
  const num = (i) => (c[i] === undefined || c[i] === '' ? null : Number(c[i]))
  return {
    score: num(1), scoreCovered: num(2), killed: num(3),
    timeout: num(4), survived: num(5), noCoverage: num(6), errors: num(7),
  }
}

/**
 * Failures that say nothing about the tests — the environment moved underneath
 * the run.
 *
 * Both seen in practice, both mid-batch, both costing a module that was fine:
 * a file copied into the sandbox vanished as another session rewrote the tree
 * (`ENOENT ... copyfile`), and a sandbox that came up without its test file, so
 * Stryker found nothing to run and exited ("No tests were executed"). Neither
 * is a verdict on the module, so neither should be recorded as one.
 *
 * EADDRINUSE on `connect` is the third: a supertest suite ran out of local
 * ports while two runners shared the machine, and server/mcp/viewFormat lost
 * its dry run to a 404 test that has nothing to do with it.
 */
const TRANSIENT = /No tests were executed|ENOENT|EBUSY|EPERM|EACCES|EADDRINUSE|Initial test run timed out/i

const NO_MUTANTS = /Instrumented \d+ source file\(s\) with 0 mutant\(s\)/

function runOne(key, tests) {
  const { vitestFile, strykerFile } = writeScopedConfigs(key, tests)
  const started = Date.now()
  const secs = () => Math.round((Date.now() - started) / 1000)
  try {
    // Stryker's own entry via THIS node, not `npx`: spawning `npx.cmd` on
    // Windows fails with EINVAL unless a shell is used, and a shell would
    // reintroduce quoting problems on paths.
    const out = execFileSync(
      process.execPath,
      [path.join(ROOT, 'node_modules', '@stryker-mutator', 'core', 'bin', 'stryker.js'),
        'run', path.basename(strykerFile)],
      { cwd: ROOT, encoding: 'utf8', timeout: PER_FILE_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    const parsed = parseScore(out)
    return parsed ? { ...parsed, seconds: secs() } : { error: 'no score in output', seconds: secs() }
  } catch (e) {
    // A crash or a timeout costs this file and nothing else — that is the point.
    const text = stripAnsi(`${(e.stdout || '').toString()}\n${(e.stderr || '').toString()}`)
    const parsed = parseScore(text)
    if (parsed) return { ...parsed, seconds: secs() }
    // Declarations only (shared/contracts): Stryker finds nothing to mutate, so
    // no test is "related" and it exits with "No tests were executed". That is
    // not a failure of the module or of the run.
    if (NO_MUTANTS.test(text)) return { nothing: true, killed: 0, survived: 0, noCoverage: 0, timeout: 0, seconds: secs() }
    const lines = text.split('\n')
    const at = lines.findIndex((l) => /ERROR|error:/i.test(l))
    let reason = e.killed || e.signal
      ? `timed out after ${PER_FILE_TIMEOUT_MS / 60000}m`
      : (at >= 0 ? lines[at] : (e.message || 'failed').split('\n')[0]).trim().slice(0, 200)
    /*
     * "One or more tests failed in the initial test run:" names the test on the
     * lines that follow, and a first-line-only reason dropped exactly that: the
     * 2026-12-20 batch reported eleven dry-run failures and not one test name.
     * The failing test goes into the reason, and the whole output into a log
     * beside the module's report.
     */
    if (at >= 0 && /initial test run/i.test(lines[at])) {
      const failed = lines.slice(at + 1).map((l) => l.trim()).filter(Boolean).slice(0, 2).join(' — ')
      if (failed) reason = `${reason} ${failed}`.slice(0, 400)
    }
    try { writeFileSync(detailPath(key).replace(/\.json$/, '.error.log'), text) } catch { /* the reason is enough */ }
    return { error: reason, seconds: secs() }
  } finally {
    rmSync(vitestFile, { force: true })
    rmSync(strykerFile, { force: true })
    // Stryker cleans its sandbox only when it exits normally. A module killed
    // at the per-file timeout left a full copy of the project behind, every
    // time: 41 of them, 1.3 GB, in the 2026-12 sweep. A killed run's workers
    // can still hold files for a moment (EBUSY on Windows); whatever cannot go
    // now is removed by the next run once this process has exited.
    try {
      rmSync(tempDirFor(key), { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
    } catch { /* see above */ }
  }
}

/**
 * Where one module's Stryker sandbox goes: `.stryker-tmp/run-<pid>/<module>`.
 *
 * The pid is what makes cleanup safe. Several checkouts and sessions run this
 * script at once, each against its own `.stryker-tmp`, and a sweep can run for
 * a day; deleting by age or by name alone would sooner or later take a sandbox
 * out from under a run that is still using it.
 */
function tempDirFor(key) {
  return path.join(ROOT, '.stryker-tmp', `run-${process.pid}`, reportName(key))
}

/** Whether a process with this pid is still running (signal 0 tests, it does not kill). */
function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    // EPERM: it exists, it just is not ours to signal.
    return e.code === 'EPERM'
  }
}

/**
 * Remove what earlier runs of THIS script left in `.stryker-tmp`: the `run-<pid>`
 * directories of processes that are gone (an interrupted run never reaches the
 * per-module cleanup above).
 *
 * Bare `sandbox-*` directories are left alone and only reported. They predate
 * per-run directories, or belong to a plain `npx stryker run`, and nothing about
 * them says whether a run is still using one.
 */
function cleanOrphanedSandboxes() {
  const tmp = path.join(ROOT, '.stryker-tmp')
  let entries
  try { entries = readdirSync(tmp, { withFileTypes: true }) } catch { return }
  let removed = 0
  const legacy = []
  for (const e of entries) {
    if (!e.isDirectory()) continue
    const own = /^run-(\d+)$/.exec(e.name)
    if (own && Number(own[1]) !== process.pid && !alive(Number(own[1]))) {
      try {
        rmSync(path.join(tmp, e.name), { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
        removed++
      } catch { /* still locked; the next run tries again */ }
    } else if (e.name.startsWith('sandbox-')) {
      legacy.push(e.name)
    }
  }
  if (removed) console.log(`Removed ${removed} sandbox director${removed === 1 ? 'y' : 'ies'} left by interrupted runs.`)
  if (legacy.length) {
    console.log(`${legacy.length} older sandbox(es) in .stryker-tmp/ (sandbox-*) were not made by this script's`
      + ' per-run layout and are left alone. When no mutation run is going in this checkout,'
      + ' delete .stryker-tmp/ to reclaim the space.\n')
  }
}

/**
 * Print the surviving (and uncovered) mutants for a measured file.
 *
 * This is the part you actually act on: each line is a change to the source
 * that every test still passed through, i.e. an assertion nobody wrote.
 *
 * A module is measured against its own test file AND the other test files that
 * import it (see testsFor), so a mutant another suite kills is not reported
 * here as surviving. The exception is a module whose EXPENSIVE importers were
 * rationed (see testsFor): those are named in the run summary, and for them this
 * list can still overstate what is missing.
 */
function printSurvivors(key) {
  const file = detailPath(key)
  if (!existsSync(file)) {
    console.log(`\n${key}: no detail report — measured before the json reporter existed. `
      + `Re-run: node scripts/mutation-run.mjs --force ${key}`)
    return
  }
  let report
  try {
    report = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    // A run killed mid-write leaves a truncated file; say so rather than throw
    // and take the other 73 files' output down with it.
    console.log(`\n${key}: detail report is unreadable — re-run with --force.`)
    return
  }
  for (const [name, entry] of Object.entries(report.files ?? {})) {
    const lines = String(entry.source ?? '').split('\n')
    const mutants = entry.mutants ?? []
    const unkilled = mutants.filter((m) => m.status === 'Survived' || m.status === 'NoCoverage')
    const open = unkilled.filter((m) => !skipMutators.has(m.mutatorName))
    const hidden = unkilled.length - open.length
    console.log(`\n${name} — ${open.length} unkilled of ${mutants.length}`
      + (hidden ? ` (${hidden} more hidden by --skip)` : ''))
    for (const m of [...open].sort((a, b) => a.location.start.line - b.location.start.line)) {
      const src = (lines[m.location.start.line - 1] ?? '').trim()
      const to = String(m.replacement ?? '').replace(/\s+/g, ' ').slice(0, 60)
      console.log(`  L${String(m.location.start.line).padStart(4)} ${m.status === 'NoCoverage' ? 'uncov' : 'alive'} `
        + `${String(m.mutatorName).padEnd(22)} → ${to}\n         ${src.slice(0, 100)}`)
    }
    // A tally is the triage step: 200 StringLiteral mutants in one file is a
    // different problem (and often a deliberate non-problem) from 20 surviving
    // ConditionalExpression mutants, which are always missing assertions.
    const byMutator = {}
    for (const m of open) byMutator[m.mutatorName] = (byMutator[m.mutatorName] ?? 0) + 1
    const tally = Object.entries(byMutator).sort((a, b) => b[1] - a[1])
      .map(([k, n]) => `${k} ${n}`).join(', ')
    if (tally) console.log(`  — by mutator: ${tally}`)
    // What the run actually loaded, as recorded in the summary — not what
    // testsFor would pick today, which may have changed since.
    const ran = loadReport().files?.[key]?.tests
    console.log(`  — measured against: ${(ran ?? testsFor(key)).join(', ')}`)
  }
}

function summarise(report) {
  if (report.sweep) {
    const left = candidates().filter((k) => !report.sweep.done.includes(k)).length
    if (left === 0) {
      // A finished sweep is not state worth keeping, and announcing it as
      // unfinished is worse than keeping nothing: it warns that the numbers
      // are stale about the very run that just replaced them all. Cleared here
      // too, so --report is self-correcting rather than waiting for a run.
      delete report.sweep
      saveReport(report)
    } else {
      console.log(`A full sweep started ${report.sweep.startedAt} is UNFINISHED: `
        + `${report.sweep.done.length} done, ${left} to go. Plain \`npm run test:mutation\` resumes it.`)
      console.log('Numbers below for a module it has not reached are from the previous run.')
    }
  }
  // Only modules that exist NOW. A result outlives its file: the 2026-12-14
  // regroup moved most modules into area folders, so `server/backupRuntime`
  // and `server/sync/backupRuntime` both had scores, the old one counted in the
  // total and topping the weakest list for a file that is not there.
  const live = new Set(moduleKeys())
  const gone = Object.keys(report.files).filter((k) => !live.has(k))
  const measured = Object.entries(report.files).filter(([k, v]) => !v.error && !v.nothing && live.has(k))
  const empty = Object.entries(report.files).filter(([k, v]) => v.nothing && live.has(k)).map(([k]) => k)
  if (gone.length) {
    console.log(`(${gone.length} result(s) for modules that no longer exist are left out: ${gone.slice(0, 6).join(' ')}${gone.length > 6 ? ' …' : ''})`)
  }
  if (measured.length) {
    const sum = (k) => measured.reduce((n, [, v]) => n + (v[k] || 0), 0)
    const total = sum('killed') + sum('survived') + sum('noCoverage') + sum('timeout')
    console.log(`\nMeasured ${measured.length} file(s): ${sum('killed')}/${total} mutants killed `
      + `(${(100 * sum('killed') / Math.max(total, 1)).toFixed(1)}%).`)
    const weakest = measured
      .filter(([, v]) => typeof v.score === 'number')
      .sort((a, b) => a[1].score - b[1].score)
      .slice(0, 12)
    console.log('\nWeakest files — where assertions are missing:')
    for (const [name, v] of weakest) {
      console.log(`  ${String(v.score).padStart(6)}%  ${name.padEnd(24)} ${v.survived} survived, ${v.noCoverage} uncovered`)
    }
  }
  if (empty.length) console.log(`\n${empty.length} module(s) hold declarations only, nothing to mutate: ${empty.join(' ')}`)
  const failed = Object.entries(report.files).filter(([k, v]) => v.error && live.has(k))
  if (failed.length) {
    console.log(`\n${failed.length} file(s) could not be measured:`)
    for (const [name, v] of failed) console.log(`  ${name}: ${v.error}`)
  }
  const stale = measured.filter(([name]) => !existsSync(detailPath(name))).map(([name]) => name)
  if (stale.length) {
    console.log(`\n${stale.length} file(s) have a score but no mutant detail (measured before the`
      + ` json reporter). A plain run re-measures them:\n  ${stale.join(' ')}`)
  }
  reportUnmeasurable()
}

/**
 * Say out loud which lib modules no test touches.
 *
 * An unmeasured module is the one thing a mutation report cannot show you: it
 * has no score, so it is not in the table, so it looks like it isn't there.
 * These are worse than a low score — nothing exercises them at all.
 */
function reportUnmeasurable() {
  const orphans = moduleKeys().filter((key) => !NOTHING_TO_MEASURE.has(key) && testsFor(key).length === 0)
  if (orphans.length) {
    console.log(`\n${orphans.length} module(s) have NO test that reaches them — not measurable,`
      + ` and not in the numbers above:\n  ${orphans.join(' ')}`)
  }
  // testsFor() fills `capped` as a side effect of the call above, so this runs
  // after it.
  if (capped.size) {
    console.log(`\n${capped.size} module(s) exceeded a tier budget — more than`
      + ` ${MAX_COMPONENT_TEST_FILES} component or ${MAX_SERVER_TEST_FILES} server suites reach them,`
      + ` or more than ${MAX_TEST_FILES} in total — so some of their survivors may be mutants one`
      + ` of the excluded suites kills:\n  ${[...capped].sort().join(' ')}`)
  }
}

function main() {
  const report = loadReport()
  if (reportOnly) { summarise(report); return }
  if (testsOnly) {
    for (const k of (names.length ? names.map(resolveName).filter(Boolean) : candidates())) {
      console.log(`${k}\n  ${testsFor(k).join('\n  ') || '(no test)'}`)
    }
    return
  }
  if (survivorsOnly) {
    const keys = names.length
      ? names.map(resolveName).filter(Boolean)
      : Object.keys(report.files).filter((k) => !report.files[k].error && !report.files[k].nothing).sort()
    for (const k of keys) printSurvivors(k)
    return
  }

  /*
   * A SWEEP is a whole-tree `--force`, tracked so it can be resumed.
   *
   * Without this, --force was resumable only if the tree had never been
   * measured: it re-measures everything, but the entries it has not reached
   * yet still hold the PREVIOUS run's results, so a plain restart saw them as
   * done and had nothing left to do. A ten-hour sweep interrupted at module 52
   * could not be picked up — only started again from the beginning.
   *
   * So a sweep records which keys it has finished, and a plain run continues
   * one that is in progress. Nothing is deleted to achieve that: the previous
   * numbers stay readable through --report until each is replaced, which is
   * what makes an interrupted sweep worth reading at all.
   */
  // A declarations-only module has no detail to look for; it is measured again
  // only when the file has changed, since it may have gained code.
  const unmeasured = (k) => {
    const f = report.files[k]
    if (!f || f.error) return true
    return f.nothing ? f.bytes !== bytesOf(k) : !existsSync(detailPath(k))
  }
  const wholeTree = !names.length

  if (force && wholeTree) {
    report.sweep = { startedAt: new Date().toISOString(), done: [] }
    saveReport(report)
    console.log('Starting a full sweep. Interrupt it and a plain run resumes where it stopped.\n')
  }
  const sweep = wholeTree ? report.sweep : null

  let todo = names.length ? names.map(resolveName).filter(Boolean) : candidates()
  if (sweep) {
    todo = todo.filter((k) => !sweep.done.includes(k))
    // Front-load what has no result AT ALL, so an interrupted sweep has spent
    // its time on the modules nobody can otherwise say anything about.
    todo = [...todo.filter(unmeasured), ...todo.filter((k) => !unmeasured(k))]
  } else if (!force) {
    // "Measured" means a score AND the mutant detail that makes the score
    // actionable. A run from before the json reporter left only the former, and
    // skipping those would resume into a state you still can't act on.
    todo = todo.filter(unmeasured)
  }

  /*
   * Whether the SWEEP is finished is decided here, before --from and --limit
   * narrow the queue. Deciding it afterwards made `--limit 0` — or a --from at
   * the very end — empty the list, which read as "nothing left" and cleared the
   * sweep, throwing away the resume state that is the whole point of it.
   */
  const sweepFinished = sweep !== null && sweep !== undefined && todo.length === 0

  if (from) {
    const named = /^[0-9]+$/.test(from) ? null : resolveName(from)
    if (!/^[0-9]+$/.test(from) && !named) return
    const at = named ? todo.indexOf(named) : Number(from) - 1
    if (at < 0 || at >= todo.length) {
      console.log(`--from ${from}: not among the ${todo.length} module(s) queued. `
        + 'Give a 1-based position or a module name.')
      return
    }
    console.log(`Starting at ${at + 1}/${todo.length} (${todo[at]}).`)
    todo = todo.slice(at)
  }
  todo = todo.slice(0, limit)

  if (sweepFinished) {
    // The sweep reached the end; the next plain run goes back to measuring
    // only what has no result.
    delete report.sweep
    saveReport(report)
    console.log('Sweep complete — every module measured against the current tree.')
    summarise(report)
    return
  }
  if (!todo.length) {
    // Distinguish the two: "everything is measured" is a false statement when
    // it was a narrowing flag that emptied the queue.
    console.log(from || limit !== Infinity
      ? 'Nothing queued — --from/--limit narrowed the list to nothing.'
      : 'Nothing to do — everything is measured. --force to re-measure, --report to print,\n'
        + '--survivors [file…] to list the mutants no test killed.')
    reportUnmeasurable()
    return
  }
  cleanOrphanedSandboxes()
  console.log(`Measuring ${todo.length} file(s); results are saved after each one.\n`)

  for (const [i, key] of todo.entries()) {
    rereadTree()
    const tests = testsFor(key)
    if (!tests.length) {
      // Named explicitly on the command line but nothing tests it.
      console.log(`[${i + 1}/${todo.length}] ${key} … SKIPPED — no test reaches it`)
      if (sweep) { sweep.done.push(key); saveReport(report) }
      continue
    }
    // Read the test files right before handing them to Stryker. If one is
    // missing or empty NOW, "No tests were executed" is the symptom and this is
    // the cause — say so here rather than leaving it to be guessed at later.
    const unusable = tests.filter((t) => {
      try { return statSync(path.join(ROOT, t)).size === 0 } catch { return true }
    })
    if (unusable.length) {
      console.log(`[${i + 1}/${todo.length}] ${key} … SKIPPED — missing or empty: ${unusable.join(', ')}`)
      if (sweep) { sweep.done.push(key); saveReport(report) }
      continue
    }
    // Show the test set when it isn't the obvious same-name one, so a surprising
    // score (or runtime) is traceable to what actually ran.
    const sameName = `/${baseOf(key)}.test.ts`
    const via = tests.length === 1 && tests[0].endsWith(sameName) ? '' : ` (via ${tests.join(', ')})`
    process.stdout.write(`[${i + 1}/${todo.length}] ${key}${via} … `)
    let result = runOne(key, tests)
    if (result.error && TRANSIENT.test(result.error)) {
      // The environment, not the module. Retry once rather than record a
      // verdict the module didn't earn — a 10-hour batch shouldn't lose a file
      // because another process touched the tree for a moment.
      process.stdout.write('(environment failure, retrying) ')
      result = runOne(key, tests)
    }
    report.files[key] = { ...result, ...(result.nothing ? { bytes: bytesOf(key) } : {}), tests, at: new Date().toISOString() }
    // Marked done even when it errored: a module that cannot be measured will
    // not measure on the retry either, and a sweep that keeps re-reaching it
    // never gets past it.
    if (sweep) sweep.done.push(key)
    // Saved after EVERY file, so an interrupt keeps what it already measured.
    saveReport(report)
    console.log(result.nothing ? `nothing to mutate (declarations only) [${result.seconds}s]` : result.error
      ? `ERROR — ${result.error} [${result.seconds}s]`
      : `${result.score}% (${result.killed} killed, ${result.survived} survived, ${result.noCoverage} no-cov) [${result.seconds}s]`)
  }

  try {
    rmSync(path.dirname(tempDirFor('x')), { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
  } catch { /* the next run removes it */ }

  // Close the sweep HERE, not only when the next run starts. Deciding it on
  // entry meant the run that finished the last module still left the sweep
  // open, so --report went on announcing "UNFINISHED: 153 done, 0 to go" and
  // warning that the numbers were from a previous run — about a sweep that had
  // just replaced every one of them.
  rereadTree()
  if (sweep && candidates().every((k) => sweep.done.includes(k))) {
    delete report.sweep
    saveReport(report)
    console.log('\nSweep complete — every module measured against the current tree.')
  }
  summarise(report)
}

main()
