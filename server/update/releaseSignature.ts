/**
 * Release signatures: an Ed25519 signature over each `<asset>.sha256` sidecar,
 * published beside it as `<asset>.sha256.sig` (base64, one line), made in CI by
 * `scripts/sign-release.mjs` with a key GitHub only holds as an Actions secret.
 *
 * What it adds over the checksum alone: the sidecar comes from the same release
 * as the asset, so anyone who can replace one can replace the other. The
 * signature can only come from the private key, so a compromised release (or
 * account) cannot produce an update this build will install. That matters most
 * where nobody is watching the install — a web-hosted instance with automatic
 * updates on.
 *
 * Verification is over the sidecar's exact BYTES, before it is parsed: the
 * digest that decides whether the download is accepted is only ever read from
 * text the key vouched for.
 */

import { createPublicKey, verify, type KeyObject } from 'crypto'
import { runtimeConfig } from '../platform/runtimeConfig.js'

/**
 * The public halves of the release-signing keys, SPKI DER in base64. More than
 * one so a key can be rotated: ship the new one beside the old, sign with the
 * new, drop the old a few releases later.
 */
export const RELEASE_PUBLIC_KEYS: readonly string[] = [
  'MCowBQYDK2VwAyEAlnkQ5q1a75MHaGgEe48abRQZfmKZy+V7jUg+ZsSN3a0=',
]

/** The signature file published beside a checksum sidecar. KEEP IN SYNC with sign-release.mjs. */
export function signatureNameFor(checksumName: string): string {
  return `${checksumName}.sig`
}

/**
 * The keys this build trusts. `RESUME_UPDATE_PUBLIC_KEY` replaces the built-in
 * ones, for a fork that publishes its own releases (it pairs with
 * `RESUME_UPDATE_REPO`): a fork's releases can never verify against our key,
 * and switching verification OFF is not something an environment variable may do.
 */
export function trustedKeys(): KeyObject[] {
  const override = runtimeConfig.updatePublicKey()
  const raw = override ? override.split(/[\s,]+/).filter(Boolean) : RELEASE_PUBLIC_KEYS
  const keys: KeyObject[] = []
  for (const b64 of raw) {
    try {
      const key = createPublicKey({ key: Buffer.from(b64, 'base64'), format: 'der', type: 'spki' })
      if (key.asymmetricKeyType === 'ed25519') keys.push(key)
    } catch { /* an unreadable key trusts nothing */ }
  }
  return keys
}

/**
 * True when `signatureText` is a valid signature over `sidecar` by one of the
 * trusted keys. No keys at all verifies nothing — fail closed.
 */
export function verifySidecarSignature(
  sidecar: Uint8Array | string,
  signatureText: string,
  keys: KeyObject[] = trustedKeys(),
): boolean {
  const b64 = signatureText.trim()
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return false
  const sig = Buffer.from(b64, 'base64')
  if (sig.length !== 64) return false
  const data = typeof sidecar === 'string' ? Buffer.from(sidecar, 'utf8') : Buffer.from(sidecar)
  return keys.some((key) => {
    try { return verify(null, data, key, sig) } catch { return false }
  })
}
