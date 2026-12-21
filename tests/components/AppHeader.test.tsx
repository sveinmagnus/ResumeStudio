/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AppHeader } from '../../src/components/AppHeader'
import { useStore } from '../../src/store/useStore'
import { resetStore } from '../helpers/store-reset'
import { emptyStore, makeResumeMeta } from '../fixtures'
import { SECTIONS } from '../../src/lib/core/sections'
import { api } from '../../src/lib/sync/api'
import { useSidePane } from '../../src/store/useSidePane'
// The header opens these through lazy wrappers (src/components/lazyModals.tsx).
// Loaded here, with the file, so opening one resolves from the module cache
// instead of transforming its whole tree inside a test's query timeout.
import '../../src/components/SettingsModal'
import '../../src/components/ui/AgentInbox'

const projectsSection = SECTIONS.find((s) => s.key === 'projects')

function seed() {
  useStore.setState({
    data: emptyStore(), hasData: true, primaryLocale: 'en', secondaryLocale: 'no',
    activeSection: 'projects', expandedItemId: null, mutationCount: 0,
  })
}

function renderHeader() {
  return render(
    <AppHeader
      resumeId="r1"
      section={projectsSection}
      saveState="idle"
      cacheSavedAt={null}
      onRetry={() => {}}
      onUnauthorized={() => {}}
    />,
  )
}

describe('<AppHeader>', () => {
  beforeEach(() => {
    resetStore()
    // The ResumeSwitcher preloads the list on mount — provide a default.
    vi.spyOn(api, 'listResumes').mockResolvedValue([
      makeResumeMeta({ name: 'My CV', secondary_locale: 'no', saved_at: '', created_at: '' }),
    ])
  })
  afterEach(() => vi.restoreAllMocks())

  it('renders the active section title', () => {
    seed()
    renderHeader()
    expect(screen.getByText('Projects')).toBeInTheDocument()
  })

  it('preloads the resume name into the switcher trigger without opening the menu', async () => {
    seed()
    renderHeader()
    // Name appears once the mount-time listResumes resolves — no click needed.
    expect(await screen.findByText('My CV')).toBeInTheDocument()
  })

  it('disables undo/redo when there is no history', () => {
    seed()
    renderHeader()
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Redo' })).toBeDisabled()
  })

  it('binds Ctrl+Z to undo and Ctrl+Y to redo the last edit', () => {
    vi.useFakeTimers()
    try {
      seed()
      renderHeader()
      const before = useStore.getState().data.resume!.full_name

      // Make an observable edit, then let the 500ms history debounce commit.
      act(() => { useStore.getState().updateResume({ full_name: 'Edited Name' }) })
      act(() => { vi.advanceTimersByTime(600) })
      expect(useStore.getState().data.resume!.full_name).toBe('Edited Name')

      // Ctrl+Z reverts it…
      act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true })) })
      expect(useStore.getState().data.resume!.full_name).toBe(before)

      // …Ctrl+Y reapplies it.
      act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true })) })
      expect(useStore.getState().data.resume!.full_name).toBe('Edited Name')
    } finally {
      vi.useRealTimers()
    }
  })

  it('redoes with Ctrl+Alt+Z and Ctrl+Shift+Z, not just Ctrl+Y', () => {
    vi.useFakeTimers()
    try {
      seed()
      renderHeader()
      const before = useStore.getState().data.resume!.full_name

      act(() => { useStore.getState().updateResume({ full_name: 'Edited Name' }) })
      act(() => { vi.advanceTimersByTime(600) })

      // Undo, then redo via Ctrl+Alt+Z (the newly-added binding).
      act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true })) })
      expect(useStore.getState().data.resume!.full_name).toBe(before)
      act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, altKey: true })) })
      expect(useStore.getState().data.resume!.full_name).toBe('Edited Name')

      // Ctrl+Shift+Z still redoes too.
      act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true })) })
      expect(useStore.getState().data.resume!.full_name).toBe(before)
      act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey: true })) })
      expect(useStore.getState().data.resume!.full_name).toBe('Edited Name')
    } finally {
      vi.useRealTimers()
    }
  })

  it('redoes with Ctrl+Alt+Z even when the layout reshapes the key (code fallback)', () => {
    // On some international layouts AltGr (= Ctrl+Alt) changes event.key; the
    // physical `code` must still trigger redo.
    vi.useFakeTimers()
    try {
      seed()
      renderHeader()
      const before = useStore.getState().data.resume!.full_name
      act(() => { useStore.getState().updateResume({ full_name: 'Edited Name' }) })
      act(() => { vi.advanceTimersByTime(600) })
      act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true })) })
      expect(useStore.getState().data.resume!.full_name).toBe(before)
      // key is a stray dead-key char, but code identifies the physical Z.
      act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Dead', code: 'KeyZ', ctrlKey: true, altKey: true })) })
      expect(useStore.getState().data.resume!.full_name).toBe('Edited Name')
    } finally {
      vi.useRealTimers()
    }
  })

  it('opens the settings modal from the header cogwheel', async () => {
    seed()
    vi.spyOn(api, 'getSettings').mockRejectedValue(new Error('offline'))
    renderHeader()
    await userEvent.click(screen.getByRole('button', { name: 'Settings' }))
    expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeInTheDocument()
  })

  it('opens the version-history modal', async () => {
    seed()
    vi.spyOn(api, 'listSnapshots').mockResolvedValue([])
    renderHeader()
    await userEvent.click(screen.getByRole('button', { name: /history/i }))
    expect(await screen.findByText('Version history')).toBeInTheDocument()
  })
})

describe('<AppHeader> AI advisors button', () => {
  beforeEach(() => {
    resetStore()
    seed()
    useSidePane.setState({ active: null })
  })

  it('sits left of Settings and toggles the advisors pane', async () => {
    renderHeader()
    const advisors = screen.getByRole('button', { name: 'AI advisors' })
    const settings = screen.getByRole('button', { name: 'Settings' })
    expect(advisors.compareDocumentPosition(settings) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await userEvent.click(advisors)
    expect(useSidePane.getState().active).toBe('advisors')
    expect(advisors).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(advisors)
    expect(useSidePane.getState().active).toBeNull()
  })
})
