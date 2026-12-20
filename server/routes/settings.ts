/**
 * In-app settings API (auth-gated, mounted at /api/settings).
 *
 * Desktop-only in effect: when not running the desktop build, GET reports
 * `managed:false` and mutating routes 403, so the VPS build stays env-driven.
 * A hosted owner may write `OWNER_EDITABLE_KEYS`; an open server (no accounts,
 * no token) may write nothing, and a member reads only what their UI shows.
 * On the desktop build these let the Settings screen choose a translation
 * provider (LibreTranslate / DeepL / Google / Azure) + keys, set the cloud-sync
 * folder, and drive the optional managed Docker LibreTranslate.
 */

import { Router, type Request, type Response } from 'express'
import {
  OWNER_EDITABLE_KEYS, DEFAULT_SETTINGS,
  type AppSettings,
  isDesktop, saveSettings, toView, currentSettings, settingsToTranslateConfig,
  settingsToLlmConfig, validateSettingsPatch, DOCKER_OLLAMA_URL,
} from '../platform/settings.js'
import { isTranslationConfigured, translate, TranslateError } from '../ai/translate.js'
import { startTranslate, stopTranslate, translateReachable, dockerAvailable, DOCKER_TRANSLATE_URL } from '../ai/translateDocker.js'
import { isLlmConfigured, LlmError } from '../ai/llm.js'
import { summarize } from '../ai/summarize.js'
import { startOllama, stopOllama, ollamaReachable, dockerAvailable as ollamaDockerAvailable } from '../ai/ollamaDocker.js'
import { listProviderModels } from '../ai/llmModels.js'
import { reconfigureBackup } from '../sync/backupRuntime.js'
import { listFolders, FolderError } from '../sync/folders.js'
import {
  hostnameStatus, installHostname, uninstallHostname, isValidLocalHostname,
} from '../platform/localHost.js'
import { ownerOnly, notOnOpenServer, isOpenServer, viewerOf } from '../auth/auth.js'
import { isUnrestricted } from '../auth/access.js'
import type { ResumeDb } from '../persistence/db.js'
import { desktopIntegrationStatus, setDesktopIntegration } from '../desktop/integration.js'
import { bodyOf } from '../http/body.js'
import type {
  DesktopIntegration, DesktopIntegrationUpdate, DockerRunResult, DockerStatusResult, FolderListing,
  HostnameActionResult, HostnameStatus, LlmModelsResponse, SettingsStatus, TranslateTestResult,
} from '../../shared/contracts.js'

/**
 * What a member's Settings screen shows: which providers and model are in use,
 * never where they live or how mail is relayed. Hosts, URLs, the sync folder
 * and the SMTP account describe the operator's infrastructure, and a member's
 * read-only screen has no use for them.
 */
const MEMBER_VISIBLE: ReadonlySet<keyof AppSettings> = new Set<keyof AppSettings>([
  'translate_provider', 'translate_docker', 'translate_languages',
  'llm_provider', 'llm_docker', 'llm_model', 'llm_high_end',
  'mcp_enabled', 'backup_interval_ms',
])

function memberSettings(full: AppSettings): AppSettings {
  const out: AppSettings = { ...DEFAULT_SETTINGS }
  const target = out as unknown as Record<string, unknown>
  for (const key of MEMBER_VISIBLE) target[key] = full[key]
  return out
}

/**
 * Creates the settings router. `db` is the database the backup scheduler
 * writes from when a save retargets it — the app's own, never the default.
 */
