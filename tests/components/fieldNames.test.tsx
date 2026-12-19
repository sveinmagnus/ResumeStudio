/**
 * @vitest-environment jsdom
 *
 * ONE NAME PER FIELD. A field the consultant types into in a section editor is
 * the same field the view's item parts list lets them show, hide and move, and
 * the same field the AI review talks about. When those three call it different
 * things — Customer / Client, Provider / Programme, Abstract / Description —
 * the person cannot tell they are looking at one thing. This table is the
 * single statement of each name; every surface is checked against it.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentType } from 'react'
import { useStore } from '../../src/store/useStore'
import { resetStore } from '../helpers/store-reset'
import { emptyStore, makeResume } from '../fixtures'
import { SECTION_PARTS } from '../../src/lib/views/itemParts'
import { CV_FIELDS } from '../../shared/cvFields'
import { PROFILE_FIELD_LABELS } from '../../src/lib/views/viewProfile'
import { ProjectsEditor } from '../../src/components/editor/ProjectsEditor'
import { WorkEditor } from '../../src/components/editor/sections/WorkEditor'
import { EducationEditor } from '../../src/components/editor/sections/EducationEditor'
import { CoursesEditor } from '../../src/components/editor/sections/CoursesEditor'
import { CertificationsEditor } from '../../src/components/editor/sections/CertificationsEditor'
import { PositionsEditor } from '../../src/components/editor/sections/PositionsEditor'
import { PresentationsEditor } from '../../src/components/editor/sections/PresentationsEditor'
import { PublicationsEditor } from '../../src/components/editor/sections/PublicationsEditor'
import { AwardsEditor } from '../../src/components/editor/sections/AwardsEditor'
import { RecommendationsEditor } from '../../src/components/editor/sections/RecommendationsEditor'
import { ReferencesEditor } from '../../src/components/editor/sections/ReferencesEditor'
import { SpokenLanguagesEditor } from '../../src/components/editor/sections/SpokenLanguagesEditor'

/** A field's one name, and where else it appears: its item part, its AI-review field. */
interface Name { name: string; part?: string; cv?: string }

