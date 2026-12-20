/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { Profiler } from 'react'
import { render, screen, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { EditorCard } from '../../src/components/ui/EditorCard'
import { SortableList } from '../../src/components/ui/SortableList'
import { useStore } from '../../src/store/useStore'
import { resetStore } from '../helpers/store-reset'
import { emptyStore, makeCourse } from '../fixtures'
import { resolveConfirm } from '../helpers/confirm'

function seedWithCourse(id = 'c1') {
  useStore.setState({
    data: { ...emptyStore(), courses: [makeCourse({ id, name: { en: 'X' } })] },
    hasData: true, primaryLocale: 'en', secondaryLocale: null,
    activeSection: 'courses', expandedItemId: null, mutationCount: 0,
  })
}

function card(extra: Record<string, unknown> = {}) {
  return (
    <EditorCard section="courses" id="c1" title="X" {...extra}>
      <div>card body</div>
    </EditorCard>
  )
}

describe('<EditorCard>', () => {
  beforeEach(() => resetStore())
  afterEach(() => vi.restoreAllMocks())

  it('is collapsed by default and expands on header click', async () => {
    seedWithCourse()
    render(card())
    expect(screen.queryByText('card body')).not.toBeInTheDocument()
    await userEvent.click(screen.getByText('X'))
    expect(useStore.getState().expandedItemId).toBe('c1')
    expect(screen.getByText('card body')).toBeInTheDocument()
  })

  describe('bringing an opened card into view', () => {
    // jsdom has no scrollIntoView; each test installs a spy, removed again here.
    afterEach(() => { Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView') })

    function rect(top: number) {
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ top, bottom: top + 2000, left: 0, right: 0, width: 0, height: 2000, x: 0, y: top, toJSON: () => ({}) })
    }

    it('aligns a card opened below the fold by its title row, not its bottom edge', () => {
      seedWithCourse()
      const scroll = vi.fn()
      HTMLElement.prototype.scrollIntoView = scroll
      rect(2400)
      render(card())
      act(() => { useStore.getState().openItem('c1') })
      expect(scroll).toHaveBeenCalledWith({ block: 'start', behavior: 'smooth' })
    })

    it('leaves the page alone when the title row is already on screen', () => {
      seedWithCourse()
      const scroll = vi.fn()
      HTMLElement.prototype.scrollIntoView = scroll
      rect(300)
      render(card())
      act(() => { useStore.getState().openItem('c1') })
      expect(scroll).not.toHaveBeenCalled()
    })
  })

  it('expands from the keyboard via the title toggle (aria-expanded)', async () => {
    seedWithCourse()
    render(card())
    const toggle = screen.getByRole('button', { name: 'X', expanded: false })
    toggle.focus()
    await userEvent.keyboard('{Enter}')
    expect(useStore.getState().expandedItemId).toBe('c1')
    expect(screen.getByRole('button', { name: 'X', expanded: true })).toBeInTheDocument()
  })

  it('toggles starred via the star action', async () => {
    seedWithCourse()
    render(card({ starred: false }))
    await userEvent.click(screen.getByLabelText('Star this item'))
    expect(useStore.getState().data.courses[0].starred).toBe(true)
  })

  it('toggles disabled via the visibility action', async () => {
    seedWithCourse()
    render(card({ disabled: false }))
    await userEvent.click(screen.getByLabelText('Hide from all views'))
    expect(useStore.getState().data.courses[0].disabled).toBe(true)
  })

  it('deletes after confirmation', async () => {
    seedWithCourse()
    render(card())
    await userEvent.click(screen.getByLabelText('Delete this item'))
    await resolveConfirm('confirm')
    expect(useStore.getState().data.courses).toHaveLength(0)
  })

  it('does not delete when confirmation is declined', async () => {
    seedWithCourse()
    render(card())
    await userEvent.click(screen.getByLabelText('Delete this item'))
    await resolveConfirm('cancel')
    expect(useStore.getState().data.courses).toHaveLength(1)
  })

  it('hides the drag handle and arrows when sortable={false}', () => {
    seedWithCourse()
    render(card({ sortable: false }))
    expect(screen.queryByLabelText('Drag handle')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Move up in this section')).not.toBeInTheDocument()
  })
})

describe('<EditorCard> reorder arrows at the list boundaries', () => {
  beforeEach(() => resetStore())

  /** Two courses inside a real SortableList, so useSortable reports a position. */
  function renderList() {
    useStore.setState({
      data: {
        ...emptyStore(),
        courses: [
          makeCourse({ id: 'c1', name: { en: 'First' } }),
          makeCourse({ id: 'c2', name: { en: 'Second' } }),
        ],
      },
      hasData: true, primaryLocale: 'en', secondaryLocale: null,
      activeSection: 'courses', expandedItemId: null, mutationCount: 0,
    })
    return render(
      <SortableList section="courses" ids={['c1', 'c2']} addLabel="Add" onAdd={() => {}}>
        <EditorCard section="courses" id="c1" title="First"><div /></EditorCard>
        <EditorCard section="courses" id="c2" title="Second"><div /></EditorCard>
      </SortableList>,
    )
  }

  it('disables Move up on the first row and Move down on the last', () => {
    // Pressing either used to raise the "Switch to custom order?" prompt and
    // then reset the section's sort mode without moving anything.
    renderList()
    const ups = screen.getAllByRole('button', { name: 'Move up in this section' })
    const downs = screen.getAllByRole('button', { name: 'Move down in this section' })
    expect(ups[0]).toBeDisabled()
    expect(downs[0]).toBeEnabled()
    expect(ups[1]).toBeEnabled()
    expect(downs[1]).toBeDisabled()
  })

  it('a click on a disabled boundary arrow leaves the sort mode alone', async () => {
    renderList()
    useStore.getState().setSectionSort('courses', 'alpha')
    const ups = screen.getAllByRole('button', { name: 'Move up in this section' })
    await userEvent.click(ups[0])
    expect(useStore.getState().sectionSort.courses).toBe('alpha')
    expect(useStore.getState().mutationCount).toBe(0)
  })
})

describe('<EditorCard> — the collapsed preview', () => {
  beforeEach(() => resetStore())

  it('shows bold, italics and lists from the stored text', () => {
    seedWithCourse()
    const { container } = render(card({ preview: '<p>Led <strong>the</strong> <em>migration</em></p><ul><li>One</li></ul>' }))
    const preview = container.querySelector('.ec-preview')!
    expect(preview.querySelector('strong')).toHaveTextContent('the')
    expect(preview.querySelector('em')).toHaveTextContent('migration')
    expect(preview.querySelector('li')).toHaveTextContent('One')
  })

  it('sanitises the stored value before it reaches the page (untrusted import)', () => {
    seedWithCourse()
    const { container } = render(card({ preview: '<p>Hi<img src=x onerror="alert(1)"><script>alert(2)</script></p>' }))
    const preview = container.querySelector('.ec-preview')!
    expect(preview.querySelector('img, script')).toBeNull()
    expect(preview).toHaveTextContent('Hi')
  })

  it('shows plain text as it was typed', () => {
    seedWithCourse()
    render(card({ preview: 'Plain words' }))
    expect(screen.getByText('Plain words')).toBeInTheDocument()
  })

  it('takes the wide width for every card while two languages are shown', () => {
    seedWithCourse()
    const { container, rerender } = render(card({ preview: 'x' }))
    expect(container.querySelector('.ec')).not.toHaveClass('ec-wide')
    useStore.setState({ secondaryLocale: 'no' })
    rerender(card({ preview: 'x' }))
    expect(container.querySelector('.ec')).toHaveClass('ec-wide')
  })
})

describe('<EditorCard> — facts', () => {
  beforeEach(() => resetStore())

  it('shows the item’s facts under the subtitle', () => {
    seedWithCourse()
    render(card({ facts: ['Sweden', 'Team of 7'] }))
    expect(screen.getByText('Sweden · Team of 7')).toBeInTheDocument()
  })
})

describe('<EditorCard> — subscriptions', () => {
  beforeEach(() => resetStore())

  it('does not re-render on store changes that do not concern it', () => {
    seedWithCourse()
    let renders = 0
    render(<Profiler id="card" onRender={() => { renders++ }}>{card()}</Profiler>)
    const before = renders
    act(() => { useStore.setState({ mutationCount: 5, expandedItemId: 'someone-else' }) })
    expect(renders).toBe(before)
    act(() => { useStore.setState({ expandedItemId: 'c1' }) })
    expect(renders).toBeGreaterThan(before)
  })
})
