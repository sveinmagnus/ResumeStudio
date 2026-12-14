import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import {
  compareVersions, isVersionName, MAX_VERSION_LENGTH, VERSION_NAME_PATTERN,
} from '../../server/update/versionName'

describe('isVersionName — the one rule for a version', () => {
  it.each(['1.2.15', '1.3.0-rc.1', '2.0.0+build7'])('accepts %s', (v) => {
    expect(isVersionName(v)).toBe(true)
  })
  it.each(['', '..', '../x', '1.2/3', '.hidden', '1..2', 'a b', 'x'.repeat(MAX_VERSION_LENGTH + 1), '1.0.0; rm -rf /', 7, null])(
    'refuses %s', (v) => {
      expect(isVersionName(v)).toBe(false)
    },
  )
})

describe('compareVersions', () => {
  it('orders numerically, not lexically, and sorts a list', () => {
    expect(['1.10.0', '1.9.0', '1.2.15'].sort(compareVersions)).toEqual(['1.2.15', '1.9.0', '1.10.0'])
  })
})

describe('the copy in scripts/build-webhost.mjs', () => {
  // A build script cannot import TypeScript, so it carries the rule as a copy.
  // This is what stops the two drifting: same charset, same `..` and length checks.
  const script = fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', 'build-webhost.mjs'), 'utf8')
  const line = script.split(/\r?\n/).find((l) => l.includes('.test(VERSION)')) ?? ''

  it('uses the same charset', () => {
    expect(line).toContain(VERSION_NAME_PATTERN.source)
  })
  it('refuses `..` and over-long names too', () => {
    expect(line).toContain("VERSION.includes('..')")
    expect(line).toContain(`VERSION.length > ${MAX_VERSION_LENGTH}`)
  })
})
