/**
 * Every custom rule in eslint.config.js still fires.
 *
 * A green `npm run lint` proves only that nothing matched. A selector that an
 * ESLint or parser upgrade quietly stopped matching (an AST node renamed, an
 * attribute moved) produces exactly the same green run as a codebase with no
 * violations, and stays green while the invariant it held decays. So each rule
 * is shown a snippet that breaks it, at a path its config block applies to, and
 * must report it; where a rule has a sanctioned exception, the exception must
 * stay quiet.
 *
 * Linted from text at virtual paths, without the TypeScript project: the
 * project only knows files on disk, and none of the rules here needs type
 * information. The five type-aware rules are stock typescript-eslint rules
 * rather than selectors written here, so they are switched off for this run
 * instead of paying for a whole-program build.
 */
import { ESLint, type Linter } from 'eslint'
import { beforeAll, describe, expect, it } from 'vitest'

const TYPE_AWARE_OFF: Linter.RulesRecord = {
  '@typescript-eslint/no-floating-promises': 'off',
  '@typescript-eslint/no-misused-promises': 'off',
  '@typescript-eslint/await-thenable': 'off',
  '@typescript-eslint/require-await': 'off',
  '@typescript-eslint/return-await': 'off',
}

let eslint: ESLint

beforeAll(async () => {
  eslint = new ESLint({
    cwd: process.cwd(),
    overrideConfig: {
      languageOptions: { parserOptions: { project: null, projectService: false } },
      rules: TYPE_AWARE_OFF,
    },
  })
  // The first lint loads the config and every plugin it names: seconds on an
  // idle machine, far more on a loaded one. Paid here, once, so no single
  // case carries it against the per-test budget.
  await eslint.lintText('export {}\n', { filePath: 'src/lib/core/warmup.ts' })
}, 120_000)

async function lint(filePath: string, code: string) {
  const [result] = await eslint.lintText(code, { filePath })
  const fatal = result.messages.filter((m) => m.fatal)
  if (fatal.length) throw new Error(`fixture did not parse: ${fatal.map((m) => m.message).join('; ')}`)
  return result.messages
}

/** One rule breach: where, what, and the rule (and message text) it must raise. */
interface Breach {
  name: string
  file: string
  code: string
  rule: string
  message?: RegExp
}

const NUL = String.fromCharCode(0)

