#!/usr/bin/env node
/**
 * Every repo path and section reference in the agent docs exists.
 *
 * The agent docs (CLAUDE.md, `.claude/**`, `plans/`) are read as instructions:
 * a dead path in them sends the reader to a file that is not there, and a
 * reader who finds nothing concludes the thing does not exist. A December
 * reorganisation moved tests and modules into subfolders and left at least 17
 * dead test paths in the skills with nothing noticing; code comments kept
 * citing plans that had been deleted. This makes both a CI failure.
 *
 * Checked:
 *   1. In the docs: every backticked token and every relative Markdown link
 *      that looks like a repo path must exist. A path may omit a leading
 *      `src/`, `src/components/`, `shared/` or `server/` (`lib/core/migrate.ts`,
 *      `ui/useDialog.ts`, `types/views.ts`, `routes/auth.ts`); a test path
 *      may not, so `tests/importer.test.ts` is dead once the file moves to
 *      `tests/lib/import/`. Build outputs (`dist/`, `release/`, `app/`, …)
 *      are not checked.
 *   2. In the docs AND the source: every `§N` must be a numbered section of
 *      CLAUDE.md (`## N.`), unless it cites another document (`RFC 5321 §4`,
 *      `PRIVACY.md §3.2`). Code comments cite these numbers, so renumbering
 *      CLAUDE.md breaks them.
 *   3. In the source: every `plans/…md`, `.claude/…md` or `docs/…md` a comment
 *      names must exist.
 *   4. knowledge.yaml: every unit path exists, and every agent doc is a unit.
 *
 * Not checked: bare file names with no folder (`viewStyle.ts`) other than root
 * files, because a bare name is ambiguous and the architecture map already
 * guarantees each module is findable by name.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

const NUL = String.fromCharCode(0)

/**
 * Tracked files plus new ones not yet added (ignored files excluded), so a doc
 * is checked before its first commit.
 */
function tracked(...roots) {
  const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...roots], {
    encoding: 'buffer',
    maxBuffer: 32 * 1024 * 1024,
  })
  return out.toString('utf8').split(NUL).filter(Boolean)
}

/** Vendored skills (each a folder with its own SKILL.md) describe their own tree, not ours. */
const VENDORED = /^\.claude\/skills\/[^/]+\//

function agentDocs() {
  return ['CLAUDE.md', ...tracked('.claude', 'plans')].filter(
    (f) => f.endsWith('.md') && !VENDORED.test(f),
  )
}

const SOURCE_ROOTS = ['src', 'server', 'shared', 'scripts', 'tests', 'e2e']
const SOURCE_EXT = /\.(ts|tsx|mjs|js|cjs)$/

const PATH_EXT = /\.(ts|tsx|mjs|js|cjs|json|md|ya?ml|css|html|sh|ps1|svg|png|woff2)$/
const ROOT_FILE =
  /^(?:[A-Z][A-Z0-9_-]*\.md|package(?:-lock)?\.json|knowledge\.yaml|docker-compose\.ya?ml|\.env\.example|\.gitattributes|\.gitignore|tsconfig[\w.-]*\.json|[\w-]+\.config\.(?:ts|js|mjs|json))$/
