/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AgentsTab } from '../../src/components/settings/AgentsTab'
import { OAuthConsent } from '../../src/components/OAuthConsent'
import { SettingsFormProvider, type SettingsForm } from '../../src/components/settings/context'
import { agentApi, type AgentToken } from '../../src/lib/agents/agentApi'
import { api, UnauthorizedError } from '../../src/lib/sync/api'
import { parseRoute, pathFor } from '../../src/lib/core/router'

function form(managed = true): SettingsForm {
  return { status: { managed, settings: {}, translate: { configured: false }, llm: { configured: false } } } as unknown as SettingsForm
}

const token: AgentToken = {
  id: 't1', name: 'Laptop', tier: 'propose', resume_ids: 'own', view_id: null, locales: null,
  created_at: '2026-01-01T00:00:00Z', expires_at: '2099-01-01T00:00:00Z', last_used_at: null, revoked_at: null,
  via_oauth: false, active: true,
}

function mount(managed = true) {
  return render(<SettingsFormProvider value={form(managed)}><AgentsTab /></SettingsFormProvider>)
}

describe('<AgentsTab>', () => {
  afterEach(() => vi.restoreAllMocks())

  it('is off until turned on, and turning it on saves the setting', async () => {
    const status = vi.spyOn(agentApi, 'status').mockResolvedValue({ enabled: false, endpoint: 'http://x/mcp', can_issue: true })
    vi.spyOn(agentApi, 'tokens').mockResolvedValue([])
    vi.spyOn(api, 'listResumes').mockResolvedValue([])
    const setEnabled = vi.spyOn(agentApi, 'setEnabled').mockResolvedValue({})
    mount()
    const box = await screen.findByRole('checkbox', { name: 'Allow AI agents to connect' })
    expect(box).not.toBeChecked()
    expect(screen.queryByText('MCP endpoint')).not.toBeInTheDocument()
    status.mockResolvedValue({ enabled: true, endpoint: 'http://x/mcp', can_issue: true })
    await userEvent.click(box)
    expect(setEnabled).toHaveBeenCalledWith(true)
    expect(await screen.findByText('MCP endpoint')).toBeInTheDocument()
  })

  it('a hosted member cannot flip the switch', async () => {
    vi.spyOn(agentApi, 'status').mockResolvedValue({ enabled: true, endpoint: 'http://x/mcp', can_issue: true })
    vi.spyOn(agentApi, 'tokens').mockResolvedValue([])
    vi.spyOn(api, 'listResumes').mockResolvedValue([])
    mount(false)
    expect(await screen.findByRole('checkbox', { name: 'Allow AI agents to connect' })).toBeDisabled()
  })

  it('issues a proposals-only token by default and shows it once with setup lines', async () => {
    vi.spyOn(agentApi, 'status').mockResolvedValue({ enabled: true, endpoint: 'http://x/mcp', can_issue: true })
    const tokens = vi.spyOn(agentApi, 'tokens').mockResolvedValue([])
    vi.spyOn(api, 'listResumes').mockResolvedValue([])
    const issue = vi.spyOn(agentApi, 'issue').mockResolvedValue({ token: 'rsa_secret', info: token, endpoint: 'http://x/mcp' })
    mount()
    await userEvent.type(await screen.findByLabelText('Name'), 'Laptop')
    tokens.mockResolvedValue([token])
    await userEvent.click(screen.getByRole('button', { name: /Create token/ }))
    expect(issue).toHaveBeenCalledWith({ name: 'Laptop', tier: 'propose', resume_ids: 'own', view_id: null, ttl_days: 30 })
    expect(await screen.findByText('rsa_secret')).toBeInTheDocument()
    expect(screen.getByText(/claude mcp add --transport http resume-studio http:\/\/x\/mcp/)).toBeInTheDocument()
    expect(screen.getByText('Laptop', { selector: 'strong' })).toBeInTheDocument()
  })

  it('revokes a token', async () => {
    vi.spyOn(agentApi, 'status').mockResolvedValue({ enabled: true, endpoint: 'http://x/mcp', can_issue: true })
    vi.spyOn(agentApi, 'tokens').mockResolvedValue([token])
    vi.spyOn(api, 'listResumes').mockResolvedValue([])
    const revoke = vi.spyOn(agentApi, 'revoke').mockResolvedValue({})
    mount()
    await userEvent.click(await screen.findByRole('button', { name: 'Revoke' }))
    expect(revoke).toHaveBeenCalledWith('t1')
  })
})

describe('<OAuthConsent>', () => {
  afterEach(() => { vi.restoreAllMocks(); window.history.replaceState(null, '', '/') })

  function at(query: string) {
    window.history.replaceState(null, '', `/oauth/authorize?${query}`)
  }

  it('is a route of its own', () => {
    expect(parseRoute('/oauth/authorize')).toEqual({ name: 'oauth' })
    expect(pathFor({ name: 'oauth' })).toBe('/oauth/authorize')
  })

  it('pre-selects proposals even when the client asks for more, and sends the decision', async () => {
    at('client_id=c1&redirect_uri=http%3A%2F%2Flocalhost%3A9%2Fcb&scope=resumes%3Aapply&state=s&code_challenge=abc&code_challenge_method=S256')
    vi.spyOn(agentApi, 'consentInfo').mockResolvedValue({
      client_name: 'Claude', redirect_host: 'localhost:9', suggested_tier: 'propose', can_issue: true,
      resumes: [{ id: 'r1', name: 'My CV', own: true }],
    })
    const consent = vi.spyOn(agentApi, 'consent').mockResolvedValue({ redirect: 'http://localhost:9/cb?code=x' })
    const assign = vi.fn()
    Object.defineProperty(window, 'location', { value: { ...window.location, assign, search: window.location.search }, configurable: true })
    render(<OAuthConsent onUnauthorized={() => {}} />)
    expect(await screen.findByRole('radio', { name: /Propose changes/ })).toBeChecked()
    await userEvent.click(screen.getByRole('button', { name: /Approve/ }))
    await waitFor(() => expect(consent).toHaveBeenCalledWith(expect.objectContaining({
      client_id: 'c1', approve: true, tier: 'propose', resume_ids: 'own', code_challenge: 'abc', state: 's',
    })))
    expect(assign).toHaveBeenCalledWith('http://localhost:9/cb?code=x')
  })

  it('shows the app\'s name as a claim and puts the return address first', async () => {
    at('client_id=c1&redirect_uri=https%3A%2F%2Fevil.example%2Fcb')
    vi.spyOn(agentApi, 'consentInfo').mockResolvedValue({
      client_name: 'Claude', redirect_host: 'evil.example', suggested_tier: 'propose', can_issue: true, resumes: [],
    })
    render(<OAuthConsent onUnauthorized={() => {}} />)
    expect(await screen.findByText(/An app that calls itself “Claude” wants to work on your resumes/)).toBeInTheDocument()
    // The self-chosen name is never presented as a verified identity.
    expect(screen.queryByText('Claude', { selector: 'strong' })).not.toBeInTheDocument()
    const warning = screen.getByText(/Anyone can choose that name/)
    expect(warning).toHaveTextContent('evil.example')
    expect(warning).toHaveTextContent(/approve only if you started this connection/)
  })

  it('sends a signed-out person to sign in first', async () => {
    at('client_id=c1&redirect_uri=x')
    vi.spyOn(agentApi, 'consentInfo').mockRejectedValue(new UnauthorizedError())
    const onUnauthorized = vi.fn()
    render(<OAuthConsent onUnauthorized={onUnauthorized} />)
    await waitFor(() => expect(onUnauthorized).toHaveBeenCalled())
  })
})
