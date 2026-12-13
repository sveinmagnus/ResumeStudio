/**
 * A throwaway release-signing key for the updater tests. `trustTestKey()` makes
 * the app trust it (through RESUME_UPDATE_PUBLIC_KEY, the fork override), so a
 * fixture can publish a correctly signed sidecar without the real key.
 */

import { generateKeyPairSync, sign } from 'crypto'
import { vi } from 'vitest'

const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const other = generateKeyPairSync('ed25519')

export const TEST_PUBLIC_KEY = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')

/** Trust the test key for the rest of the test (undone by vi.unstubAllEnvs). */
export function trustTestKey(): void {
  vi.stubEnv('RESUME_UPDATE_PUBLIC_KEY', TEST_PUBLIC_KEY)
}

/** The `.sig` file body for `sidecar`, signed with the trusted test key. */
export function signSidecar(sidecar: string | Uint8Array): string {
  return `${sign(null, Buffer.from(sidecar), privateKey).toString('base64')}\n`
}

/** The same, signed with a key nobody trusts. */
export function signWithUntrustedKey(sidecar: string | Uint8Array): string {
  return `${sign(null, Buffer.from(sidecar), other.privateKey).toString('base64')}\n`
}
