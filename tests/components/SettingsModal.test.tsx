/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SettingsModal } from '../../src/components/SettingsModal'
import { api, ServerError, type SettingsStatus, type UpdateStatus } from '../../src/lib/sync/api'
import { useStore } from '../../src/store/useStore'
import { resetStore } from '../helpers/store-reset'
import { emptyStore, makeResume } from '../fixtures'
import * as backup from '../../src/lib/sync/backup'
import { resolveConfirm } from '../helpers/confirm'

const managedStatus = (over: Partial<SettingsStatus['settings']> = {}): SettingsStatus => ({
  managed: true,
  editable_keys: null,
  settings: {
    translate_provider: 'off',
    libretranslate_url: '',
    libretranslate_api_key_set: false,
    translate_docker: false,
    deepl_api_key_set: false,
    google_api_key_set: false,
    azure_api_key_set: false,
    azure_region: '',
    translate_languages: [],
    local_hostname: '',
    local_port: 0,
    backup_dir: '',
    backup_interval_ms: 60000,
    llm_provider: 'off',
    llm_ollama_url: '',
    llm_docker: false,
    llm_openai_api_key_set: false,
    llm_compat_url: '',
    llm_compat_api_key_set: false,
    llm_anthropic_api_key_set: false,
    llm_gemini_api_key_set: false,
    llm_mistral_api_key_set: false,
    llm_model: '',
    llm_high_end: false,
    user_username: '',
    user_display_name: '',
    user_email: '',
    mcp_enabled: false,
    mail_transport: 'off',
    mail_from: '',
    sendmail_path: '/usr/sbin/sendmail',
    smtp_host: '',
    smtp_port: 0,
    smtp_security: 'starttls',
    smtp_user: '',
    smtp_pass_set: false,
    app_base_url: '',
    ...over,
  },
  translate: { configured: false },
  llm: { configured: false },
})

/** The settings screen is tabbed and opens on Version — most fields need a click first. */
async function openTab(name: RegExp) {
  await userEvent.click(await screen.findByRole('tab', { name }))
}

