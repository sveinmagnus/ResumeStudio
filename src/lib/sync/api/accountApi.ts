import type {
  InviteLinkResult, RecoveryCodesResult, ResetLinkResult, Role, UserListResponse,
} from '../../../../shared/contracts'
import { ServerError, fail, headersFor, request, safe, send, serverMessage } from './http'
import type { AcceptResult, AccountProfile, AuthStatus, BootstrapResult, InviteInfo, MeInfo, ProfileUpdate, TeamUser } from './types'

/**
 * What an unanswerable `/api/auth/status` reads as. `accounts` rather than
 * `open`, because assuming a server needs no credential is the failure that
 * shows an editor to whoever is at the keyboard.
 */
const AUTH_STATUS_UNKNOWN: AuthStatus = {
  mode: 'accounts', auth_required: true, bootstrap_available: false,
}

/**
 * The memoized answer to "who am I". One in-flight promise, shared, so the boot
 * path can ask from several places without a request each.
 */
let identity: Promise<MeInfo | null> | null = null

/**
 * Drop the memoized identity. Called wherever the session changes — sign in,
 * sign out, a redemption, a profile edit — because a stale answer here is what
 * decides whether the editor is read-only.
 */
export function forgetIdentity(): void {
  identity = null
}

/** Signing in, the ways back in, your own account and (for an owner) everyone else's. Part of `api` (../api.ts); call it through there. */
export const accountApi = {
  /**
   * Check that the server is reachable. Returns true/false — never throws.
   * No auth required (health endpoint is always public).
   */
  async health(): Promise<boolean> {
    return safe(async () => {
      const res = await fetch('/api/health')
      return res.ok
    }, false)
  },

  // ── Auth (cookie session) ─────────────────────────────────────────────────

  /**
   * Exchange the API token for an HttpOnly session cookie. On success the
   * cookie is set by the server and subsequent requests are authenticated
   * automatically. Throws UnauthorizedError on a wrong token, ServerError
   * otherwise.
   */
  async login(token: string): Promise<void> {
    const res = await request('POST', '/api/auth/login', { token })
    if (!res.ok) throw new ServerError(res.status, `Login failed: ${res.statusText}`)
    forgetIdentity()
  },

  /**
   * Sign in with an account. `login` is a username OR an email address — the
   * server accepts either and deliberately does not say which one matched.
   *
   * The 401 message is the server's own and is identical for a wrong name and a
   * wrong password; show it verbatim rather than rewording it into something
   * that hints which half was wrong.
   */
  async loginWithPassword(login: string, password: string): Promise<MeInfo | null> {
    const res = await send('POST', '/api/auth/login', { login, password })
    if (!res.ok) throw new ServerError(res.status, await serverMessage(res, 'Could not sign in.'))
    forgetIdentity()
    return accountApi.me()
  },

  /** Clear the session cookie. Best-effort — never throws. */
  async logout(): Promise<void> {
    forgetIdentity()
    return safe(async () => {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: headersFor('POST', false),
        credentials: 'same-origin',
      })
    }, undefined)
  },

  /**
   * What the sign-in screen may know before anyone has signed in. Never throws
   * — an unreachable server reads as "accounts, nothing available", which shows
   * a sign-in form rather than a broken page.
   */
  async authStatus(): Promise<AuthStatus> {
    return safe(async () => {
      const res = await fetch('/api/auth/status', { credentials: 'same-origin' })
      if (!res.ok) return AUTH_STATUS_UNKNOWN
      return await res.json() as AuthStatus
    }, AUTH_STATUS_UNKNOWN)
  },

  /**
   * Who am I? Null when nobody is signed in or the server cannot answer.
   *
   * Memoized for the process: every boot asks, and the answer only changes when
   * a session does — which is exactly where `forgetIdentity` is called.
   */
  async me(): Promise<MeInfo | null> {
    identity ??= safe(async () => {
      const res = await fetch('/api/auth/me', { credentials: 'same-origin' })
      if (!res.ok) return null
      return await res.json() as MeInfo
    }, null)
    return identity
  },

  /** Spend the one-time bootstrap code and create the first (owner) account. */
  async bootstrap(input: {
    code: string; username: string; display_name: string; password: string
  }): Promise<BootstrapResult> {
    const res = await send('POST', '/api/auth/bootstrap', input)
    if (!res.ok) {
      throw new ServerError(res.status, await serverMessage(res, 'Could not create the first account.'))
    }
    forgetIdentity()
    return await res.json() as BootstrapResult
  },

  // ── Ways back in (no session required) ────────────────────────────────────

  /**
   * Ask for a reset email. The server answers identically whether or not the
   * account exists — so this resolves rather than reporting a result, and the
   * caller must not imply one was sent.
   */
  async forgotPassword(login: string): Promise<void> {
    await send('POST', '/api/users/forgot', { login })
  },

  /** Redeem a reset link. Ends every session for that account, including ours. */
  async resetPassword(token: string, password: string): Promise<void> {
    const res = await send('POST', '/api/users/reset', { token, password })
    if (!res.ok) {
      throw new ServerError(res.status, await serverMessage(res, 'Could not reset the password.'))
    }
    forgetIdentity()
  },

  /**
   * Spend a recovery code to set a new password. Returns the FRESH set.
   *
   * Setting a password clears every code, so the server issues a replacement
   * set in the same breath and returns it once — they are stored hashed, and
   * this response is the only readable copy that will ever exist. A caller must
   * therefore SHOW them. Reading a `codes_left` count here, which the server has
   * never sent, dropped all ten and told the user they had none.
   */
  async recoverWithCode(login: string, code: string, password: string): Promise<string[]> {
    const res = await send('POST', '/api/users/recover', { login, code, password })
    if (!res.ok) {
      throw new ServerError(res.status, await serverMessage(res, 'Could not use that recovery code.'))
    }
    forgetIdentity()
    const json = await res.json() as Partial<RecoveryCodesResult>
    return json.recovery_codes ?? []
  },

  /** What an invitation is for, without spending it. Null when it is not valid. */
  async inviteInfo(token: string): Promise<InviteInfo | null> {
    return safe(async () => {
      const res = await send('GET', `/api/users/invite/${encodeURIComponent(token)}`)
      if (!res.ok) return null
      return await res.json() as InviteInfo
    }, null)
  },

  /** Redeem an invitation. The new account is signed in on success. */
  async acceptInvite(input: {
    token: string; username: string; display_name: string; password: string
  }): Promise<AcceptResult> {
    const res = await send('POST', '/api/users/accept', input)
    if (!res.ok) {
      throw new ServerError(res.status, await serverMessage(res, 'Could not create that account.'))
    }
    forgetIdentity()
    return await res.json() as AcceptResult
  },

  /** Confirm an email address so it can receive resets. */
  async verifyEmail(token: string): Promise<void> {
    const res = await send('POST', '/api/users/verify-email', { token })
    if (!res.ok) {
      throw new ServerError(res.status, await serverMessage(res, 'Could not confirm that address.'))
    }
  },

  // ── Your own account ──────────────────────────────────────────────────────

  /** The signed-in person's profile. */
  async profile(): Promise<AccountProfile> {
    const res = await request('GET', '/api/users/me')
    if (!res.ok) await fail(res, 'Could not load your profile')
    return await res.json() as AccountProfile
  },

  /**
   * Change the display name, username or email address. The server requires
   * `current_password` for either LOGIN identifier and answers 403 without it —
   * the UI asks for it up front rather than making the user discover that.
   */
  async updateProfile(update: ProfileUpdate): Promise<void> {
    const res = await request('PUT', '/api/users/me', update)
    if (!res.ok) await fail(res, 'Could not update your profile')
    forgetIdentity()
  },

  /**
   * Set a new password. The server ends every session for the account, so the
   * caller must expect to be signed out.
   */
  async changePassword(currentPassword: string, password: string): Promise<void> {
    const res = await request('POST', '/api/users/me/password', {
      current_password: currentPassword, password,
    })
    if (!res.ok) await fail(res, 'Could not change your password')
    forgetIdentity()
  },

  /**
   * Issue a fresh set of recovery codes, invalidating the previous one.
   *
   * Costs the current password, like every other credential change: a code
   * outlives the session that minted it and on its own sets a new password.
   * Sending no body answered 403 every time, so the button could never work.
   */
  async regenerateRecoveryCodes(currentPassword: string): Promise<string[]> {
    const res = await request('POST', '/api/users/me/recovery-codes', {
      current_password: currentPassword,
    })
    if (!res.ok) await fail(res, 'Could not generate recovery codes')
    const json = await res.json() as RecoveryCodesResult
    return json.recovery_codes
  },

  /** Send (or resend) the address-verification link. */
  async sendVerificationEmail(): Promise<void> {
    const res = await request('POST', '/api/users/me/verify-email')
    if (!res.ok) await fail(res, 'Could not send that message')
  },

  // ── Everyone else's accounts (owner only) ─────────────────────────────────

  /** The user list. 403s for a member. */
  async listUsers(): Promise<TeamUser[]> {
    const res = await request('GET', '/api/users')
    if (!res.ok) await fail(res, 'Could not load the user list')
    const json = await res.json() as UserListResponse
    return json.users
  },

  /**
   * Mint an invitation. The returned `url` is absolute when the server knows
   * its own address and a path otherwise — the owner passes it on themselves.
   */
  async inviteUser(input: { role: Role; email?: string }): Promise<InviteLinkResult> {
    const res = await request('POST', '/api/users/invite', input)
    if (!res.ok) await fail(res, 'Could not create an invitation')
    const json = await res.json() as InviteLinkResult
    return { url: json.url, token: json.token }
  },

  /** Owner-side edit of somebody else's profile. No password required. */
  async updateUser(id: string, update: ProfileUpdate): Promise<void> {
    const res = await request('PUT', `/api/users/${encodeURIComponent(id)}`, update)
    if (!res.ok) await fail(res, 'Could not update that account')
  },

  /** Mint a reset link for another account, handed over out of band. */
  async userResetLink(id: string): Promise<string> {
    const res = await request('POST', `/api/users/${encodeURIComponent(id)}/reset-link`)
    if (!res.ok) await fail(res, 'Could not create a reset link')
    const json = await res.json() as ResetLinkResult
    return json.url
  },

  /**
   * Disable or re-enable an account. Refused (409) for the last owner and for
   * your own account — surface the server's wording, it names the way out.
   */
  async setUserDisabled(id: string, disabled: boolean): Promise<void> {
    const res = await request('POST', `/api/users/${encodeURIComponent(id)}/disabled`, { disabled })
    if (!res.ok) await fail(res, 'Could not change that account')
  },

  /** Promote or demote. Refused (409) when it would leave no owner. */
  async setUserRole(id: string, role: Role): Promise<void> {
    const res = await request('POST', `/api/users/${encodeURIComponent(id)}/role`, { role })
    if (!res.ok) await fail(res, 'Could not change that role')
  },

}
