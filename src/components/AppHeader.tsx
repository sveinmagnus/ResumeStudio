import { useEffect, useRef, useState } from 'react'
import { Undo2, Redo2, History, ChevronDown, FileText, Menu, Settings, Search, Bot, Sparkles } from 'lucide-react'
import { useUndoRedo } from '../store/useUndoRedo'
import { SaveStatus, type SaveState } from './layout/SaveStatus'
import { LanguageSwitcher } from './layout/LanguageSwitcher'
import { SnapshotHistory } from './SnapshotHistory'
import { SettingsModal, AgentInbox } from './lazyModals'
import { onOpenSettings, type SettingsTabId } from '../lib/core/settingsBus'
import { GlobalSearch } from './GlobalSearch'
import { api, type ResumeMeta, UnauthorizedError } from '../lib/sync/api'
import { preferredSegment } from '../lib/core/resumeSlug'
import { Link, navigate } from '../lib/core/router'
import { useStore } from '../store/useStore'
import { AccountMenu } from './account/AccountMenu'
import { GROUP_LABELS, type SectionDef } from '../lib/core/sections'
import { HEADER_TOOLBAR_SLOT_ID } from './layout/headerSlot'
import { useAgentInbox, useAgentInboxPoll } from '../store/useAgentInbox'
import { useSidePane } from '../store/useSidePane'
import { hasRunning, useAdvisors } from '../store/useAdvisors'
import { useDismiss } from './ui/useDismiss'

interface AppHeaderProps {
  resumeId: string
  section: SectionDef | undefined
  saveState: SaveState
  cacheSavedAt: string | null
  unsyncedCount?: number
  /** Absent when retrying cannot help (the server refused the document's size). */
  onRetry?: () => void
  saveErrorDetail?: string
  localBackupFailed?: boolean
  onUnauthorized: () => void
  /** Re-open the conflict resolver from the SaveStatus "Resolve" affordance. */
  onResolveConflict?: () => void
  /** Open the navigation drawer (only visible on narrow viewports). */
  onOpenSidebar?: () => void
}

/**
 * The editor's top bar: resume switcher, breadcrumb/title, save status,
 * undo/redo, language switcher, history, settings. Saving a resume to a
 * portable file lives in Settings (next to the backup folder) — it's an
 * occasional task, not a top-bar action. The load-file affordance is on the
 * picker (decision 6 — backup load is always "create a new resume").
 *
 * Layout note: the title block and control cluster sit at opposite ends of a
 * flex-wrap row at desktop width. As the viewport shrinks the cluster wraps
 * underneath the title, then individual buttons collapse their text labels
 * (icon-only). At the same ~880px breakpoint the Sidebar collapses into a
 * drawer and a Menu button appears at the leading edge of the header.
 */
