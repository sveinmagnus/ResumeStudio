import { useCallback, useEffect, useMemo, useState } from 'react'
import { X, Loader2, Check, Settings } from 'lucide-react'
import { resetLlmAvailability } from '../lib/ai/llmClient'
import { looksHighEnd } from '../lib/ai/llmAssist'
import { resetAssistConsent } from './ui/AssistRun'
import { buildModelOptions, type LiveModel } from '../lib/ai/modelPicker'
import { forcedLanguages, resolveTranslateLanguages, DEFAULT_TRANSLATE_LANGUAGES } from '../lib/ai/translateLanguages'
import {
  api, type SettingsStatus, type SettingsUpdate, type UpdateStatus, type UpdateCheck,
  type MeInfo, UnauthorizedError,
} from '../lib/sync/api'
import { resetTranslationAvailability } from '../lib/ai/translateClient'
import { useDialog } from './ui/useDialog'
import { useStore } from '../store/useStore'
import {
  SettingsFormProvider, type SettingsForm, type UiProvider, type LlmUiProvider,
  type LlmKeys, type LlmKeyName,
} from './settings/context'
import { SettingsTabs, type TabDef } from './settings/SettingsTabs'
import { VersionTab } from './settings/VersionTab'
import { TranslationTab } from './settings/TranslationTab'
import { AiAssistTab } from './settings/AiAssistTab'
import { SyncTab } from './settings/SyncTab'
import { AddressTab } from './settings/AddressTab'
import { DesktopTab } from './settings/DesktopTab'
import { AgentsTab } from './settings/AgentsTab'
import { DefaultFontsSection } from './settings/sections'
import { updatePollMs } from '../../shared/updateProgress'

/**
 * Version first, and the tab the dialog opens on: "what am I running, is there
 * a newer one" is what Settings is opened for most, and it is where an update
 * is installed and diagnostics are copied. The rest runs from the assists
 * (AI, translation, agents) through how exports look and where the data is kept
 * to the desktop-only machine settings. The "No AI model" hints open AI assist
 * by name, so they do not depend on this order.
 */
const TABS: TabDef[] = [
  { id: 'version', label: 'Version' },
  { id: 'ai', label: 'AI assist' },
  { id: 'translation', label: 'Translation' },
  { id: 'agents', label: 'AI agents' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'sync', label: 'Sync & backup' },
  { id: 'address', label: 'Local address' },
  { id: 'desktop', label: 'Start & menu' },
]

/**
 * Tabs with nothing to set on a server deployment, hidden there rather than
 * shown to say so: the desktop menu entry, and the local name for a machine
 * that is reached at whatever address the server is published on.
 */
const DESKTOP_ONLY_TABS = new Set(['desktop', 'address'])

/** The tabs a build shows. On a server, Sync & backup holds only the file backup, and says so. */
function settingsTabs(managed: boolean): TabDef[] {
  if (managed) return TABS
  return TABS
    .filter((t) => !DESKTOP_ONLY_TABS.has(t.id))
    .map((t) => (t.id === 'sync' ? { ...t, label: 'Backup' } : t))
}

/**
 * Tabs whose fields are part of the server-side Save form. Version is read-only
 * and Appearance is a client preference that persists as you change it, so a
 * Save button on either would be a no-op that implies unsaved work.
 */
const SAVEABLE_TABS = new Set(['translation', 'ai', 'sync', 'address'])

interface SettingsModalProps {
  /** Which tab to land on. Used when something deep-links into a setting. */
  initialTab?: string
  onClose: () => void
  /** Called after a successful save so the picker can refresh sync status etc. */
  onChanged: () => void
  onUnauthorized: () => void
}

/**
 * In-app settings (desktop build). Lets the user pick a translation provider
 * (off / LibreTranslate local-Docker or remote / DeepL / Google / Azure) with
 * its API key, and set the cloud-sync backup folder. On a server build the API
 * reports `managed:false` and this renders a read-only explanation instead.
 */
