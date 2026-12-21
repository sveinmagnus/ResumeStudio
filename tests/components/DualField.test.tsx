/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { useState } from 'react'
import userEvent from '@testing-library/user-event'
import { DualField } from '../../src/components/ui/DualField'
import { useStore } from '../../src/store/useStore'
import { resetStore } from '../helpers/store-reset'
import { api } from '../../src/lib/sync/api'
import { resetTranslationAvailability } from '../../src/lib/ai/translateClient'

describe('<DualField>', () => {
  beforeEach(() => {
    resetStore()
    resetTranslationAvailability()
  })
  afterEach(() => vi.restoreAllMocks())

  it('renders a single input when no secondary locale is selected', () => {
    useStore.setState({ primaryLocale: 'en', secondaryLocale: null })
    render(<DualField label="Title" value={{ en: 'hello' }} onChange={() => {}} />)
    const inputs = screen.getAllByRole('textbox')
    expect(inputs).toHaveLength(1)
    expect(inputs[0]).toHaveValue('hello')
  })

  it('renders two inputs when a secondary locale is selected', () => {
    useStore.setState({ primaryLocale: 'en', secondaryLocale: 'no' })
    render(<DualField label="Title" value={{ en: 'hello', no: 'hei' }} onChange={() => {}} />)
    const inputs = screen.getAllByRole('textbox')
    expect(inputs).toHaveLength(2)
    expect(inputs[0]).toHaveValue('hello')
    expect(inputs[1]).toHaveValue('hei')
  })

  it('writes the primary-locale key on edit', async () => {
    useStore.setState({ primaryLocale: 'en', secondaryLocale: 'no' })
    const onChange = vi.fn()
    render(<DualField label="Title" value={{ no: 'hei' }} onChange={onChange} />)
    const [primary] = screen.getAllByRole('textbox')
    await userEvent.type(primary, 'X')
    expect(onChange).toHaveBeenLastCalledWith({ no: 'hei', en: 'X' })
  })

  it('writes the secondary-locale key on edit', async () => {
    useStore.setState({ primaryLocale: 'en', secondaryLocale: 'no' })
    const onChange = vi.fn()
    render(<DualField label="Title" value={{ en: 'hello' }} onChange={onChange} />)
    const [, secondary] = screen.getAllByRole('textbox')
    await userEvent.type(secondary, 'Y')
    expect(onChange).toHaveBeenLastCalledWith({ en: 'hello', no: 'Y' })
  })

  it('deletes the locale key when the input is cleared', async () => {
    useStore.setState({ primaryLocale: 'en', secondaryLocale: 'no' })
    const onChange = vi.fn()
    render(<DualField label="Title" value={{ en: 'a', no: 'b' }} onChange={onChange} />)
    const [primary] = screen.getAllByRole('textbox')
    await userEvent.clear(primary)
    // Clearing removes the key — keeps the store free of empty strings.
    expect(onChange).toHaveBeenLastCalledWith({ no: 'b' })
  })

  // ── Accessible names + language of parts ───────────────────────────────

  it('gives each input an accessible name combining label and locale', () => {
    useStore.setState({ primaryLocale: 'en', secondaryLocale: 'no' })
    render(<DualField label="Title" value={{}} onChange={() => {}} />)
    expect(screen.getByRole('textbox', { name: 'Title (English)' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Title (Norsk)' })).toBeInTheDocument()
  })

  it('associates the visible label with the primary input (click-to-focus)', () => {
    useStore.setState({ primaryLocale: 'en', secondaryLocale: 'no' })
    render(<DualField label="Title" value={{}} onChange={() => {}} />)
    const primary = screen.getByRole('textbox', { name: 'Title (English)' })
    expect(screen.getByText('Title')).toHaveAttribute('for', primary.id)
  })

  it('sets a BCP-47 lang per column (se → sv, dk → da)', () => {
    useStore.setState({ primaryLocale: 'se', secondaryLocale: 'dk' })
    render(<DualField label="Title" value={{}} onChange={() => {}} multiline />)
    const [primary, secondary] = screen.getAllByRole('textbox')
    expect(primary).toHaveAttribute('lang', 'sv')
    expect(secondary).toHaveAttribute('lang', 'da')
  })

  // ── Translation assist (bidirectional) ───────────────────────────────────

  it('copies the primary value into the empty secondary on "Copy"', async () => {
    useStore.setState({ primaryLocale: 'en', secondaryLocale: 'no' })
    const onChange = vi.fn()
    render(<DualField label="Title" value={{ en: 'hello' }} onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: /copy/i }))
    expect(onChange).toHaveBeenLastCalledWith({ en: 'hello', no: 'hello' })
  })

  it('copies the secondary value into the empty primary (reverse direction)', async () => {
    // Content imported into the secondary language with the primary empty.
    useStore.setState({ primaryLocale: 'en', secondaryLocale: 'no' })
    const onChange = vi.fn()
    render(<DualField label="Title" value={{ no: 'hei' }} onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: /copy/i }))
    expect(onChange).toHaveBeenLastCalledWith({ no: 'hei', en: 'hei' })
  })

  it('shows no assist when both columns already have text', () => {
    useStore.setState({ primaryLocale: 'en', secondaryLocale: 'no' })
    render(<DualField label="Title" value={{ en: 'hello', no: 'mitt' }} onChange={() => {}} />)
    expect(screen.queryByRole('button', { name: /copy/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /draft/i })).toBeNull()
  })

  it('shows no assist when both columns are empty (no source)', () => {
    useStore.setState({ primaryLocale: 'en', secondaryLocale: 'no' })
    render(<DualField label="Title" value={{}} onChange={() => {}} />)
    expect(screen.queryByRole('button', { name: /copy/i })).toBeNull()
  })

  it('drafts a translation into the empty secondary when configured', async () => {
    vi.spyOn(api, 'translateStatus').mockResolvedValue(true)
    const translateSpy = vi.spyOn(api, 'translate').mockResolvedValue('hei oversatt')
    useStore.setState({ primaryLocale: 'en', secondaryLocale: 'no' })
    const onChange = vi.fn()
    render(<DualField label="Title" value={{ en: 'hello' }} onChange={onChange} />)

    // Appears asynchronously once the availability probe resolves.
    const draft = await screen.findByRole('button', { name: /draft/i })
    await userEvent.click(draft)

    // Fourth arg is the C3 glossary, scoped to this text — undefined here
    // because the fixture store has no bilingual terminology to harvest.
    expect(translateSpy).toHaveBeenCalledWith('hello', 'en', 'no', undefined)
    expect(onChange).toHaveBeenLastCalledWith({ en: 'hello', no: 'hei oversatt' })
    expect(await screen.findByText(/please review/i)).toBeInTheDocument()
  })

  it('drafts in reverse (secondary → empty primary)', async () => {
    vi.spyOn(api, 'translateStatus').mockResolvedValue(true)
    const translateSpy = vi.spyOn(api, 'translate').mockResolvedValue('hello drafted')
    useStore.setState({ primaryLocale: 'en', secondaryLocale: 'no' })
    const onChange = vi.fn()
    render(<DualField label="Title" value={{ no: 'hei' }} onChange={onChange} />)

    const draft = await screen.findByRole('button', { name: /draft/i })
    await userEvent.click(draft)

    expect(translateSpy).toHaveBeenCalledWith('hei', 'no', 'en', undefined)
    expect(onChange).toHaveBeenLastCalledWith({ no: 'hei', en: 'hello drafted' })
  })

  it('hides the Draft button when translation is not configured', async () => {
    vi.spyOn(api, 'translateStatus').mockResolvedValue(false)
    useStore.setState({ primaryLocale: 'en', secondaryLocale: 'no' })
    render(<DualField label="Title" value={{ en: 'hello' }} onChange={() => {}} />)
    // Copy is present on the empty secondary; give the probe a tick, then assert no Draft.
    expect(await screen.findByRole('button', { name: /copy/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /draft/i })).not.toBeInTheDocument()
  })
})

