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
import { api } from '../../src/lib/api'
import { resetTranslationAvailability } from '../../src/lib/translateClient'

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

  it('re-translates a filled column from the other one, and promotes the button once the other was edited', async () => {
    vi.spyOn(api, 'translateStatus').mockResolvedValue(true)
    const translateSpy = vi.spyOn(api, 'translate').mockResolvedValue('ny tekst')
    useStore.setState({ primaryLocale: 'en', secondaryLocale: 'no' })
    function Wrap() {
      const [v, setV] = useState<Record<string, string>>({ en: 'old text', no: 'gammel tekst' })
      return <DualField label="Description" multiline value={v} onChange={setV} />
    }
    render(<Wrap />)
    // Quiet (icon-only) until the other column is edited this session.
    const quiet = await screen.findAllByRole('button', { name: /update translation from/i })
    expect(quiet).toHaveLength(2)
    await userEvent.type(screen.getByLabelText('Description (English)'), ' changed')
    const update = await screen.findByRole('button', { name: /^update translation$/i })
    await userEvent.click(update)
    expect(translateSpy).toHaveBeenCalledWith('old text changed', 'en', 'no', undefined)
    expect(await screen.findByDisplayValue('ny tekst')).toBeInTheDocument()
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
