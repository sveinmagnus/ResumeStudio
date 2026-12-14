/**
 * Where a model's reply enters the app, the server (`server/ai/llm.ts`, every
 * one-click assist) and the browser (`src/lib/ai/llmAssist.ts`, a reply pasted
 * back from the user's own AI) must agree on what is thinking and what is
 * answer. One definition, so they cannot drift.
 */

/** The wrappers a REASONING model puts its deliberation in before answering. */
export const REASONING_TAGS = ['thought', 'think', 'reasoning', 'thinking', 'scratchpad'] as const

/**
 * Drop a reasoning model's thinking, leaving only the answer.
 *
 * Not cosmetic. A model like `gemma-4-31b-it` emits a `<thought>` block first,
 * and that prose is full of brackets and line breaks — `summarize.ts` takes the
 * reply's first line and JSON extraction hunts for brackets, so both read the
 * deliberation as the answer.
 *
 * The UNCLOSED form matters as much as the closed one: a reply that ran out of
 * budget mid-thought has an opening tag and no closing one, and everything
 * after it is thinking, never answer.
 */
export function stripReasoning(reply: string): string {
  let s = reply
  for (const tag of REASONING_TAGS) {
    s = s.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?</${tag}>`, 'gi'), '')
    s = s.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*$`, 'i'), '')
  }
  return s.trim()
}
