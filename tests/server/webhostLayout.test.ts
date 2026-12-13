import { describe, it, expect, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  bootWebhost, compareVersionNames, confirmState, decideBoot, installState, installedVersions,
  isVersionName, parseState, readState, rollbackState, staleVersions, writeState,
  MAX_TRIAL_STARTS, TRIAL_WINDOW_MS, type WebhostState,
} from '../../server/webhostLayout'

const T0 = Date.parse('2026-12-13T10:00:00.000Z')
const state = (over: Partial<WebhostState> = {}): WebhostState => ({
  version: '1.3.0', previous: '1.2.15', trial: null, failed: null, ...over,
})

describe('isVersionName', () => {
  it.each(['1.2.15', '1.3.0-rc.1', '2.0.0+build7'])('accepts %s', (v) => {
    expect(isVersionName(v)).toBe(true)
  })
  it.each(['', '..', '../x', '1.2/3', '.hidden', '1..2', 'a b', 'x'.repeat(65), 7, null])('refuses %s', (v) => {
    expect(isVersionName(v)).toBe(false)
  })
})

describe('compareVersionNames', () => {
  it('orders numerically, not lexically', () => {
    expect(['1.10.0', '1.9.0', '1.2.15'].sort(compareVersionNames)).toEqual(['1.2.15', '1.9.0', '1.10.0'])
  })
})

describe('parseState', () => {
  it('round-trips a full state', () => {
    const s = state({ trial: { starts: 2, since: new Date(T0).toISOString() }, failed: { version: '1.2.16', restored: '1.2.15', at: 'x' } })
    expect(parseState(JSON.stringify(s))).toEqual(s)
  })
  it('reads junk, and a state naming a path outside versions/, as no state', () => {
    expect(parseState('not json')).toBeNull()
    expect(parseState('[]')).toBeNull()
    expect(parseState(JSON.stringify({ version: '../../etc' }))).toBeNull()
  })
  it('drops a malformed previous or trial field rather than trusting it', () => {
    const s = parseState(JSON.stringify({ version: '1.3.0', previous: '../x', trial: { starts: -4, since: 'yesterday' } }))
    expect(s).toEqual({ version: '1.3.0', previous: null, trial: { starts: 0, since: null }, failed: null })
  })
})

describe('decideBoot', () => {
  it('starts the newest installed version when there is no state (a fresh upload)', () => {
    const d = decideBoot(null, ['1.2.15', '1.10.0', '1.9.0'], T0)
    expect(d.version).toBe('1.10.0')
    expect(d.next?.version).toBe('1.10.0')
  })

  it('starts the newest installed version when the state names one that is not there', () => {
    expect(decideBoot(state({ version: '9.9.9' }), ['1.2.15'], T0).version).toBe('1.2.15')
  })

  it('starts a confirmed version without rewriting anything', () => {
    expect(decideBoot(state(), ['1.2.15', '1.3.0'], T0)).toEqual({ version: '1.3.0', next: null, rolledBack: null })
  })

  it('counts each start of a trial version, stamping the first', () => {
    const d = decideBoot(state({ trial: { starts: 0, since: null } }), ['1.2.15', '1.3.0'], T0)
    expect(d.version).toBe('1.3.0')
    expect(d.next?.trial).toEqual({ starts: 1, since: new Date(T0).toISOString() })
  })

  it('gives a trial version its starts, then restores the previous one', () => {
    const installed = ['1.2.15', '1.3.0']
    let s: WebhostState = installState(null, '1.2.15', '1.3.0')
    for (let i = 0; i < MAX_TRIAL_STARTS; i++) {
      const d = decideBoot(s, installed, T0 + i * 1000)
      expect(d.version).toBe('1.3.0')
      s = d.next as WebhostState
    }
    const d = decideBoot(s, installed, T0 + 10_000)
    expect(d.version).toBe('1.2.15')
    expect(d.rolledBack).toMatchObject({ version: '1.3.0', restored: '1.2.15' })
    expect(d.next).toMatchObject({ version: '1.2.15', previous: null, trial: null, failed: { version: '1.3.0' } })
  })

  it('restores the previous version once a trial has run out of time, whatever its count', () => {
    const since = new Date(T0).toISOString()
    const d = decideBoot(state({ trial: { starts: 1, since } }), ['1.2.15', '1.3.0'], T0 + TRIAL_WINDOW_MS + 1)
    expect(d.version).toBe('1.2.15')
  })

  it('keeps a trial version when there is nothing to go back to', () => {
    const d = decideBoot(state({ previous: '1.0.0', trial: { starts: 99, since: null } }), ['1.3.0'], T0)
    expect(d.version).toBe('1.3.0')
    expect(d.rolledBack).toBeNull()
  })

  it('refuses to start when no version is installed', () => {
    expect(() => decideBoot(null, [], T0)).toThrow(/No version/)
  })
})

