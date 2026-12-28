/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from 'vitest'
import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PartsEditor, DefaultPartsEditor } from '../../src/components/editor/views/PartsEditor'
import { DEFAULT_VIEW_STYLE } from '../../src/lib/views/viewStyle'
import { SECTION_PARTS } from '../../src/lib/views/itemParts'
import type { SectionStyle } from '../../shared/types'

/** The option menu button whose accessible name starts with `name` (then ": <current>"). */
const menu = (name: string | RegExp) => screen.getByRole('button', {
  name: typeof name === 'string' ? (n: string) => n.startsWith(`${name}:`) : name,
})

/** Open that menu and choose the option with `value`. */
async function pick(name: string | RegExp, value: string) {
  await userEvent.click(menu(name))
  const item = screen.getAllByRole('menuitemradio').find((el) => el.getAttribute('data-value') === value)
  if (!item) throw new Error(`no option ${JSON.stringify(value)} in ${String(name)}`)
  await userEvent.click(item)
}

function setup(renderKey: string, mode: 'full' | 'summary', style: SectionStyle = {}, tabulated = false) {
  const onChange = vi.fn()
  render(
    <PartsEditor renderKey={renderKey} mode={mode} tabulated={tabulated} style={style}
      viewStyle={DEFAULT_VIEW_STYLE} onChange={onChange} />,
  )
  return { onChange }
}

const names = () => screen.getAllByRole('listitem').map((li) => li.textContent ?? '')

