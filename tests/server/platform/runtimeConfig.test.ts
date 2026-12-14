import { describe, it, expect, afterEach, vi } from 'vitest'
import { runtimeConfig } from '../../../server/platform/runtimeConfig'

afterEach(() => vi.unstubAllEnvs())

describe('runtimeConfig', () => {
  it('reads at call time, so a value projected by Settings applies without a restart', () => {
    vi.stubEnv('RESUME_BACKUP_DIR', '')
    expect(runtimeConfig.backupDir()).toBe('')
    vi.stubEnv('RESUME_BACKUP_DIR', '  /sync/folder  ')
    expect(runtimeConfig.backupDir()).toBe('/sync/folder')
  })

  it('treats unset and blank alike', () => {
    vi.stubEnv('RESUME_API_TOKEN', '   ')
    expect(runtimeConfig.apiToken()).toBe('')
    vi.stubEnv('RESUME_UPDATE_REPO', '')
    expect(runtimeConfig.updateRepo()).toBe('sveinmagnus/resumestudio')
  })

  it('drops trailing slashes from the public base URL', () => {
    vi.stubEnv('RESUME_APP_BASE_URL', ' https://cv.example.com/// ')
    expect(runtimeConfig.appBaseUrl()).toBe('https://cv.example.com')
  })

  it('falls back to each rate limit default for an unset or non-numeric value', () => {
    vi.stubEnv('RESUME_RATE_LIMIT_MAX', 'lots')
    vi.stubEnv('RESUME_RATE_LIMIT_WINDOW_MS', '')
    expect(runtimeConfig.rateLimit('api')).toEqual({ max: 50, windowMs: 15 * 60 * 1000 })
    vi.stubEnv('RESUME_TRANSLATE_RATE_LIMIT_MAX', '7')
    expect(runtimeConfig.rateLimit('translate').max).toBe(7)
    expect(runtimeConfig.rateLimit('recovery')).toEqual({ max: 5, windowMs: 15 * 60 * 1000 })
  })

  it('accepts 1 or true (any case) to enable MCP, and nothing else', () => {
    for (const [v, on] of [['1', true], ['TRUE', true], ['yes', false], ['', false]] as const) {
      vi.stubEnv('RESUME_MCP_ENABLED', v)
      expect(runtimeConfig.mcpEnabled(), v).toBe(on)
    }
  })

  it('declares the release channel only when told so', () => {
    vi.stubEnv('RESUME_BUILD_CHANNEL', ' Release ')
    expect(runtimeConfig.isReleaseChannel()).toBe(true)
    vi.stubEnv('RESUME_BUILD_CHANNEL', 'dev')
    expect(runtimeConfig.isReleaseChannel()).toBe(false)
  })

  it('upper-cases the journal mode and lower-cases the local host name', () => {
    vi.stubEnv('RESUME_DB_JOURNAL', 'truncate')
    expect(runtimeConfig.dbJournal()).toBe('TRUNCATE')
    vi.stubEnv('RESUME_LOCAL_HOSTNAME', 'ResumeStudio.Localhost')
    expect(runtimeConfig.localHostname()).toBe('resumestudio.localhost')
  })
})
