/**
 * Plain text in a rich-text world: the ONE HTML escaper and the ONE
 * line-break rule, shared by the browser (the editor, every render path) and
 * the server (the shape migrations an agent's reads apply).
 *
 * Two copies of each used to exist — the escaper three times — and the two
 * line-break rules differed on a single unwrapped line, which is exactly the
 * drift the "one kind of line break" invariant exists to prevent.
 */

/**
 * Escape a string for interpolation into HTML text OR attribute context.
 *
 * SECURITY: every value the HTML render path (lib/export/viewHtml) prints
 * comes from imported CV data or user input; an unescaped `<script>` runs in
 * the same-origin preview. Quotes are escaped too, so one function is safe in
 * both contexts and no caller has to choose.
 */
export function escapeHtml(s: string | null | undefined): string {
  return escapeText(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

/**
 * Escape for element TEXT only (`&`, `<`, `>`): what stored rich text
 * holds, so a stored value reads the way the editor would have written it.
 * Never for an attribute — use escapeHtml.
 */
export function escapeText(s: string | null | undefined): string {
  if (!s) return ''
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/**
 * Split plain text into paragraphs. EVERY newline is a paragraph break — a
 * blank line and a single newline mean the same thing, because the user cannot
 * see which one a stored value holds. The plain-text twin of richText's
 * `blockify`, and the rule every plain-text source is read with.
 */
export function plainParagraphs(text: string): string[] {
  if (!text) return []
  return text.replace(/\r\n?/g, '\n').split('\n').map((p) => p.trim()).filter(Boolean)
}

/** Plain text in the canonical rich storage shape: one `<p>` per paragraph. */
export function plainToRich(text: string): string {
  return plainParagraphs(text).map((p) => `<p>${escapeText(p)}</p>`).join('')
}
