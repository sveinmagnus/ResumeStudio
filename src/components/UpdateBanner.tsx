import { useCallback, useEffect, useState } from 'react'
import { Download, Loader2, X, Sparkles, AlertCircle } from 'lucide-react'
import { api, type UpdateStatus, UnauthorizedError } from '../lib/sync/api'
import { downloadingLabel, updatePollMs } from '../../shared/updateProgress'

/**
 * The install folder is protected, so Windows asks for administrator rights
 * once the app has closed for the update. Saying so beforehand means the
 * prompt is expected rather than a surprise from an app that just vanished.
 */
export const ELEVATION_NOTE =
  'Windows will ask for administrator permission to update the program folder. '
  + 'It is asked once; later updates will not ask.'

interface UpdateBannerProps {
  onUnauthorized: () => void
}

/**
 * "Update available" banner for the picker. Only renders on a build that
 * installs updates (the server reports `supported:true`: the desktop app, or a
 * web-host package that may update itself) when a newer release has been found,
 * and only for someone allowed to install it — on a hosted server that is the
 * owner. Otherwise it renders nothing.
 *
 * It mirrors the tray's update state (both read the same server runtime): the
 * user can install from here OR the tray. After clicking Install the app
 * downloads, swaps files and restarts, so this turns into a "restarting…" note.
 */
export function UpdateBanner({ onUnauthorized }: UpdateBannerProps) {
  const [status, setStatus] = useState<UpdateStatus | null>(null)
  const [dismissed, setDismissed] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  // Unknown reads as permitted, as in the Version tab: the desktop has no accounts.
  const [mayInstall, setMayInstall] = useState(true)

  useEffect(() => {
    let live = true
    api.me().then((m) => { if (live) setMayInstall(!m || m.role === 'owner') }).catch(() => { /* keep the default */ })
    return () => { live = false }
  }, [])

  // While an install runs the app restarts, so a server that does not answer is
  // expected: keep the "Installing" reading rather than take updateStatus's
  // "unsupported" stand-in, which would hide the banner mid-install.
  const followingInstall = status?.state === 'downloading' || status?.state === 'applying'
  const refresh = useCallback(() => {
    if (followingInstall) {
      void api.updateProbe().then((p) => { if (p.kind === 'status') setStatus(p.status) })
      return
    }
    api.updateStatus().then(setStatus).catch(() => setStatus(null))
  }, [followingInstall])

  // Poll while mounted so a background (daily) check is reflected without a
  // reload — and every second while an install runs, so the download's
  // progress is followed rather than its first reading (updatePollMs).
  const pollMs = updatePollMs(status?.state)
  useEffect(() => {
    refresh()
    const t = setInterval(refresh, pollMs)
    return () => clearInterval(t)
  }, [refresh, pollMs])

  const onInstall = useCallback(async () => {
    setInstalling(true); setErr(null)
    try {
      await api.installUpdate()
      // Moves the banner into its downloading/applying state.
      refresh()
    } catch (e) {
      if (e instanceof UnauthorizedError) { onUnauthorized(); return }
      setErr((e as Error).message)
      setInstalling(false)
    }
  }, [refresh, onUnauthorized])

  if (!status || !status.supported || !mayInstall) return null

  const downloading = status.state === 'downloading'
  const applying = status.state === 'applying' || status.state === 'staged'
  const busy = installing || downloading || applying
  // Show only when an update is available (or an install is mid-flight).
  if (!status.updateAvailable && !busy) return null
  if (dismissed && !busy) return null
  // The latest release can lack this platform's build (a release ships the
  // platforms that built); an older release in between then installs in one click.
  const installVersion = status.installVersion ?? status.latestVersion
  const interim = status.downloadable && installVersion !== status.latestVersion

  return (
    <div className="ub-banner">
      <div className="ub-icon">
        {applying || downloading ? <Loader2 size={18} className="ub-spin" /> : <Sparkles size={18} />}
      </div>
      <div className="ub-text">
        {downloading ? (
          <>
            <strong>{downloadingLabel(status.progress)}</strong>
          </>
        ) : applying ? (
          <>
            <strong>Installing update…</strong> Resume Studio will restart in a moment,
            and this page reloads itself when it is back.
            {status.needsElevation && <div className="ub-interim">{ELEVATION_NOTE}</div>}
          </>
        ) : (
          <>
            <strong>Resume Studio v{status.latestVersion} is available.</strong>{' '}
            <span className="ub-cur">You have {status.versionLabel || `v${status.currentVersion}`}.</span>
            {status.buildMissing && (
              <div className="ub-interim">
                It has no build for this computer yet, and is offered here once it does.
                {interim && <> You can install v{installVersion} now.</>}
              </div>
            )}
            {interim && !status.buildMissing && (
              <div className="ub-interim">
                It cannot be installed from here: download it from GitHub, or install
                v{installVersion} now.
              </div>
            )}
            {status.downloadable && status.needsElevation && (
              <div className="ub-interim">{ELEVATION_NOTE}</div>
            )}
          </>
        )}
        {err && <div className="ub-err" role="alert"><AlertCircle size={12} /> {err}</div>}
      </div>

      {!busy && (
        <div className="ub-actions">
          {status.htmlUrl && (
            <a className="ub-link" href={status.htmlUrl} target="_blank" rel="noopener noreferrer">
              {status.buildMissing ? 'Release notes'
                : !status.downloadable ? 'Download from GitHub'
                : interim ? `Download v${status.latestVersion}` : 'Release notes'}
            </a>
          )}
          {status.downloadable && (
            <button className="ub-install" onClick={() => void onInstall()}>
              <Download size={14} /> {interim ? `Install v${installVersion}` : 'Install update'}
            </button>
          )}
          <button className="ub-x" onClick={() => setDismissed(true)} aria-label="Dismiss" title="Dismiss">
            <X size={15} />
          </button>
        </div>
      )}

      <style>{`
        .ub-banner {
          display: flex; align-items: center; gap: 12px;
          margin-bottom: 20px; padding: 12px 16px;
          background: var(--accent-wash); border: 1px solid var(--accent);
          border-radius: var(--r-lg); color: var(--ink);
        }
        .ub-icon {
          display: grid; place-items: center; width: 34px; height: 34px;
          border-radius: var(--r-sm); background: var(--accent); color: #fff;
          flex-shrink: 0;
        }
        .ub-text { flex: 1; min-width: 0; font-size: 13.5px; line-height: 1.45; }
        .ub-cur { color: var(--ink-faint); }
        .ub-interim { margin-top: 2px; font-size: 12.5px; color: var(--ink-soft); }
        .ub-err { display: flex; align-items: center; gap: 5px; margin-top: 4px;
          font-size: 12px; color: #b91c1c; }
        .ub-actions { display: flex; align-items: center; gap: 10px; flex-shrink: 0; }
        .ub-link { font-size: 12.5px; color: var(--accent); text-decoration: none; }
        .ub-link:hover { text-decoration: underline; }
        .ub-install {
          display: inline-flex; align-items: center; gap: 7px;
          padding: 8px 14px; border-radius: var(--r-md);
          background: var(--accent); color: #fff; font-weight: 600; font-size: 12.5px;
          transition: background .15s;
        }
        .ub-install:hover { background: var(--accent-bright); }
        .ub-x { display: grid; place-items: center; width: 30px; height: 30px;
          color: var(--ink-faint); border-radius: var(--r-sm); }
        .ub-x:hover { color: var(--ink); background: var(--paper); }
        .ub-spin { animation: ub-spin 1s linear infinite; }
        @keyframes ub-spin { to { transform: rotate(360deg); } }
      `}</style>
    </div>
  )
}
