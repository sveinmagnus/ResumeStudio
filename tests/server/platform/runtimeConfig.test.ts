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

/**
 * The variable NAMES are the contract — with .env.example, the Docker files, the
 * desktop launcher and the settings projection. A misspelt name does not fail:
 * the getter answers '' and the server quietly runs on its default, which for
 * RESUME_REQUIRE_ACCOUNTS or RESUME_API_TOKEN is an open instance.
 */
describe('every getter reads the variable it is named for', () => {
  const strings: Array<[keyof typeof runtimeConfig, string]> = [
    ['trustProxy', 'RESUME_TRUST_PROXY'],
    ['clientDir', 'RESUME_CLIENT_DIR'],
    ['apiToken', 'RESUME_API_TOKEN'],
    ['legacyApiTokens', 'RESUME_API_TOKENS'],
    ['dbPath', 'RESUME_DB_PATH'],
    ['backupDir', 'RESUME_BACKUP_DIR'],
    ['composeFile', 'RESUME_COMPOSE_FILE'],
    ['appVersion', 'RESUME_APP_VERSION'],
    ['buildCommit', 'RESUME_BUILD_COMMIT'],
    ['updatePublicKey', 'RESUME_UPDATE_PUBLIC_KEY'],
    ['webhostRoot', 'RESUME_WEBHOST_ROOT'],
    ['webhostVersion', 'RESUME_WEBHOST_VERSION'],
  ]
  for (const [getter, name] of strings) {
    it(`${getter} ← ${name}, trimmed, '' when unset`, () => {
      vi.stubEnv(name, '  value-1  ')
      expect((runtimeConfig[getter] as () => string)()).toBe('value-1')
      vi.stubEnv(name, undefined as unknown as string)
      expect((runtimeConfig[getter] as () => string)()).toBe('')
    })
  }

  it('isProduction only for NODE_ENV=production', () => {
    vi.stubEnv('NODE_ENV', 'production')
    expect(runtimeConfig.isProduction()).toBe(true)
    vi.stubEnv('NODE_ENV', 'test')
    expect(runtimeConfig.isProduction()).toBe(false)
  })

  it('port from PORT, 3001 when unset', () => {
    vi.stubEnv('PORT', '8080')
    expect(runtimeConfig.port()).toBe(8080)
    vi.stubEnv('PORT', undefined as unknown as string)
    expect(runtimeConfig.port()).toBe(3001)
  })

  it('requireAccounts only for exactly 1', () => {
    for (const [v, on] of [[' 1 ', true], ['1', true], ['true', false], ['0', false], ['', false]] as const) {
      vi.stubEnv('RESUME_REQUIRE_ACCOUNTS', v)
      expect(runtimeConfig.requireAccounts(), JSON.stringify(v)).toBe(on)
    }
  })

  it('setupRequested only for exactly 1', () => {
    vi.stubEnv('RESUME_SETUP', '1')
    expect(runtimeConfig.setupRequested()).toBe(true)
    vi.stubEnv('RESUME_SETUP', 'yes')
    expect(runtimeConfig.setupRequested()).toBe(false)
  })

  it('bootstrapCodeSupplied for any non-empty code', () => {
    vi.stubEnv('RESUME_BOOTSTRAP_CODE', 'x')
    expect(runtimeConfig.bootstrapCodeSupplied()).toBe(true)
    vi.stubEnv('RESUME_BOOTSTRAP_CODE', '')
    expect(runtimeConfig.bootstrapCodeSupplied()).toBe(false)
  })

  it('noUpdate for any non-blank value', () => {
    vi.stubEnv('RESUME_NO_UPDATE', '1')
    expect(runtimeConfig.noUpdate()).toBe(true)
    vi.stubEnv('RESUME_NO_UPDATE', '  ')
    expect(runtimeConfig.noUpdate()).toBe(false)
  })

  it('localIdentity from the three RESUME_USER_ variables, trimmed', () => {
    vi.stubEnv('RESUME_USER_USERNAME', ' kari ')
    vi.stubEnv('RESUME_USER_DISPLAY_NAME', ' Kari N ')
    vi.stubEnv('RESUME_USER_EMAIL', ' k@example.com ')
    expect(runtimeConfig.localIdentity()).toEqual({ username: 'kari', displayName: 'Kari N', email: 'k@example.com' })
    vi.stubEnv('RESUME_USER_USERNAME', undefined as unknown as string)
    vi.stubEnv('RESUME_USER_DISPLAY_NAME', undefined as unknown as string)
    vi.stubEnv('RESUME_USER_EMAIL', undefined as unknown as string)
    expect(runtimeConfig.localIdentity()).toEqual({ username: '', displayName: '', email: '' })
  })

  it('windowsRoot from SystemRoot, C:\\Windows when unset', () => {
    vi.stubEnv('SystemRoot', 'D:\\Win')
    expect(runtimeConfig.windowsRoot()).toBe('D:\\Win')
    vi.stubEnv('SystemRoot', '')
    expect(runtimeConfig.windowsRoot()).toBe('C:\\Windows')
  })

  it('each rate limit reads its own pair', () => {
    vi.stubEnv('RESUME_RATE_LIMIT_MAX', '11')
    vi.stubEnv('RESUME_RATE_LIMIT_WINDOW_MS', '12')
    vi.stubEnv('RESUME_TRANSLATE_RATE_LIMIT_MAX', '21')
    vi.stubEnv('RESUME_TRANSLATE_RATE_LIMIT_WINDOW_MS', '22')
    vi.stubEnv('RESUME_RECOVERY_RATE_LIMIT_MAX', '31')
    vi.stubEnv('RESUME_RECOVERY_RATE_LIMIT_WINDOW_MS', '32')
    expect(runtimeConfig.rateLimit('api')).toEqual({ max: 11, windowMs: 12 })
    expect(runtimeConfig.rateLimit('translate')).toEqual({ max: 21, windowMs: 22 })
    expect(runtimeConfig.rateLimit('recovery')).toEqual({ max: 31, windowMs: 32 })
  })

  it('client registration has its own pair, 20 an hour by default', () => {
    vi.stubEnv('RESUME_OAUTH_REGISTER_RATE_LIMIT_MAX', '')
    vi.stubEnv('RESUME_OAUTH_REGISTER_RATE_LIMIT_WINDOW_MS', '')
    expect(runtimeConfig.rateLimit('oauthRegister')).toEqual({ max: 20, windowMs: 60 * 60 * 1000 })
    vi.stubEnv('RESUME_OAUTH_REGISTER_RATE_LIMIT_MAX', '3')
    vi.stubEnv('RESUME_OAUTH_REGISTER_RATE_LIMIT_WINDOW_MS', '1000')
    expect(runtimeConfig.rateLimit('oauthRegister')).toEqual({ max: 3, windowMs: 1000 })
  })

  it('the translate limit defaults to 60 a minute', () => {
    vi.stubEnv('RESUME_TRANSLATE_RATE_LIMIT_MAX', '')
    vi.stubEnv('RESUME_TRANSLATE_RATE_LIMIT_WINDOW_MS', '')
    expect(runtimeConfig.rateLimit('translate')).toEqual({ max: 60, windowMs: 60 * 1000 })
  })
})
