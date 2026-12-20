/**
 * Settings → Version → "Copy diagnostics": the server's plain-text report
 * (GET /api/diagnostics) put on the clipboard, ready for a bug report. Where
 * the clipboard refuses (an insecure origin, a denied permission), the text is
 * shown in a read-only box to copy by hand instead of failing silently.
 */

import { useState } from 'react'
import { ClipboardCopy, Check, Loader2, AlertCircle } from 'lucide-react'
import { api } from '../../lib/sync/api'
import { useCopyFlash } from '../ui/useCopyFlash'

export function DiagnosticsButton() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [manual, setManual] = useState<string | null>(null)
  const [copied, copy] = useCopyFlash()

  const run = async () => {
    setBusy(true)
    setError(null)
    setManual(null)
    try {
      const report = await api.diagnostics()
      if (!(await copy(report))) setManual(report)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not collect diagnostics')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <style>{`
        .diag-text { width: 100%; min-height: 160px; font: 12px/1.4 ui-monospace, Consolas, monospace;
          border: 1px solid var(--line); border-radius: var(--r-sm); padding: 8px; background: var(--paper-sunken);
          color: var(--ink); resize: vertical; }
      `}</style>
      <div className="sm-btn-row">
        <button className="sm-btn" onClick={() => void run()} disabled={busy}>
          {busy ? <Loader2 size={13} className="sm-spin" /> : copied ? <Check size={13} /> : <ClipboardCopy size={13} />}
          Copy diagnostics
        </button>
      </div>
      <p className="sm-help">
        The version, where the data lives, the last sync and update errors and the end of the log —
        no resume content. Paste it into a bug report.
      </p>
      <div role="status">
        {copied && <span className="sm-inline sm-ok"><Check size={13} /> Copied to the clipboard.</span>}
      </div>
      {error && <div className="sm-inline sm-warn" role="alert"><AlertCircle size={13} /> {error}</div>}
      {manual && (
        <textarea
          className="diag-text"
          readOnly
          aria-label="Diagnostics report"
          value={manual}
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
    </>
  )
}
