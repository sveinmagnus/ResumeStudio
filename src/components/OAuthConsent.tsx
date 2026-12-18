import { useEffect, useState } from 'react'
import { Bot, Loader2, AlertCircle } from 'lucide-react'
import { agentApi, type AgentTier, type ConsentInfo } from '../lib/agents/agentApi'
import { UnauthorizedError } from '../lib/sync/api'

/**
 * `/oauth/authorize` — an MCP client asking the signed-in person to let it in.
 *
 * The person decides the grant here; the client's requested scope only
 * pre-selects it, and never above "propose". Nothing is issued until Approve.
 * The decision goes to the server with the session cookie + CSRF echo like any
 * other action, and the browser is then sent back to the client with a
 * single-use code (or `access_denied`).
 */

const TIERS: Array<{ id: AgentTier; label: string; help: string }> = [
  { id: 'read', label: 'Read only', help: 'It can read and search your resumes and change nothing.' },
  { id: 'propose', label: 'Propose changes', help: 'Its changes wait in your Agent inbox until you accept them.' },
  { id: 'apply', label: 'Add directly, propose the rest', help: 'New items and empty fields land at once, flagged until you review them. Rewrites and removals still wait for you.' },
]

export function OAuthConsent({ onUnauthorized }: { onUnauthorized: () => void }) {
  const params = new URLSearchParams(window.location.search)
  const q = {
    client_id: params.get('client_id') ?? '',
    redirect_uri: params.get('redirect_uri') ?? '',
    scope: params.get('scope') ?? '',
  }
  const [info, setInfo] = useState<ConsentInfo | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [tier, setTier] = useState<AgentTier>('propose')
  const [scope, setScope] = useState<'own' | 'pick'>('own')
  const [picked, setPicked] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    agentApi.consentInfo(q)
      .then((i) => { setInfo(i); setTier(i.suggested_tier) })
      .catch((e: unknown) => {
        if (e instanceof UnauthorizedError) { onUnauthorized(); return }
        setErr((e as Error).message)
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once from the address the client opened
  }, [])

  const decide = async (approve: boolean) => {
    setBusy(true)
    setErr(null)
    try {
      const r = await agentApi.consent({
        ...q,
        code_challenge: params.get('code_challenge') ?? '',
        code_challenge_method: params.get('code_challenge_method') ?? '',
        state: params.get('state') ?? '',
        approve,
        tier,
        resume_ids: scope === 'own' ? 'own' : picked,
      })
      window.location.assign(r.redirect)
    } catch (e) {
      if (e instanceof UnauthorizedError) { onUnauthorized(); return }
      setErr((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <main className="oc-page">
      <div className="oc-card">
        <h1 className="oc-title"><Bot size={20} /> Connect an AI agent</h1>
        {!info && !err && <p className="oc-p"><Loader2 size={14} className="oc-spin" /> Loading…</p>}
        {err && <p className="oc-err" role="alert"><AlertCircle size={14} /> {err}</p>}
        {info && !info.can_issue && (
          <p className="oc-err" role="alert">Sign in as yourself to connect an agent; a shared service login cannot.</p>
        )}
        {info?.can_issue && (
          <>
            {/* The name is whatever the app registered itself as — anyone can
                claim "Claude". The return address is the part that cannot be
                faked, so it leads, and the name is shown as a claim. */}
            <p className="oc-p">
              An app that calls itself &ldquo;{info.client_name}&rdquo; wants to work on your resumes.
            </p>
            <p className="oc-warn">
              Anyone can choose that name. Access will be sent to <code>{info.redirect_host}</code> —
              approve only if you started this connection from your AI tool just now.
            </p>
            <p className="oc-p">
              An agent may only add on its own; anything that rewrites or removes your text waits
              in the Agent inbox for you.
            </p>

            <fieldset className="oc-fs">
              <legend className="oc-legend">What it may do</legend>
              {TIERS.map((t) => (
                <label key={t.id} className="oc-radio">
                  <input type="radio" name="oc-tier" checked={tier === t.id} onChange={() => setTier(t.id)} />
                  <span><strong>{t.label}</strong> — {t.help}</span>
                </label>
              ))}
            </fieldset>

            <fieldset className="oc-fs">
              <legend className="oc-legend">Which resumes</legend>
              <label className="oc-radio">
                <input type="radio" name="oc-scope" checked={scope === 'own'} onChange={() => setScope('own')} />
                <span>All my own resumes</span>
              </label>
              <label className="oc-radio">
                <input type="radio" name="oc-scope" checked={scope === 'pick'} onChange={() => setScope('pick')} />
                <span>Only these:</span>
              </label>
              {scope === 'pick' && info.resumes.map((r) => (
                <label key={r.id} className="check-row oc-pick">
                  <input type="checkbox" checked={picked.includes(r.id)}
                    onChange={(e) => setPicked((p) => e.target.checked ? [...p, r.id] : p.filter((x) => x !== r.id))} />
                  {r.name}{r.own ? '' : ' (shared with you — read only)'}
                </label>
              ))}
            </fieldset>

            <p className="oc-p oc-small">
              Access lasts 30 days. You can revoke it any time in Settings → AI agents, where every
              call it makes is listed. What it reads is sent to the AI service that tool uses.
            </p>
            <div className="oc-actions">
              <button className="oc-btn" disabled={busy || (scope === 'pick' && !picked.length)} onClick={() => void decide(true)}>
                {busy ? <Loader2 size={14} className="oc-spin" /> : null} Approve
              </button>
              <button className="oc-btn oc-quiet" disabled={busy} onClick={() => void decide(false)}>Deny</button>
            </div>
          </>
        )}
      </div>
      <style>{`
        .oc-page { min-height: 100vh; display: grid; place-items: center; padding: 24px; background: var(--paper-sunken); }
        .oc-card { background: var(--paper); border: 1px solid var(--line); border-radius: var(--r-lg); box-shadow: var(--shadow-md);
          max-width: 560px; width: 100%; padding: 26px 28px; display: flex; flex-direction: column; gap: 12px; }
        .oc-title { display: flex; align-items: center; gap: 8px; font-size: 24px; }
        .oc-p { font-size: 14px; line-height: 1.55; color: var(--ink); display: flex; gap: 6px; align-items: baseline; flex-wrap: wrap; }
        .oc-small { font-size: 12.5px; color: var(--ink-soft); }
        .oc-warn { font-size: 14px; line-height: 1.55; color: var(--warn-ink); background: var(--warn-wash); padding: 8px 10px; border-radius: var(--r-sm); }
        .oc-warn code { font-weight: 700; }
        .oc-err { font-size: 14px; color: var(--err-ink); background: var(--err-wash); padding: 8px 10px; border-radius: var(--r-sm); display: flex; gap: 6px; align-items: center; }
        .oc-fs { border: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
        .oc-legend { font-size: 12px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--accent); margin-bottom: 4px; }
        .oc-radio { display: flex; gap: 8px; align-items: flex-start; font-size: 14px; line-height: 1.45; }
        .oc-radio input { margin-top: 4px; }
        .oc-pick { padding-left: 24px; }
        .oc-actions { display: flex; gap: 8px; }
        .oc-btn { display: inline-flex; align-items: center; gap: 6px; padding: 9px 16px; border-radius: var(--r-sm);
          background: var(--accent); color: #fff; font-weight: 600; font-size: 14px; transition: background .13s; }
        .oc-btn:hover:not(:disabled) { background: var(--accent-bright); }
        .oc-btn:disabled { opacity: .55; cursor: default; }
        .oc-quiet { background: var(--paper-raised); color: var(--ink); border: 1px solid var(--line-strong); }
        .oc-quiet:hover:not(:disabled) { background: var(--paper-sunken); }
        .oc-spin { animation: oc-spin 1s linear infinite; }
        @keyframes oc-spin { to { transform: rotate(360deg); } }
      `}</style>
    </main>
  )
}