const BREACHES: Breach[] = [
  {
    name: 'a raw control character in a string literal',
    file: 'src/lib/core/fixture.ts',
    code: `export const sep = '${NUL}'\n`,
    rule: 'no-restricted-syntax', message: /control characters as escapes/,
  },
  {
    name: 'the same, in server code (the option is spliced into every block)',
    file: 'server/fixture.ts',
    code: `export const sep = '${NUL}'\n`,
    rule: 'no-restricted-syntax', message: /control characters as escapes/,
  },
  {
    name: 'a component <style> block defining a .pf-* primitive',
    file: 'src/components/Fixture.tsx',
    code: 'export const css = `.pf-input { color: red; }`\n',
    rule: 'no-restricted-syntax', message: /\.pf-\* primitives/,
  },
  {
    name: 'text below the 11px minimum',
    file: 'src/components/Fixture.tsx',
    code: 'export const css = `.x { font-size: 10px; }`\n',
    rule: 'no-restricted-syntax', message: /Minimum text size is 11px/,
  },
  {
    name: 'a lucide namespace import',
    file: 'src/components/Fixture.tsx',
    code: "import * as Icons from 'lucide-react'\nexport const all = Icons\n",
    rule: 'no-restricted-syntax', message: /Import lucide icons by name/,
  },
  {
    name: 'a static import of the DOCX exporter',
    file: 'src/components/Fixture.tsx',
    code: "import { exportDocx } from '../lib/export/exporter'\nexport const run = exportDocx\n",
    rule: 'no-restricted-syntax', message: /dynamic import\(\) only/,
  },
  {
    name: 'a static import of the PDF exporter',
    file: 'src/components/Fixture.tsx',
    code: "import { exportPdf } from '../lib/export/pdfExporter'\nexport const run = exportPdf\n",
    rule: 'no-restricted-syntax', message: /dynamic import\(\) only/,
  },
  {
    name: 'process.env in client code',
    file: 'src/lib/core/fixture.ts',
    code: 'export const mode = process.env.MODE\n',
    rule: 'no-restricted-syntax', message: /No process\.env in client code/,
  },
  {
    name: 'transition: all',
    file: 'src/components/Fixture.tsx',
    code: 'export const css = `.x { transition: all 0.2s; }`\n',
    rule: 'no-restricted-syntax', message: /transition: all/,
  },
  {
    name: 'dangerouslySetInnerHTML',
    file: 'src/components/Fixture.tsx',
    code: 'export const X = ({ html }: { html: string }) => <div dangerouslySetInnerHTML={{ __html: html }} />\n',
    rule: 'no-restricted-syntax', message: /sanitizeRich\/escapeHtml/,
  },
  {
    name: 'target="_blank" without rel',
    file: 'src/components/Fixture.tsx',
    code: 'export const X = () => <a href="https://example.com" target="_blank">x</a>\n',
    rule: 'no-restricted-syntax', message: /rel="noopener noreferrer"/,
  },
  {
    name: 'export chrome reaching a component',
    file: 'src/components/Fixture.tsx',
    code: "import { exportStrings } from '../lib/export/exportStrings'\nexport const s = exportStrings\n",
    rule: 'no-restricted-imports', message: /EXPORT chrome/,
  },
  {
    name: 'lib/ importing a component',
    file: 'src/lib/core/fixture.ts',
    code: "import { confirmDialog } from '../../components/ui/ConfirmDialog'\nexport const c = confirmDialog\n",
    rule: 'import-x/no-restricted-paths', message: /must not depend on a component/,
  },
  {
    name: 'lib/ importing the store',
    file: 'src/lib/core/fixture.ts',
    code: "import { useStore } from '../../store/useStore'\nexport const s = useStore\n",
    rule: 'import-x/no-restricted-paths', message: /must not depend on the store/,
  },
  {
    name: 'the store importing a component other than ConfirmDialog',
    file: 'src/store/fixture.ts',
    code: "import { AppHeader } from '../components/AppHeader'\nexport const h = AppHeader\n",
    rule: 'import-x/no-restricted-paths', message: /store must not import from components/,
  },
  {
    name: 'lib/ importing React',
    file: 'src/lib/core/fixture.ts',
    code: "import { useState } from 'react'\nexport const s = useState\n",
    rule: 'no-restricted-imports', message: /React-free logic/,
  },
  {
    name: 'shared/ importing client code',
    file: 'shared/fixture.ts',
    code: "import { resolve } from '../src/lib/core/locales'\nexport const r = resolve\n",
    rule: 'import-x/no-restricted-paths', message: /must not depend on client code/,
  },
  {
    name: 'shared/ importing server code',
    file: 'shared/fixture.ts',
    code: "import { canRead } from '../server/auth/access'\nexport const r = canRead\n",
    rule: 'import-x/no-restricted-paths', message: /must not depend on server code/,
  },
  {
    name: 'shared/ importing React',
    file: 'shared/fixture.ts',
    code: "import { useState } from 'react'\nexport const s = useState\n",
    rule: 'no-restricted-imports', message: /no React/,
  },
  {
    name: 'a runtime import in shared/types/',
    file: 'shared/types/fixture.ts',
    code: "import { lookup } from '../lookup'\nexport const l = lookup\n",
    rule: 'no-restricted-syntax', message: /zero runtime imports/,
  },
  {
    name: 'server code reading the environment outside runtimeConfig',
    file: 'server/routes/fixture.ts',
    code: 'export const port = process.env.PORT\n',
    rule: 'no-restricted-syntax', message: /runtimeConfig\.ts/,
  },
  {
    name: 'a default export from a component',
    file: 'src/components/Fixture.tsx',
    code: 'export default function Fixture() { return null }\n',
    rule: 'import-x/no-default-export',
  },
  {
    name: 'a loose equality against a value',
    file: 'src/lib/core/fixture.ts',
    code: 'export const same = (a: unknown, b: unknown) => a == b\n',
    rule: 'eqeqeq',
  },
  {
    name: 'an unmarked type-only import',
    file: 'src/lib/core/fixture.ts',
    code: "import { ResumeStore } from '../../../shared/types'\nexport type S = ResumeStore\n",
    rule: '@typescript-eslint/consistent-type-imports',
  },
  {
    name: 'an eslint-disable with no reason',
    file: 'src/lib/core/fixture.ts',
    code: '// eslint-disable-next-line eqeqeq\nexport const same = (a: unknown, b: unknown) => a == b\n',
    rule: '@eslint-community/eslint-comments/require-description',
  },
  {
    name: 'a disable directive that no longer suppresses anything',
    file: 'src/lib/core/fixture.ts',
    code: '// eslint-disable-next-line eqeqeq -- fixture\nexport const same = (a: unknown, b: unknown) => a === b\n',
    rule: '(unused directive)', message: /Unused eslint-disable directive/,
  },
  {
    name: 'an un-awaited findBy query in a component test',
    file: 'tests/components/Fixture.test.tsx',
    code: "import { screen } from '@testing-library/react'\nimport { it } from 'vitest'\n"
      + "it('x', () => { screen.findByText('x') })\n",
    rule: 'testing-library/await-async-queries',
  },
]

