/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SectionStylePanel } from '../../src/components/editor/views/SectionStylePanel'
import { DEFAULT_VIEW_STYLE } from '../../src/lib/viewStyle'
import type { SectionStyle } from '../../src/types'

function setup(style: SectionStyle | undefined) {
  const onChange = vi.fn()
  render(
    <SectionStylePanel sectionKey="educations" detail="full" style={style} onChange={onChange}
      onReset={() => {}} hasStyle={!!style} sort="custom" onSortChange={() => {}} viewStyle={DEFAULT_VIEW_STYLE} />,
  )
  return onChange
}

describe('<SectionStylePanel> — page break', () => {
  it('starts the section on a new page, and offers the spill fit only then', async () => {
    const onChange = setup(undefined)
    expect(screen.queryByRole('checkbox', { name: /avoid a short last page/i })).toBeNull()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Start on a new page' }))
    expect(onChange).toHaveBeenLastCalledWith({ page_break_before: true })
  })

  it('has the spill fit on by default, and stores only the opt-out', async () => {
    const onChange = setup({ page_break_before: true })
    const fit = screen.getByRole('checkbox', { name: /avoid a short last page/i })
    expect(fit).toBeChecked()
    await userEvent.click(fit)
    expect(onChange).toHaveBeenLastCalledWith({ spill_fit: false })
  })
})
