import type { LiveModel } from '../../ai/modelPicker'
import type { GlossaryPayload } from '../../ai/glossary'
import type {
  LlmCompleteResult, LlmModelsResponse, LlmStatusResponse, SummarizeResult, TranslateResult, TranslateStatusResponse,
} from '../../../../shared/contracts'
import { UnauthorizedError, fail, request, safe, serverMessage } from './http'
import type { AssistStatus, DockerActionResult, SettingsUpdate, TranslateTestResult } from './types'
import { ASSIST_OFF } from './types'

/** What a caller can do with one model call beyond reading its text. */
export interface LlmCallControl {
  /** Aborting it cancels the request, and with it the model's own work. */
  signal?: AbortSignal
  /** Called before the text is returned, when the model hit its token limit. */
  onTruncated?: () => void
}

/** Translation and the AI model behind every assist — both proxied by the server. Part of `api` (../api.ts); call it through there. */
export const assistApi = {
  // ── Translation assist ──────────────────────────────────────────────────

  /**
   * Whether the server has a LibreTranslate instance configured. Never
   * throws — returns false on any error so the UI just hides the feature.
   */
  async translateStatus(): Promise<boolean> {
    return safe(async () => {
      const res = await request('GET', '/api/translate/status')
      if (!res.ok) return false
      const json = await res.json() as Partial<TranslateStatusResponse>
      return json.configured === true
    }, false)
  },

  /**
   * Draft-translate a single field. `source`/`target` are app locale codes
   * (e.g. 'en', 'no'). Throws ServerError with a user-safe message on failure.
   */
  async translate(
    text: string, source: string, target: string, glossary?: GlossaryPayload,
  ): Promise<string> {
    const res = await request('POST', '/api/translate', { text, source, target, glossary })
    if (!res.ok) {
      await fail(res, 'Translation failed')
    }
    const json = await res.json() as TranslateResult
    return json.translation
  },

  // ── The AI model behind every assist ──────────────────────────────────────

  /**
   * Whether an LLM backend is configured, WHERE it runs, and whether it's rated
   * high-end. Never throws — an unreachable server reads as "not configured",
   * which hides the AI affordances rather than showing broken ones.
   */
  async llmStatus(): Promise<AssistStatus> {
    return safe(async () => {
      const res = await request('GET', '/api/llm/status')
      if (!res.ok) return ASSIST_OFF
      const json = await res.json() as Partial<LlmStatusResponse>
      if (json.configured !== true) return ASSIST_OFF
      return {
        configured: true,
        provider: json.provider ?? '',
        model: json.model ?? '',
        // Fail CLOSED on both flags: if the server didn't say it's local, assume
        // it isn't (getting that wrong promises privacy we don't have); if it
        // didn't say high-end, assume it isn't (getting that wrong runs a
        // whole-CV review on a 3B model and presents the result as advice).
        local: json.local === true,
        highEnd: json.high_end === true,
      }
    }, ASSIST_OFF)
  },

  /**
   * Run one assist prompt against the configured model. Throws on failure.
   * `advanced` asks for the high-end budget (bigger prompt, longer reply and
   * timeout) and is refused server-side unless the model is declared high-end.
   */
  async llmComplete(
    prompt: string, maxTokens?: number, advanced?: boolean, control: LlmCallControl = {},
  ): Promise<string> {
    const res = await request('POST', '/api/llm/complete', { prompt, max_tokens: maxTokens, advanced }, control.signal)
    if (!res.ok) {
      if (res.status === 401) throw new UnauthorizedError()
      // A plain Error, not ServerError: the assist UIs surface `.message`
      // directly and don't branch on the status.
      throw new Error(await serverMessage(res, `The AI model could not complete that request (${res.status})`))
    }
    const json = await res.json() as Partial<LlmCompleteResult>
    if (typeof json.text !== 'string' || !json.text.trim()) throw new Error('The AI model returned no text')
    if (json.truncated === true) control.onTruncated?.()
    return json.text
  },

  /**
   * Summarize a long description into one line in `locale`'s language. Throws
   * on failure.
   *
   * `context` is the entry's heading lines ("Customer: Statoil") — what the
   * reader already sees, and therefore what the summary must not restate. See
   * `lib/ai/summarizeBatch → summaryContext`.
   */
  async summarize(text: string, locale: string, context: string[] = [], mode: 'summary' | 'extract' = 'summary'): Promise<string> {
    const res = await request('POST', '/api/summarize', { text, locale, context, ...(mode === 'extract' ? { mode } : {}) })
    if (!res.ok) {
      await fail(res, 'Summarize failed')
    }
    const json = await res.json() as SummarizeResult
    return json.summary
  },

  /** Test the AI-assist config with one tiny request. Never throws. */
  async testLlm(input?: SettingsUpdate): Promise<TranslateTestResult> {
    return safe(async () => {
      const res = await request('POST', '/api/settings/llm/test', input ?? {})
      if (!res.ok) return { reachable: false, message: `Test failed (${res.status})` }
      return await res.json() as TranslateTestResult
    }, { reachable: false, message: 'Test request failed.' })
  },

  /** Start/stop/status the managed Docker Ollama. `model` used on start. Never throws. */
  async ollamaDocker(action: 'start' | 'stop' | 'status', model?: string): Promise<DockerActionResult> {
    return safe(async () => {
      const res = await request('POST', '/api/settings/llm/docker', { action, model })
      if (!res.ok) {
        return { available: false, message: await serverMessage(res, `Docker ${action} failed (${res.status})`) }
      }
      return await res.json() as DockerActionResult
    }, { available: false, message: `Docker ${action} request failed.` })
  },

  /**
   * Models the configured Ollama has pulled, for the settings model picker.
   * Never throws — an empty list just means "nothing to merge with the curated
   * catalog" (instance down, or a provider we can't enumerate).
   */
  async llmModels(pending?: SettingsUpdate): Promise<LiveModel[]> {
    return safe(async () => {
      // POST with the form's pending values when we have them: the useful
      // moment is right after pasting a key, BEFORE Save. The server honours
      // pending values on the desktop build only (SSRF guard).
      const res = pending
        ? await request('POST', '/api/settings/llm/models', pending)
        : await request('GET', '/api/llm/models')
      if (!res.ok) return []
      const json = await res.json() as Partial<LlmModelsResponse>
      return Array.isArray(json.models)
        ? json.models.filter((m): m is LiveModel => typeof m?.id === 'string' && !!m.id)
        : []
    }, [])
  },

}
