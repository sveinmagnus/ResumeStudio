/**
 * Version & updates — the default tab. It's the thing people open Settings to
 * check most often ("what am I running / is there a new one?"), and unlike the
 * others it's read-mostly: nothing here is part of the Save form.
 *
 * INSTALLING needs a build that updates itself (`upd.supported`): the desktop
 * app, and the web-host package where it may (a host that restarts it, a folder
 * it can write — `upd.unavailableReason` says which condition failed). The
 * web-host package also offers the automatic install and going back to the
 * version before (CLAUDE.md §14, server/webhost/webhostUpdate.ts).
 *
 * ASKING is offered everywhere, and the difference matters: without
 * `/api/update/check-only` an owner whose server cannot update itself has no
 * way to learn a release exists, which is the one thing they need in order to
 * update deliberately.
 */

import { Loader2, Check, AlertCircle, Download, RefreshCw, Undo2 } from 'lucide-react'
import { confirmDialog } from '../ui/ConfirmDialog'
import { useSettingsForm } from './context'
import { ELEVATION_NOTE } from '../UpdateBanner'
import { downloadingLabel } from '../../../shared/updateProgress'
import { DiagnosticsButton } from './DiagnosticsButton'

export function VersionTab() {
  const {
    upd, updBusy, onCheckUpdate, onInstallUpdate, onSetAutoUpdate, onRollbackUpdate,
    updCheck, updCheckErr, onCheckOnly, me,
  } = useSettingsForm()

  const goBack = async (version: string) => {
    const ok = await confirmDialog({
      title: `Go back to v${version}?`,
      message: `The server restarts on v${version}, the version that ran before this one. `
        + 'Anyone editing is reconnected in a few seconds, and nothing waiting to be saved is lost. '
        + 'You can install the newer version again afterwards.',
      confirmLabel: `Go back to v${version}`,
    })
    if (ok) await onRollbackUpdate()
  }

  // Hidden rather than disabled for a member, as everywhere else. Unknown
  // reads as permitted — the same direction `canWriteResume` takes.
  const mayAsk = !me || me.role === 'owner'

  return (
    <section className="sm-sec">
      <div className="sm-sec-head"><Download size={15} /> Version &amp; updates</div>

      <div className="sm-row">
        <span>Current version</span>
        <span className="sm-pill">{upd ? (upd.versionLabel || `v${upd.currentVersion}`) : '…'}</span>
      </div>

      {!upd?.supported && (
        <>
          <p className="sm-help">
            {upd?.unavailableReason
              ?? "This build doesn't update itself — it's installed and upgraded by whoever runs the server."}
          </p>

          {mayAsk && (
            <div className="sm-btn-row">
              <button className="sm-btn" onClick={() => void onCheckOnly()} disabled={updBusy !== null}>
                {updBusy === 'checkOnly' ? <Loader2 size={13} className="sm-spin" /> : <RefreshCw size={13} />}
                Check for updates
              </button>
            </div>
          )}

          {/* Persistent live region — the answer arrives from a network call. */}
          <div role="status">
            {updCheck && !updCheck.update_available && (
              <span className="sm-inline sm-ok"><Check size={13} /> You're on the latest version.</span>
            )}
            {updCheck?.update_available && (
              <>
                <span className="sm-inline sm-warn">
                  <AlertCircle size={13} /> Version v{updCheck.latest} is available.
                </span>
                <p className="sm-help">
                  This deployment doesn't update in place: pull the new release on
                  the server and restart it.
                </p>
              </>
            )}
          </div>
          {updCheckErr && (
            <div className="sm-inline sm-warn" role="alert"><AlertCircle size={13} /> {updCheckErr}</div>
          )}
        </>
      )}

      {upd?.supported && mayAsk && (
        <>
          <div className="sm-btn-row">
            <button className="sm-btn" onClick={() => void onCheckUpdate()} disabled={updBusy !== null}>
              {updBusy === 'check' ? <Loader2 size={13} className="sm-spin" /> : <RefreshCw size={13} />}
              Check for updates
            </button>
            {upd.updateAvailable && upd.downloadable && (
              <button className="sm-btn sm-primary" onClick={() => void onInstallUpdate()} disabled={updBusy !== null}>
                {updBusy === 'install' ? <Loader2 size={13} className="sm-spin" /> : <Download size={13} />}
                Install v{upd.installVersion ?? upd.latestVersion}
              </button>
            )}
            {upd.updateAvailable && upd.htmlUrl && !upd.buildMissing
              && (!upd.downloadable || (upd.installVersion ?? upd.latestVersion) !== upd.latestVersion) && (
              <a className="sm-btn" href={upd.htmlUrl} target="_blank" rel="noopener noreferrer">
                <Download size={13} /> Download v{upd.latestVersion} from GitHub
              </a>
            )}
          </div>
          {upd.state === 'uptodate' && (
            <div className="sm-inline sm-ok"><Check size={13} /> You're on the latest version.</div>
          )}
          {upd.updateAvailable && !['downloading', 'applying'].includes(upd.state) && (
            <div className="sm-inline sm-warn">
              <AlertCircle size={13} /> Version v{upd.latestVersion} is available
              {upd.buildMissing
                ? `, but has no build for this computer yet${upd.downloadable ? `; v${upd.installVersion} installs now` : ''}.`
                : !upd.downloadable ? ' (manual download for this platform).'
                : (upd.installVersion ?? upd.latestVersion) !== upd.latestVersion
                  ? ` (manual download for this platform; v${upd.installVersion} installs now).`
                  : '.'}
            </div>
          )}
          {(upd.state === 'downloading' || upd.state === 'applying') && (
            <div className="sm-inline">
              <Loader2 size={13} className="sm-spin" />{' '}
              {upd.state === 'downloading'
                ? downloadingLabel(upd.progress)
                : 'Installing — the app will restart.'}
            </div>
          )}
          {upd.needsElevation && upd.downloadable && upd.state !== 'error' && (
            <p className="sm-help">{ELEVATION_NOTE}</p>
          )}
          {upd.state === 'error' && upd.error && (
            <div className="sm-inline sm-warn"><AlertCircle size={13} /> {upd.error}</div>
          )}

          {upd.autoInstall && (
            <>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={upd.autoInstall.enabled}
                  disabled={updBusy !== null}
                  onChange={(e) => void onSetAutoUpdate(e.target.checked)}
                />
                Install new versions automatically
              </label>
              <p className="sm-help">
                Checks for a new version once a day and installs it once nobody has saved
                anything for ten minutes. The database is copied first, and a version that
                does not start is undone by itself.
              </p>
            </>
          )}

          {upd.rollbackVersion && !['downloading', 'applying'].includes(upd.state) && (
            <div className="sm-btn-row">
              <button className="sm-btn" onClick={() => void goBack(upd.rollbackVersion as string)} disabled={updBusy !== null}>
                {updBusy === 'rollback' ? <Loader2 size={13} className="sm-spin" /> : <Undo2 size={13} />}
                Go back to v{upd.rollbackVersion}
              </button>
            </div>
          )}
        </>
      )}

      {upd?.supported && !mayAsk && (
        <p className="sm-help">The owner of this server installs updates.</p>
      )}

      {mayAsk && <DiagnosticsButton />}
    </section>
  )
}