describe('<DualField> — Update translation on a filled main-text field', () => {
  beforeEach(() => { resetStore(); resetTranslationAvailability() })
  afterEach(() => vi.restoreAllMocks())

  function Wrap({ initial = { en: 'old text', no: 'gammel tekst' } }: { initial?: Record<string, string> }) {
    const [v, setV] = useState<Record<string, string>>(initial)
    return <DualField label="Description" multiline value={v} onChange={setV} />
  }

  it('re-translates a filled column from the other one, and promotes the button once the other was edited', async () => {
    vi.spyOn(api, 'translateStatus').mockResolvedValue(true)
    const translateSpy = vi.spyOn(api, 'translate').mockResolvedValue('ny tekst')
    useStore.setState({ primaryLocale: 'en', secondaryLocale: 'no' })
    render(<Wrap />)
    // Quiet but labelled — it says where it would translate from.
    expect(await screen.findByRole('button', { name: 'From Norsk' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'From English' })).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Description (English)'), ' changed')
    // The OTHER column is the out-of-date one.
    const update = await screen.findByRole('button', { name: 'Update from English' })
    expect(screen.getByRole('button', { name: 'From Norsk' })).toBeInTheDocument()
    await userEvent.click(update)
    expect(translateSpy).toHaveBeenCalledWith('old text changed', 'en', 'no', undefined)
    expect(await screen.findByDisplayValue('ny tekst')).toBeInTheDocument()
    // In line again: nothing is promoted any more.
    expect(screen.queryByRole('button', { name: /^Update from/ })).toBeNull()
  })

  it('does not promote anything when focus just moves between the columns', async () => {
    vi.spyOn(api, 'translateStatus').mockResolvedValue(true)
    useStore.setState({ primaryLocale: 'en', secondaryLocale: 'no' })
    render(<Wrap />)
    await screen.findByRole('button', { name: 'From Norsk' })
    await userEvent.click(screen.getByLabelText('Description (English)'))
    await userEvent.click(screen.getByLabelText('Description (Norsk)'))
    await userEvent.click(screen.getByLabelText('Description (English)'))
    expect(screen.queryByRole('button', { name: /^Update from/ })).toBeNull()
  })

  it('drops the promotion again when the edit is undone by hand', async () => {
    vi.spyOn(api, 'translateStatus').mockResolvedValue(true)
    useStore.setState({ primaryLocale: 'en', secondaryLocale: 'no' })
    render(<Wrap />)
    const en = await screen.findByLabelText('Description (English)')
    await userEvent.type(en, 'x')
    expect(await screen.findByRole('button', { name: 'Update from English' })).toBeInTheDocument()
    await userEvent.type(en, '{Backspace}')
    expect(screen.queryByRole('button', { name: /^Update from/ })).toBeNull()
  })

  it('says so when the re-translation matches what is already there', async () => {
    vi.spyOn(api, 'translateStatus').mockResolvedValue(true)
    vi.spyOn(api, 'translate').mockResolvedValue('gammel tekst')
    useStore.setState({ primaryLocale: 'en', secondaryLocale: 'no' })
    render(<Wrap />)
    await userEvent.click(await screen.findByRole('button', { name: 'From English' }))
    expect(await screen.findByRole('status')).toHaveTextContent(/already up to date/i)
    expect(screen.getByDisplayValue('gammel tekst')).toBeInTheDocument()
  })

  it('offers no update on a one-line field', async () => {
    vi.spyOn(api, 'translateStatus').mockResolvedValue(true)
    useStore.setState({ primaryLocale: 'en', secondaryLocale: 'no' })
    render(<DualField label="Title" value={{ en: 'a', no: 'b' }} onChange={() => {}} />)
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByRole('button', { name: /update translation/i })).toBeNull()
  })
})