const NAMES: Record<string, Name[]> = {
  projects: [
    { name: 'Customer', part: 'customer', cv: 'customer' },
    { name: 'Project name', part: 'name', cv: 'description' },
    { name: 'Description', part: 'description', cv: 'long_description' },
    { name: 'Short description', part: 'short', cv: 'short_description' },
    { name: 'Team size', part: 'team' },
  ],
  work_experiences: [
    { name: 'Employer', part: 'employer', cv: 'employer' },
    { name: 'Position title', part: 'title', cv: 'role_title' },
    { name: 'Company website', part: 'link' },
    { name: 'Description', part: 'description', cv: 'long_description' },
  ],
  educations: [
    { name: 'School', part: 'school', cv: 'school' },
    { name: 'Degree', part: 'degree', cv: 'degree' },
    { name: 'Grade', part: 'grade' },
    { name: 'Study abroad', part: 'exchange' },
    { name: 'Description', part: 'description', cv: 'description' },
  ],
  courses: [
    { name: 'Course name', part: 'name', cv: 'name' },
    { name: 'Provider', part: 'program', cv: 'program' },
    { name: 'Description', part: 'description', cv: 'description' },
  ],
  certifications: [
    { name: 'Certification', part: 'name', cv: 'name' },
    { name: 'Issuer', part: 'organiser', cv: 'organiser' },
    { name: 'Issued', part: 'date' },
    { name: 'Expires', part: 'expiry' },
    { name: 'Credential link', part: 'link' },
    { name: 'Description', part: 'description', cv: 'description' },
  ],
  positions: [
    { name: 'Role', part: 'name', cv: 'name' },
    { name: 'Organisation', part: 'organisation', cv: 'organisation' },
    { name: 'Description', part: 'description', cv: 'description' },
  ],
  presentations: [
    { name: 'Title', part: 'title', cv: 'title' },
    { name: 'Event', part: 'event', cv: 'event' },
    { name: 'Abstract', part: 'description', cv: 'description' },
    { name: 'Talk or slides link', part: 'link' },
  ],
  publications: [
    { name: 'Title', part: 'title', cv: 'title' },
    { name: 'Publisher', part: 'publisher', cv: 'publisher' },
    { name: 'Co-authors', part: 'coauthors' },
    { name: 'Abstract', part: 'description', cv: 'abstract' },
    { name: 'Publication link', part: 'link' },
  ],
  honor_awards: [
    { name: 'Award', part: 'name', cv: 'name' },
    { name: 'Issuer', part: 'issuer', cv: 'issuer' },
    { name: 'Awarded for', part: 'for_work', cv: 'for_work' },
    { name: 'Date', part: 'date' },
    { name: 'Description', part: 'description', cv: 'description' },
  ],
  recommendations: [
    { name: 'Recommender', part: 'recommender' },
    { name: 'Their title', cv: 'recommender_title' },
    { name: 'Relationship', part: 'relationship', cv: 'relationship' },
    { name: 'Testimonial', part: 'description', cv: 'text' },
    { name: 'Key extract', part: 'short', cv: 'short_description' },
    { name: 'Date received', part: 'date' },
    { name: 'Link', part: 'link' },
  ],
  references: [
    { name: 'Name', part: 'name' },
    { name: 'Their title', part: 'person_title' },
    { name: 'Their company', part: 'company' },
    { name: 'Relationship', part: 'relationship' },
    { name: 'Email', part: 'email' },
    { name: 'Phone', part: 'phone' },
    { name: 'LinkedIn', part: 'link' },
  ],
  spoken_languages: [
    { name: 'Language', part: 'name' },
    { name: 'Level', part: 'level' },
  ],
  key_competencies: [
    { name: 'Competency', part: 'title', cv: 'title' },
    { name: 'Description', part: 'description', cv: 'description' },
    { name: 'Short description', part: 'short', cv: 'short_description' },
  ],
}

const EDITORS: Array<[string, ComponentType, RegExp]> = [
  ['projects', ProjectsEditor, /add project/i],
  ['work_experiences', WorkEditor, /add employment/i],
  ['educations', EducationEditor, /add education/i],
  ['courses', CoursesEditor, /add course/i],
  ['certifications', CertificationsEditor, /add certification/i],
  ['positions', PositionsEditor, /add role/i],
  ['presentations', PresentationsEditor, /add presentation/i],
  ['publications', PublicationsEditor, /add publication/i],
  ['honor_awards', AwardsEditor, /add award/i],
  ['recommendations', RecommendationsEditor, /add recommendation/i],
  ['references', ReferencesEditor, /add reference/i],
  ['spoken_languages', SpokenLanguagesEditor, /add language/i],
]

const partLabel = (section: string, key: string) =>
  SECTION_PARTS[section].parts.find((p) => p.key === key)?.label
const cvLabel = (section: string, key: string) =>
  CV_FIELDS[section]?.find((f) => f.key === key)?.label

describe('one name per field — the item parts and the AI review', () => {
  for (const [section, names] of Object.entries(NAMES)) {
    for (const n of names) {
      if (n.part) {
        it(`${section}: the "${n.part}" part is called ${n.name}`, () => {
          expect(partLabel(section, n.part!)).toBe(n.name)
        })
      }
      if (n.cv) {
        it(`${section}: the AI review calls ${n.cv} ${n.name}`, () => {
          expect(cvLabel(section, n.cv!)).toBe(n.name)
        })
      }
    }
  }

  it('the profile package parts have the same names in the profile editor, the view and the AI review', () => {
    expect(PROFILE_FIELD_LABELS).toMatchObject({
      tag_line: 'Title', summary_short: 'Introduction', summary: 'Profile description', competency_ids: 'Competencies',
    })
    expect(CV_FIELDS.key_qualifications.map((f) => [f.key, f.label])).toEqual([
      ['tag_line', 'Title'], ['summary_short', 'Introduction'], ['summary', 'Profile description'],
    ])
    expect(partLabel('key_qualifications', 'tagline')).toBe('Title')
    expect(partLabel('key_qualifications', 'text')).toBe('Profile description')
  })
})