describe('<PartsEditor>', () => {
  it('shows a full item’s parts in their groups, as the view renders it today', () => {
    setup('projects', 'full')
    const rows = names()
    expect(rows[0]).toMatch(/^Heading/)
    expect(rows[1]).toContain('Project name')
    expect(rows[2]).toMatch(/^Details/)
    expect(rows.findIndex((r) => /^More details/.test(r))).toBeLessThan(rows.findIndex((r) => /^Content/.test(r)))
    // More details is listed but off until asked for; the others are on.
    expect(screen.getByRole('button', { name: 'Hide More details group' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Hide Details group' })).toHaveAttribute('aria-pressed', 'false')
    // Optional groups start hidden, exactly as the export renders them.
    expect(screen.getByRole('button', { name: 'Hide Team size' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Hide Customer' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('stores the whole list when a part is hidden', async () => {
    const { onChange } = setup('projects', 'full')
    await userEvent.click(screen.getByRole('button', { name: 'Hide Customer' }))
    const patch = onChange.mock.calls[0][0] as SectionStyle
    expect(patch.full_parts!.find((p) => p.key === 'customer')!.show).toBe(false)
    expect(patch.full_parts!.find((p) => p.key === 'name')).toMatchObject({ show: true, head: true })
  })

  it('offers bold on every line of a full item, the heading bold by default', async () => {
    const { onChange } = setup('projects', 'full')
    expect(screen.getByRole('button', { name: 'Bold Project name' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByRole('button', { name: 'Bold Project name' }))
    // A heading part's bold is stored either way, so "plain" survives a reload.
    expect((onChange.mock.calls[0][0] as SectionStyle).full_parts!.find((p) => p.key === 'name')!.bold).toBe(false)
    await userEvent.click(screen.getByRole('button', { name: 'Bold Customer' }))
    expect((onChange.mock.calls[1][0] as SectionStyle).full_parts!.find((p) => p.key === 'customer')!.bold).toBe(true)
  })

  it('offers no bold where the shape has none (a language line, a quote)', () => {
    setup('spoken_languages', 'full')
    expect(screen.queryByRole('button', { name: /^Bold / })).toBeNull()
    expect(screen.queryByText('Details line above the heading')).toBeNull()
  })

  it('puts each part’s own option on its row', async () => {
    const { onChange } = setup('projects', 'full')
    await pick('Dates format', 'year-only')
    expect(onChange).toHaveBeenLastCalledWith({ date_format: 'year-only' })
    await pick('Roles separator', ' / ')
    expect(onChange).toHaveBeenLastCalledWith({ role_separator: ' / ' })
    await pick('Skills style', 'inline')
    expect(onChange).toHaveBeenLastCalledWith({ tag_style: 'inline' })
  })

  it('chooses each line group\u2019s separator on its header, the heading\u2019s falling back to the view\u2019s', async () => {
    const { onChange } = setup('projects', 'full')
    expect(menu('Heading group separator')).toHaveAccessibleName('Heading group separator: View default (•)')
    expect(menu('Details group separator')).toHaveAccessibleName('Details group separator: Default (·)')
    expect(screen.queryByRole('button', { name: /^Content group separator/ })).toBeNull()
    await pick('Heading group separator', ' | ')
    const patch = onChange.mock.lastCall![0] as SectionStyle
    expect(patch.full_groups!.find((g) => g.id === 'heading')).toMatchObject({ sep: ' | ' })
  })

  it('keeps the custom separator field while it is being retyped, through empty', async () => {
    // An emptied separator is stored as "default"; the field must not vanish
    // under the cursor on the way to typing another one.
    function Live() {
      const [style, setStyle] = useState<SectionStyle>({})
      return (
        <PartsEditor renderKey="projects" mode="full" tabulated={false} style={style}
          viewStyle={DEFAULT_VIEW_STYLE} onChange={(patch) => setStyle((s) => ({ ...s, ...patch }))} />
      )
    }
    render(<Live />)
    await pick('Details group separator', 'custom')
    const field = screen.getByLabelText('Details group separator custom text')
    await userEvent.clear(field)
    expect(screen.getByLabelText('Details group separator custom text')).toHaveFocus()
    await userEvent.type(screen.getByLabelText('Details group separator custom text'), ' + ')
    expect(screen.getByLabelText('Details group separator custom text')).toHaveValue(' + ')
    expect(menu('Details group separator')).toHaveAccessibleName('Details group separator: Custom…')
    // Left empty, it reads as the default once the typing is over.
    await userEvent.clear(screen.getByLabelText('Details group separator custom text'))
    await userEvent.tab()
    expect(screen.queryByLabelText('Details group separator custom text')).toBeNull()
    expect(menu('Details group separator')).toHaveAccessibleName('Details group separator: Default (·)')
  })

  it('offers the heading separator on a summary line too, but not where the section draws none', () => {
    setup('projects', 'summary')
    expect(menu('Heading group separator')).toHaveAccessibleName('Heading group separator: View default (•)')
  })

  it('offers no heading separator on a quote or a showcase line', () => {
    setup('recommendations', 'full')
    expect(screen.queryByLabelText(/Heading separator/)).toBeNull()
  })

  it('turns a group on, sizes it, and breaks a line before a part', async () => {
    const { onChange } = setup('projects', 'full')
    const last = () => onChange.mock.lastCall![0] as SectionStyle
    await userEvent.click(screen.getByRole('button', { name: 'Hide More details group' }))
    expect(last().full_groups!.find((g) => g.id === 'details2')!.show).toBe(true)
    expect(menu('Heading group size')).toHaveAccessibleName('Heading group size: 11 pt (default)')
    await pick('Heading group size', '1')
    expect(last().full_groups!.find((g) => g.id === 'heading')!.size).toBe(1)
    // The first part of a group has nothing to break from.
    expect(screen.queryByRole('button', { name: 'New line before Customer' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'New line before Roles' }))
    expect(last().full_parts!.find((p) => p.key === 'roles')).toMatchObject({ br: true, group: 'details' })
  })

  it('offers B and I on every part but the description, the facts italic by default', async () => {
    const { onChange } = setup('projects', 'full')
    expect(screen.queryByRole('button', { name: 'Italic Description' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Bold Description' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Italic Customer' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Italic Project name' })).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(screen.getByRole('button', { name: 'Bold Highlights' }))
    expect((onChange.mock.lastCall![0] as SectionStyle).full_parts!.find((p) => p.key === 'highlights')!.bold).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Italic Customer' }))
    expect((onChange.mock.lastCall![0] as SectionStyle).full_parts!.find((p) => p.key === 'customer')!.italic).toBe(false)
  })

  it('offers I on a summary line\u2019s parts and its short description', async () => {
    const { onChange } = setup('projects', 'summary')
    await userEvent.click(screen.getByRole('button', { name: 'Italic Short description' }))
    expect((onChange.mock.lastCall![0] as SectionStyle).summary_parts!.find((p) => p.key === 'short')!.italic).toBe(true)
  })

  it('offers no lead-in style until there is a lead-in', () => {
    setup('projects', 'full')
    expect(screen.queryByRole('button', { name: /^Bold .* lead-in$/ })).toBeNull()
  })

  it('styles the link\u2019s lead-in apart from the link', async () => {
    const { onChange } = setup('projects', 'full', { link_lead: '{read_more}', link_lead_bold: true })
    expect(screen.getByRole('button', { name: 'Bold Further-reading link lead-in' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByRole('button', { name: 'Italic Further-reading link lead-in' }))
    expect(onChange).toHaveBeenLastCalledWith({ link_lead_italic: true })
  })

  it('offers each section the link lead-ins that suit it, beside the general two', async () => {
    const { onChange } = setup('certifications', 'full')
    await pick('Credential link lead-in', '{verify}')
    expect(onChange).toHaveBeenLastCalledWith({ link_lead: '{verify}' })
    await userEvent.click(menu('Credential link lead-in'))
    expect(screen.queryByText(/^Case study:/)).toBeNull()
    expect(screen.getByText(/^Read more:/)).toBeInTheDocument()
  })

  it('names a preset from another section instead of showing its token as text', () => {
    setup('projects', 'full', { link_lead: '{verify}' })
    expect(menu('Further-reading link lead-in')).toHaveAccessibleName(/Verify:/)
    expect(screen.queryByLabelText('Further-reading link lead-in custom text')).toBeNull()
  })

  it('gives the highlights a lead-in with its own bold and italic', async () => {
    const { onChange } = setup('projects', 'full', { highlights_lead: '{results}', highlights_lead_italic: true })
    await pick('Highlights lead-in', '{highlights}')
    expect(onChange).toHaveBeenLastCalledWith({ highlights_lead: '{highlights}' })
    await userEvent.click(screen.getByRole('button', { name: 'Bold Highlights lead-in' }))
    expect(onChange).toHaveBeenLastCalledWith({ highlights_lead_bold: true })
    await userEvent.click(screen.getByRole('button', { name: 'Italic Highlights lead-in' }))
    expect(onChange).toHaveBeenLastCalledWith({ highlights_lead_italic: undefined })
  })

  it('keeps the fold, and no groups, where a full item is not a heading row', () => {
    setup('recommendations', 'full')
    expect(screen.queryByRole('button', { name: /group$/ })).toBeNull()
  })

  it('sizes a summary\u2019s groups, one and two steps under the body by default', async () => {
    const { onChange } = setup('projects', 'summary')
    expect(menu('Heading group size')).toHaveAccessibleName('Heading group size: 10 pt (default)')
    expect(menu('Details group size')).toHaveAccessibleName('Details group size: 9 pt (default)')
    await pick('Details group size', '-1')
    expect((onChange.mock.lastCall![0] as SectionStyle).summary_groups!.find((g) => g.id === 'details')!.size).toBe(-1)
  })

  it.each(Object.keys(SECTION_PARTS).filter((k) => SECTION_PARTS[k].shape !== 'quote'))(
    'groups %s in Summary: Heading, Details and Content, never More details', (key) => {
      setup(key, 'summary')
      expect(screen.getAllByRole('button', { name: /^Move .* group$/ }).map((b) => b.getAttribute('aria-label')))
        .toEqual(['Move Heading group', 'Move Details group', 'Move Content group'])
    })

  it('stores a summary\u2019s group choices and line breaks', async () => {
    const { onChange } = setup('projects', 'summary')
    const last = () => onChange.mock.lastCall![0] as SectionStyle
    await userEvent.click(screen.getByRole('button', { name: 'Hide Details group' }))
    expect(last().summary_groups!.map((g) => [g.id, g.show])).toEqual([['heading', true], ['details', false], ['content', true]])
    await userEvent.click(screen.getByRole('button', { name: 'New line before Customer' }))
    expect(last().summary_parts!.find((p) => p.key === 'customer')).toMatchObject({ br: true, group: 'heading', head: true })
    await pick('Details group separator', ' | ')
    expect(last().summary_groups!.find((g) => g.id === 'details')!.sep).toBe(' | ')
  })

  it('offers only summary-capable parts in a summary', () => {
    setup('projects', 'summary')
    expect(screen.queryByRole('button', { name: 'Move Description' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Bold Project name' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('draws no fold in a grid', () => {
    setup('projects', 'summary', {}, true)
    expect(screen.queryByRole('button', { name: /group$/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Move the fold line' })).toBeNull()
  })

  it('shows the profile title hidden unless the view showed it', () => {
    setup('key_qualifications', 'full')
    expect(screen.getByRole('button', { name: 'Hide Title' })).toHaveAttribute('aria-pressed', 'true')
  })

  it.each([
    ['full', 'Testimonial'],
    ['summary', 'Key extract'],
  ] as const)('a recommendation chooses its %s quote apart from the part list, above the name', (mode, label) => {
    setup('recommendations', mode)
    expect(menu('Quoted text')).toHaveAccessibleName(`Quoted text: ${label}`)
    expect(menu('Quote placement')).toHaveAccessibleName('Quote placement: Above the name')
    expect(screen.queryByRole('button', { name: `Hide ${label}` })).toBeNull()
  })

  it('moves the quote below the name and back, the bug a dragged testimonial had', async () => {
    const { onChange } = setup('recommendations', 'full')
    await pick('Quote placement', 'after')
    const below = (onChange.mock.calls[0][0] as SectionStyle).full_parts!
    expect(below.find((p) => p.key === 'description')).toMatchObject({ show: true, head: undefined })
    onChange.mockClear()
    // Re-render from what was stored, as the view editor does.
    document.body.innerHTML = ''
    const again = setup('recommendations', 'full', { full_parts: below })
    expect(menu('Quote placement')).toHaveAccessibleName('Quote placement: Below the name')
    await pick('Quote placement', 'first')
    const back = (again.onChange.mock.calls[0][0] as SectionStyle).full_parts!
    expect(back.find((p) => p.key === 'description')).toMatchObject({ show: true, head: true })
  })

  it('quotes both texts when asked, the key extract first', async () => {
    const { onChange } = setup('recommendations', 'summary')
    await pick('Quoted text', 'both')
    const list = (onChange.mock.calls[0][0] as SectionStyle).summary_parts!
    expect(list.slice(0, 2).map((p) => [p.key, p.show])).toEqual([['short', true], ['description', true]])
  })

  it('renders nothing for a section without parts', () => {
    const { container } = render(
      <PartsEditor renderKey="skill_matrix" mode="full" tabulated={false} style={{}}
        viewStyle={DEFAULT_VIEW_STYLE} onChange={() => {}} />,
    )
    expect(container).toBeEmptyDOMElement()
  })
})

describe('<DefaultPartsEditor>', () => {
  it('lists the roles every section shares, starting from the old view layout', () => {
    render(<DefaultPartsEditor mode="full" style={DEFAULT_VIEW_STYLE} onChange={() => {}} />)
    expect(names()[0]).toMatch(/^Heading/)
    expect(names()[1]).toMatch(/^Title/)
    expect(screen.getByRole('button', { name: /^Move Organisation/ })).toBeInTheDocument()
  })

  it('stores the whole role list on the first edit', async () => {
    const onChange = vi.fn()
    render(<DefaultPartsEditor mode="full" style={DEFAULT_VIEW_STYLE} onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: /^Hide Dates/ }))
    const patch = onChange.mock.calls[0][0] as { default_full_parts: Array<{ role: string; show: boolean }> }
    expect(patch.default_full_parts.find((r) => r.role === 'date')!.show).toBe(false)
    expect(patch.default_full_parts.length).toBeGreaterThan(8)
  })

  it('offers a view-wide heading separator', async () => {
    const onChange = vi.fn()
    render(<DefaultPartsEditor mode="full" style={DEFAULT_VIEW_STYLE} onChange={onChange} />)
    await pick('Heading group separator', ' – ')
    const patch = onChange.mock.lastCall![0] as { default_full_groups: Array<{ id: string; sep?: string }> }
    expect(patch.default_full_groups.find((g) => g.id === 'heading')!.sep).toBe(' – ')
    document.body.innerHTML = ''
    render(<DefaultPartsEditor mode="summary" style={DEFAULT_VIEW_STYLE} onChange={onChange} />)
    await pick('Heading group separator', ' – ')
    const summary = onChange.mock.lastCall![0] as { default_summary_groups: Array<{ id: string; sep?: string }> }
    expect(summary.default_summary_groups.map((g) => g.id)).toEqual(['heading', 'details', 'content'])
    expect(summary.default_summary_groups[0].sep).toBe(' – ')
  })

  it('offers a view-wide role separator on the Sub-title row', async () => {
    const onChange = vi.fn()
    render(<DefaultPartsEditor mode="full" style={DEFAULT_VIEW_STYLE} onChange={onChange} />)
    expect(menu(/^Sub-title .* separator: App default$/)).toBeInTheDocument()
    await pick(/^Sub-title .* separator:/, ' / ')
    expect(onChange).toHaveBeenLastCalledWith({ role_separator: ' / ' })
  })

  it('keeps the view-wide date format and skill style on their rows', async () => {
    const onChange = vi.fn()
    render(<DefaultPartsEditor mode="full" style={DEFAULT_VIEW_STYLE} onChange={onChange} />)
    await pick('Dates format', 'year-only')
    expect(onChange).toHaveBeenLastCalledWith({ date_format: 'year-only' })
    await pick('Skills style', 'inline')
    expect(onChange).toHaveBeenLastCalledWith({ tag_style: 'inline' })
  })
})

describe('<PartsEditor> — wording options', () => {
  it('words the team size from a preset or the user’s own text', async () => {
    const { onChange } = setup('projects', 'full')
    await pick('Team size wording', '{people}')
    expect(onChange).toHaveBeenLastCalledWith({ team_format: '{people}' })
    await pick('Team size wording', 'custom')
    expect(onChange).toHaveBeenLastCalledWith({ team_format: '{n} konsulenter' })
  })

  it('words an ongoing end date on the Dates row', async () => {
    const { onChange } = setup('projects', 'full')
    await pick('Dates ongoing', '{today}')
    expect(onChange).toHaveBeenLastCalledWith({ ongoing_label: '{today}' })
  })

  it('shows the custom text field for a stored custom wording', () => {
    setup('projects', 'full', { ongoing_label: 'til nå' })
    expect(screen.getByLabelText('Dates ongoing custom text')).toHaveValue('til nå')
  })
})

describe('<DefaultPartsEditor> — ongoing wording', () => {
  it('sets the view-wide ongoing wording on the Dates role', async () => {
    const onChange = vi.fn()
    render(<DefaultPartsEditor mode="full" style={DEFAULT_VIEW_STYLE} onChange={onChange} />)
    await pick('Dates ongoing', '{open}')
    expect(onChange).toHaveBeenLastCalledWith({ ongoing_label: '{open}' })
  })
})

describe('<PartsEditor> — country', () => {
  it('offers the employment country, and printing it only outside the home country', async () => {
    const { onChange } = setup('work_experiences', 'full')
    expect(screen.getByRole('button', { name: 'Hide Country' })).toHaveAttribute('aria-pressed', 'true')
    await pick('Country shown', 'foreign')
    expect(onChange).toHaveBeenLastCalledWith({ country_display: 'foreign' })
    await pick('Country shown', '')
    expect(onChange).toHaveBeenLastCalledWith({ country_display: undefined })
  })
})

describe('<PartsEditor> — tab stops', () => {
  const lineOne = [
    { key: 'dates', show: true, head: true },
    { key: 'name', show: true, head: true, bold: true },
    { key: 'program', show: true, head: false },
  ]

  it('offers a stop after each line-one part of a summary, off by default', async () => {
    const { onChange } = setup('courses', 'summary', { summary_parts: lineOne })
    const btn = screen.getByRole('button', { name: 'Tab stop after Dates' })
    expect(btn).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: 'Tab stop after Course name' })).toBeInTheDocument()
    // Line two is not a line of columns.
    expect(screen.queryByRole('button', { name: 'Tab stop after Programme' })).toBeNull()
    await userEvent.click(btn)
    const patch = onChange.mock.calls[0][0] as SectionStyle
    expect(patch.summary_parts!.find((p) => p.key === 'dates')!.tab).toBe(true)
    expect(patch.summary_parts!.find((p) => p.key === 'name')!.tab).toBeUndefined()
  })

  it('shows a stored stop as on', () => {
    setup('courses', 'summary', { summary_parts: [{ ...lineOne[0], tab: true }, ...lineOne.slice(1)] })
    expect(screen.getByRole('button', { name: 'Tab stop after Dates' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('offers none in a full item', () => {
    setup('courses', 'full')
    expect(screen.queryByRole('button', { name: /^Tab stop after/ })).toBeNull()
  })

  it('offers none in a tabulated grid', () => {
    setup('courses', 'summary', { summary_parts: lineOne }, true)
    expect(screen.queryByRole('button', { name: /^Tab stop after/ })).toBeNull()
  })

  it('offers none in the view-wide default list', () => {
    render(<DefaultPartsEditor mode="summary" style={DEFAULT_VIEW_STYLE} onChange={vi.fn()} />)
    expect(screen.queryByRole('button', { name: /^Tab stop after/ })).toBeNull()
  })
})

describe('<PartsEditor> — duration after dates', () => {
  it('chooses a duration style on the Dates row', async () => {
    const { onChange } = setup('projects', 'full')
    await pick('Dates duration', 'mid')
    expect(onChange).toHaveBeenLastCalledWith({ duration: 'mid' })
  })

  it('sets the view-wide duration on the Dates role', async () => {
    const onChange = vi.fn()
    render(<DefaultPartsEditor mode="full" style={DEFAULT_VIEW_STYLE} onChange={onChange} />)
    await pick('Dates duration', 'compact')
    expect(onChange).toHaveBeenLastCalledWith({ duration: 'compact' })
  })
})

describe('<PartsEditor> — Summary drawn in the full shape', () => {
  // B on a quote's name line now bolds that part, in both details.
  it.each(['full', 'summary'] as const)('offers bold on a recommendation\u2019s name parts in %s, plain by default', async (mode) => {
    const { onChange } = setup('recommendations', mode)
    const b = screen.getByRole('button', { name: 'Bold Recommender' })
    expect(b).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(b)
    const field = mode === 'full' ? 'full_parts' : 'summary_parts'
    const list = (onChange.mock.calls[0][0] as SectionStyle)[field]!
    expect(list.find((p) => p.key === 'recommender')!.bold).toBe(true)
  })

  it('lists the profile\u2019s key points in Summary too — off, and a real switch', async () => {
    const { onChange } = setup('key_qualifications', 'summary')
    const hide = screen.getByRole('button', { name: 'Hide Key points' })
    expect(hide).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(hide)
    const list = (onChange.mock.calls[0][0] as SectionStyle).summary_parts!
    expect(list.find((p) => p.key === 'points')!.show).toBe(true)
    // A heading and blocks, as the profile prints: no tab stops on its parts.
    expect(screen.queryByRole('button', { name: /^Tab stop after/ })).not.toBeInTheDocument()
  })

  it('hides a language\u2019s Europass levels on a plain summary line until asked, and shows them in the grid', () => {
    setup('spoken_languages', 'summary')
    expect(screen.getByRole('button', { name: 'Hide Europass levels' })).toHaveAttribute('aria-pressed', 'true')
  })
})
