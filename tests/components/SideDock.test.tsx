// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, act, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createPortal } from 'react-dom'
import { useLayoutEffect, useState } from 'react'
import { SideDock, SidePane } from '../../src/components/layout/SideDock'
import { SIDE_DOCK_SLOT_ID } from '../../src/components/layout/headerSlot'
import { useSidePane } from '../../src/store/useSidePane'
import { getPaneWidth } from '../../src/lib/core/appPrefs'
import { DOCK_MIN } from '../../src/lib/editor/paneLayout'

function PagePane() {
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => { setSlot(document.getElementById(SIDE_DOCK_SLOT_ID)) }, [])
  return slot && createPortal(
    <SidePane id="keywords" titleId="kw" title="Keyword check" closeLabel="Close keyword check">
      <textarea aria-label="Posting" />
    </SidePane>,
    slot,
  )
}

function Shell() {
  return (
    <>
      <SideDock>
        <SidePane id="advisors" titleId="adv" title="AI advisors" closeLabel="Close advisors">
          <p>advice</p>
        </SidePane>
      </SideDock>
      <PagePane />
    </>
  )
}

beforeEach(() => {
  localStorage.clear()
  useSidePane.setState({ active: null, width: 440 })
})

describe('SideDock', () => {
  it('is hidden until a pane is opened, and shows one pane at a time', () => {
    const { container } = render(<Shell />)
    expect(container.querySelector('.sd')).toHaveAttribute('hidden')

    act(() => useSidePane.getState().show('keywords'))
    expect(screen.getByRole('region', { name: 'Keyword check' })).toBeVisible()
    expect(screen.queryByRole('region', { name: 'AI advisors' })).not.toBeInTheDocument()

    act(() => useSidePane.getState().show('advisors'))
    expect(screen.getByRole('region', { name: 'AI advisors' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Keyword check' })).not.toBeInTheDocument()
  })

  it('keeps a switched-away pane mounted, so what was typed survives', async () => {
    render(<Shell />)
    act(() => useSidePane.getState().show('keywords'))
    await userEvent.type(screen.getByLabelText('Posting'), 'Kotlin')
    act(() => useSidePane.getState().show('advisors'))
    act(() => useSidePane.getState().show('keywords'))
    expect(screen.getByLabelText('Posting')).toHaveValue('Kotlin')
  })

  it('closes on Esc from inside the pane and on its close button', async () => {
    render(<Shell />)
    act(() => useSidePane.getState().show('keywords'))
    fireEvent.keyDown(screen.getByLabelText('Posting'), { key: 'Escape' })
    expect(useSidePane.getState().active).toBeNull()

    act(() => useSidePane.getState().show('advisors'))
    await userEvent.click(screen.getByRole('button', { name: 'Close advisors' }))
    expect(useSidePane.getState().active).toBeNull()
  })

  it('hands focus back to what opened the pane when it closes', async () => {
    render(<><button type="button">Open advisors</button><Shell /></>)
    const opener = screen.getByRole('button', { name: 'Open advisors' })
    opener.focus()
    act(() => useSidePane.getState().show('advisors'))
    expect(document.activeElement).toBe(screen.getByRole('region', { name: 'AI advisors' }))
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(document.activeElement).toBe(opener)

    // Switching panes must not make the first pane the place focus returns to.
    act(() => useSidePane.getState().show('advisors'))
    act(() => useSidePane.getState().show('keywords'))
    await userEvent.click(screen.getByRole('button', { name: 'Close keyword check' }))
    expect(document.activeElement).toBe(opener)
  })

  it('leaves focus alone when the pane closes while the user is somewhere else', () => {
    render(<><button type="button">Open advisors</button><input aria-label="Elsewhere" /><Shell /></>)
    screen.getByRole('button', { name: 'Open advisors' }).focus()
    act(() => useSidePane.getState().show('advisors'))
    const elsewhere = screen.getByLabelText('Elsewhere')
    elsewhere.focus()
    act(() => useSidePane.getState().close('advisors'))
    expect(document.activeElement).toBe(elsewhere)
  })

  it('a close for a pane that is not showing leaves the dock alone', () => {
    useSidePane.getState().show('advisors')
    useSidePane.getState().close('keywords')
    expect(useSidePane.getState().active).toBe('advisors')
  })

  it('resizes from the keyboard and remembers the width', () => {
    render(<Shell />)
    act(() => useSidePane.getState().show('advisors'))
    const handle = screen.getByRole('separator', { name: 'Side panel width' })
    fireEvent.keyDown(handle, { key: 'ArrowLeft' })
    expect(useSidePane.getState().width).toBe(456)
    expect(getPaneWidth('dock')).toBe(456)
    fireEvent.keyDown(handle, { key: 'Home' })
    expect(useSidePane.getState().width).toBe(DOCK_MIN)
  })
})
