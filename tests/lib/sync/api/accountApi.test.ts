/**
 * @vitest-environment jsdom
 *
 * The account client: signing in, the ways back in, your own account and an
 * owner's view of everyone else's. Each call's exact request, the wording a
 * refusal carries (the server's, else a fallback naming the action), and the
 * one memoized answer — "who am I" — being dropped wherever a session changes.
 * A stale identity is what decides whether the editor is read-only.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { api, ServerError, UnauthorizedError } from '../../../../src/lib/sync/api'
import { forgetIdentity } from '../../../../src/lib/sync/api/accountApi'

function res(status: number, body: unknown = {}, headers: Record<string, string> = {}): Response {
  return {
    ok: status >= 200 && status < 300, status, statusText: `HTTP ${status}`,
    json: async () => body,
    headers: new Headers(headers),
  } as unknown as Response
}

function noJson(status: number): Response {
  return {
    ok: false, status, statusText: `HTTP ${status}`,
    json: async () => { throw new SyntaxError('Unexpected end of JSON input') },
    headers: new Headers(),
  } as unknown as Response
}

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  forgetIdentity()
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { vi.unstubAllGlobals() })

const sent = (n = 0) => {
  const [url, init] = fetchMock.mock.calls[n] as [string, RequestInit | undefined]
  return {
    url,
    method: init?.method,
    credentials: init?.credentials,
    body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) as unknown,
  }
}

const ME = { id: 'u1', username: 'kari', role: 'owner' }

/** Prime the identity memo, so a later `me()` shows whether it was dropped. */
async function primeIdentity(): Promise<void> {
  fetchMock.mockResolvedValueOnce(res(200, ME))
  await api.me()
  fetchMock.mockClear()
}

/** After an action, `me()` asks the server again only if the memo was dropped. */
async function identityWasDropped(): Promise<boolean> {
  const before = fetchMock.mock.calls.length
  fetchMock.mockResolvedValueOnce(res(200, { ...ME, username: 'kari2' }))
  await api.me()
  const asked = fetchMock.mock.calls.length > before
  fetchMock.mockReset()
  return asked
}

describe('who am I', () => {
  it('asks once with the session cookie, and answers the same until a session changes', async () => {
    fetchMock.mockResolvedValueOnce(res(200, ME))
    expect(await api.me()).toEqual(ME)
    expect(await api.me()).toEqual(ME)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(sent()).toMatchObject({ url: '/api/auth/me', credentials: 'same-origin' })
  })

  it('is null when nobody is signed in, and when the server is not there', async () => {
    fetchMock.mockResolvedValueOnce(res(401))
    expect(await api.me()).toBeNull()
    forgetIdentity()
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    expect(await api.me()).toBeNull()
  })
})

describe('auth status', () => {
  it('passes the server\'s answer through', async () => {
    const open = { mode: 'open', auth_required: false, bootstrap_available: false }
    fetchMock.mockResolvedValueOnce(res(200, open))
    expect(await api.authStatus()).toEqual(open)
    expect(sent()).toMatchObject({ url: '/api/auth/status', credentials: 'same-origin' })
  })

  it('reads an unhappy or absent server as "accounts, sign-in required", never as open', async () => {
    const unknown = { mode: 'accounts', auth_required: true, bootstrap_available: false }
    fetchMock.mockResolvedValueOnce(res(500))
    expect(await api.authStatus()).toEqual(unknown)
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    expect(await api.authStatus()).toEqual(unknown)
  })
})

