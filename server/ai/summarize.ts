/**
 * The "Summarize" FEATURE — condense a long CV entry into one short line.
 *
 * One assist among many, NOT the LLM layer: provider config, endpoint
 * resolution and the chat round-trip live in `llm.ts`, which this file imports
 * like every other feature does. Nothing here should grow config of its own.
 */

import { chatComplete, languageName, languageDirective, LlmError, type LlmConfig } from './llm.js'

/** Hard cap on the source text sent to the model (chars). */
export const MAX_SUMMARIZE_CHARS = 6000

/** Max heading lines accepted as context, and the length of each. */
export const MAX_CONTEXT_LINES = 8
export const MAX_CONTEXT_LINE_CHARS = 160

/**
 * A leading line that is only a label ("Summary:", "Here is the summary:") —
 * the model announcing its answer rather than giving it. Matched structurally
 * (a short line ending in a colon) rather than by a list of English phrases,
 * because the reply is in the user's language, not ours.
 */
function isPreamble(line: string): boolean {
  return /:\s*$/.test(line) && line.length <= 60
}

/**
 * Tidy the model's reply into a single clean line: strip code fences / wrapping
 * quotes, drop an announcing preamble, collapse to one line, and cap the length.
 * LLMs add a preamble or quotes despite instructions — this keeps the field sane.
 *
 * The preamble skip is not cosmetic: only the first usable line survives, so
 * without it a reply of "Here is the summary:\n\nLed the cloud migration." puts
 * the label in the CV field and discards the summary — which reads as a model
 * writing nonsense rather than as a parsing bug.
 */
export function tidyLine(raw: string): string {
  let s = raw.trim()
  // A language tag only counts when the fence line ends there: in ```Led the team```
  // the first word is the answer.
  s = s.replace(/^```(?:[a-z]*\r?\n)?|```$/gi, '').trim()
  // First non-empty line that isn't the model announcing its answer. Falls back
  // to the first non-empty line, so a reply that is ONLY a label still shows.
  const lines = s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  s = lines.find((l) => !isPreamble(l)) ?? lines[0] ?? ''
  // Strip a leading list marker ("- ", "• ", "1. ") and wrapping quotes.
  s = s.replace(/^\s*(?:[-•*]|\d+[.)])\s+/, '')
  return unwrapQuotes(s).slice(0, 240)
}

/**
 * Drop the quotes around a whole line, or a stray one a cut-off reply left. When
 * that would leave a quoted name with only one of its quotes (`Led the "Order
 * Hub"`), the quotes belong to the name and the line stays as it is.
 */
