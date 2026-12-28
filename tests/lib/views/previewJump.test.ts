// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  SECTION_ANCHOR_ATTR, ITEM_ANCHOR_ATTR, sectionAnchorTop, scrollPreviewToSection, prefersSmoothScroll, isTextEntry,
  itemJumpCandidates, scrollPreviewToItem, sectionShowing,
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
    // The whole key must be a section key: one that only starts or only ends like one is refused too.
    expect(sectionAnchorTop(doc, 'courses"],body,[x')).toBeNull()
    expect(sectionAnchorTop(doc, '"],body,[x="courses')).toBeNull()
    expect(sectionAnchorTop(doc, '')).toBeNull()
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

/** A document of items in one section, each `[id, top, bottom]` relative to the viewport. */
function docWithItems(
  items: Array<[string, number, number]>, key = 'courses', doc = document.implementation.createHTMLDocument('preview'),
): Document {
  const section = doc.createElement('section')
  section.setAttribute(SECTION_ANCHOR_ATTR, key)
  doc.body.appendChild(section)
  for (const [id, top, bottom] of items) {
    const el = doc.createElement('div')
    el.setAttribute(ITEM_ANCHOR_ATTR, id)
    el.getBoundingClientRect = () => ({ top, bottom, height: bottom - top } as DOMRect)
    section.appendChild(el)
  }
  return doc
}

describe('itemJumpCandidates', () => {
  it('looks for the item, then the items after it, then those before it, nearest first', () => {
    expect(itemJumpCandidates(['a', 'b', 'c', 'd'], 'b')).toEqual(['b', 'c', 'd', 'a'])
    expect(itemJumpCandidates(['a', 'b', 'c'], 'c')).toEqual(['c', 'b', 'a'])
    expect(itemJumpCandidates(['a', 'b', 'c'], 'a')).toEqual(['a', 'b', 'c'])
    expect(itemJumpCandidates(['a'], 'x')).toEqual(['x'])
  })
})