describe('<SettingsModal>', () => {
  afterEach(() => vi.restoreAllMocks())

  it('opens on Version, with the tabs in their reading order', async () => {
    vi.spyOn(api, 'getSettings').mockResolvedValue(managedStatus())
    render(<SettingsModal onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)
    expect(await screen.findByRole('tab', { name: /version/i })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Version', 'AI assist', 'Translation', 'AI agents', 'Appearance', 'Sync & backup', 'Local address', 'Start & menu',
    ])
  })

  it('opens on AI assist when a "No AI model" hint asks for it', async () => {
    vi.spyOn(api, 'getSettings').mockResolvedValue(managedStatus())
    render(<SettingsModal initialTab="ai" onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)
    expect(await screen.findByRole('tab', { name: /ai assist/i })).toHaveAttribute('aria-selected', 'true')
  })

  it('shows the version on its tab, with no Save button', async () => {
    vi.spyOn(api, 'getSettings').mockResolvedValue(managedStatus())
    vi.spyOn(api, 'updateStatus').mockResolvedValue({
      supported: true, state: 'idle', currentVersion: '1.2.3', versionLabel: 'v1.2.3', latestVersion: null,
      updateAvailable: false, downloadable: false, buildMissing: false, installVersion: null, progress: 0, lastCheckedAt: null,
      notes: '', htmlUrl: null, error: null,
    })
    render(<SettingsModal initialTab="version" onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)
    expect(await screen.findByRole('tab', { name: /version/i })).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByText('v1.2.3')).toBeInTheDocument()
    // Nothing on Version is part of the Save form, so no Save button here.
    expect(screen.queryByRole('button', { name: /^Save$/i })).not.toBeInTheDocument()
  })

  it('hides tabs with nothing to set on a server build, and names the variables that turn AI on', async () => {
    vi.spyOn(api, 'getSettings').mockResolvedValue({
      managed: false,
      editable_keys: [],
      settings: managedStatus().settings,
      translate: { configured: false },
      llm: { configured: false },
    })
    render(<SettingsModal initialTab="ai" onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)
    expect(await screen.findByRole('tab', { name: /ai assist/i })).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByRole('tab', { name: /local address/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /start & menu/i })).not.toBeInTheDocument()
    // Only the file backup is there, so the tab says only that.
    expect(screen.getByRole('tab', { name: /^backup$/i })).toBeInTheDocument()
    expect(screen.getByText('LLM_PROVIDER')).toBeInTheDocument()
    expect(screen.getByText('LLM_MODEL')).toBeInTheDocument()
  })

  it('shows a read-only note when settings are env-managed (server build)', async () => {
    vi.spyOn(api, 'getSettings').mockResolvedValue({
      managed: false,
      editable_keys: [],
      settings: managedStatus().settings,
      translate: { configured: true },
      llm: { configured: false },
    })
    render(<SettingsModal onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)
    await openTab(/translation/i)
    expect(await screen.findByText(/controlled by the server's environment/i)).toBeInTheDocument()
  })

  it('offers every provider in the dropdown + the backup folder', async () => {
    vi.spyOn(api, 'getSettings').mockResolvedValue(managedStatus())
    render(<SettingsModal onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)
    await openTab(/translation/i)
    const select = await screen.findByLabelText(/Translation provider/i)
    const labels = Array.from(select.querySelectorAll('option')).map((o) => o.textContent)
    expect(labels).toEqual(expect.arrayContaining([
      expect.stringMatching(/Off/),
      expect.stringMatching(/DeepL/),
      expect.stringMatching(/Google/),
      expect.stringMatching(/Azure/),
      expect.stringMatching(/local \(Docker/i),
      expect.stringMatching(/remote URL/i),
    ]))
    // The folder + both manual backup actions live on the Sync tab.
    await openTab(/sync/i)
    expect(screen.getByLabelText(/Backup folder/i)).toBeInTheDocument()
    // The whole-set backup (a zip, one file per resume) and the single-resume
    // copy are distinct actions and both need to be reachable.
    expect(screen.getByRole('button', { name: /export all resumes/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /save this resume to a file/i })).toBeInTheDocument()
  })

  it('downloads a portable copy of the open resume from "Save this resume to a file"', async () => {
    resetStore()
    useStore.setState({ data: { ...emptyStore(), resume: makeResume() }, hasData: true })
    vi.spyOn(api, 'getSettings').mockResolvedValue(managedStatus())
    const spy = vi.spyOn(backup, 'downloadBackup').mockResolvedValue()
    render(<SettingsModal onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)
    await openTab(/sync/i)
    await userEvent.click(await screen.findByRole('button', { name: /save this resume to a file/i }))
    expect(spy).toHaveBeenCalledOnce()
  })

  it('"Export all resumes" downloads the whole-set zip', async () => {
    resetStore()
    useStore.setState({ data: { ...emptyStore(), resume: makeResume() }, hasData: true })
    vi.spyOn(api, 'getSettings').mockResolvedValue(managedStatus())
    const spy = vi.spyOn(api, 'exportBackupZip').mockResolvedValue()
    render(<SettingsModal onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)
    await openTab(/sync/i)
    await userEvent.click(await screen.findByRole('button', { name: /export all resumes/i }))
    expect(spy).toHaveBeenCalledOnce()
  })

  it('saves a DeepL key', async () => {
    vi.spyOn(api, 'getSettings').mockResolvedValue(managedStatus())
    const saveSpy = vi.spyOn(api, 'saveSettings').mockResolvedValue(managedStatus({ translate_provider: 'deepl', deepl_api_key_set: true }))
    const onChanged = vi.fn()
    render(<SettingsModal onClose={() => {}} onChanged={onChanged} onUnauthorized={() => {}} />)

    await openTab(/translation/i)
    await userEvent.selectOptions(await screen.findByLabelText(/Translation provider/i), 'deepl')
    fireEvent.change(screen.getByLabelText(/DeepL API key/i), { target: { value: 'my-deepl-key:fx' } })
    await userEvent.click(screen.getByRole('button', { name: /^Save$/i }))

    await waitFor(() => expect(saveSpy).toHaveBeenCalled())
    expect(saveSpy.mock.calls[0][0]).toMatchObject({ translate_provider: 'deepl', deepl_api_key: 'my-deepl-key:fx' })
    expect(onChanged).toHaveBeenCalled()
    expect(await screen.findByText('Saved.')).toBeInTheDocument()
  })

  it('saves Azure with key + region', async () => {
    vi.spyOn(api, 'getSettings').mockResolvedValue(managedStatus())
    const saveSpy = vi.spyOn(api, 'saveSettings').mockResolvedValue(managedStatus({ translate_provider: 'azure', azure_api_key_set: true, azure_region: 'westeurope' }))
    render(<SettingsModal onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)

    await openTab(/translation/i)
    await userEvent.selectOptions(await screen.findByLabelText(/Translation provider/i), 'azure')
    fireEvent.change(screen.getByLabelText(/Azure API key/i), { target: { value: 'akey' } })
    fireEvent.change(screen.getByLabelText(/Azure region/i), { target: { value: 'westeurope' } })
    await userEvent.click(screen.getByRole('button', { name: /^Save$/i }))

    await waitFor(() => expect(saveSpy).toHaveBeenCalled())
    expect(saveSpy.mock.calls[0][0]).toMatchObject({ translate_provider: 'azure', azure_api_key: 'akey', azure_region: 'westeurope' })
  })

  it('saves a remote LibreTranslate URL', async () => {
    vi.spyOn(api, 'getSettings').mockResolvedValue(managedStatus())
    const saveSpy = vi.spyOn(api, 'saveSettings').mockResolvedValue(managedStatus({ translate_provider: 'libretranslate', libretranslate_url: 'https://lt.example.com' }))
    render(<SettingsModal onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)

    await openTab(/translation/i)
    await userEvent.selectOptions(await screen.findByLabelText(/Translation provider/i), 'libre_remote')
    fireEvent.change(screen.getByLabelText(/LibreTranslate URL/i), { target: { value: 'https://lt.example.com' } })
    await userEvent.click(screen.getByRole('button', { name: /^Save$/i }))

    await waitFor(() => expect(saveSpy).toHaveBeenCalled())
    expect(saveSpy.mock.calls[0][0]).toMatchObject({
      translate_provider: 'libretranslate', translate_docker: false, libretranslate_url: 'https://lt.example.com',
    })
  })

  it('shows Docker controls for the local LibreTranslate option', async () => {
    vi.spyOn(api, 'getSettings').mockResolvedValue(managedStatus())
    const dockerSpy = vi.spyOn(api, 'translateDocker').mockResolvedValue({ ok: true, available: true, message: 'started' })
    render(<SettingsModal onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)

    await openTab(/translation/i)
    await userEvent.selectOptions(await screen.findByLabelText(/Translation provider/i), 'libre_docker')
    await userEvent.click(await screen.findByRole('button', { name: /^Start$/i }))

    await waitFor(() => expect(dockerSpy).toHaveBeenCalledWith('start'))
    expect(await screen.findByText('started')).toBeInTheDocument()
  })

  it('"Save and test" saves the pending form BEFORE testing it', async () => {
    // The probe posts the form, but some providers ignore it and read the
    // server's live config (the `llm` translator borrows the SAVED summarize
    // settings) — so a result is only trustworthy if the config is saved first.
    const order: string[] = []
    vi.spyOn(api, 'getSettings').mockResolvedValue(managedStatus())
    const saveSpy = vi.spyOn(api, 'saveSettings').mockImplementation(async () => {
      order.push('save')
      return managedStatus({ translate_provider: 'deepl', deepl_api_key_set: true })
    })
    const testSpy = vi.spyOn(api, 'testTranslate').mockImplementation(async () => {
      order.push('test')
      return { reachable: true, message: 'Working — "Hello" → "Hei"' }
    })
    render(<SettingsModal onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)

    await openTab(/translation/i)
    await userEvent.selectOptions(await screen.findByLabelText(/Translation provider/i), 'deepl')
    fireEvent.change(screen.getByLabelText(/DeepL API key/i), { target: { value: 'k:fx' } })
    await userEvent.click(screen.getByRole('button', { name: /Save and test/i }))

    await waitFor(() => expect(testSpy).toHaveBeenCalled())
    expect(order).toEqual(['save', 'test'])
    expect(saveSpy.mock.calls[0][0]).toMatchObject({ translate_provider: 'deepl', deepl_api_key: 'k:fx' })
    expect(testSpy.mock.calls[0][0]).toMatchObject({ translate_provider: 'deepl' })
    expect(await screen.findByText(/Working/)).toBeInTheDocument()
  })

  it('reports a failed save instead of testing anyway', async () => {
    vi.spyOn(api, 'getSettings').mockResolvedValue(managedStatus())
    vi.spyOn(api, 'saveSettings').mockRejectedValue(new Error('disk full'))
    const testSpy = vi.spyOn(api, 'testTranslate').mockResolvedValue({ reachable: true, message: 'Working' })
    render(<SettingsModal onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)

    await openTab(/translation/i)
    await userEvent.selectOptions(await screen.findByLabelText(/Translation provider/i), 'deepl')
    await userEvent.click(screen.getByRole('button', { name: /Save and test/i }))

    expect(await screen.findByText(/Could not save: disk full/i)).toBeInTheDocument()
    // Never probed — a "Working" here would describe config that isn't stored.
    expect(testSpy).not.toHaveBeenCalled()
  })

  it('saves the Anthropic AI-assist provider with its key', async () => {
    vi.spyOn(api, 'getSettings').mockResolvedValue(managedStatus())
    const saveSpy = vi.spyOn(api, 'saveSettings').mockResolvedValue(
      managedStatus({ llm_provider: 'anthropic', llm_anthropic_api_key_set: true }))
    render(<SettingsModal onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)

    await openTab(/ai assist/i)
    await userEvent.selectOptions(await screen.findByLabelText(/AI assist provider/i), 'anthropic')
    await userEvent.type(screen.getByLabelText(/Anthropic API key/i), 'sk-ant-123')
    await userEvent.type(screen.getByLabelText(/AI assist model/i), 'claude-haiku-4-5')
    await userEvent.click(screen.getByRole('button', { name: /^Save$/i }))

    await waitFor(() => expect(saveSpy).toHaveBeenCalled())
    expect(saveSpy.mock.calls[0][0]).toMatchObject({
      llm_provider: 'anthropic', llm_anthropic_api_key: 'sk-ant-123', llm_model: 'claude-haiku-4-5',
    })
  })

  /**
   * The advanced assists are gated on this checkbox, so two things must hold:
   * a recognised frontier model id pre-ticks it (nobody should have to know the
   * feature exists to get it), and it reaches the server as `llm_high_end`.
   */
  it('suggests the high-end flag from the model name and saves it', async () => {
    vi.spyOn(api, 'getSettings').mockResolvedValue(managedStatus())
    const saveSpy = vi.spyOn(api, 'saveSettings').mockResolvedValue(managedStatus())
    render(<SettingsModal onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)

    await openTab(/ai assist/i)
    await userEvent.selectOptions(await screen.findByLabelText(/AI assist provider/i), 'anthropic')
    const highEnd = screen.getByRole('checkbox', { name: /high-end model/i })
    expect(highEnd).not.toBeChecked()

    await userEvent.type(screen.getByLabelText(/AI assist model/i), 'claude-opus-4-5')
    expect(highEnd).toBeChecked()

    await userEvent.click(screen.getByRole('button', { name: /^Save$/i }))
    await waitFor(() => expect(saveSpy).toHaveBeenCalled())
    expect(saveSpy.mock.calls[0][0]).toMatchObject({ llm_high_end: true })
  })

  it('keeps the user\'s high-end choice once they set it', async () => {
    vi.spyOn(api, 'getSettings').mockResolvedValue(managedStatus())
    const saveSpy = vi.spyOn(api, 'saveSettings').mockResolvedValue(managedStatus())
    render(<SettingsModal onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)

    await openTab(/ai assist/i)
    await userEvent.selectOptions(await screen.findByLabelText(/AI assist provider/i), 'compat')
    // Tick it for a model the heuristic can't recognise (a private endpoint),
    // then keep typing: the suggestion must not undo the explicit choice.
    const highEnd = screen.getByRole('checkbox', { name: /high-end model/i })
    await userEvent.click(highEnd)
    await userEvent.type(screen.getByLabelText(/AI assist model/i), 'internal-model-v2')
    expect(highEnd).toBeChecked()

    await userEvent.click(screen.getByRole('button', { name: /^Save$/i }))
    await waitFor(() => expect(saveSpy).toHaveBeenCalled())
    expect(saveSpy.mock.calls[0][0]).toMatchObject({ llm_high_end: true })
  })

  it('picks the backup folder by browsing instead of pasting', async () => {
    vi.spyOn(api, 'getSettings').mockResolvedValue(managedStatus())
    const browseSpy = vi.spyOn(api, 'browseFolders').mockResolvedValue({
      path: '/home/you', parent: '/home', home: '/home/you', sep: '/',
      entries: [{ name: 'Dropbox', path: '/home/you/Dropbox' }],
    })
    render(<SettingsModal onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)

    await openTab(/sync/i)
    await userEvent.click(await screen.findByRole('button', { name: /Browse/i }))
    // Descend into a subfolder, then commit the current directory.
    await userEvent.click(await screen.findByRole('button', { name: /Dropbox/i }))
    await waitFor(() => expect(browseSpy).toHaveBeenCalledWith('/home/you/Dropbox'))
    await userEvent.click(screen.getByRole('button', { name: /Use this folder/i }))

    expect((screen.getByLabelText(/Backup folder/i) as HTMLInputElement).value).toBe('/home/you')
  })

  // ── Local address ─────────────────────────────────────────────────────────

  it('offers a .localhost name and saves it without asking for any setup', async () => {
    vi.spyOn(api, 'getSettings').mockResolvedValue(managedStatus())
    const statusSpy = vi.spyOn(api, 'hostnameStatus').mockResolvedValue({
      hostname: 'resumestudio.localhost', file: '/etc/hosts', automatic: true,
      installed: true, managed: false, writable: false, manualCommand: '', note: null,
    })
    const saveSpy = vi.spyOn(api, 'saveSettings').mockResolvedValue(
      managedStatus({ local_hostname: 'resumestudio.localhost' }))
    render(<SettingsModal onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)

    await openTab(/local address/i)
    await userEvent.click(await screen.findByRole('radio', { name: /resumestudio\.localhost/i }))
    await waitFor(() => expect(statusSpy).toHaveBeenCalledWith('resumestudio.localhost'))
    // An automatic name offers no Set-up button, because there is nothing to do.
    expect(screen.queryByRole('button', { name: /Set up/i })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /^Save$/i }))
    await waitFor(() => expect(saveSpy).toHaveBeenCalled())
    expect(saveSpy.mock.calls[0][0]).toMatchObject({ local_hostname: 'resumestudio.localhost' })
  })

  /**
   * The `.local` route edits a system file, so the panel has to say what it
   * will do, offer the manual command as an alternative, and report the outcome
   * of the elevation prompt honestly — including a refusal.
   */
  it('offers to install a .local name, and reports a declined elevation prompt', async () => {
    vi.spyOn(api, 'getSettings').mockResolvedValue(managedStatus({ local_hostname: 'resumestudio.local' }))
    const notInstalled = {
      hostname: 'resumestudio.local', file: '/etc/hosts', automatic: false,
      installed: false, managed: false, writable: false,
      manualCommand: 'echo "127.0.0.1\tresumestudio.local" | sudo tee -a /etc/hosts', note: null,
    }
    vi.spyOn(api, 'hostnameStatus').mockResolvedValue(notInstalled)
    const setupSpy = vi.spyOn(api, 'hostnameSetup').mockResolvedValue({
      ok: false, message: 'The administrator prompt was refused or failed.', status: notInstalled,
    })
    render(<SettingsModal onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)

    await openTab(/local address/i)
    expect(await screen.findByText('/etc/hosts')).toBeInTheDocument()
    // The do-it-yourself command is offered up front, not only after a failure.
    expect(screen.getByText(/sudo tee -a/)).toBeInTheDocument()

    await userEvent.click(await screen.findByRole('button', { name: /Set up resumestudio\.local/i }))
    await waitFor(() => expect(setupSpy).toHaveBeenCalledWith('install', 'resumestudio.local'))
    expect(await screen.findByText(/administrator prompt was refused/i)).toBeInTheDocument()
  })

  it('offers to remove only an entry this app added', async () => {
    vi.spyOn(api, 'getSettings').mockResolvedValue(managedStatus({ local_hostname: 'resumestudio.local' }))
    // Installed, but by hand — ours to report, not ours to delete.
    vi.spyOn(api, 'hostnameStatus').mockResolvedValue({
      hostname: 'resumestudio.local', file: '/etc/hosts', automatic: false,
      installed: true, managed: false, writable: false, manualCommand: 'x', note: null,
    })
    render(<SettingsModal onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)

    await openTab(/local address/i)
    expect(await screen.findByText(/is in\s+your hosts file/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Remove the entry/i })).not.toBeInTheDocument()
  })

  describe('a build that cannot install its own updates', () => {
    /** What `/api/update/status` reports anywhere but the desktop launcher. */
    const hosted = () => ({
      supported: false, state: 'idle' as const, currentVersion: '1.0.2', versionLabel: 'v1.0.2',
      latestVersion: null, updateAvailable: false, downloadable: false, buildMissing: false, installVersion: null, progress: 0,
      lastCheckedAt: null, notes: '', htmlUrl: null, error: null,
    })

    const asOwner = () => {
      vi.spyOn(api, 'getSettings').mockResolvedValue(managedStatus())
      vi.spyOn(api, 'updateStatus').mockResolvedValue(hosted())
      vi.spyOn(api, 'me').mockResolvedValue({
        user_id: 'u9', name: 'Root', role: 'owner', service: false, mode: 'accounts',
      })
    }

    it('reports an available release and how this deployment takes it', async () => {
      asOwner()
      const check = vi.spyOn(api, 'checkForUpdateOnly').mockResolvedValue({
        current: '1.0.2', latest: '1.1.0', update_available: true, notes: '', installable: false,
      })
      render(<SettingsModal initialTab="version" onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)

      await userEvent.click(await screen.findByRole('button', { name: /check for updates/i }))
      await waitFor(() => expect(check).toHaveBeenCalled())

      expect(await screen.findByText(/Version v1\.1\.0 is available/)).toBeInTheDocument()
      expect(screen.getByText(/pull the new release on the server and restart it/i)).toBeInTheDocument()
      // A server must never rewrite its own files, so there is nothing to press.
      expect(screen.queryByRole('button', { name: /^install/i })).not.toBeInTheDocument()
    })

    it('says so when there is nothing newer', async () => {
      asOwner()
      vi.spyOn(api, 'checkForUpdateOnly').mockResolvedValue({
        current: '1.0.2', latest: '1.0.2', update_available: false, notes: '', installable: false,
      })
      render(<SettingsModal initialTab="version" onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)

      await userEvent.click(await screen.findByRole('button', { name: /check for updates/i }))
      expect(await screen.findByText(/on the latest version/i)).toBeInTheDocument()
    })

    it('reports a failed check as an alert, not as "up to date"', async () => {
      asOwner()
      vi.spyOn(api, 'checkForUpdateOnly').mockRejectedValue(
        new ServerError(502, 'Could not reach the release feed.'),
      )
      render(<SettingsModal initialTab="version" onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)

      await userEvent.click(await screen.findByRole('button', { name: /check for updates/i }))
      expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach the release feed.')
      expect(screen.queryByText(/on the latest version/i)).not.toBeInTheDocument()
    })

    it('hides the check from a member — the route is owner-only', async () => {
      vi.spyOn(api, 'getSettings').mockResolvedValue(managedStatus())
      vi.spyOn(api, 'updateStatus').mockResolvedValue(hosted())
      vi.spyOn(api, 'me').mockResolvedValue({
        user_id: 'u1', name: 'Jane', role: 'member', service: false, mode: 'accounts',
      })
      render(<SettingsModal initialTab="version" onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)

      expect(await screen.findByText('v1.0.2')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /check for updates/i })).not.toBeInTheDocument()
    })
  })

  describe('a web-host package that updates itself', () => {
    const selfUpdating = (over: Partial<UpdateStatus> = {}): UpdateStatus => ({
      supported: true, state: 'uptodate', currentVersion: '1.3.0', versionLabel: 'v1.3.0',
      latestVersion: '1.3.0', updateAvailable: false, downloadable: false, buildMissing: false, installVersion: null, progress: 0,
      lastCheckedAt: null, notes: '', htmlUrl: null, error: null,
      unavailableReason: null, autoInstall: { enabled: false }, rollbackVersion: '1.2.15', ...over,
    })
    const as = (role: 'owner' | 'member', status: UpdateStatus) => {
      vi.spyOn(api, 'getSettings').mockResolvedValue(managedStatus())
      vi.spyOn(api, 'updateStatus').mockResolvedValue(status)
      vi.spyOn(api, 'me').mockResolvedValue({ user_id: 'u9', name: 'X', role, service: false, mode: 'accounts' })
    }

    it('turns automatic installs on from the checkbox', async () => {
      as('owner', selfUpdating())
      const set = vi.spyOn(api, 'setAutoUpdate').mockResolvedValue(selfUpdating({ autoInstall: { enabled: true } }))
      render(<SettingsModal initialTab="version" onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)

      const box = await screen.findByRole('checkbox', { name: /install new versions automatically/i })
      expect(box).not.toBeChecked()
      await userEvent.click(box)
      expect(set).toHaveBeenCalledWith(true)
      await waitFor(() => expect(box).toBeChecked())
    })

    it('goes back to the previous version only after confirming', async () => {
      as('owner', selfUpdating())
      const back = vi.spyOn(api, 'rollbackUpdate').mockResolvedValue(undefined)
      render(<SettingsModal initialTab="version" onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)

      await userEvent.click(await screen.findByRole('button', { name: 'Go back to v1.2.15' }))
      await resolveConfirm('cancel')
      expect(back).not.toHaveBeenCalled()
      await userEvent.click(screen.getByRole('button', { name: 'Go back to v1.2.15' }))
      await resolveConfirm('confirm')
      await waitFor(() => expect(back).toHaveBeenCalledOnce())
    })

    it('shows a member the version and nothing to press', async () => {
      as('member', selfUpdating({ state: 'available', updateAvailable: true, downloadable: true, latestVersion: '1.4.0', installVersion: '1.4.0' }))
      render(<SettingsModal initialTab="version" onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)

      expect(await screen.findByText(/owner of this server installs updates/i)).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /install v1\.4\.0/i })).not.toBeInTheDocument()
      expect(screen.queryByRole('checkbox', { name: /automatically/i })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /go back/i })).not.toBeInTheDocument()
    })

    it('says why a package cannot update itself here', async () => {
      as('owner', selfUpdating({
        supported: false, autoInstall: null, rollbackVersion: null,
        unavailableReason: 'The app cannot write to its own folder, so it cannot install a new version there.',
      }))
      render(<SettingsModal initialTab="version" onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)
      expect(await screen.findByText(/cannot write to its own folder/i)).toBeInTheDocument()
      expect(screen.queryByRole('checkbox', { name: /automatically/i })).not.toBeInTheDocument()
    })
  })

  it('pins a port when automatic selection is turned off', async () => {
    vi.spyOn(api, 'getSettings').mockResolvedValue(managedStatus())
    const saveSpy = vi.spyOn(api, 'saveSettings').mockResolvedValue(managedStatus({ local_port: 1923 }))
    render(<SettingsModal onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)

    await openTab(/local address/i)
    await userEvent.click(await screen.findByRole('checkbox', { name: /Choose automatically/i }))
    const port = await screen.findByLabelText(/Fixed port/i)
    expect((port as HTMLInputElement).value).toBe('1923')

    await userEvent.click(screen.getByRole('button', { name: /^Save$/i }))
    await waitFor(() => expect(saveSpy).toHaveBeenCalled())
    expect(saveSpy.mock.calls[0][0]).toMatchObject({ local_port: 1923 })
  })

  /**
   * The narrow-width tab popout lives INSIDE this dialog, so its Escape only
   * means anything in the real composition: `useDialog` binds the dialog's own
   * Escape to the CARD and stops propagation there, which swallows any listener
   * bound further out — Escape closed the entire Settings dialog while the tab
   * list sat open on top of it. Escape must close the innermost open thing
   * first, then the dialog on a second press.
   *
   * The burger is driven directly rather than through a role query: jsdom has
   * no media-query support, so it applies the base `.sm-burger { display: none }`
   * and the control has no accessible name there. What is under test — which
   * listener sees the keydown on the way up — is DOM propagation, and that does
   * not depend on the viewport. The narrow layout itself is verified in a real
   * browser.
   */
  it('Escape closes the open tab popout without closing the whole dialog', async () => {
    vi.spyOn(api, 'getSettings').mockResolvedValue(managedStatus())
    const onClose = vi.fn()
    const { container } = render(
      <SettingsModal onClose={onClose} onChanged={() => {}} onUnauthorized={() => {}} />,
    )
    await screen.findByRole('tab', { name: /version/i })

    const burger = container.querySelector('.sm-burger') as HTMLElement
    fireEvent.click(burger)
    expect(burger).toHaveAttribute('aria-expanded', 'true')

    // From the focused tab, exactly as a keyboard user would press it.
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape', bubbles: true })
    expect(burger).toHaveAttribute('aria-expanded', 'false')
    expect(onClose).not.toHaveBeenCalled()

    // With the popout shut, Escape belongs to the dialog again.
    fireEvent.keyDown(container.querySelector('.sm-card')!, { key: 'Escape', bubbles: true })
    expect(onClose).toHaveBeenCalled()
  })
})

