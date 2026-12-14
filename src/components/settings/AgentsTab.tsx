import { useCallback, useEffect, useState } from 'react'
import { Bot, Copy, Check, KeyRound, Loader2, AlertCircle } from 'lucide-react'
import { useSettingsForm } from './context'
import { agentApi, type AgentStatus, type AgentToken, type AgentTier, type AuditEntry } from '../../lib/agents/agentApi'
import { api, type ResumeMeta } from '../../lib/sync/api'
import { fmtRelativeTime } from '../../lib/core/locales'

/**
 * Settings → AI agents: the switch that lets external AI tools connect over
 * MCP, and the tokens they connect with.
 *
 * Not part of the Save form: turning agents on/off and issuing a token each
 * take effect at once, like Appearance. Proposals are the default tier — a
 * token that writes directly is something the person picks deliberately.
 */

const TIERS: Array<{ id: AgentTier; label: string; help: string }> = [
  { id: 'read', label: 'Read only', help: 'The agent can read and search, and change nothing.' },
  { id: 'propose', label: 'Propose changes (recommended)', help: 'Everything the agent wants to change waits in the Agent inbox for you.' },
  { id: 'apply', label: 'Add directly, propose the rest', help: 'Additions (empty fields, new items, new views) land at once and are flagged until you review them. Rewrites and removals still wait for you.' },
]

const TTLS = [7, 30, 90, 365]

function CopyBox({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="ag-copy">
      <span className="ag-copy-label">{label}</span>
      <div className="ag-copy-row">
        <code className="ag-code">{value}</code>
        <button
          type="button"
          className="sm-btn"
          aria-label={`Copy ${label}`}
          onClick={() => {
            void navigator.clipboard?.writeText(value).then(() => {
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            })
          }}
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
        </button>
      </div>
    </div>
  )
}

