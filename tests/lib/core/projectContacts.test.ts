import { describe, it, expect } from 'vitest'
import {
  contactsOf, splitContacts, contactLine, setPrimaryContact, removeContact, newContact,
} from '../../../src/lib/core/projectContacts'
import { buildViewHtml } from '../../../src/lib/export/viewHtml'
import { buildViewText } from '../../../src/lib/export/viewText'
import { scopeToView } from '../../../server/mcp/viewScope'
import { emptyStore, makeProject, makeResume, makeView } from '../../fixtures'
import type { ProjectContact, ResumeStore, ResumeView } from '../../../shared/types'

const contact = (over: Partial<ProjectContact>): ProjectContact =>
  ({ id: 'c', name: 'Kari Nordmann', role: {}, phone: null, email: null, primary: false, ...over })

describe('projectContacts', () => {
  it('drops nameless and malformed entries from untrusted data', () => {
    const p = { contacts: [null, 'x', { name: '  ' }, { id: 'a', name: ' Ola ', phone: 5, primary: 'yes' }] }
    expect(contactsOf(p)).toEqual([
      { id: 'a', name: 'Ola', role: {}, phone: null, email: null, primary: false },
    ])
    expect(contactsOf({ contacts: 'nope' })).toEqual([])
    expect(contactsOf(null)).toEqual([])
  })

  it('puts the marked primary first and the first contact when none is marked', () => {
    const a = contact({ id: 'a', name: 'A' })
    const b = contact({ id: 'b', name: 'B', primary: true })
    const c = contact({ id: 'c', name: 'C', primary: true })
    const marked = splitContacts({ contacts: [a, b, c] })
    expect(marked.primary?.id).toBe('b')
    expect(marked.others.map((x) => x.id)).toEqual(['a', 'c'])
    expect(splitContacts({ contacts: [a, { ...b, primary: false }] }).primary?.id).toBe('a')
    expect(splitContacts({}).primary).toBeNull()
    expect(splitContacts({})).toEqual({ primary: null, others: [] })
  })

  it('formats one localized line, skipping absent parts', () => {
    const c = contact({ role: { en: 'Project owner', no: 'Prosjekteier' }, phone: '+47 1', email: 'k@x.no' })
    expect(contactLine(c, 'en', 'Contact')).toBe('Contact: Kari Nordmann, Project owner · +47 1 · k@x.no')
    expect(contactLine(contact({}), 'no', 'Kontaktperson')).toBe('Kontaktperson: Kari Nordmann')
  })

  it('keeps exactly one primary through set, remove and add', () => {
    const list = [contact({ id: 'a', primary: true }), contact({ id: 'b' })]
    expect(setPrimaryContact(list, 'b').map((c) => c.primary)).toEqual([false, true])
    expect(removeContact(list, 'a')).toEqual([{ ...list[1], primary: true }])
    expect(removeContact(list, 'b')).toEqual([list[0]])
    expect(newContact([]).primary).toBe(true)
    expect(newContact(list).primary).toBe(false)
  })
})

describe('removing a contact', () => {
  const marks = (list: ProjectContact[]) => list.map((c) => [c.id, c.primary])
  const a = contact({ id: 'a' })
  const b = contact({ id: 'b' })
  const c = contact({ id: 'c' })
  const marked = (x: ProjectContact): ProjectContact => ({ ...x, primary: true })

  it('hands the mark to the first one left, and to no other', () => {
    expect(marks(removeContact([a, marked(b), c], 'b'))).toEqual([['a', true], ['c', false]])
  })

  it('leaves the marks alone when the removed one was not the primary', () => {
    expect(marks(removeContact([a, b, marked(c)], 'a'))).toEqual([['b', false], ['c', true]])
    // An imported list may mark nobody; removing one is not a reason to pick.
    expect(marks(removeContact([a, b, c], 'a'))).toEqual([['b', false], ['c', false]])
  })

  it('keeps a second marked contact as the primary instead of marking another', () => {
    expect(marks(removeContact([marked(a), b, marked(c)], 'a'))).toEqual([['b', false], ['c', true]])
  })

  it('changes nothing for an id that is not in the list, and leaves none after the last', () => {
    expect(removeContact([a, marked(b)], 'gone')).toEqual([a, marked(b)])
    expect(removeContact([marked(a)], 'a')).toEqual([])
  })
})

describe('project contacts in exports', () => {
  function store(useAnonymized = false): ResumeStore {
    const s = emptyStore()
    s.resume = makeResume({ full_name: 'T' })
    s.projects = [makeProject({
      id: 'p1', customer: { en: 'Acme' }, customer_anonymized: { en: 'A bank' }, use_anonymized: useAnonymized,
      contacts: [contact({ email: 'kari@acme.example', primary: true })],
    })]
    return s
  }
  const view = (extras: string[], force = false) => makeView({
    id: 'vv', force_anonymized: force,
    sections: [{ key: 'projects', detail: 'full', sort_order: 0, style: { extras } }],
  }) as ResumeView

  it('ships only when the view turns Contact persons on', () => {
    expect(buildViewText(store(), view([]), 'en')).not.toContain('Kari')
    expect(buildViewText(store(), view(['contacts']), 'en')).toContain('Kari Nordmann · kari@acme.example')
  })

  it('never ships on an anonymized project, whether the project or the view asks', () => {
    // A client contact's address names the client — the alias would be pointless.
    expect(buildViewText(store(true), view(['contacts']), 'en')).not.toContain('Kari')
    expect(buildViewHtml(store(), view(['contacts'], true), 'en')).not.toContain('acme.example')
  })

  it('never reaches a view-scoped agent', () => {
    const s = store()
    s.views = [view(['contacts'])]
    const scoped = scopeToView(s as unknown as Record<string, unknown>, 'vv')!
    const projects = scoped.projects as Array<Record<string, unknown>>
    expect(projects).toHaveLength(1)
    expect(projects[0]).not.toHaveProperty('contacts')
  })
})
