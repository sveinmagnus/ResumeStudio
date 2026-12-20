// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  SECTION_ANCHOR_ATTR, sectionAnchorTop, scrollPreviewToSection, prefersSmoothScroll, isTextEntry,
} from '../../../src/lib/views/previewJump'
import { buildViewHtml } from '../../../src/lib/export/viewHtml'
import { emptyStore, makeView, makeCourse, makeWork } from '../../fixtures'

/** A document with one anchored section whose top is `top` px below the viewport's. */
function docWithSection(key: string, top: number): Document {
  const doc = document.implementation.createHTMLDocument('preview')
  const el = doc.createElement('section')
  el.setAttribute(SECTION_ANCHOR_ATTR, key)
  el.getBoundingClientRect = () => ({ top } as DOMRect)
  doc.body.appendChild(el)
  return doc
}

function fakeWindow(doc: Document, scrollY = 0) {
  return { document: doc, scrollY, scrollTo: vi.fn() }
}

afterEach(() => vi.unstubAllGlobals())

describe('sectionAnchorTop', () => {
  it('measures from the top of the document, less a small margin', () => {
    const doc = docWithSection('courses', 300)
    Object.defineProperty(doc, 'defaultView', { value: { scrollY: 100 } })
    expect(sectionAnchorTop(doc, 'courses')).toBe(388)
  })

  it('never goes above the top of the document', () => {
    expect(sectionAnchorTop(docWithSection('courses', 4), 'courses')).toBe(0)
  })

  it('is null for a section the document does not print', () => {
    expect(sectionAnchorTop(docWithSection('courses', 300), 'work_experiences')).toBeNull()
  })

  it('refuses a key that is not a section key instead of building a selector from it', () => {
    const doc = docWithSection('courses', 300)
    const spy = vi.spyOn(doc, 'querySelector')
    expect(sectionAnchorTop(doc, 'courses"],body,[x="')).toBeNull()
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('scrollPreviewToSection', () => {
  it('scrolls the window to the section and reports where it went', () => {
    const win = fakeWindow(docWithSection('courses', 500))
    expect(scrollPreviewToSection(win as unknown as Window, 'courses', true)).toBe(488)
    expect(win.scrollTo).toHaveBeenCalledWith({ top: 488, behavior: 'smooth' })
  })

  it('jumps instantly when smooth scrolling is off', () => {
    const win = fakeWindow(docWithSection('courses', 500))
    scrollPreviewToSection(win as unknown as Window, 'courses', false)
    expect(win.scrollTo).toHaveBeenCalledWith({ top: 488, behavior: 'auto' })
  })

  it('leaves the window alone when the section is not there', () => {
    const win = fakeWindow(docWithSection('courses', 500))
    expect(scrollPreviewToSection(win as unknown as Window, 'languages', true)).toBeNull()
    expect(win.scrollTo).not.toHaveBeenCalled()
  })

  it('is null without a window, or when the window cannot be read', () => {
    expect(scrollPreviewToSection(null, 'courses', true)).toBeNull()
    const closed = { get document(): Document { throw new Error('closed') } }
    expect(scrollPreviewToSection(closed as unknown as Window, 'courses', true)).toBeNull()
  })
})

describe('prefersSmoothScroll', () => {
  const withMotion = (reduce: boolean) =>
    ({ matchMedia: (q: string) => ({ matches: reduce && q.includes('reduce') }) }) as unknown as Window

  it('is smooth by default and instant under reduced motion', () => {
    expect(prefersSmoothScroll(withMotion(false))).toBe(true)
    expect(prefersSmoothScroll(withMotion(true))).toBe(false)
  })

  it('is smooth where matchMedia does not exist', () => {
    expect(prefersSmoothScroll({} as Window)).toBe(true)
  })
})

describe('isTextEntry', () => {
  const el = (html: string) => {
    const host = document.createElement('div')
    host.innerHTML = html
    return host.firstElementChild
  }

  it('counts text fields, text areas and editable text as typing', () => {
    expect(isTextEntry(el('<input>'))).toBe(true)
    expect(isTextEntry(el('<input type="text">'))).toBe(true)
    expect(isTextEntry(el('<input type="search">'))).toBe(true)
    expect(isTextEntry(el('<input type="number">'))).toBe(true)
    expect(isTextEntry(el('<textarea></textarea>'))).toBe(true)
    expect(isTextEntry(el('<div contenteditable="true"></div>'))).toBe(true)
  })

  it('does not count a click control as typing', () => {
    expect(isTextEntry(el('<input type="checkbox">'))).toBe(false)
    expect(isTextEntry(el('<input type="radio">'))).toBe(false)
    expect(isTextEntry(el('<button>Full</button>'))).toBe(false)
    expect(isTextEntry(el('<select></select>'))).toBe(false)
    expect(isTextEntry(null)).toBe(false)
  })
})

describe('section anchors in the view HTML', () => {
  it('marks every printed section with its key, and nothing for a section that is off', () => {
    const store = emptyStore()
    store.courses.push(makeCourse())
    store.work_experiences.push(makeWork({ employer: { en: 'Acme' } }))
    const view = makeView({
      sections: [
        { key: 'work_experiences', detail: 'full', sort_order: 0 },
        { key: 'courses', detail: 'summary', sort_order: 1 },
      ],
    })
    const doc = new DOMParser().parseFromString(buildViewHtml(store, view, 'en'), 'text/html')
    const keys = [...doc.querySelectorAll(`[${SECTION_ANCHOR_ATTR}]`)].map((e) => e.getAttribute(SECTION_ANCHOR_ATTR))
    expect(keys).toEqual(['work_experiences', 'courses'])

    const off = makeView({ sections: [{ key: 'courses', detail: 'off', sort_order: 0 }] })
    expect(buildViewHtml(store, off, 'en')).not.toContain(`${SECTION_ANCHOR_ATTR}="courses"`)
  })
})
