import { lazy, Suspense, useMemo, useState, useRef } from 'react'
import { ChevronDown, ChevronRight, MoreHorizontal, Trash2, FileSearch, X, AlertTriangle, Clock, Check, RotateCcw, EyeOff, MessageSquareText, Sparkles } from 'lucide-react'
import { useStore } from '../../store/useStore'
import { useShallow } from 'zustand/react/shallow'
import { LOCALE_LABELS, resolve, fmtDate } from '../../lib/core/locales'
import { computeCompleteness, computeSectionCoverage, isBlankResume, type MissingField, type SectionCoverage } from '../../lib/insights/completeness'
import { computeDrift } from '../../lib/insights/drift'
import { freshnessReport, snoozeUntil } from '../../lib/insights/freshness'
import { debriefCandidates } from '../../lib/ai/debrief'
import { wipeLocale } from '../../lib/core/wipeLocale'
import { CareerTimeline } from './CareerTimeline'
import { useSidePane } from '../../store/useSidePane'
import { GettingStarted } from './GettingStarted'
import { DebriefModal } from './DebriefModal'
import { FillLanguageButton } from './FillLanguageButton'
import { EvidencePanels } from './EvidencePanels'
import { useDialog } from '../ui/useDialog'
import { useDismiss } from '../ui/useDismiss'

// Overview loads with the app shell; a pass over every text in the CV need not.
const TerminologyPanel = lazy(() => import('./TerminologyPanel').then((m) => ({ default: m.TerminologyPanel })))

const DEFAULT_LOCALES = ['en']

interface CoreStat { label: string; count: number; key: string }
interface CompactStat { label: string; count: number; key: string }

