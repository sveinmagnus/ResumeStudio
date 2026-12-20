/**
 * @vitest-environment jsdom
 */
/**
 * Every section editor's Add button creates an item with exactly the keys
 * `newItem` gives — the same keys an agent's `add_item` and bulk add produce
 * (`tests/itemTemplates.test.ts`). The editors used to carry their own literals,
 * and those had drifted: some lacked `short_description`, one lacked `starred`.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import type { ComponentType } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useStore } from '../../src/store/useStore'
import { resetStore } from '../helpers/store-reset'
import { emptyStore, makeResume } from '../fixtures'
import { newIndustry, newItem, type TemplateSection } from '../../shared/itemTemplates'
import type { SectionKey } from '../../shared/types'
import { ProjectsEditor } from '../../src/components/editor/ProjectsEditor'
import { WorkEditor } from '../../src/components/editor/sections/WorkEditor'
import { PositionsEditor } from '../../src/components/editor/sections/PositionsEditor'
import { EducationEditor } from '../../src/components/editor/sections/EducationEditor'
import { CoursesEditor } from '../../src/components/editor/sections/CoursesEditor'
import { CertificationsEditor } from '../../src/components/editor/sections/CertificationsEditor'
import { PresentationsEditor } from '../../src/components/editor/sections/PresentationsEditor'
import { PublicationsEditor } from '../../src/components/editor/sections/PublicationsEditor'
import { AwardsEditor } from '../../src/components/editor/sections/AwardsEditor'
import { RecommendationsEditor } from '../../src/components/editor/sections/RecommendationsEditor'
import { ProfileEditor } from '../../src/components/editor/sections/ProfileEditor'
import { KeyCompetenciesEditor } from '../../src/components/editor/sections/KeyCompetenciesEditor'
import { SpokenLanguagesEditor } from '../../src/components/editor/sections/SpokenLanguagesEditor'
import { ReferencesEditor } from '../../src/components/editor/sections/ReferencesEditor'
import { IndustriesEditor } from '../../src/components/editor/registries/IndustriesEditor'

const CASES: Array<[TemplateSection, ComponentType, RegExp]> = [
  ['projects', ProjectsEditor, /Add project/i],
  ['work_experiences', WorkEditor, /Add employment/i],
  ['positions', PositionsEditor, /Add role/i],
  ['educations', EducationEditor, /Add education/i],
  ['courses', CoursesEditor, /Add course/i],
  ['certifications', CertificationsEditor, /Add certification/i],
  ['presentations', PresentationsEditor, /Add presentation/i],
  ['publications', PublicationsEditor, /Add publication/i],
  ['honor_awards', AwardsEditor, /Add award/i],
  ['recommendations', RecommendationsEditor, /Add recommendation/i],
  ['key_qualifications', ProfileEditor, /Add profile/i],
  ['key_competencies', KeyCompetenciesEditor, /Add competency/i],
  ['spoken_languages', SpokenLanguagesEditor, /Add language/i],
  ['references', ReferencesEditor, /Add reference/i],
]

const keys = (o: object) => Object.keys(o).sort()

function seed(section: SectionKey) {
  useStore.setState({
    data: { ...emptyStore(), resume: makeResume({ id: 'r1', supported_locales: ['en'] }) },
    hasData: true, primaryLocale: 'en', secondaryLocale: null, activeSection: section, expandedItemId: null,
  })
}

async function addOne(section: SectionKey, Editor: ComponentType, label: RegExp) {
  seed(section)
  render(<Editor />)
  const [button] = screen.getAllByRole('button', { name: label })
  await userEvent.click(button)
  const list = useStore.getState().data[section]
  expect(list).toHaveLength(1)
  return list[0] as object
}

describe('a new item from a section editor', () => {
  beforeEach(() => resetStore())

  it.each(CASES)('%s has the shared shape', async (section, Editor, label) => {
    const item = await addOne(section, Editor, label)
    expect(keys(item)).toEqual(keys(newItem(section, 'i', 'r1')))
    expect((item as { resume_id: string }).resume_id).toBe('r1')
  })

  it('industries has the registry shape', async () => {
    const item = await addOne('industries', IndustriesEditor, /Add industry/i)
    expect(keys(item)).toEqual(keys(newIndustry('i', 'r1', {}, 0)))
  })
})
