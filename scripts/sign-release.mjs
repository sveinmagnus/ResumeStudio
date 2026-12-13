/**
 * Sign release checksum sidecars: for each `<asset>.sha256` given, write
 * `<asset>.sha256.sig` — an Ed25519 signature over the file's exact bytes,
 * base64 on one line. The updaters (server/desktop/releaseSignature.ts) refuse
 * any download whose sidecar does not carry one.
 *
 *   RESUME_RELEASE_SIGNING_KEY="<PEM private key>" node scripts/sign-release.mjs release-dist/*.sha256
 *
 * Run by .github/workflows/release.yml, with the key from an Actions secret.
 * Each signature is checked against the public keys BUILT INTO the app before
 * the script succeeds: a secret holding the wrong key fails the release here,
 * rather than publishing a release no installed copy would accept.
 */

import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { createPrivateKey, createPublicKey, sign, verify } from 'crypto'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const fail = (msg) => { console.error(`[sign-release] ERROR: ${msg}`); process.exit(1) }

const pem = process.env.RESUME_RELEASE_SIGNING_KEY?.trim()
if (!pem) fail('RESUME_RELEASE_SIGNING_KEY is not set. Releases must be signed: add the secret (see DESKTOP.md §6).')

let key
try { key = createPrivateKey(pem) } catch { fail('RESUME_RELEASE_SIGNING_KEY is not a readable private key.') }
if (key.asymmetricKeyType !== 'ed25519') fail('RESUME_RELEASE_SIGNING_KEY must be an Ed25519 key.')

// The trusted keys, read from the source the app is built from.
const source = fs.readFileSync(path.join(root, 'server', 'desktop', 'releaseSignature.ts'), 'utf8')
const block = /RELEASE_PUBLIC_KEYS[^=]*=\s*\[([\s\S]*?)\]/.exec(source)?.[1] ?? ''
const trusted = [...block.matchAll(/'([A-Za-z0-9+/=]+)'/g)].map((m) =>
  createPublicKey({ key: Buffer.from(m[1], 'base64'), format: 'der', type: 'spki' }))
if (trusted.length === 0) fail('no public keys found in server/desktop/releaseSignature.ts.')

const files = process.argv.slice(2)
if (files.length === 0) fail('name at least one .sha256 file to sign.')

for (const file of files) {
  if (!file.endsWith('.sha256')) fail(`${file} is not a .sha256 sidecar.`)
  const data = fs.readFileSync(file)
  const sig = sign(null, data, key)
  if (!trusted.some((pub) => verify(null, data, pub, sig))) {
    fail('the signing key does not match any public key built into the app. Nothing was signed.')
  }
  fs.writeFileSync(`${file}.sig`, `${sig.toString('base64')}\n`)
  console.log(`[sign-release] signed ${path.basename(file)}`)
}
