import { extractJson } from './llmAssist'

export type PastedJson<T, I> =
  | { kind: 'ok'; value: T }
  | { kind: 'issues'; issues: I[] }
  | { kind: 'error'; message: string }

/**
 * Reads the JSON a user pasted back from their LLM. ```json fences and a chatty
 * preamble are tolerated — models add them whatever the instructions say.
 * `build` validates and maps the parsed value; a schema error it throws comes
 * back as `issues` when `issuesOf` recognises it, any other error as a message.
 */
export function readPastedJson<T, I>(
  text: string,
  emptyMessage: string,
  build: (json: unknown) => T,
  issuesOf: (e: unknown) => I[] | null,
): PastedJson<T, I> {
  const trimmed = extractJson(text)
  if (!trimmed) return { kind: 'error', message: emptyMessage }
  let json: unknown
  try {
    json = JSON.parse(trimmed)
  } catch (e) {
    return { kind: 'error', message: `That isn't valid JSON: ${(e as Error).message}` }
  }
  try {
    return { kind: 'ok', value: build(json) }
  } catch (e) {
    const issues = issuesOf(e)
    return issues ? { kind: 'issues', issues } : { kind: 'error', message: (e as Error).message }
  }
}