/** `urlId` is how links spell this resume (see Sidebar); omitted, the id is used. */
export function Overview({ urlId }: { urlId?: string } = {}) {
  const { data, setActiveSection, setExpandedItem, replaceData, setPrimaryLocale, setSecondaryLocale, primaryLocale, secondaryLocale, dismissAttention, clearAttentionDismissal, dismissDrift } = useStore(useShallow((s) => ({ data: s.data, setActiveSection: s.setActiveSection, setExpandedItem: s.setExpandedItem, replaceData: s.replaceData, setPrimaryLocale: s.setPrimaryLocale, setSecondaryLocale: s.setSecondaryLocale, primaryLocale: s.primaryLocale, secondaryLocale: s.secondaryLocale, dismissAttention: s.dismissAttention, clearAttentionDismissal: s.clearAttentionDismissal, dismissDrift: s.dismissDrift })))
  const locales = data.resume?.supported_locales || DEFAULT_LOCALES

  // Core experience: the substantive content sections — get prominent cards.
  const core: CoreStat[] = [
    { label: 'Projects',       count: data.projects.length,        key: 'projects' },
    { label: 'Employment',     count: data.work_experiences.length, key: 'work_experiences' },
    { label: 'Education',      count: data.educations.length,       key: 'educations' },
    { label: 'Courses',        count: data.courses.length,          key: 'courses' },
    { label: 'Certifications', count: data.certifications.length,   key: 'certifications' },
  ]

  // Structural / supporting: smaller pill row — these are reference data,
  // registries, or short-form content that doesn't anchor a CV.
  const compact: CompactStat[] = [
    { label: 'Skills',           count: data.skills.length,                key: 'skills' },
    { label: 'Roles',            count: data.roles.length,                 key: 'roles' },
    { label: 'Languages',        count: data.spoken_languages.length,      key: 'spoken_languages' },
    { label: 'Skill categories', count: (data.skill_categories ?? []).length, key: 'skills' },
    { label: 'Presentations',    count: data.presentations.length,         key: 'presentations' },
    { label: 'Publications',     count: data.publications.length,          key: 'publications' },
    { label: 'Awards',           count: data.honor_awards.length,          key: 'honor_awards' },
  ]

  // Whole-CV passes: recomputed when the CV or the language pair changes, not on
  // every render of the page (opening a drill-down or a menu re-renders it).
  const { completeness, freshness, debriefs, drift } = useMemo(() => {
    const now = new Date()
    return {
      completeness: computeCompleteness(data, locales),
      freshness: freshnessReport(data, now, locales[0]),
      debriefs: debriefCandidates(data, now, data.resume?.attention_dismissals ?? {}, locales[0]),
      // Drift is only meaningful with two languages in play — it compares the pair
      // the user is editing in. In single-column mode there's nothing to compare.
      drift: secondaryLocale
        ? computeDrift(data, primaryLocale, secondaryLocale, data.resume?.drift_dismissals ?? [])
        : null,
    }
  }, [data, locales, primaryLocale, secondaryLocale])

  const goToItem = (section: string, itemId: string) => {
    setActiveSection(section)
    setExpandedItem(itemId)
  }

  // Only one locale's drill-down is open at a time. Click an already-open
  // locale to collapse it.
  const [openLocale, setOpenLocale] = useState<string | null>(null)
  const [menuLocale, setMenuLocale] = useState<string | null>(null)
  const [confirmWipe, setConfirmWipe] = useState<string | null>(null)
  const [coverageLocale, setCoverageLocale] = useState<string | null>(null)
  const [snoozedOpen, setSnoozedOpen] = useState(false)
  const [driftOpen, setDriftOpen] = useState(false)
  const [debriefId, setDebriefId] = useState<string | null>(null)
  const debriefProject = debriefId ? data.projects.find((p) => p.id === debriefId) ?? null : null
  if (isBlankResume(data)) return <div className="section-pane"><GettingStarted urlId={urlId} /></div>

  const goToField = (m: MissingField) => {
    setActiveSection(m.section)
    if (m.itemId) setExpandedItem(m.itemId)
  }

  // Acknowledge a warning ("looks fine") — suppresses it for a year.
  const dismiss = (key: string) => dismissAttention(key, snoozeUntil(new Date()))

  const doWipe = (locale: string) => {
    const wiped = wipeLocale(data, locale)
    // Wiping the active primary/secondary falls back to the wiped resume's
    // first remaining supported locale.
    const next = wiped.resume?.supported_locales[0] ?? 'en'
    if (primaryLocale === locale) setPrimaryLocale(next)
    if (secondaryLocale === locale) {
      const alt = wiped.resume?.supported_locales.find((l) => l !== primaryLocale) ?? null
      setSecondaryLocale(alt)
    }
    replaceData(wiped)
    setConfirmWipe(null)
    setMenuLocale(null)
    if (openLocale === locale) setOpenLocale(null)
  }

  // The headline is the profile's tag line — there is no single master title.
  // Outside a view we pick the starred profile, else the first one, falling
  // back to the resume's legacy title for imported data.
  const heroProfile = data.key_qualifications.filter((k) => !k.disabled)
  const heroTagLine =
    resolve((heroProfile.find((k) => k.starred) ?? heroProfile[0])?.tag_line, locales[0])
    || resolve(data.resume?.title, locales[0])

  return (
    <div className="section-pane">
      <div className="ov-hero">
        <div>
          <h2 className="ov-name">{data.resume?.full_name}</h2>
          <p className="ov-title">{heroTagLine}</p>
        </div>
      </div>

      {/* Needs attention — freshness & expiry warnings */}
      {(freshness.total > 0 || freshness.snoozed.length > 0) && (
        <div
          className={`ov-attn${freshness.total === 0 ? ' ov-attn-clear' : ''}`}
          role="region"
          aria-label="Needs attention"
        >
          {freshness.total > 0 ? (
            <>
              <div className="ov-attn-head">
                <AlertTriangle size={15} /> Needs attention
                <span className="ov-attn-count">{freshness.total}</span>
              </div>
              <ul className="ov-attn-list">
                {freshness.expiredCerts.map((c) => (
                  <li key={`exp-${c.id}`} className="ov-attn-li">
                    <button className="ov-attn-row ov-attn-err" onClick={() => goToItem('certifications', c.id)}>
                      <span className="ov-attn-badge">Expired</span>
                      <span className="ov-attn-name">{c.name}</span>
                      <span className="ov-attn-meta">{fmtDate(c.expires)}</span>
                    </button>
                    <DismissButton label={c.name} onDismiss={() => dismiss(c.dismissKey)} />
                  </li>
                ))}
                {freshness.expiringCerts.map((c) => (
                  <li key={`expg-${c.id}`} className="ov-attn-li">
                    <button className="ov-attn-row ov-attn-warn" onClick={() => goToItem('certifications', c.id)}>
                      <span className="ov-attn-badge">Expiring</span>
                      <span className="ov-attn-name">{c.name}</span>
                      <span className="ov-attn-meta">{fmtDate(c.expires)}</span>
                    </button>
                    <DismissButton label={c.name} onDismiss={() => dismiss(c.dismissKey)} />
                  </li>
                ))}
                {freshness.staleOngoing.map((s) => (
                  <li key={`stale-${s.section}-${s.id}`} className="ov-attn-li">
                    <button className="ov-attn-row ov-attn-muted" onClick={() => goToItem(s.section, s.id)}>
                      <span className="ov-attn-badge"><Clock size={11} /> Ongoing</span>
                      <span className="ov-attn-name">{s.label}</span>
                      <span className="ov-attn-meta">
                        since {s.start ? fmtDate(s.start) : '—'} · still open?
                      </span>
                    </button>
                    <DismissButton label={s.label} onDismiss={() => dismiss(s.dismissKey)} />
                  </li>
                ))}
                {freshness.referenceConsent.map((c) => (
                  <li key={`consent-${c.id}`} className="ov-attn-li">
                    <button
                      className={`ov-attn-row ${c.status === 'declined' ? 'ov-attn-err' : c.status === 'missing' ? 'ov-attn-warn' : 'ov-attn-muted'}`}
                      onClick={() => goToItem('references', c.id)}
                    >
                      <span className="ov-attn-badge">Consent</span>
                      <span className="ov-attn-name">{c.name}</span>
                      <span className="ov-attn-meta">
                        {c.status === 'declined' && 'declined, but still in exports'}
                        {c.status === 'missing' && 'in exports without confirmed consent'}
                        {c.status === 'stale' && `confirmed ${fmtSnooze(c.confirmedAt ?? '')} · confirm again?`}
                      </span>
                    </button>
                    <DismissButton label={c.name} onDismiss={() => dismiss(c.dismissKey)} />
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <div className="ov-attn-head ov-attn-head-clear">
              <Check size={15} /> Nothing needs attention
            </div>
          )}

          {freshness.snoozed.length > 0 && (
            <div className="ov-snoozed">
              <button
                type="button"
                className="ov-snoozed-toggle"
                onClick={() => setSnoozedOpen((o) => !o)}
                aria-expanded={snoozedOpen}
              >
                {snoozedOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                {freshness.snoozed.length} dismissed for a year
              </button>
              {snoozedOpen && (
                <ul className="ov-snoozed-list">
                  {freshness.snoozed.map((s) => (
                    <li key={s.key} className="ov-snoozed-row">
                      <span className="ov-snoozed-name">{s.label}</span>
                      <span className="ov-snoozed-meta">until {fmtSnooze(s.until)}</span>
                      <button
                        type="button"
                        className="ov-snoozed-restore"
                        onClick={() => clearAttentionDismissal(s.key)}
                        title={`Show "${s.label}" again`}
                        aria-label={`Restore warning for ${s.label}`}
                      >
                        <RotateCcw size={13} /> Restore
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {/* Recently finished projects — the debrief nudge (lib/ai/debrief.ts).
          Offered while the memory is fresh; a dismissal snoozes it for a year
          like any attention row, and applying (or "nothing new") retires it. */}
      {debriefs.length > 0 && (
        <div className="ov-debrief" role="region" aria-label="Recently finished projects">
          <div className="ov-debrief-head">
            <MessageSquareText size={15} /> Recently finished — capture it while it's fresh
          </div>
          <ul className="ov-attn-list">
            {debriefs.map((d) => (
              <li key={d.id} className="ov-attn-li">
                <button className="ov-attn-row" onClick={() => setDebriefId(d.id)}>
                  <span className="ov-attn-badge ov-debrief-badge">Debrief</span>
                  <span className="ov-attn-name">{d.label}</span>
                  <span className="ov-attn-meta">ended {fmtDate(d.end)} · five questions, two minutes</span>
                </button>
                <DismissButton label={d.label} onDismiss={() => dismiss(d.dismissKey)} />
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Core cards */}
      <div className="ov-grid">
        {core.map((s) => (
          <button key={s.key} className="ov-stat" onClick={() => setActiveSection(s.key)}>
            <div className="ov-stat-count">{s.count}</div>
            <div className="ov-stat-label">{s.label}</div>
          </button>
        ))}
      </div>

      {/* Compact strip for supporting sections */}
      <div className="ov-strip" aria-label="Supporting sections">
        {compact.map((s, i) => (
          <button
            key={s.label}
            className="ov-pill"
            onClick={() => setActiveSection(s.key)}
          >
            <span className="ov-pill-count">{s.count}</span>
            <span className="ov-pill-label">{s.label}</span>
            {i < compact.length - 1 && <span className="ov-pill-sep" aria-hidden="true" />}
          </button>
        ))}
      </div>

      <CareerTimeline />

      <div className="ov-card">
      <h3 className="ov-section-title">Translation completeness</h3>
      <p className="ov-trans-hint">Click a row to see which fields are missing in that language.</p>
      <FillLanguageButton />
      <div className="ov-panel">
      <div className="ov-trans">
        {locales.map((l) => {
          const c = completeness[l] || { percent: 0, missing: [] }
          const isOpen = openLocale === l
          const canExpand = c.missing.length > 0
          return (
            <div key={l} className="ov-trans-group">
              <div className="ov-trans-row-wrap">
                <button
                  type="button"
                  className={`ov-trans-row${canExpand ? ' ov-trans-row-clickable' : ''}`}
                  onClick={() => canExpand && setOpenLocale(isOpen ? null : l)}
                  aria-expanded={isOpen}
                  disabled={!canExpand}
                >
                  <span className="ov-trans-chev">
                    {canExpand
                      ? (isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />)
                      : <span className="ov-trans-chev-spacer" />}
                  </span>
                  <span className="ov-trans-label">
                    {LOCALE_LABELS[l]?.flag} {LOCALE_LABELS[l]?.name || l}
                  </span>
                  <span className="ov-trans-bar">
                    <span className="ov-trans-fill" style={{ width: `${c.percent}%` }} />
                  </span>
                  <span className="ov-trans-pct">{c.percent}%</span>
                </button>
                <LocaleMenu
                  locale={l}
                  open={menuLocale === l}
                  setOpen={(open) => setMenuLocale(open ? l : null)}
                  onWipe={() => setConfirmWipe(l)}
                  onShowCoverage={() => setCoverageLocale(l)}
                />
              </div>

              {/* The list is NAMED, so what the row just disclosed is
                  identifiable — to a screen reader moving between lists, and to
                  a test that would otherwise assume it's the only one here. */}
              {isOpen && c.missing.length > 0 && (
                <ul className="ov-missing" aria-label={`Untranslated fields in ${LOCALE_LABELS[l]?.name || l}`}>
                  {c.missing.map((m, i) => (
                    <li key={`${m.section}:${m.itemId ?? 'root'}:${m.fieldLabel}:${i}`}>
                      <button className="ov-missing-row" onClick={() => goToField(m)}>
                        <span className="ov-missing-item">{m.itemLabel}</span>
                        <span className="ov-missing-sep">·</span>
                        <span className="ov-missing-field">{m.fieldLabel}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )
        })}
      </div>
      </div>
      </div>

      {/* Cross-language drift — only with a second language selected. Compares
          the editing pair for fields whose two versions have diverged. */}
      {drift && drift.comparedFields > 0 && (
        <div className="ov-card">
          <h3 className="ov-section-title">
            Cross-language check
            <span className="ov-drift-pair">
              {LOCALE_LABELS[drift.a]?.flag} {drift.a.toUpperCase()} ↔ {LOCALE_LABELS[drift.b]?.flag} {drift.b.toUpperCase()}
            </span>
          </h3>
          {drift.findings.length === 0 ? (
            <div className="ov-panel">
              <p className="ov-trans-hint ov-drift-ok">
                <Check size={14} /> The {drift.comparedFields} field{drift.comparedFields !== 1 ? 's' : ''} filled in both
                languages look consistent — no diverging numbers or lengths.
              </p>
            </div>
          ) : (
            <>
              <p className="ov-trans-hint">
                {drift.findings.length} of {drift.comparedFields} bilingual field{drift.comparedFields !== 1 ? 's' : ''} may
                have drifted. Click one to open it. These are hints, not errors — the two languages differ in a way
                worth a glance.
              </p>
              <div className="ov-panel">
              <ul className="ov-drift-list">
                {(driftOpen ? drift.findings : drift.findings.slice(0, 6)).map((f, i) => (
                  <li key={`${f.meta.section}:${f.meta.itemId ?? 'root'}:${f.meta.fieldLabel}:${i}`} className="ov-drift-li">
                    <button className="ov-drift-row" onClick={() => goToField(f.meta)}>
                      <span className={`ov-drift-badge ov-drift-${f.severity}`}>
                        {f.severity === 'high' ? 'numbers' : 'length'}
                      </span>
                      <span className="ov-drift-loc">
                        <span className="ov-missing-item">{f.meta.itemLabel}</span>
                        <span className="ov-missing-sep">·</span>
                        <span className="ov-missing-field">{f.meta.fieldLabel}</span>
                      </span>
                      <span className="ov-drift-detail">{f.detail}</span>
                    </button>
                    <button
                      className="ov-drift-ignore"
                      onClick={() => dismissDrift(f.dismissKey)}
                      title="Ignore — a false positive, don't flag this again"
                      aria-label={`Ignore the ${f.kind} check for ${f.meta.itemLabel}, ${f.meta.fieldLabel}`}
                    >
                      <EyeOff size={14} />
                    </button>
                  </li>
                ))}
              </ul>
              {drift.findings.length > 6 && (
                <button className="ov-drift-more" onClick={() => setDriftOpen((v) => !v)}>
                  {driftOpen ? 'Show fewer' : `Show all ${drift.findings.length}`}
                </button>
              )}
              </div>
            </>
          )}
        </div>
      )}

      {/* Claim–evidence and repetition checks — structural, offline, like the
          drift panel above them. */}
      <EvidencePanels />
      <Suspense fallback={null}><TerminologyPanel /></Suspense>

      {confirmWipe && (
        <ConfirmWipeModal
          locale={confirmWipe}
          onCancel={() => setConfirmWipe(null)}
          onConfirm={() => doWipe(confirmWipe)}
        />
      )}

      {debriefProject && (
        <DebriefModal project={debriefProject} onClose={() => setDebriefId(null)} />
      )}

      {coverageLocale && (
        <SectionCoverageModal
          locale={coverageLocale}
          rows={computeSectionCoverage(data, coverageLocale)}
          onClose={() => setCoverageLocale(null)}
          onGo={(key) => {
            setActiveSection(key)
            setCoverageLocale(null)
          }}
        />
      )}

      <AdvisorsPointer />

      <style>{`
        .ov-hero { margin-bottom: 28px; }
        .ov-name { font-size: 38px; }
        .ov-title { color: var(--ink-soft); font-size: 17px; margin-top: 2px; }

        /* Needs attention */
        .ov-attn {
          margin-bottom: 24px; padding: 14px 16px;
          background: var(--warn-wash, #fff7e6); border: 1px solid #f0d8a8;
          border-radius: var(--r-md);
        }
        .ov-attn-head {
          display: flex; align-items: center; gap: 8px;
          font-size: 13px; font-weight: 700; color: var(--warn-ink, #b87900);
          text-transform: uppercase; letter-spacing: .04em; margin-bottom: 10px;
        }
        .ov-attn-count {
          font-size: 11px; background: var(--warn-ink, #b87900); color: #fff;
          border-radius: 9px; padding: 1px 8px; font-variant-numeric: tabular-nums;
        }
        .ov-attn-list { list-style: none; display: flex; flex-direction: column; gap: 3px; }
        .ov-attn-li { display: flex; align-items: center; gap: 2px; }
        .ov-attn-row {
          display: flex; align-items: center; gap: 10px; flex: 1; min-width: 0;
          padding: 7px 10px; border-radius: var(--r-sm); text-align: left;
          background: transparent; transition: background .12s;
        }
        .ov-attn-row:hover { background: rgba(184,121,0,.10); }
        .ov-attn-dismiss {
          flex-shrink: 0; width: 30px; height: 30px; display: grid; place-items: center;
          border-radius: var(--r-sm); color: var(--ink-faint);
          transition: color .12s, background .12s;
        }
        .ov-attn-dismiss:hover { background: var(--ok-wash); color: var(--ok-ink); }
        /* "All clear, but some warnings are snoozed" — neutralise the warn look. */
        .ov-attn-clear { background: var(--paper-raised); border-color: var(--line); }
        .ov-attn-head-clear { color: var(--ok-ink); margin-bottom: 0; }
        /* Snoozed disclosure */
        .ov-snoozed { margin-top: 8px; }
        .ov-attn-list + .ov-snoozed { border-top: 1px solid #f0d8a8; padding-top: 8px; }
        .ov-snoozed-toggle {
          display: inline-flex; align-items: center; gap: 6px;
          font-size: 12px; font-weight: 600; color: var(--ink-soft);
          padding: 2px 4px; border-radius: var(--r-sm); transition: color .12s;
        }
        .ov-snoozed-toggle:hover { color: var(--accent); }
        .ov-snoozed-list { list-style: none; display: flex; flex-direction: column; gap: 1px; margin-top: 4px; }
        .ov-snoozed-row {
          display: flex; align-items: center; gap: 10px;
          padding: 5px 8px 5px 22px; border-radius: var(--r-sm); font-size: 13px;
        }
        .ov-snoozed-name { color: var(--ink); font-weight: 500;
          white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
        .ov-snoozed-meta { margin-left: auto; flex-shrink: 0; font-size: 12px; color: var(--ink-faint); }
        .ov-snoozed-restore {
          flex-shrink: 0; display: inline-flex; align-items: center; gap: 5px;
          font-size: 12px; font-weight: 600; color: var(--ink-soft);
          padding: 3px 8px; border-radius: var(--r-sm); border: 1px solid var(--line);
          transition: color .12s, border-color .12s, background .12s;
        }
        .ov-snoozed-restore:hover { color: var(--accent); border-color: var(--accent); background: var(--accent-wash); }
        .ov-attn-badge {
          display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0;
          font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .03em;
          padding: 2px 8px; border-radius: 9px; min-width: 64px; justify-content: center;
        }
        .ov-attn-err   .ov-attn-badge { background: var(--err-wash, #fef2f2); color: var(--err-ink, #b91c1c); }
        .ov-attn-warn  .ov-attn-badge { background: #fff0d6; color: #b87900; }
        .ov-attn-muted .ov-attn-badge { background: var(--paper-sunken); color: var(--ink-soft); }
        .ov-attn-name { font-weight: 600; color: var(--ink); font-size: 13.5px;
          white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .ov-attn-meta { margin-left: auto; flex-shrink: 0; font-size: 12px; color: var(--ink-faint); }

        /* Debrief nudge — same row anatomy as Needs attention, accent-toned:
           it's an invitation, not a warning. */
        .ov-debrief {
          margin-bottom: 24px; padding: 14px 16px;
          background: var(--accent-wash); border: 1px solid var(--secondary-line);
          border-radius: var(--r-md);
        }
        .ov-debrief-head {
          display: flex; align-items: center; gap: 8px;
          font-size: 13px; font-weight: 700; color: var(--accent);
          text-transform: uppercase; letter-spacing: .04em; margin-bottom: 10px;
        }
        .ov-debrief .ov-attn-row:hover { background: rgba(0,46,110,.07); }
        .ov-debrief-badge { background: var(--accent); color: #fff; }

        /* Big core cards */
        .ov-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 12px; margin-bottom: 14px; }
        .ov-stat {
          background: var(--paper-raised); border: 1px solid var(--line); border-radius: var(--r-md);
          padding: 18px; text-align: left; transition: color .15s, background .15s, border-color .15s, box-shadow .15s, transform .15s;
        }
        .ov-stat:hover { border-color: var(--accent); transform: translateY(-2px); box-shadow: var(--shadow-md); }
        .ov-stat-count { font-family: var(--serif); font-size: 36px; color: var(--accent); line-height: 1; }
        .ov-stat-label { font-size: 13px; color: var(--ink-soft); margin-top: 6px; }

        /* Compact pill row */
        .ov-strip {
          display: flex; flex-wrap: wrap; gap: 4px 18px;
          padding: 10px 14px; margin-bottom: 36px;
          background: var(--paper-raised); border: 1px solid var(--line);
          border-radius: var(--r-md);
        }
        .ov-pill {
          display: inline-flex; align-items: baseline; gap: 5px;
          padding: 4px 2px; border-radius: var(--r-sm);
          font-size: 13px; color: var(--ink-soft); transition: color .12s;
          position: relative;
        }
        .ov-pill:hover { color: var(--accent); }
        .ov-pill-count {
          font-weight: 700; color: var(--accent); font-variant-numeric: tabular-nums;
          font-size: 14px;
        }
        .ov-pill-label { font-size: 12.5px; color: var(--ink-soft); }
        .ov-pill:hover .ov-pill-label { color: var(--accent); }
        .ov-pill-sep {
          position: absolute; right: -10px; top: 50%;
          width: 1px; height: 14px; background: var(--line); transform: translateY(-50%);
        }

        /* Section wrapper — spacing ONLY, mirroring .ct-card (Career timeline).
           Gives every section heading the same 28px above it; previously these
           two sat flush against the element before them. The heading stays on
           the page background, exactly like the Career timeline's. */
        .ov-card { margin-top: 28px; }
        /* The content box — mirrors .ct-chart, so the Overview's panels all
           share the stat-card / pill-strip blue-ish surface. */
        .ov-panel {
          padding: 14px 16px;
          background: var(--paper-raised); border: 1px solid var(--line);
          border-radius: var(--r-md);
        }
        /* A lone status line inside a panel shouldn't leave a trailing gap. */
        .ov-panel > .ov-trans-hint:only-child { margin-bottom: 0; }
        .ov-section-title { font-size: 22px; margin-bottom: 6px; }
        .ov-trans-hint { font-size: 12px; color: var(--ink-faint); margin-bottom: 14px; }
        .ov-trans { display: flex; flex-direction: column; gap: 4px; max-width: 680px; }
        .ov-trans-group { display: flex; flex-direction: column; }
        .ov-trans-row-wrap { display: flex; align-items: center; gap: 4px; position: relative; }
        .ov-trans-row {
          display: flex; align-items: center; gap: 10px;
          flex: 1; padding: 6px 8px; border-radius: var(--r-sm);
          background: transparent; text-align: left; transition: background .12s;
        }
        .ov-trans-row-clickable { cursor: pointer; }
        .ov-trans-row-clickable:hover { background: var(--accent-wash); }
        .ov-trans-row:disabled { cursor: default; }
        .ov-trans-chev { width: 16px; display: inline-flex; color: var(--ink-faint); }
        .ov-trans-chev-spacer { display: inline-block; width: 14px; }
        .ov-trans-label { width: 110px; font-size: 14px; font-weight: 500; }
        .ov-trans-bar { flex: 1; height: 9px; background: var(--paper-sunken); border-radius: 5px; overflow: hidden; }
        .ov-trans-fill { display: block; height: 100%; background: var(--accent); border-radius: 5px; transition: width .5s ease; }
        .ov-trans-pct { width: 42px; text-align: right; font-size: 13px; font-weight: 600; font-variant-numeric: tabular-nums; }

        .ov-missing {
          list-style: none; margin: 4px 0 10px 26px; padding: 6px 0;
          border-left: 2px solid var(--line); display: flex; flex-direction: column; gap: 1px;
        }
        .ov-missing-row {
          display: flex; align-items: baseline; gap: 8px;
          width: 100%; padding: 4px 12px; border-radius: var(--r-sm);
          background: transparent; text-align: left; font-size: 13px;
          color: var(--ink-soft); transition: color .12s, background .12s, border-color .12s, box-shadow .12s;
        }
        .ov-missing-row:hover { background: var(--accent-wash); color: var(--accent); }
        .ov-missing-item { font-weight: 500; color: var(--ink); }
        .ov-missing-row:hover .ov-missing-item { color: var(--accent); }
        .ov-missing-sep { color: var(--ink-faint); }
        .ov-missing-field { color: var(--ink-soft); }

        /* Cross-language drift */
        .ov-drift-pair {
          font-size: 12px; font-weight: 600; color: var(--ink-faint);
          margin-left: 10px; letter-spacing: .04em; vertical-align: middle;
        }
        .ov-drift-ok { display: flex; align-items: center; gap: 6px; color: var(--ok-ink); }
        .ov-drift-list { list-style: none; padding: 0; margin: 0 0 8px; display: flex; flex-direction: column; gap: 2px; }
        .ov-drift-li { display: flex; align-items: center; gap: 2px; }
        .ov-drift-row {
          display: flex; align-items: baseline; gap: 10px; flex: 1; min-width: 0;
          padding: 6px 12px; border-radius: var(--r-sm); background: transparent;
          text-align: left; font-size: 13px; color: var(--ink-soft);
          transition: color .12s, background .12s;
        }
        .ov-drift-row:hover { background: var(--accent-wash); color: var(--accent); }
        /* Permanently ignore a finding as a false positive (mirrors the
           Needs-attention dismiss). Muted until hovered so it doesn't compete
           with the row. */
        .ov-drift-ignore {
          flex-shrink: 0; width: 28px; height: 28px; display: grid; place-items: center;
          border-radius: var(--r-sm); color: var(--ink-faint); background: transparent;
          transition: color .12s, background .12s;
        }
        .ov-drift-ignore:hover { background: var(--paper-sunken); color: var(--ink); }
        .ov-drift-badge {
          flex: none; font-size: 11px; font-weight: 700; text-transform: uppercase;
          letter-spacing: .06em; padding: 2px 7px; border-radius: 999px; line-height: 1.5;
        }
        .ov-drift-high { background: var(--warn-wash); color: var(--warn-ink); }
        .ov-drift-low  { background: var(--paper-sunken); color: var(--ink-faint); }
        .ov-drift-loc { flex: none; }
        .ov-drift-row:hover .ov-missing-item { color: var(--accent); }
        .ov-drift-detail { color: var(--ink-faint); font-size: 12px; }
        .ov-drift-more {
          font-size: 12px; font-weight: 600; color: var(--accent);
          background: transparent; padding: 4px 12px; border-radius: var(--r-sm);
        }
        .ov-drift-more:hover { background: var(--accent-wash); }
      `}</style>
    </div>
  )
}

// ─── Dismiss ("looks fine") button for a needs-attention row ────────────────

/**
 * The whole-CV AI advisors moved to their own side pane (header button), so
 * their findings stay beside you while you fix them. This is where people
 * looked for them, so it says where they went.
 */
function AdvisorsPointer() {
  const show = useSidePane((s) => s.show)
  return (
    <div className="ov-adv">
      <Sparkles size={15} />
      <p>
        <strong>AI advisors</strong> review your whole CV and list what to fix.
        They open in a side panel that stays beside you while you work through the list.
      </p>
      <button type="button" className="ov-adv-btn" onClick={() => show('advisors')}>
        Open AI advisors
      </button>
      <style>{`
        .ov-adv {
          display: flex; align-items: center; gap: 10px; margin-top: 28px;
          padding: 12px 14px; border-radius: var(--r-md);
          border: 1px dashed var(--secondary-line); background: var(--paper-raised);
        }
        .ov-adv > svg { flex-shrink: 0; color: var(--secondary-ink); }
        .ov-adv p { flex: 1; margin: 0; font-size: 13px; line-height: 1.5; color: var(--ink-soft); }
        .ov-adv-btn {
          flex-shrink: 0; padding: 7px 12px; border-radius: var(--r-sm); cursor: pointer;
          font-size: 12.5px; font-weight: 600;
          background: var(--accent); color: #fff; border: 1px solid var(--accent);
        }
        .ov-adv-btn:hover { background: var(--accent-bright); }
      `}</style>
    </div>
  )
}

function DismissButton({ label, onDismiss }: { label: string; onDismiss: () => void }) {
  return (
    <button
      type="button"
      className="ov-attn-dismiss"
      onClick={onDismiss}
      title={`Looks fine — don't flag "${label}" for a year`}
      aria-label={`Dismiss the warning for ${label} for a year`}
    >
      <Check size={15} />
    </button>
  )
}

/** Format a snooze-until ISO timestamp as a short "Mon YYYY" label. */
function fmtSnooze(iso: string): string {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return ''
  return new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short' })
}

// ─── Triple-dot menu per locale ─────────────────────────────────────────────

interface LocaleMenuProps {
  locale: string
  open: boolean
  setOpen: (open: boolean) => void
  onWipe: () => void
  onShowCoverage: () => void
}

function LocaleMenu({ locale, open, setOpen, onWipe, onShowCoverage }: LocaleMenuProps) {
  const ref = useRef<HTMLDivElement>(null)
  useDismiss(open, ref, () => setOpen(false), { keepIfDetached: true })

  return (
    <div className="ov-menu-wrap" ref={ref}>
      <button
        type="button"
        className="ov-menu-trigger"
        onClick={() => setOpen(!open)}
        aria-label="More options"
        title={`Options for ${LOCALE_LABELS[locale]?.name || locale}`}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <MoreHorizontal size={15} />
      </button>
      {open && (
        <div className="ov-menu" role="menu">
          <button
            className="ov-menu-item"
            role="menuitem"
            onClick={() => { setOpen(false); onShowCoverage() }}
          >
            <FileSearch size={13} /> Show sections missing language content
          </button>
          <div className="ov-menu-sep" role="separator" />
          <button
            className="ov-menu-item ov-menu-danger"
            role="menuitem"
            onClick={() => { setOpen(false); onWipe() }}
          >
            <Trash2 size={13} /> Delete all content in this language
          </button>
        </div>
      )}
      <style>{`
        .ov-menu-wrap { position: relative; flex-shrink: 0; }
        .ov-menu-trigger {
          width: 28px; height: 28px; display: grid; place-items: center;
          border-radius: var(--r-sm); color: var(--ink-faint); transition: color .12s, background .12s, border-color .12s, box-shadow .12s;
        }
        .ov-menu-trigger:hover { background: var(--paper-sunken); color: var(--accent); }
        .ov-menu {
          position: absolute; right: 0; top: 100%; margin-top: 4px;
          min-width: 260px; padding: 4px;
          background: var(--paper); border: 1px solid var(--line);
          border-radius: var(--r-md); box-shadow: var(--shadow-md); z-index: 20;
          animation: ov-menu-in .12s ease;
        }
        @keyframes ov-menu-in { from { opacity: 0; transform: translateY(-2px); } to { opacity: 1; transform: none; } }
        .ov-menu-item {
          display: flex; align-items: center; gap: 8px;
          width: 100%; padding: 8px 12px; border-radius: var(--r-sm);
          font-size: 13px; text-align: left; color: var(--ink); transition: background .12s;
        }
        .ov-menu-item:hover { background: var(--accent-wash); color: var(--accent); }
        .ov-menu-sep { height: 1px; background: var(--line); margin: 4px 0; }
        .ov-menu-danger { color: var(--accent); }
        .ov-menu-danger:hover { background: var(--accent-wash); }
      `}</style>
    </div>
  )
}

// ─── Confirm wipe modal ─────────────────────────────────────────────────────

interface ConfirmProps {
  locale: string
  onCancel: () => void
  onConfirm: () => void
}

function ConfirmWipeModal({ locale, onCancel, onConfirm }: ConfirmProps) {
  const dialogRef = useDialog(onCancel)
  const name = `${LOCALE_LABELS[locale]?.flag ?? ''} ${LOCALE_LABELS[locale]?.name || locale}`.trim()
  return (
    <div className="ov-modal-backdrop" onClick={onCancel} role="presentation">
      <div className="ov-modal" ref={dialogRef} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="ov-modal-title">
        <h3 id="ov-modal-title">Delete all {name} content?</h3>
        <p>
          This removes every <strong>{name}</strong> translation from your resume —
          field by field, including project descriptions, role names, profile
          summaries, and so on. The language is also removed from the
          supported-languages list.
        </p>
        <p className="ov-modal-warn">
          This is reversible: undo with Ctrl/Cmd+Z, or restore an earlier
          snapshot from History. But once you save and close the editor, restoring
          will require a snapshot rewind.
        </p>
        <div className="ov-modal-actions">
          <button className="ov-modal-cancel" onClick={onCancel}>Cancel</button>
          <button className="ov-modal-confirm" onClick={onConfirm}>
            <Trash2 size={14} /> Delete {name} content
          </button>
        </div>
      </div>
      <style>{`
        .ov-modal-backdrop {
          position: fixed; inset: 0; background: rgba(0,0,0,0.35);
          display: grid; place-items: center; z-index: 100;
          animation: fadeIn .15s ease;
        }
        .ov-modal {
          background: var(--paper); border-radius: var(--r-md);
          padding: 26px 28px; max-width: 520px; width: 90vw;
          box-shadow: var(--shadow-lg);
        }
        .ov-modal h3 { font-size: 22px; margin-bottom: 12px; }
        .ov-modal p { font-size: 14px; color: var(--ink-soft); margin-bottom: 10px; line-height: 1.55; }
        .ov-modal-warn { font-size: 13px; color: var(--ink-faint); }
        .ov-modal-actions { display: flex; gap: 10px; justify-content: flex-end; margin-top: 18px; }
        .ov-modal-cancel {
          padding: 9px 16px; border: 1px solid var(--line-strong); border-radius: var(--r-sm);
          font-weight: 600; font-size: 13px; color: var(--ink-soft);
        }
        .ov-modal-cancel:hover { border-color: var(--accent); color: var(--accent); }
        .ov-modal-confirm {
          display: inline-flex; align-items: center; gap: 6px;
          padding: 9px 18px; border-radius: var(--r-sm);
          background: var(--accent); color: var(--paper-raised);
          font-weight: 600; font-size: 13px; transition: background .15s;
        }
        .ov-modal-confirm:hover { background: var(--accent-bright); }
      `}</style>
    </div>
  )
}

// ─── Section-coverage modal ─────────────────────────────────────────────────

interface CoverageProps {
  locale: string
  rows: SectionCoverage[]
  onClose: () => void
  onGo: (sectionKey: string) => void
}

function SectionCoverageModal({ locale, rows, onClose, onGo }: CoverageProps) {
  // Focus trap + Escape + focus restore (shared dialog behaviour).
  const dialogRef = useDialog(onClose)
  const name = `${LOCALE_LABELS[locale]?.flag ?? ''} ${LOCALE_LABELS[locale]?.name || locale}`.trim()

  // Three buckets help the consultant scan: completely missing, partial, full.
  // Empty sections are tagged separately so they don't pollute "missing".
  const missing = rows.filter((r) => r.total > 0 && r.populated === 0)
  const partial = rows.filter((r) => r.total > 0 && r.populated > 0 && r.populated < r.total)
  const complete = rows.filter((r) => r.total > 0 && r.populated === r.total)
  const empty = rows.filter((r) => r.total === 0)

  return (
    <div className="ov-cov-backdrop" role="presentation" onClick={onClose}>
      <div className="ov-cov" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="ov-cov-title" onClick={(e) => e.stopPropagation()}>
        <div className="ov-cov-head">
          <div>
            <h3 id="ov-cov-title">Sections missing {name} content</h3>
            <p className="ov-cov-sub">
              Per-section coverage in {name}. Click a row to jump to that section.
            </p>
          </div>
          <button className="ov-cov-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <CoverageBucket
          title="Entirely missing"
          tone="warn"
          rows={missing}
          onGo={onGo}
          emptyMessage={`No section is completely empty in ${name}.`}
        />
        <CoverageBucket
          title="Partial"
          tone="muted"
          rows={partial}
          onGo={onGo}
          emptyMessage="No sections are partially translated."
        />
        <CoverageBucket
          title="Complete"
          tone="ok"
          rows={complete}
          onGo={onGo}
          emptyMessage="No sections are fully covered yet."
        />
        {empty.length > 0 && (
          <CoverageBucket
            title="Sections with no items"
            tone="muted"
            rows={empty}
            onGo={onGo}
            emptyMessage=""
          />
        )}
      </div>
      <style>{`
        .ov-cov-backdrop {
          position: fixed; inset: 0; background: rgba(0,0,0,0.35);
          display: grid; place-items: center; z-index: 100;
          animation: fadeIn .15s ease;
        }
        .ov-cov {
          background: var(--paper); border-radius: var(--r-md);
          padding: 22px 24px; width: min(640px, 92vw);
          max-height: 86vh; overflow-y: auto;
          box-shadow: var(--shadow-lg);
        }
        .ov-cov-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 16px; }
        .ov-cov-head h3 { font-size: 20px; }
        .ov-cov-sub { font-size: 12.5px; color: var(--ink-faint); margin-top: 4px; }
        .ov-cov-close {
          width: 30px; height: 30px; display: grid; place-items: center;
          border-radius: var(--r-sm); color: var(--ink-faint); transition: color .12s, background .12s, border-color .12s, box-shadow .12s;
        }
        .ov-cov-close:hover { background: var(--paper-sunken); color: var(--accent); }
      `}</style>
    </div>
  )
}

interface BucketProps {
  title: string
  tone: 'warn' | 'ok' | 'muted'
  rows: SectionCoverage[]
  onGo: (sectionKey: string) => void
  emptyMessage: string
}

function CoverageBucket({ title, tone, rows, onGo, emptyMessage }: BucketProps) {
  if (rows.length === 0 && !emptyMessage) return null
  return (
    <div className="ov-cov-bucket">
      <div className={`ov-cov-bucket-head ov-cov-tone-${tone}`}>
        <span className="ov-cov-bucket-title">{title}</span>
        <span className="ov-cov-bucket-count">{rows.length}</span>
      </div>
      {rows.length === 0 ? (
        <div className="ov-cov-empty">{emptyMessage}</div>
      ) : (
        <ul className="ov-cov-list">
          {rows.map((r) => {
            const ratio = r.total ? Math.round((r.populated / r.total) * 100) : 0
            return (
              <li key={r.key}>
                <button className="ov-cov-row" onClick={() => onGo(r.key)}>
                  <span className="ov-cov-label">{r.label}</span>
                  <span className="ov-cov-stat">
                    <span className="ov-cov-stat-num">{r.populated}</span>
                    <span className="ov-cov-stat-of"> of </span>
                    <span className="ov-cov-stat-num">{r.total}</span>
                    {r.total > 0 && <span className="ov-cov-stat-pct"> · {ratio}%</span>}
                  </span>
                  <ChevronRight size={14} className="ov-cov-go" />
                </button>
              </li>
            )
          })}
        </ul>
      )}
      <style>{`
        .ov-cov-bucket { margin-bottom: 16px; }
        .ov-cov-bucket-head {
          display: flex; align-items: center; justify-content: space-between;
          padding: 5px 10px; border-radius: var(--r-sm);
          font-size: 11px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase;
          margin-bottom: 4px;
        }
        .ov-cov-tone-warn { color: var(--accent); background: var(--accent-wash); }
        .ov-cov-tone-ok { color: var(--secondary-ink-text); background: var(--secondary-tint); }
        .ov-cov-tone-muted { color: var(--ink-faint); background: var(--paper-sunken); }
        .ov-cov-bucket-count { font-variant-numeric: tabular-nums; opacity: .8; }
        .ov-cov-empty {
          padding: 8px 12px; font-size: 12.5px; color: var(--ink-faint);
        }
        .ov-cov-list { list-style: none; display: flex; flex-direction: column; gap: 1px; }
        .ov-cov-row {
          display: flex; align-items: center; gap: 12px;
          width: 100%; padding: 8px 12px; border-radius: var(--r-sm);
          text-align: left; transition: background .12s; color: var(--ink);
        }
        .ov-cov-row:hover { background: var(--accent-wash); color: var(--accent); }
        .ov-cov-label { flex: 1; font-weight: 500; font-size: 13.5px; }
        .ov-cov-stat { font-size: 12.5px; color: var(--ink-soft); font-variant-numeric: tabular-nums; }
        .ov-cov-row:hover .ov-cov-stat { color: var(--accent); }
        .ov-cov-stat-num { font-weight: 600; color: var(--ink); }
        .ov-cov-row:hover .ov-cov-stat-num { color: var(--accent); }
        .ov-cov-stat-of { opacity: .7; }
        .ov-cov-stat-pct { opacity: .85; }
        .ov-cov-go { color: var(--ink-faint); flex-shrink: 0; }
        .ov-cov-row:hover .ov-cov-go { color: var(--accent); }
      `}</style>
    </div>
  )
}