describe('signing in and out', () => {
  it('sends the login and password, drops the old identity and returns the new one', async () => {
    await primeIdentity()
    fetchMock.mockResolvedValueOnce(res(200, {}))
    fetchMock.mockResolvedValueOnce(res(200, { ...ME, username: 'ola' }))
    expect(await api.loginWithPassword('ola@example.com', 'pw')).toMatchObject({ username: 'ola' })
    expect(sent(0)).toEqual({ url: '/api/auth/login', method: 'POST', credentials: 'same-origin', body: { login: 'ola@example.com', password: 'pw' } })
    expect(sent(1).url).toBe('/api/auth/me')
  })

  it('shows the server\'s 401 wording verbatim, not a generic "unauthorized"', async () => {
    fetchMock.mockResolvedValueOnce(res(401, { error: 'Wrong username or password.' }))
    const err = await api.loginWithPassword('kari', 'x').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ServerError)
    expect(err).not.toBeInstanceOf(UnauthorizedError)
    expect(err).toMatchObject({ status: 401, message: 'Wrong username or password.' })
    fetchMock.mockResolvedValueOnce(noJson(500))
    await expect(api.loginWithPassword('kari', 'x')).rejects.toThrow('Could not sign in.')
  })

  it('a token login drops the identity only when it worked', async () => {
    await primeIdentity()
    fetchMock.mockResolvedValueOnce(res(500))
    await expect(api.login('t')).rejects.toThrow('Login failed: HTTP 500')
    expect(await identityWasDropped()).toBe(false)
    fetchMock.mockResolvedValueOnce(res(200))
    await api.login('t')
    expect(sent(fetchMock.mock.calls.length - 1)).toMatchObject({ url: '/api/auth/login', body: { token: 't' } })
    expect(await identityWasDropped()).toBe(true)
  })

  it('signing out is a bodiless POST, drops the identity, and never throws', async () => {
    await primeIdentity()
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await expect(api.logout()).resolves.toBeUndefined()
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(init).toMatchObject({ method: 'POST', credentials: 'same-origin' })
    expect(init.body).toBeUndefined()
    expect((init.headers as Record<string, string>)['Content-Type']).toBeUndefined()
    expect(await identityWasDropped()).toBe(true)
  })

  it('the bootstrap sends the code and the first account, and refuses with the server\'s reason', async () => {
    await primeIdentity()
    const input = { code: 'C0DE', username: 'kari', display_name: 'Kari', password: 'pw' }
    fetchMock.mockResolvedValueOnce(res(200, { user: ME, recovery_codes: ['a'] }))
    expect(await api.bootstrap(input)).toEqual({ user: ME, recovery_codes: ['a'] })
    expect(sent(0)).toEqual({ url: '/api/auth/bootstrap', method: 'POST', credentials: 'same-origin', body: input })
    expect(await identityWasDropped()).toBe(true)
    fetchMock.mockResolvedValueOnce(res(403, { error: 'That code has been used.' }))
    await expect(api.bootstrap(input)).rejects.toThrow('That code has been used.')
    fetchMock.mockResolvedValueOnce(noJson(500))
    await expect(api.bootstrap(input)).rejects.toThrow('Could not create the first account.')
  })
})

describe('the ways back in', () => {
  it('asking for a reset resolves whatever the server answers', async () => {
    fetchMock.mockResolvedValueOnce(res(404))
    await expect(api.forgotPassword('nobody')).resolves.toBeUndefined()
    expect(sent()).toMatchObject({ url: '/api/users/forgot', method: 'POST', body: { login: 'nobody' } })
  })

  it('a reset link sends the token and password, drops the identity, and refuses with a reason', async () => {
    await primeIdentity()
    fetchMock.mockResolvedValueOnce(res(200))
    await api.resetPassword('tok', 'pw')
    expect(sent(0)).toMatchObject({ url: '/api/users/reset', method: 'POST', body: { token: 'tok', password: 'pw' } })
    expect(await identityWasDropped()).toBe(true)
    fetchMock.mockResolvedValueOnce(res(400, { error: 'That link has expired.' }))
    await expect(api.resetPassword('tok', 'pw')).rejects.toThrow('That link has expired.')
    fetchMock.mockResolvedValueOnce(noJson(500))
    await expect(api.resetPassword('tok', 'pw')).rejects.toThrow('Could not reset the password.')
  })

  it('a recovery code returns the fresh set to show, and none rather than a crash when absent', async () => {
    await primeIdentity()
    fetchMock.mockResolvedValueOnce(res(200, { recovery_codes: ['x1', 'x2'] }))
    expect(await api.recoverWithCode('kari', 'old', 'pw')).toEqual(['x1', 'x2'])
    expect(sent(0)).toMatchObject({ url: '/api/users/recover', method: 'POST', body: { login: 'kari', code: 'old', password: 'pw' } })
    expect(await identityWasDropped()).toBe(true)
    fetchMock.mockResolvedValueOnce(res(200, {}))
    expect(await api.recoverWithCode('kari', 'old', 'pw')).toEqual([])
  })

  it('a refused recovery code throws and keeps the identity', async () => {
    await primeIdentity()
    fetchMock.mockResolvedValueOnce(res(400, { error: 'That code is not valid.' }))
    await expect(api.recoverWithCode('kari', 'bad', 'pw')).rejects.toThrow('That code is not valid.')
    expect(await identityWasDropped()).toBe(false)
    fetchMock.mockResolvedValueOnce(noJson(500))
    await expect(api.recoverWithCode('kari', 'bad', 'pw')).rejects.toThrow('Could not use that recovery code.')
  })

  it('reads an invitation without spending it, escaping the token, and null when it is not valid', async () => {
    fetchMock.mockResolvedValueOnce(res(200, { role: 'member', email: null }))
    expect(await api.inviteInfo('a/b?c')).toEqual({ role: 'member', email: null })
    expect(sent()).toMatchObject({ url: '/api/users/invite/a%2Fb%3Fc', method: 'GET' })
    fetchMock.mockResolvedValueOnce(res(404))
    expect(await api.inviteInfo('gone')).toBeNull()
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    expect(await api.inviteInfo('gone')).toBeNull()
  })

  it('accepting an invitation signs the new account in, and refuses with a reason', async () => {
    await primeIdentity()
    const input = { token: 't', username: 'ola', display_name: 'Ola', password: 'pw' }
    fetchMock.mockResolvedValueOnce(res(200, { user: ME, recovery_codes: [] }))
    expect(await api.acceptInvite(input)).toEqual({ user: ME, recovery_codes: [] })
    expect(sent(0)).toMatchObject({ url: '/api/users/accept', method: 'POST', body: input })
    expect(await identityWasDropped()).toBe(true)
    fetchMock.mockResolvedValueOnce(res(409, { error: 'That username is taken.' }))
    await expect(api.acceptInvite(input)).rejects.toThrow('That username is taken.')
    fetchMock.mockResolvedValueOnce(noJson(500))
    await expect(api.acceptInvite(input)).rejects.toThrow('Could not create that account.')
  })

  it('confirming an address sends the token, and refuses with a reason', async () => {
    fetchMock.mockResolvedValueOnce(res(200))
    await api.verifyEmail('v')
    expect(sent()).toMatchObject({ url: '/api/users/verify-email', method: 'POST', body: { token: 'v' } })
    fetchMock.mockResolvedValueOnce(noJson(400))
    await expect(api.verifyEmail('v')).rejects.toThrow('Could not confirm that address.')
  })
})

