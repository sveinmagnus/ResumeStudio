import { describe, it, expect, vi, afterEach } from 'vitest'
import { composeFile, run } from '../../../server/ai/dockerCli'

describe('dockerCli.run — never rejects, whatever the command does', () => {
  it('captures stdout, stderr and the exit code', async () => {
    const r = await run(process.execPath, ['-e', 'process.stdout.write("out"); process.stderr.write("err"); process.exit(3)'])
    expect(r).toEqual({ code: 3, stdout: 'out', stderr: 'err' })
  })

  it('reports a missing binary as 127 instead of throwing', async () => {
    const r = await run('resume-studio-no-such-binary', [])
    expect(r.code).toBe(127)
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
