// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { UnlinkedSkillsPanel } from '../../src/components/ui/UnlinkedSkillsPanel'
import { SkillsEditor } from '../../src/components/editor/registries/SkillsEditor'
import { useStore } from '../../src/store/useStore'
import { resetStore } from '../helpers/store-reset'
import { emptyStore, makeCourse, makeProject, makeSkill } from '../fixtures'

function seed() {
  useStore.setState({
    data: {
      ...emptyStore(),
      skills: [makeSkill({ id: 'ts', name: { en: 'TypeScript' } }), makeSkill({ id: 'test', name: { en: 'Testing' } })],
      projects: [makeProject({ id: 'p1', customer: { en: 'Acme' }, long_description: { en: 'TypeScript, with testing.' } })],
      courses: [makeCourse({ id: 'c1', name: { en: 'TypeScript basics' } })],
    },
    hasData: true, primaryLocale: 'en', activeSection: 'skills',
  })
}
const linked = () => useStore.getState().data.projects[0].skills.map((s) => s.skill_id)

beforeEach(() => { resetStore(); seed() })

describe('UnlinkedSkillsPanel', () => {
  it('ticks only the distinctive name, and links the ticked ones in one change', async () => {
    render(<UnlinkedSkillsPanel />)
    expect(screen.getByRole('checkbox', { name: 'Link TypeScript to Acme' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Link Testing to Acme' })).not.toBeChecked()

    const before = useStore.getState().mutationCount
    await userEvent.click(screen.getByRole('button', { name: 'Link 2 selected' }))
    expect(linked()).toEqual(['ts'])
    expect(useStore.getState().data.courses[0].skill_ids).toEqual(['ts'])
    expect(useStore.getState().mutationCount).toBe(before + 1)
    expect(screen.getByRole('status')).toHaveTextContent('Linked 2 skills. Undo with Ctrl+Z.')
    expect(await screen.findByRole('checkbox', { name: 'Link Testing to Acme' })).not.toBeChecked()
    expect(screen.queryByRole('checkbox', { name: 'Link TypeScript to Acme' })).not.toBeInTheDocument()
  })

  it('changes nothing before Link, and links what the person ticked instead', async () => {
    render(<UnlinkedSkillsPanel />)
    await userEvent.click(screen.getByRole('checkbox', { name: 'Link TypeScript to Acme' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Link TypeScript to TypeScript basics' }))
    expect(screen.getByRole('button', { name: 'Link 0 selected' })).toBeDisabled()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Link Testing to Acme' }))
    expect(linked()).toEqual([])
    await userEvent.click(screen.getByRole('button', { name: 'Link 1 selected' }))
    expect(linked()).toEqual(['test'])
  })

  it('opens the item', async () => {
    render(<UnlinkedSkillsPanel />)
    await userEvent.click(screen.getByRole('button', { name: 'Open Acme' }))
    expect(useStore.getState()).toMatchObject({ activeSection: 'projects', expandedItemId: 'p1' })
  })

  it('is on the Skill Registry page', async () => {
    render(<SkillsEditor />)
    expect(await screen.findByRole('button', { name: /Skills named in the text but not linked/ })).toBeInTheDocument()
  })
})
