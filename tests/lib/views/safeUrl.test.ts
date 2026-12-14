import { describe, it, expect } from 'vitest'
import { exportHref, displayUrl } from '../../../src/lib/views/safeUrl'

describe('exportHref — the gate a stored URL passes before it becomes a link', () => {
  it('links http(s) and adds https:// to a bare domain', () => {
    expect(exportHref('https://acme.no/case')).toBe('https://acme.no/case')
    expect(exportHref('http://acme.no')).toBe('http://acme.no/')
    expect(exportHref('www.acme.no/case')).toBe('https://www.acme.no/case')
    expect(exportHref('  acme.no  ')).toBe('https://acme.no/')
  })

  it('never links a script, data or other non-web scheme', () => {
    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<b>x', 'vbscript:x', 'file:///etc/passwd', 'mailto:a@b.no']) {
      expect(exportHref(bad), bad).toBeNull()
    }
  })

  it('refuses text that is not an address', () => {
    expect(exportHref('Acme')).toBeNull()
    expect(exportHref('see the case study')).toBeNull()
    expect(exportHref('')).toBeNull()
    expect(exportHref(42)).toBeNull()
    expect(exportHref(null)).toBeNull()
  })

  it('re-serialises rather than passing the typed string through', () => {
    expect(exportHref('https://acme.no/a b')).toBeNull()
    expect(exportHref('https://acme.no/"onmouseover="x')).toBe('https://acme.no/%22onmouseover=%22x')
  })

  it('shows an address without its scheme or trailing slash', () => {
    expect(displayUrl('https://acme.no/')).toBe('acme.no')
    expect(displayUrl('http://acme.no/case')).toBe('acme.no/case')
  })
})
