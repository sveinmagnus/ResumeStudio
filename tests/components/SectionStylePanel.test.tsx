/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SectionStylePanel, ShowItemsSelect } from '../../src/components/editor/views/SectionStylePanel'
import { DEFAULT_VIEW_STYLE } from '../../src/lib/views/viewStyle'
import type { SectionStyle, SectionDetail, ViewStyle } from '../../shared/types'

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

describe('<SectionStylePanel> — the view’s own order', () => {
  const panel = (sectionKey: string) => {
    const onSortChange = vi.fn()
    render(
      <SectionStylePanel sectionKey={sectionKey} detail="full" style={undefined} onChange={() => {}}
        onReset={() => {}} hasStyle={false} sort="custom" onSortChange={onSortChange} viewStyle={DEFAULT_VIEW_STYLE} />,
    )
    return onSortChange
  }

  it('offers "Custom (this view)" where items can be arranged by hand', async () => {
    const onSortChange = panel('courses')
    await userEvent.selectOptions(screen.getByLabelText('Section item sort'), 'view')
    expect(onSortChange).toHaveBeenLastCalledWith('view')
  })

  it('does not offer it where a bundle or category decides the order', () => {
    panel('key_competencies')
    expect(screen.queryByRole('option', { name: 'Custom (this view)' })).toBeNull()
  })
})

describe('<SectionStylePanel> — summary columns', () => {
  function panel(detail: 'summary' | 'full', style: SectionStyle) {
    const onChange = vi.fn()
    render(
      <SectionStylePanel sectionKey="courses" detail={detail} style={style} onChange={onChange}
        onReset={() => {}} hasStyle sort="custom" onSortChange={() => {}} viewStyle={DEFAULT_VIEW_STYLE} />,
    )
    return onChange
  }

  it('sets and clears the section count in summary mode', async () => {
    const onChange = panel('summary', {})
    await userEvent.selectOptions(screen.getByLabelText('Section summary columns'), '3')
    expect(onChange).toHaveBeenLastCalledWith({ summary_columns: 3 })
    await userEvent.selectOptions(screen.getByLabelText('Section summary columns'), '')
    expect(onChange).toHaveBeenLastCalledWith({ summary_columns: undefined })
  })

  it('is inactive in Tabulated mode', () => {
    panel('summary', { tabulate: true })
    expect(screen.getByLabelText('Section summary columns')).toBeDisabled()
  })

  it('is not offered for full items', () => {
    panel('full', {})
    expect(screen.queryByLabelText('Section summary columns')).toBeNull()
  })
})

describe('<SectionStylePanel> — grouping', () => {
  it('puts the whole-section settings on top and the item settings beside the parts', () => {
    render(
      <SectionStylePanel sectionKey="courses" detail="summary" style={{}} onChange={vi.fn()}
        onReset={() => {}} hasStyle={false} sort="custom" onSortChange={() => {}} viewStyle={DEFAULT_VIEW_STYLE} />,
    )
    const whole = screen.getByRole('group', { name: 'Whole section' })
    for (const label of ['Hide section heading', 'Start on a new page', 'Section icon override', 'Section summary columns']) {
      expect(within(whole).getByLabelText(label)).toBeInTheDocument()
    }
    const items = screen.getByRole('group', { name: 'Items' })
    for (const label of ['Section item sort', 'Section density override', 'Section item-divider override', 'Section item-bullet override']) {
      expect(within(items).getByLabelText(label)).toBeInTheDocument()
    }
    // Which items show is decided with the item list, not here.
    expect(screen.queryByLabelText('Section item selection')).toBeNull()
    // Whole-section settings come first in the panel.
    expect(whole.compareDocumentPosition(items) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

describe('<ShowItemsSelect>', () => {
  it('inherits by default and overrides either way', async () => {
    const onChange = vi.fn()
    render(<ShowItemsSelect style={undefined} onChange={onChange} />)
    const select = screen.getByLabelText('Section item selection')
    expect(select).toHaveValue('')
    await userEvent.selectOptions(select, 'starred')
    expect(onChange).toHaveBeenLastCalledWith({ starred_only: true })
    await userEvent.selectOptions(select, 'all')
    expect(onChange).toHaveBeenLastCalledWith({ starred_only: false })
    await userEvent.selectOptions(select, '')
    expect(onChange).toHaveBeenLastCalledWith({ starred_only: undefined })
  })
})

describe('<SectionStylePanel> — controls that do something', () => {
  const panel = (sectionKey: string, detail: SectionDetail, viewStyle: ViewStyle = DEFAULT_VIEW_STYLE, style: SectionStyle = {}) => render(
    <SectionStylePanel sectionKey={sectionKey} detail={detail} style={style} onChange={vi.fn()} onReset={vi.fn()}
      hasStyle={false} sort="custom" onSortChange={vi.fn()} viewStyle={viewStyle} />,
  )

  it('gives the skill matrix its own row sorts, a row divider, and no bullets or summary columns', () => {
    panel('skill_matrix', 'full')
    const sort = screen.getByRole('combobox', { name: 'Section item sort' })
    expect(within(sort).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Highlighted, then most experience', 'Alphabetical (A–Z)', 'Alphabetical (Z–A)', 'Last used (most recent)', 'Last used (oldest)',
    ])
    expect(screen.getByText('Row divider')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Section density override' })).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Section item-bullet override' })).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Section summary columns' })).not.toBeInTheDocument()
  })

  it('offers no sort for competencies — they print in the profile bundle\u2019s order', () => {
    panel('key_competencies', 'full')
    expect(screen.queryByRole('combobox', { name: 'Section item sort' })).not.toBeInTheDocument()
  })

  it('greys the grid-only controls when the VIEW says Tabulated and the section has no say of its own', () => {
    panel('courses', 'summary', { ...DEFAULT_VIEW_STYLE, tabulate: true })
    expect(screen.getByRole('combobox', { name: 'Section item-bullet override' })).toBeDisabled()
    expect(screen.getByRole('combobox', { name: 'Section summary columns' })).toBeDisabled()
  })

  it('names the heading a blank custom heading keeps', () => {
    panel('key_qualifications', 'full')
    expect(screen.getAllByPlaceholderText(/Professional summary/).length).toBeGreaterThan(0)
  })
})

describe('<SectionStylePanel> — the skill matrix’s last-used column (E6)', () => {
  const matrix = (style: SectionStyle | undefined) => {
    const onChange = vi.fn()
    render(
      <SectionStylePanel sectionKey="skill_matrix" detail="full" style={style} onChange={onChange}
        onReset={() => {}} hasStyle={!!style} sort="custom" onSortChange={() => {}} viewStyle={DEFAULT_VIEW_STYLE} />,
    )
    return onChange
  }

  it('lets an older view with "Hide dates" turn the column back on', async () => {
    const onChange = matrix({ hide_dates: true })
    const box = screen.getByRole('checkbox', { name: /last used/i })
    expect(box).not.toBeChecked()
    await userEvent.click(box)
    expect(onChange).toHaveBeenLastCalledWith({ hide_dates: undefined })
  })

  it('is offered only on the matrix — elsewhere the Dates part decides', () => {
    setup(undefined)
    expect(screen.queryByRole('checkbox', { name: /last used/i })).toBeNull()
  })
})