describe('confirmState / installState / rollbackState / staleVersions', () => {
  it('confirms only the version on trial, and only when it is the one running', () => {
    const s = state({ trial: { starts: 1, since: 'x' } })
    expect(confirmState(s, '1.3.0')).toEqual({ ...s, trial: null })
    expect(confirmState(s, '1.2.15')).toBeNull()
    expect(confirmState(state(), '1.3.0')).toBeNull()
  })

  it('puts a new version on trial, keeping the running one to go back to', () => {
    expect(installState(state({ failed: null }), '1.3.0', '1.4.0'))
      .toEqual({ version: '1.4.0', previous: '1.3.0', trial: { starts: 0, since: null }, failed: null })
  })

  it('goes back by hand without a trial, and can be undone the same way', () => {
    const back = rollbackState(state(), '1.3.0')
    expect(back).toEqual({ version: '1.2.15', previous: '1.3.0', trial: null, failed: null })
    expect(rollbackState(back, '1.2.15')).toMatchObject({ version: '1.3.0', previous: '1.2.15' })
    expect(rollbackState(state({ previous: null }), '1.3.0')).toBeNull()
  })

  it('keeps the current and previous versions, and nothing else', () => {
    expect(staleVersions(state(), ['1.1.0', '1.2.15', '1.3.0', '1.0.0']).sort()).toEqual(['1.0.0', '1.1.0'])
    expect(staleVersions(null, ['1.0.0'])).toEqual([])
  })
})

// ── The loader against a real folder ────────────────────────────────────────

const roots: string[] = []
afterEach(() => { while (roots.length) fs.rmSync(roots.pop() as string, { recursive: true, force: true }) })

function pkg(versions: string[]): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-webhost-layout-'))
  roots.push(root)
  for (const v of versions) {
    fs.mkdirSync(path.join(root, 'versions', v), { recursive: true })
    fs.writeFileSync(path.join(root, 'versions', v, 'server.js'), '')
  }
  return root
}

describe('bootWebhost', () => {
  afterEach(() => {
    delete process.env.RESUME_WEBHOST_ROOT
    delete process.env.RESUME_WEBHOST_VERSION
  })

  it('lists only version folders that hold a server', () => {
    const root = pkg(['1.2.15'])
    fs.mkdirSync(path.join(root, 'versions', '1.3.0'))
    fs.mkdirSync(path.join(root, 'versions', '.incoming-1.4.0'))
    expect(installedVersions(root)).toEqual(['1.2.15'])
  })

  it('loads the chosen server and tells it where it is', () => {
    const root = pkg(['1.2.15', '1.3.0'])
    writeState(root, state())
    const loaded: string[] = []
    expect(bootWebhost(root, (f) => loaded.push(f), T0)).toBe('1.3.0')
    expect(loaded).toEqual([path.join(root, 'versions', '1.3.0', 'server.js')])
    expect(process.env.RESUME_WEBHOST_ROOT).toBe(root)
    expect(process.env.RESUME_WEBHOST_VERSION).toBe('1.3.0')
  })

  it('walks a version that keeps crashing back to the one before, across restarts', () => {
    const root = pkg(['1.2.15', '1.3.0'])
    writeState(root, installState(null, '1.2.15', '1.3.0'))
    const started: string[] = []
    // Each start of the broken version throws, as a crashing require would.
    for (let i = 0; i <= MAX_TRIAL_STARTS; i++) {
      try {
        bootWebhost(root, (f) => {
          started.push(path.basename(path.dirname(f)))
          if (f.includes('1.3.0')) throw new Error('boom')
        }, T0 + i)
      } catch { /* the host restarts the app */ }
    }
    expect(started).toEqual([...Array(MAX_TRIAL_STARTS).fill('1.3.0'), '1.2.15'])
    expect(readState(root)).toMatchObject({ version: '1.2.15', failed: { version: '1.3.0', restored: '1.2.15' } })
  })
})
