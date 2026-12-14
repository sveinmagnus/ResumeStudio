/**
 * Start & menu — the desktop build's app-menu entry and launch at sign-in.
 *
 * Each box applies at once and shows what the OS reports back, because what it
 * changes is a file in the person's profile, not a setting this app stores: a
 * shortcut deleted by hand reads as off here, with nothing to disagree with it.
 * Not part of the Save form for the same reason.
 */

import { useCallback, useEffect, useState } from 'react'
import { LayoutGrid, Loader2 } from 'lucide-react'
import { api, UnauthorizedError, type DesktopIntegration } from '../../lib/sync/api'

/** The platform's own name for each place, so the labels read naturally. */
function placeNames(platform: string): { menu: string; login: string } {
  if (platform === 'win32') return { menu: 'Start menu', login: 'when I sign in to Windows' }
  if (platform === 'darwin') return { menu: 'Applications folder (Launchpad and Spotlight)', login: 'when I log in to this Mac' }
  return { menu: 'application menu', login: 'when I log in' }
}

export function DesktopTab() {
  const [status, setStatus] = useState<DesktopIntegration | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState<null | 'menu' | 'login'>(null)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    void api.desktopIntegration().then((s) => { setStatus(s); setLoaded(true) })
  }, [])

  const toggle = useCallback(async (which: 'menu' | 'login', on: boolean) => {
    setBusy(which); setErr(null)
    try {
      const next = await api.setDesktopIntegration(which === 'menu' ? { menuEntry: on } : { launchAtLogin: on })
      setStatus(next)
      if (next.error) setErr(next.error)
    } catch (e) {
      setErr(e instanceof UnauthorizedError ? 'Your session expired — reload and try again.' : (e as Error).message)
    } finally {
      setBusy(null)
    }
  }, [])

  if (!loaded) {
    return <div className="sm-loading"><Loader2 size={16} className="sm-spin" /> Loading…</div>
  }

  if (!status?.supported) {
    return (
      <section className="sm-sec">
        <div className="sm-sec-head"><LayoutGrid size={15} /> Start &amp; menu</div>
        <p className="sm-help">
          Menu entries and launch at sign-in are available in the downloaded desktop
          app. This copy is running from source or on a server, so there is nothing
          to set up here.
        </p>
      </section>
    )
  }

  const names = placeNames(status.platform)

  return (
    <section className="sm-sec">
      <div className="sm-sec-head"><LayoutGrid size={15} /> Start &amp; menu</div>
      <p className="sm-help">
        Resume Studio runs from the folder you unpacked, with no installer. These
        add it to your computer the way an installed app would be. If you move the
        folder, the entries follow it the next time you start the app. Untick both
        before you delete the folder for good.
      </p>

      <label className="check-row">
        <input
          type="checkbox"
          checked={status.menuEntry}
          disabled={busy !== null}
          onChange={(e) => void toggle('menu', e.target.checked)}
        />
        <span>Show Resume Studio in the {names.menu}</span>
        {busy === 'menu' && <Loader2 size={13} className="sm-spin" />}
      </label>
      {status.menuEntry && status.menuPath && (
        <p className="sm-help dt-path"><code>{status.menuPath}</code></p>
      )}

      <label className="check-row">
        <input
          type="checkbox"
          checked={status.launchAtLogin}
          disabled={busy !== null}
          onChange={(e) => void toggle('login', e.target.checked)}
        />
        <span>Start Resume Studio {names.login}</span>
        {busy === 'login' && <Loader2 size={13} className="sm-spin" />}
      </label>
      <p className="sm-help">
        It starts quietly, with just the tray icon and no browser window. Open it
        from the tray or the menu when you need it.
      </p>

      {err && <div className="sm-msg sm-err" role="alert">{err}</div>}

      <style>{`
        .dt-path { margin: -2px 0 10px 26px; word-break: break-all; }
      `}</style>
    </section>
  )
}