// The Version tab read the status once, at the Install click, and then sat on
// "Downloading… 0%" until the app restarted. It follows the install now.
describe('<SettingsModal> — following an install', () => {
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

  const upd = (over: Partial<UpdateStatus>): UpdateStatus => ({
    supported: true, state: 'available', currentVersion: '1.2.3', versionLabel: 'v1.2.3', latestVersion: '1.2.4',
    updateAvailable: true, downloadable: true, buildMissing: false, installVersion: '1.2.4', progress: 0, lastCheckedAt: null,
    notes: '', htmlUrl: null, error: null, ...over,
  })

  it('shows the download\u2019s progress as it comes in, then the install', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.spyOn(api, 'getSettings').mockResolvedValue(managedStatus())
    // The server's state is what the TEST last set, not the n-th call's: the
    // fake clock also runs with real time, so a slow runner fits extra polls
    // into any await and a list consumed per call skips the reading asserted on.
    let server = upd({})
    vi.spyOn(api, 'updateStatus').mockImplementation(() => Promise.resolve(server))
    vi.spyOn(api, 'updateProbe').mockImplementation(() => Promise.resolve({ kind: 'status' as const, status: server }))
    vi.spyOn(api, 'installUpdate').mockImplementation(() => {
      server = upd({ state: 'downloading', progress: 0 })
      return Promise.resolve(undefined as never)
    })
    render(<SettingsModal initialTab="version" onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)
    await userEvent.click(await screen.findByRole('button', { name: /install v1\.2\.4/i }))
    expect(await screen.findByText('Starting the download…')).toBeInTheDocument()
    expect(screen.queryByText(/0%/)).not.toBeInTheDocument()
    server = upd({ state: 'downloading', progress: 0.6 })
    await vi.advanceTimersByTimeAsync(1_100)
    expect(await screen.findByText('Downloading update… 60%')).toBeInTheDocument()
    server = upd({ state: 'applying', progress: 1 })
    await vi.advanceTimersByTimeAsync(1_100)
    expect(await screen.findByText(/Installing — the app will restart/)).toBeInTheDocument()
  })

  it('keeps showing the install while the app restarts and does not answer', async () => {
    // A desktop owner saw "This build doesn't update itself" right after the
    // download reached 100%: updateStatus answers an unreachable server with an
    // unsupported stand-in, and the server is down while the update is applied.
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.spyOn(api, 'getSettings').mockResolvedValue(managedStatus())
    let up = true
    vi.spyOn(api, 'updateStatus').mockImplementation(() =>
      Promise.resolve(up ? upd({ state: 'applying', progress: 1 }) : { ...upd({}), supported: false }))
    vi.spyOn(api, 'updateProbe').mockImplementation(() =>
      Promise.resolve(up ? { kind: 'status' as const, status: upd({ state: 'applying', progress: 1 }) } : { kind: 'down' as const }))
    render(<SettingsModal initialTab="version" onClose={() => {}} onChanged={() => {}} onUnauthorized={() => {}} />)
    expect(await screen.findByText(/Installing — the app will restart/)).toBeInTheDocument()
    up = false
    await vi.advanceTimersByTimeAsync(3_500)
    expect(screen.getByText(/Installing — the app will restart/)).toBeInTheDocument()
    expect(screen.queryByText(/doesn.t update itself/)).not.toBeInTheDocument()
  })
})
