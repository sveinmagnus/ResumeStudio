/**
 * The update trust root, on its own. updater.test.ts reaches it through the
 * download path, where a failed verify and a failed parse both end in the same
 * ChecksumError; here each rule answers for itself, because every one of them
 * is the difference between installing a release and refusing it.
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { generateKeyPairSync, sign } from 'crypto'
import {
  verifySidecarSignature, trustedKeys, signatureNameFor, RELEASE_PUBLIC_KEYS,
} from '../../server/update/releaseSignature'
import { TEST_PUBLIC_KEY, signSidecar, signWithUntrustedKey, trustTestKey } from '../helpers/releaseKeys'

afterEach(() => vi.unstubAllEnvs())

const sidecar = `${'a'.repeat(64)}  ResumeStudio-win-x64.zip\n`

describe('signatureNameFor', () => {
  it('is the sidecar name plus .sig (must match sign-release.mjs)', () => {
    expect(signatureNameFor('pkg.zip.sha256')).toBe('pkg.zip.sha256.sig')
  })
})

describe('trustedKeys', () => {
  it('trusts the built-in key(s) when there is no override', () => {
    vi.stubEnv('RESUME_UPDATE_PUBLIC_KEY', '')
    const keys = trustedKeys()
    // An empty built-in list would verify nothing, so no release could ever install.
    expect(RELEASE_PUBLIC_KEYS.length).toBeGreaterThan(0)
    expect(keys).toHaveLength(RELEASE_PUBLIC_KEYS.length)
    expect(keys.every((k) => k.asymmetricKeyType === 'ed25519')).toBe(true)
  })

  it('an override REPLACES the built-in keys rather than adding to them', () => {
    trustTestKey()
    const keys = trustedKeys()
    expect(keys).toHaveLength(1)
    expect(keys[0].export({ type: 'spki', format: 'der' }).toString('base64')).toBe(TEST_PUBLIC_KEY)
  })

  it('reads several keys separated by commas or whitespace', () => {
    const second = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
    vi.stubEnv('RESUME_UPDATE_PUBLIC_KEY', ` ${TEST_PUBLIC_KEY},\n${second} `)
    expect(trustedKeys()).toHaveLength(2)
  })

  it('an unreadable key, or one that is not Ed25519, trusts nothing — and never falls back to the built-in key', () => {
    vi.stubEnv('RESUME_UPDATE_PUBLIC_KEY', 'not-a-key')
    expect(trustedKeys()).toEqual([])
    const rsa = generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
    vi.stubEnv('RESUME_UPDATE_PUBLIC_KEY', rsa)
    expect(trustedKeys()).toEqual([])
    vi.stubEnv('RESUME_UPDATE_PUBLIC_KEY', `junk,${TEST_PUBLIC_KEY}`)
    expect(trustedKeys()).toHaveLength(1)
  })
})

describe('verifySidecarSignature', () => {
  it('accepts a signature by a trusted key, over text or bytes, with surrounding whitespace', () => {
    trustTestKey()
    expect(verifySidecarSignature(sidecar, signSidecar(sidecar))).toBe(true)
    expect(verifySidecarSignature(new TextEncoder().encode(sidecar), `  ${signSidecar(sidecar).trim()}  \n`)).toBe(true)
  })

  it('refuses a signature by a key it does not trust', () => {
    trustTestKey()
    expect(verifySidecarSignature(sidecar, signWithUntrustedKey(sidecar))).toBe(false)
  })

  it('refuses the right signature over different bytes', () => {
    trustTestKey()
    expect(verifySidecarSignature(sidecar.replace('a', 'b'), signSidecar(sidecar))).toBe(false)
    expect(verifySidecarSignature(sidecar.trimEnd(), signSidecar(sidecar))).toBe(false)
  })

  it('verifies against ANY trusted key, so a rotated-in key works beside the old one', () => {
    const fresh = generateKeyPairSync('ed25519')
    const freshPub = fresh.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
    vi.stubEnv('RESUME_UPDATE_PUBLIC_KEY', `${TEST_PUBLIC_KEY} ${freshPub}`)
    const byFresh = sign(null, Buffer.from(sidecar), fresh.privateKey).toString('base64')
    expect(verifySidecarSignature(sidecar, byFresh)).toBe(true)
    expect(verifySidecarSignature(sidecar, signSidecar(sidecar))).toBe(true)
  })

  it('with no trusted key, nothing verifies', () => {
    expect(verifySidecarSignature(sidecar, signSidecar(sidecar), [])).toBe(false)
  })

  it.each([
    ['empty', ''],
    ['not base64', 'not base64!'],
    ['base64 of the wrong length', Buffer.alloc(63).toString('base64')],
    ['too long', Buffer.alloc(65).toString('base64')],
    ['padding in the middle', `${Buffer.alloc(30).toString('base64')}${Buffer.alloc(34).toString('base64')}`],
    ['two lines', `${Buffer.alloc(32).toString('base64')}\n${Buffer.alloc(32).toString('base64')}`],
  ])('refuses a signature that is %s', (_label, text) => {
    trustTestKey()
    expect(verifySidecarSignature(sidecar, text)).toBe(false)
  })

  it('refuses 64 zero bytes, which is the right length and no signature', () => {
    trustTestKey()
    expect(verifySidecarSignature(sidecar, Buffer.alloc(64).toString('base64'))).toBe(false)
  })
})
