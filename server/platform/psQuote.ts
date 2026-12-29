/**
 * Quoting for PowerShell source this app generates (the updater's scripts, the
 * popups, the elevated hosts-file write). One copy: a path or a message that
 * ends a literal early becomes code, and one of these commands runs elevated.
 */

/** Every character PowerShell reads as a single quote: the ASCII one and U+2018 to U+201B. */
const PS_SINGLE_QUOTES = new RegExp(`['${String.fromCharCode(0x2018)}-${String.fromCharCode(0x201b)}]`, 'g')

/** A single-quoted PowerShell literal, in which a doubled quote stands for one. */
export function psLiteral(s: string): string {
  return `'${s.replace(PS_SINGLE_QUOTES, '$&$&')}'`
}
