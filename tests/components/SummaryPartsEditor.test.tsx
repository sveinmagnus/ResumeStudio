/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SummaryPartsEditor } from '../../src/components/editor/views/SummaryPartsEditor'

describe('<SummaryPartsEditor>', () => {
  it('lists four parts for a section with a role, in the inherited order', () => {
    render(<SummaryPartsEditor style={{}} withRole inheritedLayout="date-title-org" onChange={() => {}} />)
    const names = screen.getAllByRole('listitem').map((li) => li.textContent)
    expect(names).toEqual(['Date', 'Title', 'Role', 'Org'])
  })

  it('lists three parts for a section without one', () => {
    render(<SummaryPartsEditor style={{}} withRole={false} inheritedLayout="title-org-date" onChange={() => {}} />)
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Title', 'Org', 'Date'])
  })

  it('hides and shows a part with the eye', async () => {
    const onChange = vi.fn()
    const { rerender } = render(<SummaryPartsEditor style={{}} withRole inheritedLayout={undefined} onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: 'Hide Role' }))
    expect(onChange).toHaveBeenLastCalledWith({ hidden_slots: ['role'] })
    rerender(<SummaryPartsEditor style={{ hidden_slots: ['role'] }} withRole inheritedLayout={undefined} onChange={onChange} />)
    expect(screen.getByRole('button', { name: 'Hide Role' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByRole('button', { name: 'Hide Role' }))
    expect(onChange).toHaveBeenLastCalledWith({ hidden_slots: undefined })
  })

  it('bolds a part on its own, storing title-only as the default', async () => {
    const onChange = vi.fn()
    const { rerender } = render(<SummaryPartsEditor style={{}} withRole inheritedLayout={undefined} onChange={onChange} />)
    expect(screen.getByRole('button', { name: 'Bold Title' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByRole('button', { name: 'Bold Org' }))
    expect(onChange).toHaveBeenLastCalledWith({ bold_slots: ['title', 'org'] })
    rerender(<SummaryPartsEditor style={{ bold_slots: ['title', 'org'] }} withRole inheritedLayout={undefined} onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: 'Bold Org' }))
    expect(onChange).toHaveBeenLastCalledWith({ bold_slots: undefined })
  })
})
