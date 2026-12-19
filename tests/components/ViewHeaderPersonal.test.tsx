/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ViewHeaderPersonal } from '../../src/components/editor/views/ViewHeaderControls'
import { DEFAULT_VIEW_HEADER, defaultHeaderFields } from '../../src/lib/views/viewHeader'
import * as imageLib from '../../src/lib/core/image'

const header = () => ({ ...DEFAULT_VIEW_HEADER, fields: defaultHeaderFields() })

function renderControls(over: Partial<Parameters<typeof ViewHeaderPersonal>[0]> = {}) {
  const onChange = vi.fn()
  render(
    <ViewHeaderPersonal
      part="images"
      header={header()}
      masterPhoto={null}
      masterLogo={null}
      profileImageUrl="https://cdn.example/pic.jpg"
      onChange={onChange}
      {...over}
    />,
  )
  return { onChange }
}

afterEach(() => vi.restoreAllMocks())

describe('<ViewHeaderPersonal> — use profile image URL', () => {
  it('imports the external URL into this view\'s photo_override on success', async () => {
    vi.spyOn(imageLib, 'imageUrlToResizedDataUrl').mockResolvedValue('data:image/jpeg;base64,ZZZ')
    const { onChange } = renderControls()

    await userEvent.click(screen.getByRole('button', { name: /use profile image url/i }))

    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ photo_override: 'data:image/jpeg;base64,ZZZ' }))
    expect(imageLib.imageUrlToResizedDataUrl).toHaveBeenCalledWith('https://cdn.example/pic.jpg', expect.objectContaining({ format: 'jpeg' }))
  })

  it('surfaces an error (e.g. CORS) without changing the config', async () => {
    vi.spyOn(imageLib, 'imageUrlToResizedDataUrl').mockRejectedValue(new Error('blocked by CORS'))
    const { onChange } = renderControls()

    await userEvent.click(screen.getByRole('button', { name: /use profile image url/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/CORS/)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('does not offer the button when the resume has no profile image URL', () => {
    renderControls({ profileImageUrl: null })
    expect(screen.queryByRole('button', { name: /use profile image url/i })).not.toBeInTheDocument()
  })
})

describe('<ViewHeaderPersonal> — in the order the header prints', () => {
  const before = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

  it('lists the logo before the photo — the logo banner tops the page', () => {
    renderControls()
    expect(before(screen.getByText('Company logo'), screen.getByText('Profile photo'))).toBe(true)
  })

  it('lists the phone override before the email one, as the default header prints them', () => {
    renderControls({ part: 'contact' })
    expect(before(screen.getByText('Phone override (this view)'), screen.getByText('Email override (this view)'))).toBe(true)
  })

  it('follows a view that moved the email row first, and says when a row is hidden', () => {
    const h = header()
    h.fields = h.fields.map((f) => (f.key === 'email' ? { ...f, sort_order: -1 } : f.key === 'phone' ? { ...f, show: false } : f))
    renderControls({ part: 'contact', header: h })
    expect(before(screen.getByText('Email override (this view)'), screen.getByText('Phone override (this view)'))).toBe(true)
    expect(screen.getByText(/The Phone row is hidden/)).toBeInTheDocument()
    expect(screen.queryByText(/The Email row is hidden/)).not.toBeInTheDocument()
  })

  it('says where Word differs for a photo beside the name and title', () => {
    renderControls({ header: { ...header(), photo_placement: 'left_of_name' } })
    expect(screen.getByText(/Word sets the photo beside all the details/)).toBeInTheDocument()
  })
})
