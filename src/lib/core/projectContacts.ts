/**
 * PURE: a project's client contact persons — the people a bid names when the
 * project is offered as a reference.
 *
 * The data arrives from imported resume JSON as well as the editor, so every
 * reader here narrows `unknown` rather than trusting the shape: a contact with
 * no name is no contact, and a list with two `primary` flags still yields one
 * primary (the first flagged), so an export never prints two.
 */

import type { LocalizedString, ProjectContact } from '../../../shared/types'
import { resolve } from './locales'
import { uuidv4 } from './uuid'
import { isPlainObject } from './coerce'

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

/** The usable contacts of a project, in stored order: named entries only. */
export function contactsOf(project: unknown): ProjectContact[] {
  const raw = isPlainObject(project) ? project.contacts : undefined
  if (!Array.isArray(raw)) return []
  const out: ProjectContact[] = []
  for (const c of raw) {
    if (!isPlainObject(c) || !str(c.name)) continue
    out.push({
      id: str(c.id),
      name: str(c.name),
      role: isPlainObject(c.role) ? (c.role as LocalizedString) : {},
      phone: str(c.phone) || null,
      email: str(c.email) || null,
      primary: c.primary === true,
    })
  }
  return out
}

/**
 * Primary first, the rest in stored order. With none marked the first contact
 * is the primary — a bid needs one name, and the editor's first entry is the
 * one the user wrote down first.
 */
export function splitContacts(project: unknown): { primary: ProjectContact | null; others: ProjectContact[] } {
  const all = contactsOf(project)
  if (!all.length) return { primary: null, others: [] }
  const idx = Math.max(0, all.findIndex((c) => c.primary))
  return { primary: all[idx], others: all.filter((_, i) => i !== idx) }
}

/**
 * One export line: "Contact: Kari Nordmann, Project owner · +47 … · kari@…".
 * The caller passes the localized label (exportStrings 'contact_person'): this
 * module is on the editor's first load, the export wording is not.
 */
export function contactLine(c: ProjectContact, locale: string, label: string): string {
  const who = [c.name, resolve(c.role, locale)].filter(Boolean).join(', ')
  const parts = [who, c.phone ?? '', c.email ?? ''].filter(Boolean)
  return `${label}: ${parts.join(' · ')}`
}

/** Mark `id` as THE primary; every other contact loses the flag. */
export function setPrimaryContact(contacts: ProjectContact[], id: string): ProjectContact[] {
  return contacts.map((c) => ({ ...c, primary: c.id === id }))
}

/**
 * Remove a contact. Removing the primary hands the mark to the next one, so a
 * project with contacts always has a marked primary in the editor.
 */
export function removeContact(contacts: ProjectContact[], id: string): ProjectContact[] {
  const removed = contacts.find((c) => c.id === id)
  const rest = contacts.filter((c) => c.id !== id)
  if (removed?.primary && rest.length && !rest.some((c) => c.primary)) {
    return rest.map((c, i) => ({ ...c, primary: i === 0 }))
  }
  return rest
}

/** A blank contact; the first one on a project is its primary. */
export function newContact(existing: ProjectContact[]): ProjectContact {
  return { id: uuidv4(), name: '', role: {}, phone: null, email: null, primary: existing.length === 0 }
}
