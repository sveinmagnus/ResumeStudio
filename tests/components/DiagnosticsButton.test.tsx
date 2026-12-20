/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DiagnosticsButton } from '../../src/components/settings/DiagnosticsButton'
import { api } from '../../src/lib/sync/api'

const REPORT = 'Resume Studio diagnostics\nversion       : 9.9.9\n'

afterEach(() => { vi.restoreAllMocks() })

describe('DiagnosticsButton', () => {
  it('copies the report and says so', async () => {
    vi.spyOn(api, 'diagnostics').mockResolvedValue(REPORT)
    const user = userEvent.setup()
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    render(<DiagnosticsButton />)
    await user.click(screen.getByRole('button', { name: /copy diagnostics/i }))
    expect(await screen.findByText(/copied to the clipboard/i)).toBeInTheDocument()
    expect(writeText).toHaveBeenCalledWith(REPORT)
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })

  it('shows the report to copy by hand when the clipboard refuses', async () => {
    vi.spyOn(api, 'diagnostics').mockResolvedValue(REPORT)
    const user = userEvent.setup()
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'))
    render(<DiagnosticsButton />)
    await user.click(screen.getByRole('button', { name: /copy diagnostics/i }))
    expect(await screen.findByRole('textbox', { name: /diagnostics report/i })).toHaveValue(REPORT)
  })

  it('says why when the server will not give the report', async () => {
    vi.spyOn(api, 'diagnostics').mockRejectedValue(new Error('Forbidden'))
    const user = userEvent.setup()
    render(<DiagnosticsButton />)
    await user.click(screen.getByRole('button', { name: /copy diagnostics/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Forbidden')
  })
})
