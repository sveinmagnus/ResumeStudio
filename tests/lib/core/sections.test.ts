import { describe, it, expect } from 'vitest'
import {
  SECTIONS, GROUP_ORDER, canonicalSectionKey, localizedSectionHeading, SECTION_HEADINGS, sectionLabel,
  GROUP_LABELS, editorPageTitle, viewSectionLabel,
} from '../../../src/lib/core/sections'
import { isExportableSection } from '../../../src/lib/views/viewSectionPlan'

describe('sections', () => {
  it('GROUP_ORDER covers every group exactly once (overview first, then export)', () => {
    const used = [...new Set(SECTIONS.map((s) => s.group))]
    expect([...GROUP_ORDER].sort()).toEqual([...used].sort())
    expect(GROUP_ORDER.slice(0, 2)).toEqual(['profile', 'export'])
  })

  it('profile + competencies are their own sections; the legacy combined key aliases Profile', () => {
    // Split into two sidebar sections — no more combined page.
    expect(SECTIONS.find((s) => s.key === 'profile_competencies')).toBeUndefined()
    // The old combined key still resolves (deep links / snapshots) → Profile.
    expect(canonicalSectionKey('profile_competencies')).toBe('key_qualifications')
    // The content keys are now canonical on their own.
    expect(canonicalSectionKey('key_qualifications')).toBe('key_qualifications')
    expect(canonicalSectionKey('key_competencies')).toBe('key_competencies')
    expect(canonicalSectionKey('projects')).toBe('projects')
  })

  /**
   * The three view-only sections derive their items from another section's
   * array rather than owning one. Both flags matter and neither is visible
   * from a section's own page: `hidden` keeps it out of the sidebar (there is
   * nothing to edit there), and `virtual` is what tells the view editor and
   * the render adapters not to look for a store array of that name.
   */
  it('marks exactly the derived sections hidden and virtual', () => {
    const derived = SECTIONS.filter((s) => s.virtual).map((s) => s.key).sort()
    expect(derived).toEqual(['promoted_projects', 'skill_matrix', 'technology_categories'])

    for (const key of derived) {
      const def = SECTIONS.find((s) => s.key === key)!
      expect(def.hidden, key).toBe(true)
      // Each reads from a section that DOES own an array.
      expect(SECTIONS.some((s) => s.key === def.storeKey && !s.virtual), key).toBe(true)
    }
  })

  it('gives every content section its own store array, and a unique key', () => {
    // overview and header are pages, not collections — they have no array.
    const pages = new Set(['overview', 'header'])
    const keys = SECTIONS.map((s) => s.key)
    expect(new Set(keys).size).toBe(keys.length)

    for (const s of SECTIONS) {
      expect(s.label, s.key).toBeTruthy()
      expect(s.icon, s.key).toBeTruthy()
      if (pages.has(s.key)) continue
      expect(s.storeKey, s.key).toBeTruthy()
      // A section that owns its array names it after itself; only the derived
      // ones point at somebody else's.
      if (!s.virtual) expect(s.storeKey, s.key).toBe(s.key)
    }
  })

  it('profile + competencies are visible, editable, exportable sections', () => {
    for (const key of ['key_qualifications', 'key_competencies']) {
      const def = SECTIONS.find((s) => s.key === key)!
      expect(def, key).toBeDefined()
      expect(def.hidden, key).toBeUndefined()   // shown in the sidebar now
      expect(def.storeKey, key).toBeDefined()   // owns its own array
      expect(isExportableSection(def), key).toBe(true)
    }
    // Profile's sidebar label differs from its export heading — deliberate.
    expect(SECTIONS.find((s) => s.key === 'key_qualifications')!.label).toBe('Profiles')
    expect(SECTION_HEADINGS.key_qualifications.en).toBe('Professional summary')
  })

  describe('localizedSectionHeading', () => {
    it('returns the locale-specific default heading', () => {
      expect(localizedSectionHeading('work_experiences', 'no')).toBe('Arbeidserfaring')
      expect(localizedSectionHeading('projects', 'se')).toBe('Projekt')
      expect(localizedSectionHeading('key_qualifications', 'dk')).toBe('Resumé')
    })
    it('falls back to English, then the section label', () => {
      // 'ja' is deliberately not an offerable locale (see LOCALE_LABELS) and so
      // has no headings — any code outside the offered set behaves this way.
      expect(localizedSectionHeading('work_experiences', 'ja')).toBe('Employment') // unknown locale → en
      expect(localizedSectionHeading('nonexistent', 'no')).toBe('nonexistent')     // no map → label/key
    })
    it('translates the sections it offers rather than falling back', () => {
      // Guards the fallback test above from silently becoming vacuous: these
      // are offered locales, so they must NOT resolve to the English label.
      expect(localizedSectionHeading('work_experiences', 'de')).toBe('Berufserfahrung')
      expect(localizedSectionHeading('educations', 'fi')).toBe('Koulutus')
      expect(localizedSectionHeading('projects', 'uk')).toBe('Проєкти')
    })
    it("en matches the section label so English output doesn't change", () => {
      // Two deliberate exceptions, both because a client document names the
      // content rather than the editor page: the profile section's heading is
      // "Professional summary", and the industry registry's is "Industries".
      const HEADING_DIFFERS_FROM_LABEL = new Set(['key_qualifications', 'industries'])
      for (const [key, ls] of Object.entries(SECTION_HEADINGS)) {
        if (HEADING_DIFFERS_FROM_LABEL.has(key)) continue
        const def = SECTIONS.find((s) => s.key === key)
        if (def) expect(ls.en, key).toBe(def.label)
      }
    })
    it('every exportable content section has a heading translation', () => {
      for (const s of SECTIONS.filter(isExportableSection)) {
        expect(SECTION_HEADINGS[s.key], s.key).toBeDefined()
        expect(SECTION_HEADINGS[s.key].no, s.key).toBeTruthy()
      }
    })
  })
})