describe('your own account', () => {
  it('loads the profile, and a lost session is UnauthorizedError', async () => {
    fetchMock.mockResolvedValueOnce(res(200, { username: 'kari' }))
    expect(await api.profile()).toEqual({ username: 'kari' })
    expect(sent()).toMatchObject({ url: '/api/users/me', method: 'GET' })
    fetchMock.mockResolvedValueOnce(res(401))
    await expect(api.profile()).rejects.toBeInstanceOf(UnauthorizedError)
    fetchMock.mockResolvedValueOnce(noJson(500))
    await expect(api.profile()).rejects.toThrow('Could not load your profile (500)')
  })

  it('a profile edit sends the change and drops the identity; a refusal keeps it', async () => {
    await primeIdentity()
    fetchMock.mockResolvedValueOnce(res(403, { error: 'Enter your current password.' }))
    await expect(api.updateProfile({ username: 'k2' })).rejects.toThrow('Enter your current password.')
    expect(await identityWasDropped()).toBe(false)
    fetchMock.mockResolvedValueOnce(res(200))
    await api.updateProfile({ username: 'k2', current_password: 'pw' })
    expect(sent(fetchMock.mock.calls.length - 1)).toMatchObject({ url: '/api/users/me', method: 'PUT', body: { username: 'k2', current_password: 'pw' } })
    expect(await identityWasDropped()).toBe(true)
  })

  it('a password change sends the current password beside the new one', async () => {
    await primeIdentity()
    fetchMock.mockResolvedValueOnce(res(200))
    await api.changePassword('old', 'new')
    expect(sent(0)).toMatchObject({ url: '/api/users/me/password', method: 'POST', body: { current_password: 'old', password: 'new' } })
    expect(await identityWasDropped()).toBe(true)
    fetchMock.mockResolvedValueOnce(noJson(400))
    await expect(api.changePassword('old', 'new')).rejects.toThrow('Could not change your password (400)')
  })

  it('new recovery codes cost the current password, and return the set', async () => {
    fetchMock.mockResolvedValueOnce(res(200, { recovery_codes: ['r1'] }))
    expect(await api.regenerateRecoveryCodes('pw')).toEqual(['r1'])
    expect(sent()).toMatchObject({ url: '/api/users/me/recovery-codes', method: 'POST', body: { current_password: 'pw' } })
    fetchMock.mockResolvedValueOnce(res(403, { error: 'Wrong password.' }))
    await expect(api.regenerateRecoveryCodes('x')).rejects.toThrow('Wrong password.')
  })

  it('asks for a verification message, and says so when it could not', async () => {
    fetchMock.mockResolvedValueOnce(res(200))
    await api.sendVerificationEmail()
    expect(sent()).toMatchObject({ url: '/api/users/me/verify-email', method: 'POST', body: undefined })
    fetchMock.mockResolvedValueOnce(noJson(503))
    await expect(api.sendVerificationEmail()).rejects.toThrow('Could not send that message (503)')
  })

  it('carries a 429\'s wait, and only a 429\'s', async () => {
    fetchMock.mockResolvedValueOnce(res(429, { error: 'Slow down.' }, { 'retry-after': '30' }))
    await expect(api.sendVerificationEmail()).rejects.toMatchObject({ status: 429, retryAfterMs: 30_000 })
    fetchMock.mockResolvedValueOnce(res(503, {}, { 'retry-after': '30' }))
    await expect(api.sendVerificationEmail()).rejects.toMatchObject({ status: 503, retryAfterMs: undefined })
  })
})