export function AgentsTab() {
  const { status } = useSettingsForm()
  const [agent, setAgent] = useState<AgentStatus | null>(null)
  const [tokens, setTokens] = useState<AgentToken[]>([])
  const [resumes, setResumes] = useState<ResumeMeta[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // New-token form
  const [name, setName] = useState('')
  const [tier, setTier] = useState<AgentTier>('propose')
  const [scope, setScope] = useState<'own' | 'pick'>('own')
  const [picked, setPicked] = useState<string[]>([])
  const [viewId, setViewId] = useState('')
  const [views, setViews] = useState<Array<{ id: string; name: string }>>([])
  const [ttl, setTtl] = useState(30)
  const [issued, setIssued] = useState<{ token: string; endpoint: string } | null>(null)
  const [auditFor, setAuditFor] = useState<string | null>(null)
  const [audit, setAudit] = useState<AuditEntry[]>([])

  const editable = (status?.managed === true)
    || ((status as unknown as { editable_keys?: string[] | null } | null)?.editable_keys ?? []).includes('mcp_enabled')

  const load = useCallback(async () => {
    try {
      setAgent(await agentApi.status())
      setTokens(await agentApi.tokens())
      setResumes(await api.listResumes())
    } catch (e) {
      setErr((e as Error).message)
    }
  }, [])
  useEffect(() => { void load() }, [load])

  // A view-scoped token reads ONE resume through one view; offer the views
  // only when exactly one resume is picked.
  const single = scope === 'pick' && picked.length === 1 ? picked[0] : null
  useEffect(() => {
    setViewId('')
    setViews([])
    if (!single) return
    void api.loadResume(single).then((r) => {
      setViews((r?.data.views ?? []).map((v) => ({ id: v.id, name: v.name })))
    }).catch(() => setViews([]))
  }, [single])

  const toggleEnabled = async () => {
    if (!agent) return
    setBusy(true); setErr(null)
    try {
      await agentApi.setEnabled(!agent.enabled)
      await load()
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const issue = async () => {
    setBusy(true); setErr(null); setIssued(null)
    try {
      const r = await agentApi.issue({
        name: name.trim(),
        tier: viewId ? 'read' : tier,
        resume_ids: scope === 'own' ? 'own' : picked,
        view_id: viewId || null,
        ttl_days: ttl,
      })
      setIssued({ token: r.token, endpoint: r.endpoint })
      setName('')
      setTokens(await agentApi.tokens())
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const revoke = async (id: string) => {
    setBusy(true)
    try {
      await agentApi.revoke(id)
      setTokens(await agentApi.tokens())
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const showAudit = async (id: string) => {
    if (auditFor === id) { setAuditFor(null); return }
    setAuditFor(id)
    try { setAudit(await agentApi.audit(id)) } catch { setAudit([]) }
  }

  const resumeName = (id: string) => resumes.find((r) => r.id === id)?.name ?? id

  return (
    <section className="sm-sec">
      <div className="sm-sec-head"><Bot size={15} /> AI agents (MCP)</div>
      <p className="sm-help">
        Let AI tools you use — Claude Code, Claude Desktop, other MCP clients — read your
        resumes and propose changes directly, instead of copying prompts back and forth.
        An agent may only <strong>add</strong> on its own; anything that rewrites or removes
        your text waits in the Agent inbox for you. What an agent reads is sent to whichever
        AI service that tool uses.
      </p>

      {!agent && !err && <div className="sm-inline"><Loader2 size={13} className="sm-spin" /> Loading…</div>}
      {err && <div className="sm-inline sm-warn" role="alert"><AlertCircle size={13} /> {err}</div>}

      {agent && (
        <>
          <label className="check-row">
            <input type="checkbox" checked={agent.enabled} disabled={!editable || busy} onChange={() => void toggleEnabled()} />
            Allow AI agents to connect
          </label>
          {!editable && (
            <p className="sm-help">Only the owner of this server can turn agents on or off.</p>
          )}

          {agent.enabled && (
            <>
              <CopyBox label="MCP endpoint" value={agent.endpoint} />
              <p className="sm-help">
                Tools that connect by URL (OAuth) open a page here asking you what to allow — no
                token to paste. Hosted connectors such as claude.ai can only reach a server on the
                internet, not this machine&apos;s local address.
              </p>

              {agent.can_issue && (
                <div className="ag-form">
                  <div className="sm-sec-head"><KeyRound size={14} /> New agent token</div>
                  <label className="sm-field-label" htmlFor="ag-name">Name</label>
                  <input id="ag-name" className="sm-input" value={name} placeholder="e.g. Claude Code on my laptop"
                    onChange={(e) => setName(e.target.value)} />

                  <fieldset className="ag-fieldset" disabled={!!viewId}>
                    <legend className="sm-field-label">What it may do</legend>
                    {TIERS.map((t) => (
                      <label key={t.id} className="ag-radio">
                        <input type="radio" name="ag-tier" checked={(viewId ? 'read' : tier) === t.id} onChange={() => setTier(t.id)} />
                        <span><strong>{t.label}</strong>: <span className="sm-help">{t.help}</span></span>
                      </label>
                    ))}
                  </fieldset>

                  <fieldset className="ag-fieldset">
                    <legend className="sm-field-label">Which resumes</legend>
                    <label className="ag-radio">
                      <input type="radio" name="ag-scope" checked={scope === 'own'} onChange={() => setScope('own')} />
                      <span>All my own resumes</span>
                    </label>
                    <label className="ag-radio">
                      <input type="radio" name="ag-scope" checked={scope === 'pick'} onChange={() => setScope('pick')} />
                      <span>Only these:</span>
                    </label>
                    {scope === 'pick' && (
                      <div className="ag-picks">
                        {resumes.map((r) => (
                          <label key={r.id} className="check-row">
                            <input type="checkbox" checked={picked.includes(r.id)}
                              onChange={(e) => setPicked((p) => e.target.checked ? [...p, r.id] : p.filter((x) => x !== r.id))} />
                            {r.name}
                          </label>
                        ))}
                      </div>
                    )}
                  </fieldset>

                  {single && views.length > 0 && (
                    <>
                      <label className="sm-field-label" htmlFor="ag-view">Read through one view (optional)</label>
                      <select id="ag-view" className="sm-input" value={viewId} onChange={(e) => setViewId(e.target.value)}>
                        <option value="">No — the whole resume</option>
                        {views.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                      </select>
                      <p className="sm-help">
                        The agent then sees only what that view exports, anonymization included, and
                        can change nothing. Good for letting someone else&apos;s agent ask about your CV.
                      </p>
                    </>
                  )}

                  <label className="sm-field-label" htmlFor="ag-ttl">Expires after</label>
                  <select id="ag-ttl" className="sm-input" value={ttl} onChange={(e) => setTtl(Number(e.target.value))}>
                    {TTLS.map((d) => <option key={d} value={d}>{d} days</option>)}
                  </select>

                  <div className="sm-btn-row">
                    <button className="sm-btn sm-primary" disabled={busy || !name.trim() || (scope === 'pick' && !picked.length)}
                      onClick={() => void issue()}>
                      {busy ? <Loader2 size={13} className="sm-spin" /> : <KeyRound size={13} />} Create token
                    </button>
                  </div>
                </div>
              )}

              <div role="status">
                {issued && (
                  <div className="ag-issued">
                    <p className="sm-help"><strong>Copy the token now — it is shown only once.</strong></p>
                    <CopyBox label="Token" value={issued.token} />
                    <CopyBox
                      label="Claude Code"
                      value={`claude mcp add --transport http resume-studio ${issued.endpoint} --header "Authorization: Bearer ${issued.token}"`}
                    />
                    <CopyBox
                      label="Other MCP clients (JSON config)"
                      value={JSON.stringify({ mcpServers: { 'resume-studio': { type: 'http', url: issued.endpoint, headers: { Authorization: `Bearer ${issued.token}` } } } })}
                    />
                  </div>
                )}
              </div>
            </>
          )}

          {tokens.length > 0 && (
            <>
              <div className="sm-sec-head">Your agent tokens</div>
              <ul className="ag-tokens">
                {tokens.map((t) => (
                  <li key={t.id} className={`ag-token ${t.active ? '' : 'is-dead'}`}>
                    <div className="ag-token-main">
                      <strong>{t.name}</strong>
                      <span className="sm-help">
                        {TIERS.find((x) => x.id === t.tier)?.label.replace(' (recommended)', '')}
                        {' · '}
                        {t.resume_ids === 'own' ? 'all your resumes' : t.resume_ids.map(resumeName).join(', ')}
                        {t.view_id ? ' · through one view' : ''}
                        {t.via_oauth ? ' · connected by URL' : ''}
                      </span>
                      <span className="sm-help">
                        {t.revoked_at ? 'Revoked' : t.active ? `Expires ${new Date(t.expires_at).toLocaleDateString()}` : 'Expired'}
                        {' · '}
                        {t.last_used_at ? `last used ${fmtRelativeTime(t.last_used_at)}` : 'never used'}
                      </span>
                    </div>
                    <div className="ag-token-actions">
                      <button className="sm-btn" onClick={() => void showAudit(t.id)} aria-expanded={auditFor === t.id}>Activity</button>
                      {t.active && <button className="sm-btn" disabled={busy} onClick={() => void revoke(t.id)}>Revoke</button>}
                    </div>
                    {auditFor === t.id && (
                      <ul className="ag-audit">
                        {audit.length === 0 && <li className="sm-help">No activity yet.</li>}
                        {audit.slice(0, 50).map((a, i) => (
                          <li key={i}>
                            <span className="ag-audit-when">{new Date(a.at).toLocaleString()}</span>{' '}
                            {a.tool}{a.resume_id ? ` · ${resumeName(a.resume_id)}` : ''}
                            {a.outcome !== 'ok' ? ` · ${a.outcome}` : ''}{a.detail ? ` · ${a.detail}` : ''}
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}

      <style>{`
        .ag-copy { display: flex; flex-direction: column; gap: 3px; margin: 8px 0; }
        .ag-copy-label { font-size: 12px; font-weight: 600; color: var(--ink-soft); }
        .ag-copy-row { display: flex; gap: 6px; align-items: flex-start; }
        .ag-code {
          flex: 1; min-width: 0; font-size: 12px; padding: 6px 8px; border-radius: var(--r-sm);
          background: var(--paper-sunken); border: 1px solid var(--line); word-break: break-all;
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        }
        .ag-form { border: 1px solid var(--line); border-radius: var(--r-md); padding: 12px; margin: 12px 0; display: flex; flex-direction: column; gap: 6px; }
        .ag-fieldset { border: 0; padding: 0; margin: 4px 0; display: flex; flex-direction: column; gap: 6px; }
        .ag-radio { display: flex; gap: 8px; align-items: flex-start; font-size: 13px; }
        .ag-radio input { margin-top: 3px; }
        .ag-picks { padding-left: 24px; display: flex; flex-direction: column; gap: 2px; }
        .ag-issued { border: 1px solid var(--ok-ink); background: var(--ok-wash); border-radius: var(--r-md); padding: 10px 12px; margin: 10px 0; }
        .ag-tokens { list-style: none; display: flex; flex-direction: column; gap: 6px; margin-top: 6px; }
        .ag-token { border: 1px solid var(--line); border-radius: var(--r-md); padding: 8px 10px; display: flex; flex-wrap: wrap; gap: 8px; justify-content: space-between; }
        .ag-token.is-dead { background: var(--paper-sunken); }
        .ag-token-main { display: flex; flex-direction: column; gap: 2px; min-width: 0; font-size: 13px; }
        .ag-token-actions { display: flex; gap: 6px; align-items: flex-start; }
        .ag-audit { list-style: none; flex-basis: 100%; font-size: 12px; color: var(--ink-soft); display: flex; flex-direction: column; gap: 2px; max-height: 200px; overflow-y: auto; }
        .ag-audit-when { font-variant-numeric: tabular-nums; }
      `}</style>
    </section>
  )
}
