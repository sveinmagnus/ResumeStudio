/**
 * A resume record's name follows the person it is about until someone names
 * it on purpose.
 *
 * "Start with an empty resume" creates a record called "My resume", and the
 * picker went on calling it that after the person's name was filled in — a
 * list of five "My resume"s is a list nobody can use. The record adopts the
 * person's name instead, and keeps following it (a corrected spelling, a
 * married name) for as long as the record's name is still one this rule set.
 * A name the user typed in the picker is theirs, and is never touched.
 */

/** What a resume started from scratch is called before anyone is named in it. */
export const DEFAULT_RESUME_NAME = 'My resume'

/** The person's name as a record name: trimmed, inner whitespace collapsed. */
export function nameFromPerson(fullName: string): string {
  return fullName.trim().replace(/\s+/g, ' ')
}

/**
 * Whether the record's name is still the automatic one: the default, blank, or
 * exactly the person's name as it stood when the resume was opened.
 */
export function followsPerson(storedName: string, personAtOpen: string): boolean {
  const stored = storedName.trim()
  if (!stored || stored === DEFAULT_RESUME_NAME) return true
  const person = nameFromPerson(personAtOpen)
  return person !== '' && stored === person
}