describe('<DualField compact> — a list row keeps its assist', () => {
  beforeEach(() => resetStore())

  it('hides the label visually but still offers Copy on the empty column', async () => {
    useStore.setState({ primaryLocale: 'en', secondaryLocale: 'no' })
    const onChange = vi.fn()
    render(<DualField compact label="Highlight 1" value={{ en: 'Cut costs' }} onChange={onChange} />)
    expect(screen.getByText('Highlight 1')).toHaveClass('sr-only')
    await userEvent.click(screen.getByRole('button', { name: /copy/i }))
    expect(onChange).toHaveBeenLastCalledWith({ en: 'Cut costs', no: 'Cut costs' })
  })
})

describe('<DualField lineFit>', () => {
  beforeEach(() => {
    resetStore()
    resetTranslationAvailability()
    useStore.setState({ primaryLocale: 'en', secondaryLocale: 'no' })
  })

  function Controlled({ initial = {} }: { initial?: Record<string, string> }) {
    const [v, setV] = useState<Record<string, string>>(initial)
    return <DualField label="Short description" value={v} onChange={setV} lineFit />
  }

  it('edits in a growing text area with a line-budget counter per column', () => {
    render(<Controlled initial={{ en: 'Led the platform team' }} />)
    const primary = screen.getByRole('textbox', { name: 'Short description (English)' })
    expect(primary.tagName).toBe('TEXTAREA')
    const counter = document.getElementById(primary.getAttribute('aria-describedby')!)!
    expect(counter.textContent).toMatch(/^21 \/ ~\d+/)
    expect(screen.getAllByText(/characters, suggested for one export line/)).toHaveLength(2)
  })

  it('refuses a line break, typed or pasted', async () => {
    render(<Controlled />)
    const primary = screen.getByRole('textbox', { name: 'Short description (English)' })
    await userEvent.type(primary, 'one{Enter}two')
    expect(primary).toHaveValue('onetwo')
    await userEvent.clear(primary)
    await userEvent.click(primary)
    await userEvent.paste('first\r\nsecond')
    expect(primary).toHaveValue('first second')
  })

  it('warns once the text runs past one line', () => {
    render(<Controlled initial={{ en: 'word '.repeat(60) }} />)
    const primary = screen.getByRole('textbox', { name: 'Short description (English)' })
    const counter = document.getElementById(primary.getAttribute('aria-describedby')!)!
    expect(counter.className).toContain('lf-over')
    expect(counter.textContent).toMatch(/about \d+ lines/)
  })
})