describe('everyone else\'s accounts', () => {
  it('lists the users, and a member\'s 403 is a reason, not a crash', async () => {
    fetchMock.mockResolvedValueOnce(res(200, { users: [{ id: 'u2' }] }))
    expect(await api.listUsers()).toEqual([{ id: 'u2' }])
    expect(sent()).toMatchObject({ url: '/api/users', method: 'GET' })
    fetchMock.mockResolvedValueOnce(noJson(403))
    await expect(api.listUsers()).rejects.toThrow('Could not load the user list (403)')
  })

  it('an invitation returns only its link and token', async () => {
    fetchMock.mockResolvedValueOnce(res(200, { url: 'https://h/invite/t', token: 't', extra: 'x' }))
    expect(await api.inviteUser({ role: 'member', email: 'o@example.com' })).toEqual({ url: 'https://h/invite/t', token: 't' })
    expect(sent()).toMatchObject({ url: '/api/users/invite', method: 'POST', body: { role: 'member', email: 'o@example.com' } })
    fetchMock.mockResolvedValueOnce(noJson(400))
    await expect(api.inviteUser({ role: 'member' })).rejects.toThrow('Could not create an invitation (400)')
  })

  it('edits, resets, disables and re-roles by escaped id, each refusing with its own words', async () => {
    fetchMock.mockResolvedValueOnce(res(200))
    await api.updateUser('a/b', { display_name: 'Ola' })
    expect(sent(0)).toMatchObject({ url: '/api/users/a%2Fb', method: 'PUT', body: { display_name: 'Ola' } })

    fetchMock.mockResolvedValueOnce(res(200, { url: '/reset/r' }))
    expect(await api.userResetLink('a/b')).toBe('/reset/r')
    expect(sent(1)).toMatchObject({ url: '/api/users/a%2Fb/reset-link', method: 'POST', body: undefined })

    fetchMock.mockResolvedValueOnce(res(200))
    await api.setUserDisabled('a/b', true)
    expect(sent(2)).toMatchObject({ url: '/api/users/a%2Fb/disabled', method: 'POST', body: { disabled: true } })

    fetchMock.mockResolvedValueOnce(res(200))
    await api.setUserRole('a/b', 'owner')
    expect(sent(3)).toMatchObject({ url: '/api/users/a%2Fb/role', method: 'POST', body: { role: 'owner' } })

    fetchMock.mockResolvedValue(noJson(409))
    await expect(api.updateUser('u', {})).rejects.toThrow('Could not update that account (409)')
    await expect(api.userResetLink('u')).rejects.toThrow('Could not create a reset link (409)')
    await expect(api.setUserDisabled('u', true)).rejects.toThrow('Could not change that account (409)')
    await expect(api.setUserRole('u', 'member')).rejects.toThrow('Could not change that role (409)')
  })

  it('the last-owner refusal shows the server\'s way out', async () => {
    fetchMock.mockResolvedValueOnce(res(409, { error: 'Make someone else an owner first.' }))
    await expect(api.setUserRole('u', 'member')).rejects.toThrow('Make someone else an owner first.')
  })
})

describe('an account change refused without a reason', () => {
  it('names what could not be done', async () => {
    fetchMock.mockResolvedValue(noJson(500))
    await expect(api.updateProfile({ display_name: 'K' })).rejects.toThrow('Could not update your profile (500)')
    await expect(api.regenerateRecoveryCodes('pw')).rejects.toThrow('Could not generate recovery codes (500)')
  })
})
