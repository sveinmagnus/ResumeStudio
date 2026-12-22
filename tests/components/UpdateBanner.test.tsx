/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { UpdateBanner } from '../../src/components/UpdateBanner'
import { api, type UpdateStatus } from '../../src/lib/sync/api'

const status = (over: Partial<UpdateStatus> = {}): UpdateStatus => ({
  supported: true,
  state: 'available',
  currentVersion: '0.1.0',
  versionLabel: 'v0.1.0',
  latestVersion: '0.2.0',
  updateAvailable: true,
  downloadable: true, buildMissing: false,
  installVersion: '0.2.0',
  progress: 0,
  lastCheckedAt: null,
  notes: '',
  htmlUrl: 'https://github.com/sveinmagnus/resumestudio/releases/tag/v0.2.0',
  error: null,
  ...over,
})

describe('<UpdateBanner>', () => {
  afterEach(() => vi.restoreAllMocks())

  it('renders nothing on a web/VPS build (unsupported)', async () => {
    vi.spyOn(api, 'updateStatus').mockResolvedValue(status({ supported: false }))
    const { container } = render(<UpdateBanner onUnauthorized={() => {}} />)
    await waitFor(() => expect(api.updateStatus).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })

  it('renders nothing for a member of a hosted server — only the owner installs', async () => {
    vi.spyOn(api, 'updateStatus').mockResolvedValue(status())
    vi.spyOn(api, 'me').mockResolvedValue({ user_id: 'u1', name: 'Jane', role: 'member', service: false, mode: 'accounts' })
    const { container } = render(<UpdateBanner onUnauthorized={() => {}} />)
    await waitFor(() => expect(api.me).toHaveBeenCalled())
    await waitFor(() => expect(container).toBeEmptyDOMElement())
  })

  it('renders nothing when already up to date', async () => {
    vi.spyOn(api, 'updateStatus').mockResolvedValue(status({ state: 'uptodate', updateAvailable: false, latestVersion: '0.1.0' }))
    const { container } = render(<UpdateBanner onUnauthorized={() => {}} />)
    await waitFor(() => expect(api.updateStatus).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })

  it('shows the available version + a Release notes link', async () => {
    vi.spyOn(api, 'updateStatus').mockResolvedValue(status())
    render(<UpdateBanner onUnauthorized={() => {}} />)
    expect(await screen.findByText(/v0\.2\.0 is available/i)).toBeInTheDocument()
    expect(screen.getByText(/You have v0\.1\.0/i)).toBeInTheDocument()
    const link = screen.getByRole('link', { name: /release notes/i })
    expect(link).toHaveAttribute('href', 'https://github.com/sveinmagnus/resumestudio/releases/tag/v0.2.0')
  })

  it('offers an older release in one click when the latest has no build here yet', async () => {
    vi.spyOn(api, 'updateStatus').mockResolvedValue(status({ latestVersion: '0.3.0', installVersion: '0.2.0', buildMissing: true }))
    const installSpy = vi.spyOn(api, 'installUpdate').mockResolvedValue(undefined)
    render(<UpdateBanner onUnauthorized={() => {}} />)
    expect(await screen.findByText(/v0\.3\.0 is available/i)).toBeInTheDocument()
    expect(screen.getByText(/no build for this computer yet/i)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /download/i })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /install v0\.2\.0/i }))
    await waitFor(() => expect(installSpy).toHaveBeenCalled())
  })

  it('"Install update" calls the API', async () => {
    vi.spyOn(api, 'updateStatus').mockResolvedValue(status())
    const installSpy = vi.spyOn(api, 'installUpdate').mockResolvedValue(undefined)
    render(<UpdateBanner onUnauthorized={() => {}} />)
    const btn = await screen.findByRole('button', { name: /install update/i })
    await userEvent.click(btn)
    await waitFor(() => expect(installSpy).toHaveBeenCalled())
  })

  it('points at no download when there is no build for this computer yet', async () => {
    vi.spyOn(api, 'updateStatus').mockResolvedValue(status({ downloadable: false, buildMissing: true, installVersion: null }))
    render(<UpdateBanner onUnauthorized={() => {}} />)
    expect(await screen.findByText(/no build for this computer yet/i)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /download/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /install/i })).not.toBeInTheDocument()
  })

  it('offers a GitHub download (no Install) when the update cannot be verified', async () => {
    vi.spyOn(api, 'updateStatus').mockResolvedValue(status({ downloadable: false }))
    render(<UpdateBanner onUnauthorized={() => {}} />)
    expect(await screen.findByText(/v0\.2\.0 is available/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /install update/i })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /download from github/i })).toBeInTheDocument()
  })

  it('shows download progress while installing', async () => {
    vi.spyOn(api, 'updateStatus').mockResolvedValue(status({ state: 'downloading', progress: 0.42 }))
    render(<UpdateBanner onUnauthorized={() => {}} />)
    expect(await screen.findByText(/Downloading update/i)).toBeInTheDocument()
    expect(screen.getByText(/42%/)).toBeInTheDocument()
  })
})

// The download usually finishes inside the idle 15-second poll, so the banner
// used to show its first reading — "0%" — until the app restarted.
describe('<UpdateBanner> — following a download', () => {
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

  it('shows no percentage before the first reading', async () => {
    vi.spyOn(api, 'updateStatus').mockResolvedValue(status({ state: 'downloading', progress: 0 }))
    render(<UpdateBanner onUnauthorized={() => {}} />)
    expect(await screen.findByText('Starting the download…')).toBeInTheDocument()
    expect(screen.queryByText(/0%/)).not.toBeInTheDocument()
  })

  it('re-reads the progress every second while the download runs', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    // The server's reading is what the TEST last set, not the n-th call's. The
    // fake clock also runs with real time, so a slow runner fits extra polls
    // into any await; a list consumed per call was then already past 30% when
    // the assertion looked for it.
    let progress = 0
    vi.spyOn(api, 'updateStatus').mockImplementation(() =>
      Promise.resolve(status({ state: 'downloading', progress })))
    vi.spyOn(api, 'updateProbe').mockImplementation(() =>
      Promise.resolve({ kind: 'status' as const, status: status({ state: 'downloading', progress }) }))
    render(<UpdateBanner onUnauthorized={() => {}} />)
    expect(await screen.findByText('Starting the download…')).toBeInTheDocument()
    progress = 0.3
    await vi.advanceTimersByTimeAsync(1_100)
    expect(await screen.findByText('Downloading update… 30%')).toBeInTheDocument()
    progress = 0.75
    await vi.advanceTimersByTimeAsync(1_100)
    expect(await screen.findByText('Downloading update… 75%')).toBeInTheDocument()
  })

  it('stays on "Installing" while the restarting app does not answer', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let up = true
    vi.spyOn(api, 'updateStatus').mockImplementation(() =>
      Promise.resolve(up ? status({ state: 'applying', progress: 1 }) : status({ supported: false })))
    vi.spyOn(api, 'updateProbe').mockImplementation(() =>
      Promise.resolve(up ? { kind: 'status' as const, status: status({ state: 'applying', progress: 1 }) } : { kind: 'down' as const }))
    render(<UpdateBanner onUnauthorized={() => {}} />)
    expect(await screen.findByText('Installing update…')).toBeInTheDocument()
    up = false
    await vi.advanceTimersByTimeAsync(3_500)
    expect(screen.getByText('Installing update…')).toBeInTheDocument()
  })
})