const NOT_A_PATH = /[*<>{}$…?|=\\()'"]|:\/\/|^\/|^~|^\.\.\.|^[A-Za-z]:/
const IGNORED_ROOTS = /^(?:node_modules|dist|release|data|coverage|\.stryker-tmp|reports|test-results|playwright-report|app)\//

function looksLikePath(tok) {
  if (NOT_A_PATH.test(tok) || IGNORED_ROOTS.test(tok)) return false
  if (!tok.includes('/')) return ROOT_FILE.test(tok)
  if (!/^[\w.@-]/.test(tok)) return false
  return PATH_EXT.test(tok) || tok.endsWith('/')
}

function resolves(tok, docDir) {
  const candidates = [
    tok,
    `src/${tok}`,
    `src/components/${tok}`,
    `shared/${tok}`,
    `server/${tok}`,
    path.posix.join(docDir, tok),
  ]
  return candidates.some((c) => existsSync(c))
}

/** Strip trailing punctuation and a `:12` / `:12-30` line suffix. */
function clean(raw) {
  return raw.replace(/[),.;:'"]+$/, '').replace(/:\d+(?:-\d+)?$/, '').replace(/[),.;:]+$/, '')
}

/** Inline-code spans outside fenced blocks, with their line numbers. */
function* codeSpans(text) {
  let inFence = false
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    for (const m of line.matchAll(/`([^`\n]+)`/g)) yield [m[1], i + 1]
    for (const m of line.matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = m[1].split('#')[0]
      if (target) yield [target, i + 1, true]
    }
  }
}

function sectionNumbers() {
  const doc = readFileSync('CLAUDE.md', 'utf8')
  return new Set([...doc.matchAll(/^## (\d+)\./gm)].map((m) => m[1]))
}

/** `§N` not citing another document. */
function* sectionRefs(text) {
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    for (const m of lines[i].matchAll(/§\s?(\d+)/g)) {
      const before = lines[i].slice(Math.max(0, m.index - 24), m.index)
      if (/RFC\s?\d+\s*$/.test(before)) continue
      const doc = /([\w.-]+\.md)\s*$/.exec(before)
      if (doc && doc[1] !== 'CLAUDE.md') continue
      if (/(?:spec|SPEC|section|Section)\s*$/.test(before)) continue
      yield [m[1], i + 1]
    }
  }
}

function knowledgeUnits() {
  if (!existsSync('knowledge.yaml')) return []
  const text = readFileSync('knowledge.yaml', 'utf8')
  return [...text.matchAll(/^\s+path:\s*"?([^"\n#]+?)"?\s*$/gm)].map((m) => m[1].trim())
}

function main() {
  const problems = []
  const sections = sectionNumbers()
  const docs = agentDocs()

  for (const doc of docs) {
    const text = readFileSync(doc, 'utf8')
    const dir = path.posix.dirname(doc)
    for (const [span, line, isLink] of codeSpans(text)) {
      const tokens = isLink ? [span] : span.split(/\s+/)
      for (const raw of tokens) {
        const tok = clean(raw)
        if (!tok || !looksLikePath(tok)) continue
        if (!resolves(tok, dir)) problems.push(`${doc}:${line}  path \`${tok}\` does not exist`)
      }
    }
    for (const [n, line] of sectionRefs(text)) {
      if (!sections.has(n)) problems.push(`${doc}:${line}  §${n} is not a section of CLAUDE.md`)
    }
  }

  for (const file of tracked(...SOURCE_ROOTS, 'eslint.config.js', 'vite.config.ts')) {
    if (!SOURCE_EXT.test(file)) continue
    const text = readFileSync(file, 'utf8')
    for (const [n, line] of sectionRefs(text)) {
      if (!sections.has(n)) problems.push(`${file}:${line}  §${n} is not a section of CLAUDE.md`)
    }
    const lines = text.split('\n')
    lines.forEach((l, i) => {
      for (const m of l.matchAll(/(?:plans|\.claude|docs)\/[\w./-]+?\.md/g)) {
        if (!existsSync(m[0])) problems.push(`${file}:${i + 1}  cites \`${m[0]}\`, which does not exist`)
      }
    })
  }

  const units = knowledgeUnits()
  if (units.length > 0) {
    for (const p of units) if (!existsSync(p)) problems.push(`knowledge.yaml  unit path \`${p}\` does not exist`)
    const declared = new Set(units)
    for (const doc of docs) {
      if (!declared.has(doc)) problems.push(`knowledge.yaml  ${doc} is not declared as a unit`)
    }
  }

  if (problems.length > 0) {
    console.error(`[check:doc-paths] ${problems.length} dead reference(s):\n`)
    for (const p of problems) console.error(`  ${p}`)
    console.error(
      '\nFix the path, or drop the reference if the thing is gone. A doc that points'
      + '\nat nothing reads as a statement that the thing does not exist.',
    )
    process.exit(1)
  }
  console.log(
    `[check:doc-paths] ${docs.length} agent docs: every path and § reference resolves; knowledge.yaml declares them all.`,
  )
}

main()