export function createSettingsRouter(db: () => ResumeDb): Router {
  const router = Router()

  /** Whether this request may write settings, and which ones. */
  function writableKeys(res: Response): readonly string[] | null {
    if (isDesktop()) return null
    if (isOpenServer(res)) return []
    return isUnrestricted(viewerOf(res)) ? OWNER_EDITABLE_KEYS : []
  }

  function payload(res: Response): SettingsStatus {
    return {
      // Unchanged meaning: does the APP own the whole settings surface? Only the
      // desktop build does. A hosted owner can write a subset, which is what
      // `editable_keys` is for — overloading `managed` would tell the client the
      // sync folder and local hostname are editable on a VPS, where they are not.
      managed: isDesktop(),
      /**
       * Which keys this caller may write: null on desktop (all of them), a short
       * list for a hosted owner, empty for anyone else.
       */
      editable_keys: writableKeys(res),
      settings: toView(isDesktop() || isUnrestricted(viewerOf(res))
        ? currentSettings()
        : memberSettings(currentSettings())),
      translate: { configured: isTranslationConfigured() },
      llm: { configured: isLlmConfigured() },
    }
  }

  /** GET /api/settings — current settings + whether they're editable here. */
  router.get('/', (_req: Request, res: Response): void => {
    res.json(payload(res) satisfies SettingsStatus)
  })

  /** PUT /api/settings — update (desktop only). Body: partial settings. */
  router.put('/', notOnOpenServer, (req: Request, res: Response): void => {
    const allowed = writableKeys(res)
    if (allowed !== null) {
      if (allowed.length === 0) {
        res.status(403).json({ error: 'Settings are managed by the server environment on this deployment.' })
        return
      }
      const refused = Object.keys(bodyOf(req))
        .filter((k) => !allowed.includes(k))
      if (refused.length > 0) {
        res.status(403).json({
          error: `These settings are managed by the server environment: ${refused.join(', ')}.`,
        })
        return
      }
    }
    // Validation is driven by the field table in server/platform/settings.ts — see
    // validateSettingsPatch. Keeping it there rather than inline here is the
    // point: this route's own copy of the provider list is what made the `llm`
    // translate provider unusable (offered by the UI, 400'd here).
    const result = validateSettingsPatch(bodyOf(req))
    if ('error' in result) {
      res.status(400).json({ error: result.error })
      return
    }
    const { patch } = result

    const updated = saveSettings(patch)
    // Apply the (possibly) new sync folder/interval to the running scheduler
    // live. Desktop only: on a server the scheduler would publish every
    // user's resumes to the folder as the unrestricted system viewer, and a
    // hosted owner cannot set the folder anyway.
    if (isDesktop()) reconfigureBackup(updated.backup_dir || null, updated.backup_interval_ms, db)
    res.json(payload(res) satisfies SettingsStatus)
  })

  /**
   * How a pending form value overlays the saved one: an enum as sent, a URL or
   * text trimmed (empty included — clearing is a value), a bool only when it is
   * one, and a secret only when non-empty (the form masks a saved key, so an
   * untouched field arrives empty and must not blank it).
   */
  type PendingField = [key: keyof AppSettings, kind: 'enum' | 'text' | 'bool' | 'secret']

  /**
   * The saved settings with the form's PENDING values merged over them.
   *
   * SECURITY: pending values (esp. the base URLs) let the caller point the
   * server's outbound fetch at an arbitrary host — a server-side request forgery
   * vector. They are honoured ONLY on the desktop build, where the user IS the
   * operator configuring their own machine. On the VPS build the saved config is
   * used verbatim, so an authed user can't make the server fetch arbitrary URLs.
   *
   * Shared by every "test" and "models" route so the guard exists once: a second
   * copy is how one of them would eventually get it wrong.
   */
  function withPending(body: Record<string, unknown>, fields: readonly PendingField[]): AppSettings {
    const merged: AppSettings = { ...currentSettings() }
    if (!isDesktop()) return merged
    const out = merged as unknown as Record<string, unknown>
    for (const [key, kind] of fields) {
      const v = body[key]
      if (kind === 'bool') {
        if (typeof v === 'boolean') out[key] = v
      } else if (typeof v === 'string' && (kind !== 'secret' || v !== '')) {
        out[key] = kind === 'text' ? v.trim() : v
      }
    }
    return merged
  }

  const TRANSLATE_PENDING: PendingField[] = [
    ['translate_provider', 'enum'], ['libretranslate_url', 'text'], ['translate_docker', 'bool'],
    ['libretranslate_api_key', 'secret'], ['deepl_api_key', 'secret'], ['google_api_key', 'secret'],
    ['azure_api_key', 'secret'], ['azure_region', 'text'],
  ]

  /**
   * POST /api/settings/translate/test — verify a translation config actually works
   * by drafting one short phrase. Body may carry pending form values (provider +
   * keys/url/region); anything omitted falls back to the saved/effective config,
   * so a key the user didn't re-type (it's masked) is still used. Never throws.
   */
  router.post('/translate/test', ownerOnly, (req: Request, res: Response): void => {
    /*
     * Owner-only, and rate-limited in app.ts alongside the other billable
     * endpoints. These reach the operator's configured provider with the
     * operator's key: a member who could call them at wire speed would be
     * spending somebody else's money, and `apiLimiter` skips successful
     * responses so it never spends its budget on a 200.
     */
    void (async () => {
      const cfg = settingsToTranslateConfig(withPending(bodyOf(req), TRANSLATE_PENDING))
      if (cfg.provider === 'off') {
        res.json({ reachable: false, message: 'No translation provider is selected.' } satisfies TranslateTestResult)
        return
      }
      try {
        // A short, neutral probe phrase (English → Norwegian).
        const out = await translate('Hello', 'en', 'no', cfg)
        res.json({ reachable: true, message: `Working — "Hello" → "${out}"` } satisfies TranslateTestResult)
      } catch (err) {
        const message = err instanceof TranslateError ? err.message : 'Translation test failed.'
        res.json({ reachable: false, message } satisfies TranslateTestResult)
      }
    })()
  })

  /**
   * POST /api/settings/folders — list a folder's subdirectories so the Settings
   * screen can navigate to the backup/sync folder instead of pasting a path.
   * Body: { path?: string } (omitted/empty → the user's home directory).
   *
   * DESKTOP-ONLY: this exposes the local directory tree, which is appropriate on
   * the user's own machine but must never be reachable on the shared VPS build.
   * POST (not GET) so Windows paths with backslashes ride in the JSON body rather
   * than a URL-encoded query string.
   */
  router.post('/folders', (req: Request, res: Response): void => {
    if (!isDesktop()) {
      res.status(403).json({ error: 'Folder browsing is only available in the desktop build.' })
      return
    }
    const body = bodyOf(req)
    const dir = typeof body.path === 'string' ? body.path : undefined
    try {
      res.json(listFolders(dir) satisfies FolderListing)
    } catch (err) {
      if (err instanceof FolderError) { res.status(err.status).json({ error: err.message }); return }
      res.status(500).json({ error: 'Could not list that folder.' })
    }
  })

  /**
   * GET/PUT /api/settings/desktop — the app-menu entry and launch at sign-in
   * (desktop build only). PUT body: { menuEntry?: boolean, launchAtLogin?: boolean }.
   * Answers with the status read back from the OS, plus `error` when it refused.
   */
  router.get('/desktop', (_req: Request, res: Response): void => {
    res.json(desktopIntegrationStatus() satisfies DesktopIntegration)
  })

  router.put('/desktop', ownerOnly, (req: Request, res: Response): void => {
    if (!isDesktop() || !desktopIntegrationStatus().supported) {
      res.status(403).json({ error: 'Menu entries and launch at sign-in belong to the desktop build.' })
      return
    }
    const body = bodyOf(req)
    const wanted: ['menu' | 'login', boolean][] = []
    if (typeof body.menuEntry === 'boolean') wanted.push(['menu', body.menuEntry])
    if (typeof body.launchAtLogin === 'boolean') wanted.push(['login', body.launchAtLogin])
    if (wanted.length === 0) {
      res.status(400).json({ error: 'Send menuEntry and/or launchAtLogin as booleans.' })
      return
    }
    void (async () => {
      let error: string | null = null
      for (const [kind, on] of wanted) {
        try { await setDesktopIntegration(kind, on) } catch (err) { error = (err as Error).message }
      }
      res.json({ ...desktopIntegrationStatus(), error } satisfies DesktopIntegrationUpdate)
    })()
  })

  /**
   * POST /api/settings/hostname — inspect or install a local name for this
   * machine (desktop only). Body: { action: 'status' | 'install' | 'uninstall',
   * hostname }.
   *
   * DESKTOP-ONLY and deliberately so: 'install' edits the system hosts file
   * behind an OS elevation prompt. That is a reasonable thing for a user to do to
   * their own computer and an absurd one for an authed client to do to a shared
   * VPS, which is served on a real domain anyway.
   *
   * The hostname is validated here (`.local` / `.localhost` only) before it goes
   * anywhere near the file — see server/platform/localHost.ts for why the suffixes are
   * constrained.
   */
  router.post('/hostname', (req: Request, res: Response): void => {
    if (!isDesktop()) {
      res.status(403).json({ error: 'The local address is managed by the server environment on this deployment.' })
      return
    }
    void (async () => {
      const body = bodyOf(req)
      const action = body.action
      const hostname = typeof body.hostname === 'string' ? body.hostname.trim().toLowerCase() : ''
      if (!isValidLocalHostname(hostname)) {
        res.status(400).json({ error: 'hostname must be a .local or .localhost name' })
        return
      }
      if (action === 'status') { res.json(hostnameStatus(hostname) satisfies HostnameStatus); return }
      if (action === 'install') {
        const r = await installHostname(hostname)
        res.json({ ...r, status: hostnameStatus(hostname) } satisfies HostnameActionResult)
        return
      }
      if (action === 'uninstall') {
        const r = await uninstallHostname(hostname)
        res.json({ ...r, status: hostnameStatus(hostname) } satisfies HostnameActionResult)
        return
      }
      res.status(400).json({ error: "action must be 'status', 'install' or 'uninstall'" })
    })()
  })

  /**
   * POST /api/settings/docker — manage the local Docker LibreTranslate (desktop).
   * Body: { action: 'start' | 'stop' | 'status' }.
   */
  router.post('/docker', (req: Request, res: Response): void => {
    if (!isDesktop()) {
      res.status(403).json({ error: 'Docker management is only available in the desktop build.' })
      return
    }
    void (async () => {
      const action = bodyOf(req).action
      if (action === 'start') { res.json(await startTranslate() satisfies DockerRunResult); return }
      if (action === 'stop') { res.json(await stopTranslate() satisfies DockerRunResult); return }
      if (action === 'status') {
        const available = await dockerAvailable()
        const reach = available ? await translateReachable(DOCKER_TRANSLATE_URL) : { reachable: false, message: 'Docker not available.' }
        res.json({ available, ...reach } satisfies DockerStatusResult)
        return
      }
      res.status(400).json({ error: "action must be 'start', 'stop' or 'status'" })
    })()
  })

  const LLM_PENDING: PendingField[] = [
    ['llm_provider', 'enum'], ['llm_ollama_url', 'text'], ['llm_docker', 'bool'], ['llm_compat_url', 'text'],
    ['llm_openai_api_key', 'secret'], ['llm_compat_api_key', 'secret'], ['llm_anthropic_api_key', 'secret'],
    ['llm_gemini_api_key', 'secret'], ['llm_mistral_api_key', 'secret'], ['llm_model', 'text'],
  ]

  /**
   * POST /api/settings/llm/models — the provider's current model list, using the
   * form's pending values.
   *
   * A POST rather than reusing GET /api/llm/models because the useful moment is
   * "I have just pasted an API key and want to see what it can run" — before
   * Save. The GET (saved config only) stays for everything else.
   */
  router.post('/llm/models', ownerOnly, (req: Request, res: Response): void => {
    // Owner-only and rate-limited, for the reason given on /translate/test.
    void (async () => {
      const cfg = settingsToLlmConfig(withPending(bodyOf(req), LLM_PENDING))
      if (cfg.provider === 'off') { res.json({ models: [] } satisfies LlmModelsResponse); return }
      res.json({ models: await listProviderModels(cfg) } satisfies LlmModelsResponse)
    })()
  })

  /**
   * POST /api/settings/llm/test — verify the AI-assist config works by asking for
   * one tiny summary (the cheapest round-trip that proves the whole path). Same
   * SSRF guard as the translate test: pending body values (esp. URLs) are honoured
   * only on the desktop build.
   */
  router.post('/llm/test', ownerOnly, (req: Request, res: Response): void => {
    // Owner-only and rate-limited, for the reason given on /translate/test.
    void (async () => {
      const cfg = settingsToLlmConfig(withPending(bodyOf(req), LLM_PENDING))
      if (cfg.provider === 'off') { res.json({ reachable: false, message: 'No AI provider is selected.' } satisfies TranslateTestResult); return }
      if (!cfg.model) { res.json({ reachable: false, message: 'Set a model name first (e.g. "llama3.2:3b").' } satisfies TranslateTestResult); return }
      try {
        // A heading is passed too, so the test exercises the same prompt shape the
        // editor sends rather than a simpler one that could pass while the real
        // path fails.
        const out = await summarize(
          'Led a small team building a customer-facing web app in React and Node.',
          'en',
          ['Customer: Nordic Retail AS', 'Project name: Self-service portal'],
          cfg,
        )
        res.json({ reachable: true, message: `Working — e.g. "${out}"` } satisfies TranslateTestResult)
      } catch (err) {
        res.json({ reachable: false, message: err instanceof LlmError ? err.message : 'AI assist test failed.' } satisfies TranslateTestResult)
      }
    })()
  })

  /**
   * POST /api/settings/llm/docker — manage the local Docker Ollama (desktop).
   * Body: { action: 'start' | 'stop' | 'status', model? }.
   */
  router.post('/llm/docker', (req: Request, res: Response): void => {
    if (!isDesktop()) {
      res.status(403).json({ error: 'Docker management is only available in the desktop build.' })
      return
    }
    void (async () => {
      const body = bodyOf(req)
      const action = body.action
      if (action === 'start') {
        const model = typeof body.model === 'string' && body.model.trim() ? body.model : currentSettings().llm_model
        res.json(await startOllama(model) satisfies DockerRunResult)
        return
      }
      if (action === 'stop') { res.json(await stopOllama() satisfies DockerRunResult); return }
      if (action === 'status') {
        const available = await ollamaDockerAvailable()
        const reach = available ? await ollamaReachable(DOCKER_OLLAMA_URL) : { reachable: false, message: 'Docker not available.' }
        res.json({ available, ...reach } satisfies DockerStatusResult)
        return
      }
      res.status(400).json({ error: "action must be 'start', 'stop' or 'status'" })
    })()
  })

  return router
}