describe('every custom lint rule still fires', () => {
  it.each(BREACHES)('$name', async ({ file, code, rule, message }) => {
    const messages = await lint(file, code)
    // An unused-directive report carries no rule id.
    const hits = messages.filter((m) => (rule === '(unused directive)' ? m.ruleId === null : m.ruleId === rule))
    expect(hits.map((m) => m.message), JSON.stringify(messages.map((m) => [m.ruleId, m.message]))).not.toHaveLength(0)
    if (message) expect(hits.some((m) => message.test(m.message)), hits.map((m) => m.message).join('\n')).toBe(true)
  })
})

describe('and stays quiet where the config sanctions the code', () => {
  const quiet: { name: string, file: string, code: string }[] = [
    {
      name: 'the store importing ConfirmDialog',
      file: 'src/store/fixture.ts',
      code: "import { confirmDialog } from '../components/ui/ConfirmDialog'\nexport const c = confirmDialog\n",
    },
    {
      name: 'a dynamic import of the exporter',
      file: 'src/components/Fixture.tsx',
      code: "export const load = () => import('../lib/export/exporter')\n",
    },
    {
      name: 'an escaped control character',
      file: 'src/lib/core/fixture.ts',
      code: "export const sep = '\\u0000'\n",
    },
    {
      name: 'the nullish == null check',
      file: 'src/lib/core/fixture.ts',
      code: 'export const missing = (a: unknown) => a == null\n',
    },
    {
      name: 'using a .pf-* class rather than defining it',
      file: 'src/components/Fixture.tsx',
      code: 'export const X = () => <input className="pf-input" aria-label="x" />\n',
    },
    {
      name: 'server code writing the environment',
      file: 'server/routes/fixture.ts',
      code: "export function set() { process.env.PORT = '1' }\n",
    },
    {
      name: 'a target="_blank" link with rel',
      file: 'src/components/Fixture.tsx',
      code: 'export const X = () => <a href="https://example.com" target="_blank" rel="noopener noreferrer">x</a>\n',
    },
  ]
  it.each(quiet)('$name', async ({ file, code }) => {
    const messages = await lint(file, code)
    expect(messages.map((m) => `${m.ruleId}: ${m.message}`)).toEqual([])
  })
})