/** A label in the open card: its own text, before any "(summary mode)"-style qualifier. */
const labelled = (name: string) => {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return screen.queryAllByText(new RegExp(`^${esc}( \\(.*\\))?$`))
}

describe('one name per field — the section editors', () => {
  beforeEach(() => {
    resetStore()
    useStore.setState({
      data: { ...emptyStore(), resume: makeResume({ supported_locales: ['en'] }) },
      hasData: true, primaryLocale: 'en', secondaryLocale: null, expandedItemId: null,
    })
  })

  it.each(EDITORS)('%s labels each field with its one name', async (section, Editor, add) => {
    useStore.setState({ activeSection: section })
    render(<Editor />)
    await userEvent.click(screen.getAllByRole('button', { name: add })[0])
    // Fields the editor does not draw as a labelled input of its own.
    const notAnInput = new Set(['Study abroad', 'Key extract', 'Team size', 'Short description'])
    for (const n of NAMES[section]) {
      if (notAnInput.has(n.name)) continue
      expect(labelled(n.name).length, `${section}: "${n.name}"`).toBeGreaterThan(0)
    }
  })

  it('no editor still says From/To where every other section says Start/End', async () => {
    for (const [section, Editor, add] of EDITORS) {
      resetStore()
      useStore.setState({
        data: { ...emptyStore(), resume: makeResume({ supported_locales: ['en'] }) },
        hasData: true, primaryLocale: 'en', secondaryLocale: null, expandedItemId: null, activeSection: section,
      })
      const { unmount } = render(<Editor />)
      await userEvent.click(screen.getAllByRole('button', { name: add })[0])
      expect(screen.queryAllByText(/^(From|To)$/), section).toHaveLength(0)
      unmount()
    }
  })
})

describe('the editor lists an item\u2019s dates before its prose, as every export prints them', () => {
  beforeEach(() => {
    resetStore()
    useStore.setState({
      data: { ...emptyStore(), resume: makeResume({ supported_locales: ['en'] }) },
      hasData: true, primaryLocale: 'en', secondaryLocale: null, expandedItemId: null,
    })
  })

  const before = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

  it.each([
    ['courses', CoursesEditor, /add course/i, 'Start', 'Description'],
    ['certifications', CertificationsEditor, /add certification/i, 'Issued', 'Description'],
    ['presentations', PresentationsEditor, /add presentation/i, 'Start', 'Abstract'],
    ['educations', EducationEditor, /add education/i, 'Start', 'Description'],
    ['honor_awards', AwardsEditor, /add award/i, 'Date', 'Description'],
    ['publications', PublicationsEditor, /add publication/i, 'Date', 'Abstract'],
    ['work_experiences', WorkEditor, /add employment/i, 'Start', 'Description'],
    ['positions', PositionsEditor, /add role/i, 'Start', 'Description'],
  ] as const)('%s: %s comes before %s', async (section, Editor, add, date, prose) => {
    useStore.setState({ activeSection: section })
    render(<Editor />)
    await userEvent.click(screen.getAllByRole('button', { name: add })[0])
    expect(before(labelled(date)[0], labelled(prose)[0])).toBe(true)
  })

  it('a recommendation starts with who gave it, then what they said, then when', async () => {
    useStore.setState({ activeSection: 'recommendations' })
    render(<RecommendationsEditor />)
    await userEvent.click(screen.getAllByRole('button', { name: /add recommendation/i })[0])
    const [who, said, when] = ['Recommender', 'Testimonial', 'Date received'].map((n) => labelled(n)[0])
    expect(before(who, said)).toBe(true)
    expect(before(said, when)).toBe(true)
  })
})
