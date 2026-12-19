/**
 * @vitest-environment jsdom
 *
 * Accessibility regression net (roadmap A8.4). Runs axe-core over the major
 * editor surfaces so a missing button name / unlabelled control / bad ARIA
 * can't slip back in. jsdom has no layout, so axe's colour-contrast rule is
 * inert here (contrast is held by the AA-verified design tokens in index.css
 * + the cyan --secondary-ink-text convention); everything else runs.
 *
 * Runs with the components' own CSS live (off by default, see
 * tests/helpers/componentCss.ts): axe skips what is not rendered, and several
 * controls are hidden by a class rule — the `display: none` file input behind
 * an upload button would otherwise be reported as an unlabelled field.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe, toHaveNoViolations } from 'jest-axe'
import { ProjectsEditor } from '../../src/components/editor/ProjectsEditor'
import { SkillsEditor } from '../../src/components/editor/registries/SkillsEditor'
import { RolesEditor } from '../../src/components/editor/registries/RolesEditor'
import { IndustriesEditor } from '../../src/components/editor/registries/IndustriesEditor'
import { ReferencesEditor } from '../../src/components/editor/sections/ReferencesEditor'
import { WorkEditor } from '../../src/components/editor/sections/WorkEditor'
import { PublicationsEditor } from '../../src/components/editor/sections/PublicationsEditor'
import { HeaderEditor } from '../../src/components/editor/HeaderEditor'
import { Overview } from '../../src/components/editor/Overview'
import { EvidencePanels } from '../../src/components/editor/EvidencePanels'
import { DebriefModal } from '../../src/components/editor/DebriefModal'
import { ReadThroughMode } from '../../src/components/editor/views/ReadThroughMode'
import { resetLlmAvailability } from '../../src/lib/ai/llmClient'
import { api, ASSIST_OFF } from '../../src/lib/sync/api'
import { useStore } from '../../src/store/useStore'
import { resetStore } from '../helpers/store-reset'
import { viewPackage,
  emptyStore, makeResume, makeProject, makeSkill, makeRole, makeIndustry, makeReference,
  makeCertification, makeWork, makePublication, makeSkillCategory, makeView,
} from '../fixtures'
import type { ResumeStore } from '../../shared/types'
import { enableComponentCss } from '../helpers/componentCss'

enableComponentCss()
expect.extend(toHaveNoViolations)

function seed(over: Partial<ResumeStore> = {}, extra: Record<string, unknown> = {}) {
  useStore.setState({
    data: { ...emptyStore(), resume: makeResume({ supported_locales: ['en', 'no'] }), ...over },
    hasData: true, primaryLocale: 'en', secondaryLocale: 'no',
    activeSection: 'projects', expandedItemId: null, mutationCount: 0,
    ...extra,
  })
}

beforeEach(() => resetStore())
afterEach(() => vi.restoreAllMocks())

describe('accessibility (axe) — editor surfaces', () => {
  it('ProjectsEditor (with an expanded card) has no violations', async () => {
    const project = makeProject({ id: 'p1', customer: { en: 'Acme' } })
    seed({ projects: [project] }, { activeSection: 'projects', expandedItemId: 'p1' })
    const { container } = render(<ProjectsEditor />)
    expect(await axe(container)).toHaveNoViolations()
  })

  it('SkillsEditor has no violations', async () => {
    seed(
      { skills: [makeSkill({ id: 's1', name: { en: 'TypeScript' } })] },
      { activeSection: 'skills', expandedItemId: 's1' },
    )
    const { container } = render(<SkillsEditor />)
    expect(await axe(container)).toHaveNoViolations()
  })

  it('RolesEditor has no violations', async () => {
    seed(
      { roles: [makeRole({ id: 'r1', name: { en: 'Architect' } })] },
      { activeSection: 'roles', expandedItemId: 'r1' },
    )
    const { container } = render(<RolesEditor />)
    expect(await axe(container)).toHaveNoViolations()
  })

  it('IndustriesEditor (with two entries → merge UI) has no violations', async () => {
    seed(
      {
        industries: [
          makeIndustry({ id: 'i1', name: { en: 'Finance' } }),
          makeIndustry({ id: 'i2', name: { en: 'Energy' } }),
        ],
      },
      { activeSection: 'industries', expandedItemId: 'i1' },
    )
    const { container } = render(<IndustriesEditor />)
    expect(await axe(container)).toHaveNoViolations()
  })

  it('ReferencesEditor has no violations', async () => {
    seed(
      { references: [makeReference({ id: 'ref1', name: 'Kari' })] },
      { activeSection: 'references', expandedItemId: 'ref1' },
    )
    const { container } = render(<ReferencesEditor />)
    expect(await axe(container)).toHaveNoViolations()
  })

  it('WorkEditor (employment-type select) has no violations', async () => {
    seed(
      { work_experiences: [makeWork({ id: 'w1', employer: { en: 'Cartavio' } })] },
      { activeSection: 'work_experiences', expandedItemId: 'w1' },
    )
    const { container } = render(<WorkEditor />)
    expect(await axe(container)).toHaveNoViolations()
  })

  it('PublicationsEditor (type select) has no violations', async () => {
    seed(
      { publications: [makePublication({ id: 'pub1', title: { en: 'Paper' } })] },
      { activeSection: 'publications', expandedItemId: 'pub1' },
    )
    const { container } = render(<PublicationsEditor />)
    expect(await axe(container)).toHaveNoViolations()
  })

  it('SkillsEditor — By-category view (the Skills Showcase surface) has no violations', async () => {
    seed(
      {
        skill_categories: [makeSkillCategory({ id: 'cat1', name: { en: 'Languages' } })],
        skills: [makeSkill({ id: 's1', name: { en: 'TypeScript' }, category_id: 'cat1', is_highlighted: true })],
      },
      { activeSection: 'skills' },
    )
    const { container } = render(<SkillsEditor />)
    await userEvent.click(screen.getByRole('button', { name: /by category/i }))
    expect(await axe(container)).toHaveNoViolations()
  })

  it('HeaderEditor (Personal Details) has no violations', async () => {
    seed({}, { activeSection: 'header' })
    const { container } = render(<HeaderEditor />)
    expect(await axe(container)).toHaveNoViolations()
  })

  it('Overview with a "needs attention" panel has no violations', async () => {
    seed({
      projects: [makeProject({ id: 'p1', customer: { en: 'Acme' }, end: null })],
      work_experiences: [makeWork({ id: 'w1' })],
      certifications: [makeCertification({
        id: 'c1', name: { en: 'Expired cert' },
        expires: { year: 2020, month: 1 },
      })],
    }, { activeSection: 'overview' })
    const { container } = render(<Overview />)
    expect(await axe(container)).toHaveNoViolations()
  })

  it('EvidencePanels (claim-evidence + repetition findings showing) has no violations', async () => {
    const twice = 'Delivered the migration two months early and cut the operating costs by forty percent overall.'
    seed({
      skills: [makeSkill({ id: 's1', name: { en: 'Kubernetes' }, proficiency: 5 })],
      projects: [makeProject({ id: 'p1', customer: { en: 'Acme' }, long_description: { en: `<p>${twice}</p>` } })],
      work_experiences: [makeWork({ id: 'w1', long_description: { en: `<p>${twice}</p>` } })],
    }, { activeSection: 'overview' })
    const { container } = render(<EvidencePanels />)
    expect(await axe(container)).toHaveNoViolations()
  })

  it('DebriefModal (questions + manual path) has no violations', async () => {
    resetLlmAvailability()
    vi.spyOn(api, 'llmStatus').mockResolvedValue(ASSIST_OFF)
    const project = makeProject({ id: 'p1', customer: { en: 'Acme' }, end: { year: 2026, month: 5 } })
    seed({ projects: [project] }, { activeSection: 'projects' })
    const { container } = render(<DebriefModal project={project} onClose={() => {}} />)
    await screen.findByLabelText('Paste the AI reply')
    expect(await axe(container)).toHaveNoViolations()
  })

  it('ReadThroughMode (document + a flagged item in the rail) has no violations', async () => {
    const view = makeView({ id: 'v1', profile: viewPackage({ summary_short: { en: 'Intro.' } }) })
    seed({
      projects: [makeProject({ id: 'p1', customer: { en: 'Acme' }, long_description: { en: '<p>Built it.</p>' } })],
      views: [view],
    }, { activeSection: 'views' })
    const { container } = render(<ReadThroughMode view={view} locale="en" onClose={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: /flag acme as reading wrong/i }))
    expect(await axe(container)).toHaveNoViolations()
  })
})