export function AppHeader({
  resumeId, section, saveState, cacheSavedAt, unsyncedCount, onRetry, onUnauthorized,
  onResolveConflict, onOpenSidebar, saveErrorDetail, localBackupFailed,
}: AppHeaderProps) {
  const { undo, redo, canUndo, canRedo } = useUndoRedo()
  // A colleague's shared CV: every write is refused at the store, so the
  // controls that only make sense as writes are hidden rather than left to
  // click into silence.
  const readOnly = useStore((s) => s.readOnly)
  const [showHistory, setShowHistory] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [settingsTab, setSettingsTab] = useState<SettingsTabId | undefined>(undefined)

  // Anywhere in the app can ask for Settings (the advisors upsell on Overview
  // does) without a callback threaded down through five components.
  useEffect(() => onOpenSettings((tab) => {
    setSettingsTab(tab)
    setShowSettings(true)
  }), [])
  const [showSearch, setShowSearch] = useState(false)
  const [showInbox, setShowInbox] = useState(false)
  useAgentInboxPoll(resumeId)
  const agentsOn = useAgentInbox((s) => s.enabled || !!s.state?.changesets.length)
  const agentAttention = useAgentInbox((s) => s.attention)
  const advisorsOpen = useSidePane((s) => s.active === 'advisors')
  const toggleSidePane = useSidePane((s) => s.toggle)
  const currentResumeId = useStore((s) => s.currentResumeId)
  const advisorRunning = useAdvisors((s) => !!currentResumeId && hasRunning(s.runs, currentResumeId))
  const headerRef = useRef<HTMLElement>(null)

  // Publish the sticky header's live height as `--app-header-h` so sticky
  // panes below it (e.g. the Resume-View preview) can clear it exactly — the
  // header wraps to a taller two-row layout at some widths, so a fixed offset
  // would either overlap or leave a gap.
  useEffect(() => {
    const el = headerRef.current
    if (!el) return
    const set = () => document.documentElement.style.setProperty('--app-header-h', `${el.offsetHeight}px`)
    set()
    // ResizeObserver is absent in jsdom (tests) — degrade to the one-shot measure.
    if (typeof ResizeObserver === 'undefined') {
      return () => document.documentElement.style.removeProperty('--app-header-h')
    }
    const ro = new ResizeObserver(set)
    ro.observe(el)
    return () => { ro.disconnect(); document.documentElement.style.removeProperty('--app-header-h') }
  }, [])

  // Cmd/Ctrl+K opens global content search. Ignored while typing in a
  // field unless the chord is pressed — the modifier check handles that.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault()
        setShowSearch(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <header className="app-header" ref={headerRef}>
      {showSearch && <GlobalSearch onClose={() => setShowSearch(false)} />}
      {showInbox && <AgentInbox onClose={() => setShowInbox(false)} />}
      {showHistory && (
        <SnapshotHistory
          resumeId={resumeId}
          onClose={() => setShowHistory(false)}
          onUnauthorized={onUnauthorized}
        />
      )}
      {showSettings && (
        <SettingsModal
          initialTab={settingsTab}
          onClose={() => { setShowSettings(false); setSettingsTab(undefined) }}
          // Translation availability is re-probed by the modal itself on save;
          // nothing else in the editor needs a refresh signal.
          onChanged={() => {}}
          onUnauthorized={onUnauthorized}
        />
      )}

      <div className="ah-lead">
        {/* Hamburger toggles the Sidebar drawer. CSS hides it on wide screens
            (the sidebar is already in-flow there). */}
        <button
          type="button"
          className="ah-menu"
          onClick={() => onOpenSidebar?.()}
          aria-label="Open navigation"
        >
          <Menu size={18} />
        </button>

        <div className="ah-titles">
          <ResumeSwitcher
            resumeId={resumeId}
            onUnauthorized={onUnauthorized}
          />
          <div className="ah-crumb">{section ? GROUP_LABELS[section.group] : null}</div>
          <h1 className="ah-title">{section?.label}</h1>
        </div>
      </div>

      <div className="ah-controls">
        {readOnly
          ? <span className="ah-readonly">Read only</span>
          : <SaveStatus
              state={saveState} cacheSavedAt={cacheSavedAt} unsyncedCount={unsyncedCount}
              onRetry={onRetry} onResolve={onResolveConflict}
              errorDetail={saveErrorDetail} localBackupFailed={localBackupFailed}
            />}
        {!readOnly && (
          <div className="ah-history">
            <button
              className="ah-hist-btn"
              onClick={undo}
              disabled={!canUndo}
              title="Undo (Ctrl/Cmd+Z)"
              aria-label="Undo"
            >
              <Undo2 size={15} />
            </button>
            <button
              className="ah-hist-btn"
              onClick={redo}
              disabled={!canRedo}
              title="Redo (Ctrl/Cmd+Shift+Z)"
              aria-label="Redo"
            >
              <Redo2 size={15} />
            </button>
          </div>
        )}
        <LanguageSwitcher />

        <button
          className="ah-settings"
          onClick={() => setShowSearch(true)}
          title="Search resume content (Ctrl/Cmd+K)"
          aria-label="Search resume content"
        >
          <Search size={16} />
        </button>

        {agentsOn && (
          <button
            className="ah-settings ah-agents"
            onClick={() => setShowInbox(true)}
            title="Agent inbox — changes from AI agents"
            aria-label={agentAttention
              ? `Agent inbox, ${agentAttention} waiting for you`
              : 'Agent inbox'}
          >
            <Bot size={16} />
            {agentAttention > 0 && <span className="ah-agent-count" aria-hidden="true">{agentAttention}</span>}
          </button>
        )}

        {!readOnly && (
          <button
            className="ah-btn-secondary"
            onClick={() => setShowHistory(true)}
            title="Browse and restore earlier saved versions"
            aria-label="Version history — browse and restore earlier saves"
          >
            <History size={15} /> <span className="ah-btn-text">History</span>
          </button>
        )}

        <button
          className={`ah-settings ah-advisors${advisorsOpen ? ' ah-on' : ''}`}
          onClick={() => toggleSidePane('advisors')}
          aria-pressed={advisorsOpen}
          title="AI advisors — review the whole CV and work through the findings"
          aria-label={advisorRunning ? 'AI advisors, a run is in progress' : 'AI advisors'}
        >
          <Sparkles size={16} />
          {advisorRunning && <span className="ah-adv-dot" aria-hidden="true" />}
        </button>

        <button
          className="ah-settings"
          onClick={() => setShowSettings(true)}
          title="Settings"
          aria-label="Settings"
        >
          <Settings size={16} />
        </button>

        <AccountMenu />
      </div>

      {/* A page's own toolbar docks here (see layout/headerSlot) — above the
          header's bottom rule, so it stays in view while the page scrolls. */}
      {section?.key === 'views' && <div id={HEADER_TOOLBAR_SLOT_ID} className="ah-toolbar-slot" />}

      <style>{`
        .ah-toolbar-slot { flex-basis: 100%; min-width: 0; }
        .ah-agents, .ah-advisors { position: relative; }
        .ah-on { color: var(--accent); border-color: var(--accent); background: var(--accent-wash); }
        .ah-adv-dot {
          position: absolute; top: -4px; right: -4px; width: 10px; height: 10px;
          border-radius: 50%; background: var(--secondary-ink); border: 2px solid var(--paper);
        }
        .ah-agent-count {
          position: absolute; top: -6px; right: -6px; min-width: 18px; height: 18px;
          padding: 0 5px; border-radius: 9px; background: var(--err-ink); color: #fff;
          font-size: 11px; font-weight: 700; line-height: 18px; text-align: center;
        }
        .ah-toolbar-slot:empty { display: none; }
        .app-header {
          display: flex; align-items: flex-end; justify-content: space-between;
          gap: 16px 20px; row-gap: 14px;
          padding: 22px 36px 18px; border-bottom: 1px solid var(--line);
          position: sticky; top: 0; background: var(--paper); z-index: 10;
          flex-wrap: wrap;
        }
        .ah-lead { display: flex; align-items: flex-end; gap: 12px; min-width: 0; flex: 1 1 auto; }
        .ah-titles { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
        .ah-crumb {
          font-size: 11px; font-weight: 600; letter-spacing: .1em;
          text-transform: uppercase; color: var(--accent); margin-top: 6px;
        }
        .ah-title {
          font-size: 30px; margin-top: 2px;
          /* Long section names + an accidentally narrow viewport shouldn't push
             the title off-screen. Wrap rather than overflow. */
          word-break: break-word;
        }

        /* Hamburger — hidden until the drawer breakpoint kicks in. */
        .ah-menu {
          display: none; width: 38px; height: 38px; place-items: center;
          border-radius: var(--r-sm);
          border: 1px solid var(--line); background: var(--paper-raised);
          color: var(--ink-soft); margin-bottom: 6px;
          transition: color .13s, background .13s, border-color .13s, box-shadow .13s;
        }
        .ah-menu:hover { color: var(--accent); border-color: var(--accent); }

        /* Controls cluster: wraps as its own flex row so each item floats to a
           sensible place when the viewport shrinks. align-items:center keeps
           the SaveStatus pill, button group, language box and primary button
           aligned along their visual centres regardless of differing heights. */
        .ah-controls {
          display: flex; align-items: center; gap: 10px;
          flex-wrap: wrap; justify-content: flex-end;
        }
        .ah-history {
          display: inline-flex; align-items: stretch; gap: 1px;
          background: var(--paper-raised); border: 1px solid var(--line);
          border-radius: var(--r-sm); overflow: hidden;
        }
        .ah-hist-btn {
          width: 30px; height: 32px; display: grid; place-items: center;
          color: var(--ink-soft); transition: color .13s, background .13s, border-color .13s, box-shadow .13s;
        }
        .ah-hist-btn:hover:not(:disabled) { background: var(--accent-wash); color: var(--accent); }
        .ah-hist-btn:disabled { opacity: .3; cursor: default; }
        .ah-btn-secondary {
          display: inline-flex; align-items: center; gap: 7px; padding: 9px 14px;
          border: 1.5px solid var(--line-strong); border-radius: var(--r-md);
          font-weight: 600; font-size: 13px; color: var(--ink-soft); transition: color .15s, background .15s, border-color .15s, box-shadow .15s;
        }
        .ah-btn-secondary:hover { border-color: var(--accent); color: var(--accent); }
        .ah-settings {
          width: 38px; height: 38px; display: grid; place-items: center;
          border: 1.5px solid var(--line-strong); border-radius: var(--r-md);
          color: var(--ink-soft);
          transition: color .15s, border-color .15s;
        }
        .ah-settings:hover { color: var(--accent); border-color: var(--accent); }
        .ah-readonly {
          padding: 6px 11px; border-radius: 999px; font-size: 12px; font-weight: 600;
          background: var(--accent-wash); color: var(--accent);
        }

        /* ── Mid-width: tighter chrome, hamburger appears ─────────────── */
        @media (max-width: 880px) {
          .app-header {
            padding: 16px 20px 14px;
            align-items: flex-start;
          }
          .ah-title { font-size: 24px; }
          .ah-menu { display: grid; }
          .ah-controls {
            /* Let controls flow to a new line under the title rather than
               competing with it for the same row at the right edge. */
            justify-content: flex-start;
            width: 100%;
          }
        }

        /* ── Narrow: icon-only buttons + smaller title ───────────────── */
        @media (max-width: 560px) {
          .app-header { padding: 14px 16px 12px; gap: 10px 12px; row-gap: 10px; }
          .ah-title { font-size: 20px; }
          .ah-crumb { margin-top: 4px; }
          .ah-btn-text { display: none; }
          .ah-btn-secondary { padding: 9px 11px; }
        }
      `}</style>
    </header>
  )
}

