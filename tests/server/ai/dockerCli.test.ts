import { EventEmitter } from 'node:events'
import { spawn } from 'child_process'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { composeFile, dockerAvailable, run } from '../../../server/ai/dockerCli'

// Passes through to the real spawn unless a test answers for one command: the
// machine running the suite may or may not have Docker.
vi.mock('child_process', async (importOriginal) => {
  const real = await importOriginal<typeof import('child_process')>()
  return { ...real, spawn: vi.fn(real.spawn) }
})

describe('dockerCli.run — never rejects, whatever the command does', () => {
  it('captures stdout, stderr and the exit code', async () => {
    const r = await run(process.execPath, ['-e', 'process.stdout.write("out"); process.stderr.write("err"); process.exit(3)'])
    expect(r).toEqual({ code: 3, stdout: 'out', stderr: 'err' })
  })

  it('reports a missing binary as 127 instead of throwing', async () => {
    const r = await run('resume-studio-no-such-binary', [])
    expect(r).toEqual({ code: 127, stdout: '', stderr: 'not found' })
  })

  it('reports a command that cannot even be started the same way', async () => {
    // Node refuses an argument holding a NUL before it starts anything.
    const r = await run(process.execPath, [String.fromCharCode(0)])
    expect(r).toEqual({ code: 127, stdout: '', stderr: 'spawn failed' })
  })

  it('opens no console window over the desktop app', async () => {
    await run(process.execPath, ['-e', ''])
    expect(vi.mocked(spawn).mock.lastCall?.[2]).toMatchObject({ windowsHide: true })
  })

  it('kills a command that outlives its timeout', async () => {
    const r = await run(process.execPath, ['-e', 'setTimeout(() => {}, 10_000)'], 200)
    expect(r.code).not.toBe(0)
  })
})

describe('dockerCli.composeFile', () => {
  afterEach(() => { vi.unstubAllEnvs() })

  it('is null when nothing names a compose file', () => {
    vi.stubEnv('RESUME_COMPOSE_FILE', '')
    expect(composeFile()).toBeNull()
  })

  it('is the configured path otherwise', () => {
    vi.stubEnv('RESUME_COMPOSE_FILE', '/opt/rs/docker-compose.yml')
    expect(composeFile()).toBe('/opt/rs/docker-compose.yml')
  })
})

describe('dockerCli.dockerAvailable', () => {
  /** Docker answering its next call with this exit code and output. */
  function dockerAnswers(code: number, stdout: string): void {
    vi.mocked(spawn).mockImplementationOnce((() => {
      const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => true })
      setImmediate(() => { child.stdout.emit('data', stdout); child.emit('close', code) })
      return child
    }) as unknown as typeof spawn)
  }

  it('is true once the DAEMON reports its version, which is what it asks for', async () => {
    dockerAnswers(0, '27.1.1\n')
    expect(await dockerAvailable()).toBe(true)
    const [cmd, args] = vi.mocked(spawn).mock.lastCall!
    expect(cmd).toBe('docker')
    expect(args).toEqual(['version', '--format', '{{.Server.Version}}'])
  })

  it('is false when the CLI is there but the daemon does not answer', async () => {
    dockerAnswers(0, '\n')
    expect(await dockerAvailable()).toBe(false)
    dockerAnswers(1, '27.1.1\n')
    expect(await dockerAvailable()).toBe(false)
  })
})