describe('scrollPreviewToItem', () => {
  const win = (doc: Document, scrollY = 100) => ({ document: doc, scrollY, innerHeight: 600, scrollTo: vi.fn() })

  it('shows an item below the fold with room above it', () => {
    const w = win(docWithItems([['i1', 900, 960]]))
    expect(scrollPreviewToItem(w as unknown as Window, 'courses', ['i1'], false)).toBe(952)
    expect(w.scrollTo).toHaveBeenCalledWith({ top: 952, behavior: 'auto' })
  })

  it('leaves the preview alone when the item is already fully in view', () => {
    const w = win(docWithItems([['i1', 200, 260]]))
    expect(scrollPreviewToItem(w as unknown as Window, 'courses', ['i1'], true)).toBe(100)
    expect(w.scrollTo).not.toHaveBeenCalled()
  })

  it('leaves the preview alone for an item that exactly fills the window', () => {
    const w = win(docWithItems([['i1', 0, 600]]))
    expect(scrollPreviewToItem(w as unknown as Window, 'courses', ['i1'], true)).toBe(100)
    expect(w.scrollTo).not.toHaveBeenCalled()
  })

  it('is null without a window, or when the window cannot be read', () => {
    expect(scrollPreviewToItem(null, 'courses', ['i1'], true)).toBeNull()
    const closed = { get document(): Document { throw new Error('closed') } }
    expect(scrollPreviewToItem(closed as unknown as Window, 'courses', ['i1'], true)).toBeNull()
  })

  it('goes to the nearest neighbour still printed when the item itself has gone', () => {
    const w = win(docWithItems([['a', -400, -340], ['c', 1200, 1260]]))
    scrollPreviewToItem(w as unknown as Window, 'courses', ['b', 'c', 'a'], false)
    expect(w.scrollTo).toHaveBeenCalledWith({ top: 1252, behavior: 'auto' })
  })

  it('is null when none prints, and never builds a selector from an odd id', () => {
    const doc = docWithItems([['a', 0, 10]])
    const spy = vi.spyOn(doc.querySelector('section')!, 'querySelector')
    expect(scrollPreviewToItem(win(doc) as unknown as Window, 'courses', ['x"],body,[y="'], true)).toBeNull()
    // Anchored at both ends, and bounded: an id that only starts or ends like one is not looked up.
    for (const odd of ['a"],body,[y', '"],body,[y="a', '', 'a'.repeat(81)]) {
      expect(scrollPreviewToItem(win(doc) as unknown as Window, 'courses', [odd], true), odd).toBeNull()
    }
    expect(spy).not.toHaveBeenCalled()
    expect(scrollPreviewToItem(win(doc) as unknown as Window, 'courses', ['a'.repeat(80)], true)).toBeNull()
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('finds a promoted project in the section it was changed in, whichever prints first', () => {
    const doc = docWithItems([['p1', -900, -840]], 'promoted_projects')
    docWithItems([['p1', 1200, 1260], ['p2', 1300, 1360]], 'projects', doc)
    const at = (key: string, ids: string[]) => scrollPreviewToItem(win(doc, 1000) as unknown as Window, key, ids, false)
    expect(at('projects', ['p1'])).toBe(2152)
    expect(at('promoted_projects', ['p1'])).toBe(52)
    // Gone from this section: its neighbour here, never its copy in the other one.
    expect(at('promoted_projects', ['p2', 'p1'])).toBe(52)
    expect(at('skill_matrix', ['p1'])).toBeNull()
  })
})

describe('sectionShowing', () => {
  const section = (top: number, bottom: number) => {
    const doc = docWithSection('courses', top)
    const el = doc.querySelector(`[${SECTION_ANCHOR_ATTR}="courses"]`)!
    el.getBoundingClientRect = () => ({ top, bottom, height: bottom - top } as DOMRect)
    return { document: doc, innerHeight: 600 } as unknown as Window
  }

  it('is true while a readable part of the section is on screen', () => {
    expect(sectionShowing(section(-500, 200), 'courses')).toBe(true)
    expect(sectionShowing(section(500, 900), 'courses')).toBe(true)
  })

  it('is false for a section above or below the window, or not printed', () => {
    expect(sectionShowing(section(-500, 20), 'courses')).toBe(false)
    expect(sectionShowing(section(580, 900), 'courses')).toBe(false)
    expect(sectionShowing(section(0, 100), 'languages')).toBe(false)
    expect(sectionShowing(null, 'courses')).toBe(false)
  })

  it('counts a section too short to show much as showing once all of it is on screen', () => {
    expect(sectionShowing(section(100, 130), 'courses')).toBe(true)
    expect(sectionShowing(section(-1, 29), 'courses')).toBe(false)
  })

  it('is false when the window cannot be read', () => {
    const closed = { get document(): Document { throw new Error('closed') } }
    expect(sectionShowing(closed as unknown as Window, 'courses')).toBe(false)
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

  it('counts an element inside editable text, which inherits it, as typing', () => {
    // jsdom does not implement isContentEditable; a browser reports it on every descendant.
    const inner = el('<b>bold</b>')!
    expect(isTextEntry(inner)).toBe(false)
    Object.defineProperty(inner, 'isContentEditable', { value: true })
    expect(isTextEntry(inner)).toBe(true)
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

describe('item anchors in the view HTML', () => {
  it('marks every printed item with its id, in full, summary and tabulated sections', () => {
    const store = emptyStore()
    store.courses.push(makeCourse({ id: 'c1' }), makeCourse({ id: 'c2' }))
    store.work_experiences.push(makeWork({ id: 'w1', employer: { en: 'Acme' } }))
    const ids = (view: ReturnType<typeof makeView>) => {
      const doc = new DOMParser().parseFromString(buildViewHtml(store, view, 'en'), 'text/html')
      return [...doc.querySelectorAll(`[${ITEM_ANCHOR_ATTR}]`)].map((e) => e.getAttribute(ITEM_ANCHOR_ATTR))
    }
    expect(ids(makeView({ sections: [
      { key: 'work_experiences', detail: 'full', sort_order: 0 },
      { key: 'courses', detail: 'summary', sort_order: 1 },
    ] }))).toEqual(['w1', 'c1', 'c2'])
    expect(ids(makeView({ sections: [{ key: 'courses', detail: 'summary', sort_order: 0, style: { tabulate: true } }] })))
      .toEqual(expect.arrayContaining(['c1', 'c2']))
  })
})
