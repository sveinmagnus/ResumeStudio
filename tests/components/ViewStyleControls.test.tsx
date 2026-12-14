/**
 * @vitest-environment jsdom
 */
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ViewStyleControls } from '../../src/components/editor/views/ViewStyleControls'
import { DEFAULT_VIEW_STYLE } from '../../src/lib/views/viewStyle'

describe('<ViewStyleControls> — default item parts', () => {
  it('lays the two lists out as two columns, Summary/Tabulated left and Full right', async () => {
    const { container } = render(<ViewStyleControls style={DEFAULT_VIEW_STYLE} onChange={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: /default item parts/i }))
    const grid = container.querySelector('.rv-vs-parts-grid')!
    // Exactly one grid cell per list: a list's own extras (the details-line
    // switch) must stay inside its column, not become a cell of their own.
    const cols = [...grid.children]
    expect(cols).toHaveLength(2)
    expect(cols[0].textContent).toMatch(/Sections set to Summary or Tabulated/)
    expect(cols[1].textContent).toMatch(/Sections set to Full/)
    expect(cols[1].textContent).toMatch(/Details line above the heading/i)
  })
})
