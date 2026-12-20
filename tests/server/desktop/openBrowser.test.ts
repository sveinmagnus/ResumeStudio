import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const spawn = vi.fn()
vi.mock('child_process', () => ({ spawn }))

const { openBrowser } = await import('../../../server/desktop/openBrowser')
const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
const onPlatform = (p: NodeJS.Platform) => Object.defineProperty(process, 'platform', { value: p })

describe('openBrowser — the platform launcher, detached and fire-and-forget', () => {
  const unref = vi.fn()
  beforeEach(() => { spawn.mockReset().mockReturnValue({ unref }); unref.mockReset() })
  afterEach(() => { Object.defineProperty(process, 'platform', platform) })

  it.each([
    ['win32', 'cmd', ['/c', 'start', '', 'http://localhost:3001/']],
    ['darwin', 'open', ['http://localhost:3001/']],
    ['linux', 'xdg-open', ['http://localhost:3001/']],
  ] as const)('on %s runs %s with the URL as its own argument', (p, cmd, args) => {
    onPlatform(p)
    openBrowser('http://localhost:3001/')
    expect(spawn).toHaveBeenCalledWith(cmd, args, { detached: true, stdio: 'ignore' })
    expect(unref).toHaveBeenCalledOnce()
  })

  it('swallows a launch failure: the launcher has already logged the URL', () => {
    spawn.mockImplementation(() => { throw new Error('ENOENT') })
    expect(() => openBrowser('http://localhost:3001/')).not.toThrow()
  })
})
