// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PreSendButton, PreSendPane } from '../../src/components/editor/views/PreSendPane'
import { SideDock } from '../../src/components/layout/SideDock'
import { useStore } from '../../src/store/useStore'
import { useSidePane } from '../../src/store/useSidePane'
import { useAgentInbox } from '../../src/store/useAgentInbox'
import { resetStore } from '../helpers/store-reset'
import { emptyStore, makeProject, makeView } from '../fixtures'

const view = makeView({ id: 'v1' })
const clean = { en: 'Billing', no: 'Fakturering' }

function seed(description: Record<string, string>) {
  useStore.setState({
    data: {
      ...emptyStore(), views: [view],
      projects: [makeProject({ id: 'p1', customer: { en: 'Acme', no: 'Acme' }, description, long_description: { en: 'Text', no: 'Tekst' } })],
    },
    hasData: true, activeSection: 'views', primaryLocale: 'en',
  })
}

function Editor({ locale = 'no' }: { locale?: string }) {
  return <><SideDock /><PreSendButton /><PreSendPane view={view} locale={locale} /></>
}

const pane = () => screen.findByRole('region', { name: 'Check before sending' })

beforeEach(() => {
  resetStore()
  useAgentInbox.getState().reset()
  useSidePane.setState({ active: null })
})

describe('PreSendPane', () => {
  it('opens from the toolbar and lists what prints in another language', async () => {
    seed({ en: 'Billing' })
    render(<Editor />)
    await userEvent.click(screen.getByRole('button', { name: 'Check before sending' }))
    const list = await within(await pane()).findByRole('list', { name: 'Text in another language' })
    expect(list).toHaveTextContent('Project name prints in English')
    expect(within(await pane()).getByRole('status')).toHaveTextContent('1 thing to fix before you send this in Norsk.')
  })

  it('says so when there is nothing, and re-checks on an edit and on the language', async () => {
    seed(clean)
    const { rerender } = render(<Editor />)
    await userEvent.click(screen.getByRole('button', { name: 'Check before sending' }))
    expect(await within(await pane()).findByRole('status')).toHaveTextContent('Nothing found. This view is ready to send in Norsk.')

    act(() => useStore.getState().updateItem('projects', 'p1', { description: { en: 'Billing' } }))
    expect(await screen.findByText('Project name prints in English')).toBeInTheDocument()

    rerender(<Editor locale="en" />)
    expect(await screen.findByText(/ready to send in English/)).toBeInTheDocument()
  })

  it('reports an unreviewed agent addition the view prints', async () => {
    seed(clean)
    useAgentInbox.setState({ unreviewed: new Set(['p1']) })
    render(<Editor />)
    await userEvent.click(screen.getByRole('button', { name: 'Check before sending' }))
    expect(await screen.findByRole('list', { name: 'Added by an AI agent, not reviewed' })).toHaveTextContent('Acme')
  })

  it('opens the item, and is open again when the person comes back to the view', async () => {
    seed({ en: 'Billing' })
    const { unmount } = render(<Editor />)
    await userEvent.click(screen.getByRole('button', { name: 'Check before sending' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Open Projects · Acme' }))
    expect(useStore.getState()).toMatchObject({ activeSection: 'projects', expandedItemId: 'p1' })

    unmount()
    expect(useSidePane.getState().active).toBeNull()
    const back = render(<Editor />)
    expect(await screen.findByText('Project name prints in English')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Close check before sending' }))
    back.unmount()
    render(<Editor />)
    expect(useSidePane.getState().active).toBeNull()
  })
})
