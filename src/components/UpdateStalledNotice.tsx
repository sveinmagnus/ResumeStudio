import { AlertTriangle, ExternalLink } from 'lucide-react'
import { useUpdateReload } from '../store/useUpdateReload'

/** Follows the desktop app through an update; see `store/useUpdateReload`. */
export function UpdateWatcher() {
  return <UpdateStalledNotice releaseUrl={useUpdateReload()} />
}

interface UpdateStalledNoticeProps {
  /** The release page to download from; the notice renders only with one. */
  releaseUrl: string | null
}

/**
 * Shown when the desktop app has not come back from an update. Updating from
 * inside the app needs the app running, so this tab is the last place that can
 * point at a manual download. It disappears by itself if the app does return,
 * and the tab then reloads onto the new version as usual.
 */
export function UpdateStalledNotice({ releaseUrl }: UpdateStalledNoticeProps) {
  return (
    <>
      <div role="alert" aria-live="assertive">
        {releaseUrl && (
          <div className="usn">
            <AlertTriangle size={18} className="usn-icon" aria-hidden="true" />
            <div className="usn-text">
              <strong>Resume Studio has not come back after the update.</strong>{' '}
              If it does not start, download the latest version and unpack it over the
              app folder. Your resumes are kept separately and are not touched. This page
              reloads by itself if the app returns.
            </div>
            <a className="usn-link" href={releaseUrl} target="_blank" rel="noopener noreferrer">
              Open download page <ExternalLink size={13} aria-hidden="true" />
            </a>
          </div>
        )}
      </div>
      <style>{`
        .usn {
          position: fixed; left: 50%; bottom: 20px; transform: translateX(-50%);
          z-index: 1000; width: min(720px, calc(100vw - 32px));
          display: flex; align-items: center; gap: 12px;
          padding: 12px 16px; border-radius: var(--r-lg);
          background: var(--warn-wash); color: var(--warn-ink);
          border: 1px solid var(--warn-ink); box-shadow: var(--shadow-lg);
          font-size: 13px; line-height: 1.45;
        }
        .usn-icon { flex-shrink: 0; }
        .usn-text { flex: 1; min-width: 0; }
        .usn-link {
          flex-shrink: 0; display: inline-flex; align-items: center; gap: 5px;
          padding: 7px 12px; border-radius: var(--r-md);
          background: var(--accent); color: #fff; font-weight: 600; font-size: 12.5px;
          text-decoration: none;
        }
        .usn-link:hover { background: var(--accent-bright); }
      `}</style>
    </>
  )
}