function unwrapQuotes(line: string): string {
  const bare = line.replace(/^["“']+|["”']+$/g, '').trim()
  const unpaired = bare.replace(/(^|[\s(])["“][^"“”]*["”]/g, '$1')
  return /["“”]|(?:^|\s)'/.test(unpaired) ? line : bare
}

/**
 * The instructions, each rule defending against one way a small model fails
 * this task:
 *
 *  1. It restates the entry's heading ("Consultant for Statoil") — the most
 *     salient thing it reads — unless told that the customer/employer/title is
 *     already printed directly above the line. Hence the opening rule, and
 *     `context` naming those exact words when the caller can supply them.
 *  2. It pads with hedges ("might have been involved in…") when the source is
 *     thin. A hedge in a CV is worse than a shorter line, so hedging is banned
 *     by name AND "write less" is spelled out as the escape — a model told only
 *     "don't hedge" still has to put something there.
 *  3. It answers with a preamble. `tidyLine` survives that, but asking for a
 *     bare line costs nothing.
 *
 * No worked example, deliberately: an exemplar with invented specifics is how a
 * small model starts borrowing facts that aren't in the source, and "no invented
 * facts" is the rule the whole assist tier is built on. The shape is described
 * instead.
 */
const SYSTEM_PROMPT = [
  'You write the one-line short description shown under an entry in a résumé/CV.',
  '',
  'The reader ALREADY sees that entry\'s heading — its name, customer, employer, school, job title and dates. '
    + 'A line that repeats those words tells them nothing. Your line says what the work or subject actually WAS.',
  '',
  'Rules:',
  '- Answer with the line itself: no preamble, no label, no quotes, no markdown, no bullet.',
  '- One line, at most ~18 words.',
  '- Say what was built, done, taught or covered, plus the concrete means (technology, method, domain, scale) '
    + 'and the result when the source states one.',
  '- Use ONLY facts stated in the source. Never guess, never generalise from the job title, never add context '
    + 'you were not given.',
  '- Never hedge. Words like "might", "may", "possibly", "probably", "appears to", "seems", "various" and '
    + '"among other things" must not appear. If the source says little, write a SHORTER line — a short true '
    + 'line is better than a padded one.',
  '- No first person and no "The project…" / "This course…" opener. Start with the verb or with the subject matter.',
  '- Write it in {LANGUAGE}. {DIRECTIVE}',
].join('\n')

/**
 * The EXTRACT variant, for a testimonial. A recommendation is someone else's
 * words: the CV owner may shorten it but must not put a sentence in the
 * recommender's mouth. So the model picks the phrases that carry the core
 * point and joins them, adding only connecting words — no paraphrase, no
 * upgraded adjectives, no claim the recommender did not make.
 */
const EXTRACT_PROMPT = [
  'You shorten a testimonial (a recommendation someone wrote about a person) into its key extract for a CV.',
  '',
  'Rules:',
  '- Answer with the extract itself: no preamble, no label, no quotes, no markdown.',
  '- One sentence, at most ~30 words.',
  '- Keep the recommender\'s OWN words. Choose the phrases that carry the core point and join them; '
    + 'you may add only small connecting words ("and", "who", commas) and drop filler.',
  '- Never paraphrase, never strengthen ("good" must not become "outstanding"), never add a claim, '
    + 'a number or a quality the testimonial does not state.',
  '- Write it in {LANGUAGE}; if the testimonial is in another language, translate the chosen phrases '
    + 'faithfully, word for word where possible. {DIRECTIVE}',
].join('\n')

/** Which instruction set a summarize call uses. */
export type SummarizeMode = 'summary' | 'extract'

/** The heading block: the words already on screen, which the line must not spend itself on. */
function contextBlock(context: readonly string[]): string {
  const lines = context
    .map((l) => l.trim().slice(0, MAX_CONTEXT_LINE_CHARS))
    .filter(Boolean)
    .slice(0, MAX_CONTEXT_LINES)
  if (lines.length === 0) return ''
  return 'Already printed in the heading, so do NOT restate it:\n'
    + lines.map((l) => `- ${l}`).join('\n')
    + '\n\n'
}

/**
 * Summarize `text` into a one-line short description, in `locale`'s language,
 * using the configured (or supplied) provider. Throws LlmError on any failure —
 * callers map that to an HTTP response without leaking internals.
 *
 * `context` is the entry's heading fields (customer, employer, school, title…)
 * as the user sees them. Optional — an older client or a section with no
 * identity fields simply sends none, and the prompt's generic rule still holds.
 */
export async function summarize(
  text: string, locale: string, context: readonly string[] = [], config?: LlmConfig,
  mode: SummarizeMode = 'summary',
): Promise<string> {
  const language = languageName(locale)
  // The task is restated in the USER turn, after the source, for the same
  // reason the system prompt closes with the native directive: what a small
  // model reads LAST is what it follows, and a system message on its own leaves
  // the reply drifting back into restating the heading.
  const directive = languageDirective(locale)
  const user = mode === 'extract'
    ? `Testimonial:\n"""\n${text}\n"""\n\n`
      + `Write its key extract in ${language}, keeping the recommender's own words. `
      + `Output only the sentence.${directive ? ` ${directive}` : ''}`
    : `${contextBlock(context)}Entry description:\n"""\n${text}\n"""\n\n`
    + `Write the one-line short description of that entry in ${language}, `
    + `saying what it actually involved. Output only the line.${directive ? ` ${directive}` : ''}`
  const content = await chatComplete(
    [
      {
        role: 'system',
        content: (mode === 'extract' ? EXTRACT_PROMPT : SYSTEM_PROMPT)
          .replace('{LANGUAGE}', language)
          .replace('{DIRECTIVE}', directive)
          .trimEnd(),
      },
      { role: 'user', content: user },
    ],
    // 120 rather than 80: a hard cut mid-line is indistinguishable from a bad
    // summary, and ~18 words of Norwegian or Finnish is more tokens than of
    // English. Low temperature — this is extraction, not composition.
    { maxTokens: mode === 'extract' ? 200 : 120, temperature: 0.2 },
    config,
  )
  const line = tidyLine(content)
  if (!line) throw new LlmError(502, 'The AI model returned no usable summary')
  return line
}
