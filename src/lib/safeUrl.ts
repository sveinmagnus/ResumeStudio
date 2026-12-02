/**
 * The one gate a stored URL passes before it becomes a LINK in an export.
 *
 * Every URL on a resume (case study, company site, credential, talk, paper,
 * LinkedIn) is free text the user typed or an import carried in, and a link
 * target is an execution surface: `javascript:` in an href runs in the reader's
 * PDF viewer or browser. So only http(s) is ever linked, and the URL is
 * re-serialised by the URL parser, never passed through as typed.
 *
 * Pure module — no DOM.
 */

/**
 * The href for a stored URL, or null when it must not become a link. A bare
 * host ("www.acme.no/case") gets https:// — that is what people type.
 */
export function exportHref(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const t = raw.trim()
  if (!t || /\s/.test(t)) return null
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(t)
  let u: URL
  try { u = new URL(hasScheme ? t : `https://${t}`) } catch { return null }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
  // Without a scheme, only something that looks like a domain becomes a
  // link — "Acme" typed in the URL field is not https://acme/.
  if (!hasScheme && !u.hostname.includes('.')) return null
  return u.toString()
}

/** A URL as a reader sees it in running text: no scheme, no trailing slash. */
export function displayUrl(href: string): string {
  return href.replace(/^https?:\/\//i, '').replace(/\/$/, '')
}