describe('sectionLabel and canonicalSectionKey', () => {
  it('labels a real section from the one catalog every surface reads', () => {
    for (const def of SECTIONS) expect(sectionLabel(def.key), def.key).toBe(def.label)
  })

  it('falls back to the key itself for something that is not a section', () => {
    expect(sectionLabel('made_up')).toBe('made_up')
    expect(sectionLabel('')).toBe('')
  })

  it('lands the two legacy keys on the pages that own them now', () => {
    // Deep links and snapshots still carry both.
    expect(canonicalSectionKey('profile_competencies')).toBe('key_qualifications')
    expect(canonicalSectionKey('technology_categories')).toBe('skills')
  })

  it('leaves every real section key alone', () => {
    // 'technology_categories' is a SECTIONS entry but a projection of the Skill
    // Registry page, so it is the one key that is deliberately rewritten.
    for (const def of SECTIONS) {
      if (def.key === 'technology_categories') continue
      expect(canonicalSectionKey(def.key), def.key).toBe(def.key)
    }
    expect(canonicalSectionKey('anything else')).toBe('anything else')
  })
})

describe('localizedSectionHeading falls back rather than printing nothing', () => {
  it('uses the locale heading when there is one', () => {
    expect(localizedSectionHeading('projects', 'no')).toBe(SECTION_HEADINGS.projects.no)
  })

  it('falls back to English for a locale the table does not name', () => {
    expect(localizedSectionHeading('projects', 'xx')).toBe(SECTION_HEADINGS.projects.en)
  })

  it('treats a BLANK localized heading as missing', () => {
    // An empty string in the table would otherwise print an empty export
    // heading, which reads as a rendering bug.
    const table = SECTION_HEADINGS.projects as Record<string, string>
    const original = table.no
    table.no = '   '
    try {
      expect(localizedSectionHeading('projects', 'no')).toBe(table.en)
    } finally {
      table.no = original
    }
  })

  it('falls back to the section label for a section with no heading table', () => {
    expect(localizedSectionHeading('views', 'no')).toBe(sectionLabel('views'))
    expect(localizedSectionHeading('made_up', 'no')).toBe('made_up')
  })
})

describe('GROUP_LABELS names every sidebar group', () => {
  it('gives each group in GROUP_ORDER a heading', () => {
    // The sidebar renders these directly; a missing one is a blank heading
    // above a list of sections.
    for (const group of GROUP_ORDER) expect(GROUP_LABELS[group], group).toBeTruthy()
  })

  it('names no group twice', () => {
    const labels = GROUP_ORDER.map((g) => GROUP_LABELS[g])
    expect(new Set(labels).size).toBe(labels.length)
  })
})

describe('editorPageTitle', () => {
  it('names the section, then the person, then the app', () => {
    expect(editorPageTitle('projects', 'Kari Nordmann')).toBe('Projects · Kari Nordmann — Resume Studio')
  })
  it('names the view instead of the section on a view page', () => {
    expect(editorPageTitle('views', 'Kari Nordmann', 'Bank pitch')).toBe('Bank pitch · Kari Nordmann — Resume Studio')
  })
  it('resolves legacy section keys and falls back for an unnamed resume', () => {
    expect(editorPageTitle('profile_competencies', '  ')).toBe('Profiles · New resume — Resume Studio')
  })
})

describe('viewSectionLabel', () => {
  it('calls the industries section what the document calls it', () => {
    expect(viewSectionLabel('industries')).toBe('Industries')
    expect(localizedSectionHeading('industries', 'en')).toBe('Industries')
  })
})