export function SettingsModal({ initialTab, onClose, onChanged, onUnauthorized }: SettingsModalProps) {
  const dialogRef = useDialog(onClose)
  const [status, setStatus] = useState<SettingsStatus | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [tab, setTab] = useState<string>(initialTab ?? 'version')

  // Form state
  const [provider, setProvider] = useState<UiProvider>('off')
  const [libreUrl, setLibreUrl] = useState('')
  const [azureRegion, setAzureRegion] = useState('')
  const [backupDir, setBackupDir] = useState('')
  // Local address: the name this machine answers on, and the port to prefer.
  const [localHostname, setLocalHostname] = useState('')
  const [localPort, setLocalPort] = useState(0)
  // API keys — empty means "unchanged" (the stored key is masked). `*Set` tracks
  // whether a key is already saved, to show a "(saved)" placeholder.
  const [keys, setKeys] = useState({ libre: '', deepl: '', google: '', azure: '' })
  const [keySet, setKeySet] = useState({ libre: false, deepl: false, google: false, azure: false })

  const [saving, setSaving] = useState(false)
  const [saveMsg, setSaveMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [test, setTest] = useState<{ busy: boolean; text?: string; ok?: boolean }>({ busy: false })
  const [docker, setDocker] = useState<{ busy: boolean; text?: string; ok?: boolean }>({ busy: false })
  // Which languages the Docker LibreTranslate installs. The locales the user is
  // editing in can't be deselected — see lib/ai/translateLanguages.ts.
  const [transLangs, setTransLangs] = useState<string[]>(DEFAULT_TRANSLATE_LANGUAGES)
  const primaryLocale = useStore((s) => s.primaryLocale)
  const secondaryLocale = useStore((s) => s.secondaryLocale)
  const forcedLangs = useMemo(
    () => forcedLanguages(primaryLocale, secondaryLocale),
    [primaryLocale, secondaryLocale],
  )

  // AI assist form state
  const [llmProvider, setLlmProvider] = useState<LlmUiProvider>('off')
  const [llmOllamaUrl, setLlmOllamaUrl] = useState('')
  const [llmCompatUrl, setLlmCompatUrl] = useState('')
  const [llmModel, setLlmModel] = useState('')
  const [llmKeys, setLlmKeys] = useState<LlmKeys>({ openai: '', anthropic: '', gemini: '', mistral: '', compat: '' })
  const [llmKeySet, setLlmKeySet] = useState<Record<LlmKeyName, boolean>>(
    { openai: false, anthropic: false, gemini: false, mistral: false, compat: false })
  /**
   * "This model is high-end" — the gate on the advanced assists. `touched`
   * tracks whether the USER set it: until they do, changing the model re-runs
   * the `looksHighEnd` suggestion, and once they do it stops second-guessing
   * them. Without that, ticking the box for an unrecognised model id and then
   * fixing a typo in that id would silently untick it again.
   */
  const [llmHighEnd, setLlmHighEnd] = useState(false)
  const [highEndTouched, setHighEndTouched] = useState(false)
  const [llmTest, setLlmTest] = useState<{ busy: boolean; text?: string; ok?: boolean }>({ busy: false })
  const [llmDocker, setLlmDocker] = useState<{ busy: boolean; text?: string; ok?: boolean }>({ busy: false })
  // Models the running Ollama has pulled, merged with the curated catalog to
  // populate the model datalist. Empty until asked for (or if nothing is up).
  const [liveModels, setLiveModels] = useState<LiveModel[]>([])
  const [modelsBusy, setModelsBusy] = useState(false)

  // ── Updates ───────────────────────────────────────────────────────────────
  const [upd, setUpd] = useState<UpdateStatus | null>(null)
  const [updBusy, setUpdBusy] = useState<null | 'check' | 'install' | 'checkOnly' | 'auto' | 'rollback'>(null)
  // The check-only answer, for a build that can't install what it finds.
  const [updCheck, setUpdCheck] = useState<UpdateCheck | null>(null)
  const [updCheckErr, setUpdCheckErr] = useState<string | null>(null)
  // Only an owner may ask GitHub anything (server/routes/update.ts).
  const [me, setMe] = useState<MeInfo | null>(null)

  const seed = useCallback((s: SettingsStatus) => {
    setStatus(s)
    const v = s.settings
    // Only libretranslate splits into two UI options (Docker vs remote); every
    // other provider passes through as itself.
    const ui: UiProvider =
      v.translate_provider === 'libretranslate' ? (v.translate_docker ? 'libre_docker' : 'libre_remote')
      : v.translate_provider
    setProvider(ui)
    setLibreUrl(v.libretranslate_url)
    setAzureRegion(v.azure_region)
    setTransLangs(v.translate_languages?.length ? v.translate_languages : DEFAULT_TRANSLATE_LANGUAGES)
    setBackupDir(v.backup_dir)
    setLocalHostname(v.local_hostname ?? '')
    setLocalPort(typeof v.local_port === 'number' ? v.local_port : 0)
    setKeys({ libre: '', deepl: '', google: '', azure: '' })
    setKeySet({
      libre: v.libretranslate_api_key_set, deepl: v.deepl_api_key_set,
      google: v.google_api_key_set, azure: v.azure_api_key_set,
    })
    // Same split as translate: only ollama has a Docker/remote pair.
    const llmUi: LlmUiProvider =
      v.llm_provider === 'ollama' ? (v.llm_docker ? 'ollama_docker' : 'ollama_remote')
      : v.llm_provider
    setLlmProvider(llmUi || 'off')
    setLlmOllamaUrl(v.llm_ollama_url ?? '')
    setLlmCompatUrl(v.llm_compat_url ?? '')
    setLlmModel(v.llm_model ?? '')
    setLlmHighEnd(v.llm_high_end === true)
    // Only a stored TICK counts as a decision to protect: it's an explicit
    // opt-in, and re-suggesting over it could silently untick it when the user
    // edits the model id. A stored `false` is indistinguishable from "never
    // decided" (it's the default), so the suggestion stays live — and it can
    // only ever offer to turn the gate ON, in view, before Save.
    setHighEndTouched(v.llm_high_end === true)
    setLlmKeys({ openai: '', anthropic: '', gemini: '', mistral: '', compat: '' })
    setLlmKeySet({
      openai: !!v.llm_openai_api_key_set,
      anthropic: !!v.llm_anthropic_api_key_set,
      gemini: !!v.llm_gemini_api_key_set,
      mistral: !!v.llm_mistral_api_key_set,
      compat: !!v.llm_compat_api_key_set,
    })
  }, [])

  useEffect(() => {
    api.getSettings()
      .then(seed)
      .catch((err: unknown) => {
        if (err instanceof UnauthorizedError) { onUnauthorized(); return }
        setLoadErr('Could not load settings.')
      })
    api.updateStatus().then(setUpd).catch(() => setUpd(null))
  }, [seed, onUnauthorized])

  useEffect(() => {
    let cancelled = false
    void api.me().then((m) => { if (!cancelled) setMe(m) })
    return () => { cancelled = true }
  }, [])

  const onCheckOnly = useCallback(async () => {
    setUpdBusy('checkOnly')
    setUpdCheckErr(null)
    try {
      setUpdCheck(await api.checkForUpdateOnly())
    } catch (err) {
      if (err instanceof UnauthorizedError) { onUnauthorized(); return }
      setUpdCheck(null)
      setUpdCheckErr((err as Error).message)
    } finally {
      setUpdBusy(null)
    }
  }, [onUnauthorized])

  /** Run one update action; a failure lands on the status as its error. */
  const runUpdate = useCallback(async (
    kind: 'check' | 'install' | 'auto' | 'rollback', action: () => Promise<UpdateStatus>,
  ) => {
    setUpdBusy(kind)
    try {
      setUpd(await action())
    } catch (err) {
      if (err instanceof UnauthorizedError) { onUnauthorized(); return }
      setUpd((u) => (u ? { ...u, state: 'error', error: (err as Error).message } : u))
    } finally {
      setUpdBusy(null)
    }
  }, [onUnauthorized])

  const onCheckUpdate = useCallback(() => runUpdate('check', () => api.checkForUpdate()), [runUpdate])
  const onInstallUpdate = useCallback(
    () => runUpdate('install', () => api.installUpdate().then(() => api.updateStatus())), [runUpdate])
  const onSetAutoUpdate = useCallback(
    (enabled: boolean) => runUpdate('auto', () => api.setAutoUpdate(enabled)), [runUpdate])
  const onRollbackUpdate = useCallback(
    () => runUpdate('rollback', () => api.rollbackUpdate().then(() => api.updateStatus())), [runUpdate])

  // While an install runs, follow it: the status was read once at the click,
  // so the tab sat on its first reading ("0%") until the app restarted. Idle,
  // nothing here needs a poll — the tab reads the status when it opens.
  const installRunning = upd?.state === 'downloading' || upd?.state === 'applying'
  useEffect(() => {
    if (!installRunning) return
    const t = setInterval(() => {
      // The probe, not updateStatus: that one answers "this build does not update
      // itself" when the server is unreachable, and the server IS unreachable while
      // the app restarts to apply the update, so the tab told a desktop user the
      // opposite of what was happening. A server that does not answer keeps the
      // last reading.
      void api.updateProbe().then((p) => { if (p.kind === 'status') setUpd(p.status) })
    }, updatePollMs(upd?.state))
    return () => clearInterval(t)
  }, [installRunning, upd?.state])

  // Map the form to a settings update. Keys are only included when (re)typed, so
  // a masked-but-saved key is preserved server-side.
  const buildUpdate = useCallback((): SettingsUpdate => {
    const u: SettingsUpdate = {
      backup_dir: backupDir.trim(),
      local_hostname: localHostname.trim().toLowerCase(),
      local_port: localPort,
    }
    switch (provider) {
      case 'off': u.translate_provider = 'off'; break
      // Carries no config of its own — it borrows the summarize settings below.
      case 'llm': u.translate_provider = 'llm'; break
      case 'libre_docker':
        u.translate_provider = 'libretranslate'; u.translate_docker = true
        // Resolve here (not on change) so the forced locales are always saved,
        // even if the user never touched the list.
        u.translate_languages = resolveTranslateLanguages(transLangs, primaryLocale, secondaryLocale)
        break
      case 'libre_remote':
        u.translate_provider = 'libretranslate'; u.translate_docker = false
        u.libretranslate_url = libreUrl.trim()
        if (keys.libre.trim()) u.libretranslate_api_key = keys.libre.trim()
        break
      case 'deepl': u.translate_provider = 'deepl'; if (keys.deepl.trim()) u.deepl_api_key = keys.deepl.trim(); break
      case 'google': u.translate_provider = 'google'; if (keys.google.trim()) u.google_api_key = keys.google.trim(); break
      case 'azure':
        u.translate_provider = 'azure'; u.azure_region = azureRegion.trim()
        if (keys.azure.trim()) u.azure_api_key = keys.azure.trim()
        break
    }
    u.llm_model = llmModel.trim()
    // Off means no assists at all, advanced included — don't persist a stale tick.
    u.llm_high_end = llmProvider !== 'off' && llmHighEnd
    switch (llmProvider) {
      case 'off': u.llm_provider = 'off'; break
      case 'ollama_docker': u.llm_provider = 'ollama'; u.llm_docker = true; break
      case 'ollama_remote':
        u.llm_provider = 'ollama'; u.llm_docker = false
        u.llm_ollama_url = llmOllamaUrl.trim()
        break
      case 'openai': case 'anthropic': case 'gemini': case 'mistral':
        u.llm_provider = llmProvider
        if (llmKeys[llmProvider].trim()) u[`llm_${llmProvider}_api_key` as const] = llmKeys[llmProvider].trim()
        break
      case 'compat':
        u.llm_provider = 'compat'; u.llm_compat_url = llmCompatUrl.trim()
        if (llmKeys.compat.trim()) u.llm_compat_api_key = llmKeys.compat.trim()
        break
    }
    return u
  }, [provider, libreUrl, azureRegion, backupDir, keys, llmProvider, llmOllamaUrl, llmCompatUrl, llmModel, llmKeys,
      llmHighEnd, transLangs, primaryLocale, secondaryLocale, localHostname, localPort])

  /**
   * Setting the model also SUGGESTS whether it's high-end, until the user
   * expresses an opinion — see `highEndTouched`. Wrapped here rather than in the
   * tab so the suggestion can't be bypassed by a second caller.
   */
  const onModelChange = useCallback((v: string) => {
    setLlmModel(v)
    if (!highEndTouched) setLlmHighEnd(looksHighEnd(v))
  }, [highEndTouched])

  const onHighEndChange = useCallback((v: boolean) => {
    setLlmHighEnd(v)
    setHighEndTouched(true)
  }, [])

  /**
   * Persist the form. Returns an error string, or null on success — shared by
   * Save and by the "Save and test" buttons, which must not test a config the
   * server isn't actually running.
   */
  const doSave = useCallback(async (): Promise<string | null> => {
    try {
      const next = await api.saveSettings(buildUpdate())
      seed(next)
      // The editor memoizes "is translate/summarize configured?" — clear both
      // so the next mount re-probes against the new config.
      resetTranslationAvailability()
      resetLlmAvailability()
      // Consent to send content to one provider is not consent to send it to
      // the next one — re-ask after any settings change.
      resetAssistConsent()
      onChanged()
      return null
    } catch (err) {
      if (err instanceof UnauthorizedError) { onUnauthorized(); return 'Unauthorized' }
      return (err as Error).message
    }
  }, [buildUpdate, seed, onChanged, onUnauthorized])

  const onSave = useCallback(async () => {
    setSaving(true); setSaveMsg(null)
    const err = await doSave()
    setSaveMsg(err ? { ok: false, text: err } : { ok: true, text: 'Saved.' })
    setSaving(false)
  }, [doSave])

  /**
   * Save, THEN test — hence the "Save and test" label.
   *
   * Testing the pending form alone was misleading: the probe posts the unsaved
   * values, but some providers ignore them and read the server's live config
   * (the `llm` translator borrows the SAVED summarize settings), so a green
   * "Working" could describe a config that isn't in effect. Saving first makes
   * the result true by construction.
   */
  const onTest = useCallback(async () => {
    setTest({ busy: true })
    const err = await doSave()
    if (err) { setTest({ busy: false, ok: false, text: `Could not save: ${err}` }); return }
    const r = await api.testTranslate(buildUpdate())
    setTest({ busy: false, ok: r.reachable, text: r.message })
  }, [doSave, buildUpdate])

  const onDocker = useCallback(async (action: 'start' | 'stop' | 'status') => {
    setDocker({ busy: true })
    const r = await api.translateDocker(action)
    const ok = r.ok ?? r.reachable ?? false
    setDocker({ busy: false, ok, text: r.message })
  }, [])

  /** Save, then test — see onTest. */
  const onTestLlm = useCallback(async () => {
    setLlmTest({ busy: true })
    const err = await doSave()
    if (err) { setLlmTest({ busy: false, ok: false, text: `Could not save: ${err}` }); return }
    const r = await api.testLlm(buildUpdate())
    setLlmTest({ busy: false, ok: r.reachable, text: r.message })
  }, [doSave, buildUpdate])

  const onOllamaDocker = useCallback(async (action: 'start' | 'stop' | 'status') => {
    setLlmDocker({ busy: true })
    const r = await api.ollamaDocker(action, llmModel.trim())
    const ok = r.ok ?? r.reachable ?? false
    setLlmDocker({ busy: false, ok, text: r.message })
  }, [llmModel])

  // The model picker only makes sense for Ollama — OpenAI/compat endpoints have
  // no list we can enumerate, so they keep the plain free-text field.
  const isOllama = llmProvider === 'ollama_docker' || llmProvider === 'ollama_remote'
  const modelOpts = useMemo(
    () => buildModelOptions(llmProvider, liveModels),
    [llmProvider, liveModels],
  )

  /**
   * Ask the provider what it currently offers. Sends the form's PENDING values
   * so a key you just pasted works before Save — otherwise the first refresh
   * after entering a key would always come back empty, which is precisely when
   * you want the list.
   */
  const refreshModels = useCallback(async () => {
    setModelsBusy(true)
    setLiveModels(await api.llmModels(buildUpdate()))
    setModelsBusy(false)
  }, [buildUpdate])

  // Populate when a provider that can be asked is showing, so the list is there
  // before the user opens it. Cheap, and silently empty if nothing answers.
  // Keyed on the provider only: re-running on every keystroke in the key field
  // would hammer the provider's API.
  useEffect(() => {
    if (llmProvider !== 'off') void refreshModels()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the provider only (see above), so typing a key does not hammer the provider API
  }, [llmProvider])

  const managed = status?.managed === true
  const keyPlaceholder = (set: boolean) => (set ? '•••••• (saved — leave blank to keep)' : 'API key')

  const form: SettingsForm = {
    status, managed, keyPlaceholder,
    provider, setProvider, libreUrl, setLibreUrl, azureRegion, setAzureRegion,
    keys, setKeys, keySet, docker, onDocker, test, onTest,
    transLangs, setTransLangs, forcedLangs,
    llmProvider, setLlmProvider, llmOllamaUrl, setLlmOllamaUrl,
    llmCompatUrl, setLlmCompatUrl, llmModel, setLlmModel: onModelChange,
    llmHighEnd, setLlmHighEnd: onHighEndChange,
    llmKeys, setLlmKeys, llmKeySet, llmTest, onTestLlm,
    llmDocker, onOllamaDocker, isOllama, modelOpts, modelsBusy, refreshModels,
    backupDir, setBackupDir,
    localHostname, setLocalHostname, localPort, setLocalPort,
    upd, updBusy, onCheckUpdate, onInstallUpdate, onSetAutoUpdate, onRollbackUpdate,
    updCheck, updCheckErr, onCheckOnly, me,
  }

  return (
    <div className="sm-backdrop" onClick={onClose}>
      <div className="sm-card" ref={dialogRef} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Settings">
        <header className="sm-head">
          <Settings size={18} />
          <h2 className="sm-title">Settings</h2>
          <button className="sm-x" onClick={onClose} aria-label="Close settings"><X size={18} /></button>
        </header>

        {!status && !loadErr && (
          <div className="sm-loading"><Loader2 size={18} className="sm-spin" /> Loading…</div>
        )}
        {loadErr && <div className="sm-msg sm-err" role="alert">{loadErr}</div>}

        {status && (
          // Tablist first in the DOM — both for the ARIA tabs pattern (Tab
          // moves from the selected tab into the panel) and because plain
          // `row` then puts it on the LEFT visually, with no reordering needed.
          <div className="sm-layout">
            <SettingsTabs
              tabs={settingsTabs(managed)}
              active={tab}
              onChange={setTab}
            />
            <div
              className="sm-body"
              role="tabpanel"
              id={`sm-panel-${tab}`}
              aria-labelledby={`sm-tab-${tab}`}
              tabIndex={0}
            >
              <SettingsFormProvider value={form}>
                {tab === 'version' && <VersionTab />}
                {tab === 'translation' && <TranslationTab />}
                {tab === 'ai' && <AiAssistTab />}
                {tab === 'sync' && <SyncTab />}
                {tab === 'address' && <AddressTab />}
                {tab === 'desktop' && <DesktopTab />}
                {tab === 'agents' && <AgentsTab />}
                {tab === 'appearance' && <DefaultFontsSection />}
              </SettingsFormProvider>

              {saveMsg && (
                <div className={`sm-msg ${saveMsg.ok ? 'sm-ok-box' : 'sm-err'}`} role={saveMsg.ok ? 'status' : 'alert'}>
                  {saveMsg.text}
                </div>
              )}

              <div className="sm-foot">
                <button className="sm-btn sm-ghost" onClick={onClose}>Close</button>
                {/* Save only where there IS something to save: Version is
                    read-only and Appearance is a client preference that
                    persists as you change it. */}
                {managed && SAVEABLE_TABS.has(tab) && (
                  <button className="sm-btn sm-primary" onClick={() => void onSave()} disabled={saving}>
                    {saving ? <Loader2 size={14} className="sm-spin" /> : <Check size={14} />} Save
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      <style>{`
        .sm-backdrop {
          position: fixed; inset: 0; z-index: 50;
          background: rgba(15,23,42,.45); backdrop-filter: blur(2px);
          display: flex; align-items: flex-start; justify-content: center;
          padding: 48px 16px; overflow-y: auto;
        }
        .sm-card {
          width: 100%; max-width: 720px; background: var(--paper);
          border: 1px solid var(--line); border-radius: var(--r-lg);
          box-shadow: var(--shadow-lg); overflow: hidden;
        }
        .sm-head {
          display: flex; align-items: center; gap: 9px;
          padding: 16px 18px; border-bottom: 1px solid var(--line);
          color: var(--accent);
        }
        .sm-title { font-size: 17px; font-weight: 600; flex: 1; }
        /* Panel + tab rail. The tablist is FIRST in the DOM (ARIA tabs order);
           plain row-direction flex is what leaves it on the left. */
        .sm-layout { display: flex; flex-direction: row; align-items: stretch; }
        /* SettingsTabs' wrapper — the positioning context the narrow popout
           below anchors to. */
        .sm-nav { position: relative; flex: 0 0 156px; display: flex; flex-direction: column; }
        /* Tab rail. Vertical so the whole list stays visible as it grows —
           height is what this modal has to spare. A horizontal bar shows only
           what fits before the fold, which is an overview of nothing. */
        .sm-tabs {
          display: flex; flex-direction: column; gap: 2px;
          flex: 1; padding: 12px 0;
          border-right: 1px solid var(--line); background: var(--paper-sunken);
        }
        .sm-tab {
          flex: 0 0 auto; padding: 9px 14px; border: none; background: none;
          font-size: 13px; font-weight: 500; color: var(--ink-soft); cursor: pointer;
          text-align: left;
          border-right: 2px solid transparent; margin-right: -1px;
          transition: color .12s, border-color .12s, background-color .12s;
          white-space: nowrap;
        }
        .sm-tab:hover { color: var(--accent); }
        .sm-tab.is-active {
          color: var(--accent); border-right-color: var(--accent);
          background: var(--paper); font-weight: 600;
        }
        /* Narrow screens: a side rail would starve the panel, so the list
           hides behind a disclosure button and pops out on demand. The burger
           is display:none outside this query, which is the whole mode switch —
           SettingsTabs renders both halves unconditionally and never learns
           the viewport width. */
        .sm-burger { display: none; }
        @media (max-width: 640px) {
          .sm-layout { flex-direction: column; }
          .sm-nav { flex-basis: auto; }
          /* .sm-card clips to its rounded corners via overflow:hidden — which
             would also clip the popout below, since it's an ABSOLUTE child
             that can extend past the card's own (short) content height. The
             popout draws its own bottom radius + shadow, so it reads as a
             self-contained floating panel rather than a clipped card corner. */
          .sm-card { overflow: visible; }
          .sm-burger {
            display: flex; align-items: center; gap: 8px; width: 100%;
            padding: 11px 16px; border: none; background: none;
            border-bottom: 1px solid var(--line);
            font-size: 13px; font-weight: 600; color: var(--ink); cursor: pointer;
          }
          .sm-burger:hover { color: var(--accent); }
          .sm-burger-label {
            flex: 1; text-align: left;
            white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
          }
          .sm-burger-chev { transition: transform .15s; flex-shrink: 0; color: var(--ink-faint); }
          .sm-burger-chev.open { transform: rotate(180deg); }
          /* Hidden until opened, then an overlay — NOT reflowed inline, so
             opening it doesn't push the panel down and closing doesn't jump
             the scroll position. */
          .sm-tabs {
            display: none;
            position: absolute; top: 100%; left: 0; right: 0; z-index: 20;
            flex: none; padding: 6px 0;
            border: 1px solid var(--line); border-top: none;
            border-radius: 0 0 var(--r-md) var(--r-md);
            box-shadow: var(--shadow-md);
            max-height: min(60vh, 360px); overflow-y: auto;
          }
          .sm-tabs.is-open { display: flex; }
          .sm-tab {
            padding: 11px 16px;
            border-right: none; margin-right: 0;
          }
          .sm-tab.is-active {
            border-right-color: transparent; background: var(--accent-wash);
          }
        }
        .sm-x { color: var(--ink-faint); display: grid; place-items: center; }
        .sm-x:hover { color: var(--ink); }
        .sm-loading { padding: 28px; display: flex; align-items: center; gap: 8px; color: var(--ink-faint); justify-content: center; }
        .sm-body { flex: 1 1 auto; min-width: 0; padding: 18px; }
        .sm-note {
          padding: 10px 14px; background: var(--accent-wash); color: var(--ink-soft);
          border-radius: var(--r-sm); font-size: 13px; margin-bottom: 12px;
        }
        .sm-row { display: flex; align-items: center; justify-content: space-between; font-size: 14px; padding: 6px 0; }
        .sm-pill { padding: 3px 10px; border-radius: 999px; font-size: 11px; font-weight: 600; background: var(--paper-sunken); color: var(--ink-faint); }
        .sm-pill-ok { background: #e8f6ee; color: #18794e; }
        .sm-sec { padding: 4px 0 16px; border-bottom: 1px solid var(--line); margin-bottom: 16px; }
        .sm-sec:last-of-type { border-bottom: none; margin-bottom: 8px; }
        .sm-sec-head { display: flex; align-items: center; gap: 7px; font-weight: 600; font-size: 14px; color: var(--ink); margin-bottom: 6px; }
        .sm-help { font-size: 12.5px; color: var(--ink-faint); margin: 4px 0 10px; line-height: 1.5; }
        .sm-help code { font-size: 11.5px; background: var(--paper-sunken); padding: 1px 5px; border-radius: 4px; }
        .sm-field-label { display: block; font-size: 12px; font-weight: 600; color: var(--ink-soft); margin-bottom: 5px; }
        .sm-sub { margin: 10px 0 8px; display: flex; flex-direction: column; gap: 8px; }
        .sm-input {
          width: 100%; padding: 8px 11px; font-size: 13px;
          border: 1px solid var(--line); border-radius: var(--r-sm);
          background: var(--paper); color: var(--ink);
        }
        .sm-input:focus { outline: none; border-color: var(--accent); }
        .sm-btn-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
        /* An input with a trailing icon action (the model field's refresh).
           Distinct from .sm-row, which is a space-between label/value line. */
        .sm-field-row { display: flex; align-items: center; gap: 6px; }
        .sm-field-row .sm-input { flex: 1 1 auto; min-width: 0; }
        .sm-btn-icon { flex: 0 0 auto; padding: 8px 10px; margin-top: 0; }
        /* Translate-install language picker: a compact multi-column checklist
           (15 locales would be a very long single column). */
        .sm-lang-grid {
          display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
          gap: 2px 10px; margin: 6px 0 4px;
          padding: 8px 10px; background: var(--paper-sunken);
          border: 1px solid var(--line); border-radius: var(--r-sm);
        }
        .sm-lang { display: flex; align-items: center; gap: 7px; font-size: 13px; cursor: pointer; }
        .sm-lang input { accent-color: var(--accent); width: 14px; height: 14px; flex-shrink: 0; }
        /* Forced (editing / pivot) languages read as fixed, not broken. */
        .sm-lang.is-forced { color: var(--ink-faint); cursor: default; }
        .sm-lang.is-forced input { cursor: default; }
        .sm-btn {
          display: inline-flex; align-items: center; gap: 6px;
          padding: 7px 12px; border-radius: var(--r-sm);
          border: 1px solid var(--line); background: var(--paper);
          color: var(--ink); font-size: 12.5px; font-weight: 600;
        }
        .sm-btn:hover:not(:disabled) { border-color: var(--accent); color: var(--accent); }
        .sm-btn:disabled { opacity: .5; cursor: default; }
        .sm-primary { background: var(--accent); color: #fff; border-color: var(--accent); }
        .sm-primary:hover:not(:disabled) { background: var(--accent-bright); color: #fff; }
        .sm-ghost { background: transparent; }
        .sm-inline { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; }
        .sm-fontlink { margin-top: 8px; color: var(--accent); font-weight: 600; text-decoration: none; }
        .sm-fontlink:hover { text-decoration: underline; }
        .sm-ok { color: #18794e; }
        .sm-warn { color: var(--warn-ink); }
        .sm-msg { margin: 6px 0 12px; padding: 9px 13px; border-radius: var(--r-sm); font-size: 13px; }
        .sm-ok-box { background: #e8f6ee; color: #18794e; }
        .sm-err { background: #fef2f2; color: #b91c1c; }
        .sm-foot { display: flex; justify-content: flex-end; gap: 10px; padding-top: 6px; }
        .sm-spin { animation: sm-spin 1s linear infinite; }
        @keyframes sm-spin { to { transform: rotate(360deg); } }
      `}</style>
    </div>
  )
}