// ── Resume switcher ──────────────────────────────────────────────────────────

interface ResumeSwitcherProps {
  resumeId: string
  onUnauthorized: () => void
}

function ResumeSwitcher({ resumeId, onUnauthorized }: ResumeSwitcherProps) {
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<ResumeMeta[] | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  useDismiss(open, ref, () => setOpen(false), {
    keepIfDetached: true,
    onEscape: () => { setOpen(false); triggerRef.current?.focus() },
  })

  // Preload the list on mount so the trigger shows the current resume's name
  // immediately (rather than a dash until the menu is first opened).
  useEffect(() => {
    let cancelled = false
    api.listResumes()
      .then((r) => { if (!cancelled) setItems(r) })
      .catch((err: unknown) => {
        if (cancelled) return
        if (err instanceof UnauthorizedError) { onUnauthorized(); return }
        setItems([])
      })
    return () => { cancelled = true }
  }, [onUnauthorized])

  const current = items?.find((r) => r.id === resumeId)
  const others = items?.filter((r) => r.id !== resumeId) ?? []

  return (
    <div className="rsw" ref={ref}>
      {/* Disclosure, not an ARIA menu: the popup is plain buttons + a link
          reached with Tab, so menu roles (which promise arrow-key navigation)
          would over-promise. aria-expanded carries the state. */}
      <button
        ref={triggerRef}
        className="rsw-trigger"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <FileText size={13} />
        <span className="rsw-current">{current?.name ?? '…'}</span>
        <ChevronDown size={13} className={open ? 'rsw-chev open' : 'rsw-chev'} />
      </button>

      {open && (
        <div className="rsw-menu">
          {items === null && <div className="rsw-state">Loading…</div>}
          {items !== null && others.length === 0 && (
            <div className="rsw-state">No other resumes yet.</div>
          )}
          {others.map((r) => (
            <button
              key={r.id}
              className="rsw-item"
              onClick={() => {
                setOpen(false)
                navigate({ name: 'editor', id: preferredSegment(items ?? [], r.id) })
              }}
            >
              <FileText size={13} />
              <span className="rsw-name">{r.name}</span>
            </button>
          ))}
          <Link to="/" className="rsw-all" onClick={() => setOpen(false)}>
            All resumes…
          </Link>
        </div>
      )}

      <style>{`
        .rsw { position: relative; display: inline-block; }
        .rsw-trigger {
          display: inline-flex; align-items: center; gap: 6px;
          padding: 4px 10px; border-radius: var(--r-sm);
          color: var(--ink-soft); font-size: 12px; font-weight: 600;
          background: var(--paper-raised); border: 1px solid var(--line);
          transition: color .13s, background .13s, border-color .13s, box-shadow .13s; max-width: 240px;
        }
        .rsw-trigger:hover { border-color: var(--accent); color: var(--accent); }
        .rsw-current {
          white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
          max-width: 180px;
        }
        .rsw-chev { transition: transform .15s; flex-shrink: 0; }
        .rsw-chev.open { transform: rotate(180deg); }

        .rsw-menu {
          position: absolute; top: 100%; left: 0; margin-top: 4px;
          background: var(--paper); border: 1px solid var(--line);
          border-radius: var(--r-md); box-shadow: var(--shadow-md);
          padding: 4px; z-index: 50; min-width: 240px;
          max-width: calc(100vw - 32px);
          display: flex; flex-direction: column; gap: 1px;
          animation: rsw-fade .12s ease;
        }
        @keyframes rsw-fade { from { opacity: 0; transform: translateY(-2px); } to { opacity: 1; transform: none; } }

        .rsw-state {
          padding: 10px 12px; font-size: 12px; color: var(--ink-faint);
          text-align: center;
        }
        .rsw-item {
          display: flex; align-items: center; gap: 8px;
          padding: 7px 10px; border-radius: var(--r-sm);
          font-size: 13px; color: var(--ink); text-align: left;
          transition: background .12s;
        }
        .rsw-item:hover { background: var(--accent-wash); color: var(--accent); }
        .rsw-name {
          flex: 1; min-width: 0;
          white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        }
        .rsw-all {
          display: block; padding: 7px 10px; margin-top: 4px;
          border-top: 1px solid var(--line);
          font-size: 12px; font-weight: 600; color: var(--accent);
          text-decoration: none; text-align: center;
        }
        .rsw-all:hover { background: var(--accent-wash); }

        @media (max-width: 560px) {
          .rsw-current { max-width: 130px; }
        }
      `}</style>
    </div>
  )
}
