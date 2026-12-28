/**
 * App locale code → how a prompt names that language, for the client's assists
 * and the server's translation and summary prompts alike. One entry per offered
 * locale (LOCALE_LABELS in src/lib/core/locales.ts).
 *
 * A prompt never carries the bare code: `se` is Northern Sami in ISO 639-1,
 * `dk` is no language at all and `uk` reads as United Kingdom. The native name
 * in parentheses is what separates close languages for a small model: "Norwegian"
 * alone came back Swedish. `no` is the app's Bokmål, so it says so.
 */

import { lookup } from './lookup'

export const LANGUAGE_NAMES: Readonly<Record<string, string>> = {
  en: 'English',
  no: 'Norwegian Bokmål (norsk bokmål)',
  se: 'Swedish (svenska)',
  dk: 'Danish (dansk)',
  de: 'German (Deutsch)',
  fr: 'French (français)',
  es: 'Spanish (español)',
  it: 'Italian (italiano)',
  nl: 'Dutch (Nederlands)',
  pt: 'Portuguese (português)',
  pl: 'Polish (polski)',
  fi: 'Finnish (suomi)',
  is: 'Icelandic (íslenska)',
  ru: 'Russian (русский)',
  uk: 'Ukrainian (українська)',
}

/** The language name for a prompt, with a safe fallback for unknown codes. */
export function languageName(locale: string): string {
  return lookup(LANGUAGE_NAMES, locale, 'the same language as the input')
}
