import { Fragment, useMemo, useState, type ReactNode } from 'react'
import { X, Flag, ArrowRight, Trash2, BookOpen } from 'lucide-react'
import { useStore } from '../../../store/useStore'
import { useShallow } from 'zustand/react/shallow'
import { useDialog } from '../../ui/useDialog'
import { applyView, viewIntroParagraphs, viewTitle } from '../../../lib/views/viewFilter'
import { quoteRich } from '../../../lib/views/itemParts'
import { planViewSections, sectionItems, renderKeyFor } from '../../../lib/views/viewSectionPlan'
import { SECTION_CATALOG, catalogCtx, isEmptyItemView, type AnyItem, type ItemView, type TextRun } from '../../../lib/views/sectionCatalog'
import { headingSep, orderedSegments, fullItemLayout, blockOrderOf, attributionRuns, summaryRows, lineView, joinedRuns, type DrawBlock } from '../../../lib/views/itemLayout'
import { skillMatrixRows, fmtProficiency } from '../../../lib/views/skillMatrix'
import { localizedSectionHeading } from '../../../lib/core/sections'
import { withDefaults, resolveSectionStyle, sectionHeadingText } from '../../../lib/views/viewStyle'
import { parseRichBlocks, type RichBlock, type RichRun } from '../../../lib/core/richText'
import {
  loadFlags, saveFlags, addFlag, removeFlag, updateFlagNote, findFlag, type ReadFlag,
} from '../../../lib/views/readThrough'
import type { ResumeView } from '../../../../shared/types'

/**
 * Read-through mode: the view's content as ONE flowing document — what the PDF
 * says, minus the layout chrome — so the consultant can read their CV the way a
 * recruiter will, and capture reactions without switching into editing.
 *
 * A reaction is a FLAG on an item ("stale", "undersells it"), kept in
 * localStorage per view (lib/views/readThrough.ts) so leaving to fix the first one
 * doesn't lose the rest. This is editor chrome, not a fifth export target — the
 * render parity rules govern exports; this reuses the same catalog data views
 * so what it shows can't drift from what ships.
 */
export function ReadThroughMode({ view, locale, onClose }: {
  view: ResumeView
  locale: string
  onClose: () => void
}) {
  const { data, setActiveSection, setExpandedItem } = useStore(useShallow((s) => ({ data: s.data, setActiveSection: s.setActiveSection, setExpandedItem: s.setExpandedItem })))
  const dialogRef = useDialog(onClose)
  const resumeId = data.resume?.id ?? ''

  const [flags, setFlags] = useState<ReadFlag[]>(() => loadFlags(resumeId, view.id))
  const persist = (next: ReadFlag[]) => {
    setFlags(next)
    saveFlags(resumeId, view.id, next)
  }

  const toggleFlag = (section: string, itemId: string | null, label: string) => {
    const existing = findFlag(flags, section, itemId)
    persist(existing ? removeFlag(flags, existing.id) : addFlag(flags, { section, itemId, label }))
  }

  const openInEditor = (f: ReadFlag) => {
    if (f.itemId) {
      setActiveSection(f.section)
      setExpandedItem(f.itemId)
    }
    onClose()
  }

  const filtered = useMemo(() => applyView(data, view), [data, view])
  const viewStyle = withDefaults(view.style)
  const plan = planViewSections(view)

  const titleLine = viewTitle(data, view, locale)
  const introParas = viewIntroParagraphs(data, view, locale)

  return (
    <div className="rt-backdrop" role="presentation">
      <div
        className="rt-shell" ref={dialogRef} role="dialog" aria-modal="true"
        aria-label={`Read through ${view.name}`}
      >
        <div className="rt-bar">
          <span className="rt-bar-title"><BookOpen size={15} /> Reading: {view.name}</span>
          <span className="rt-bar-hint">Flag anything that reads wrong — fix it afterwards.</span>
          <button className="rt-close" onClick={onClose} aria-label="Close reading mode">
            <X size={16} /> Done
          </button>
        </div>

        <div className="rt-columns">
          <div className="rt-doc" lang={locale}>
            <h1 className="rt-name">{data.resume?.full_name}</h1>
            {titleLine && <p className="rt-title">{titleLine}</p>}

            {introParas.length > 0 && (
              <FlagTarget
                flagged={!!findFlag(flags, 'views', view.id)}
                onFlag={() => toggleFlag('views', view.id, 'View introduction')}
                label="View introduction"
              >
                {introParas.map((p, i) => <p key={i} className="rt-para">{p}</p>)}
              </FlagTarget>
            )}

            {plan.map((s) => {
              if (!s.storeKey) return null
              const renderKey = renderKeyFor(s.key)
              const resolved = resolveSectionStyle(viewStyle, s.sectionStyle, renderKey)
              const heading = resolved.hide_heading
                ? ''
                : sectionHeadingText(resolved, localizedSectionHeading(s.key, locale), locale)

              if (s.key === 'skill_matrix') {
                const rows = skillMatrixRows(data, view, locale, { highlightedOnly: s.detail === 'summary' })
                if (!rows.length) return null
                return (
                  <section key={s.key} className="rt-section">
                    {heading && <h2 className="rt-heading">{heading}</h2>}
                    {rows.map((row) => (
                      <p key={row.name} className="rt-line">
                        <strong>{row.name}</strong>
                        {/* Editor chrome, so English units — the localized form
                            is the exports' job (lib/export/exportStrings stays theirs). */}
                        <span className="rt-meta-inline"> — {row.years ? `${row.years} yr${row.years === 1 ? '' : 's'}` : '—'} · {fmtProficiency(row.proficiency)}</span>
                      </p>
                    ))}
                  </section>
                )
              }

              const items = sectionItems(data, view, filtered, s, locale)
              if (!items.length) return null
              const desc = SECTION_CATALOG[renderKey]
              if (!desc) return null
              const cctx = catalogCtx(resolved, locale, s.detail)

              const blocks = items.map((item, i) => {
                const flagSection = s.virtual ? (s.storeKey as string) : s.key
                const id = String((item as AnyItem).id ?? i)
                const label = desc.title(item as AnyItem, locale) || heading || s.key
                const flagged = !!findFlag(flags, flagSection, id)
                const flag = () => toggleFlag(flagSection, id, label)

                if (s.detail === 'summary' && !desc.alwaysFull) {
                  const sum = desc.summary?.(item as AnyItem, cctx)
                  if (!sum) return null
                  return (
                    <FlagTarget key={id} flagged={flagged} onFlag={flag} label={label}>
                      <p className="rt-line">
                        {summaryRows(sum).map((r, ri, all) => r.kind === 'text'
                          ? <span key={ri} className="rt-meta-inline rt-below"><Runs runs={joinedRuns(r.segs, r.sep)} /></span>
                          : (
                            <Fragment key={ri}>
                              {ri > 0 && all[ri - 1].kind === 'line' && <br />}
                              {orderedSegments(lineView(sum, r)).map((g, gi) => (
                                <span key={gi}>
                                  {g.joiner}
                                  <span className={g.anchor ? undefined : 'rt-meta-inline'}><Runs runs={[{ text: g.text, bold: !!g.bold, italic: g.italic }]} /></span>
                                </span>
                              ))}
                            </Fragment>
                          ))}
                      </p>
                    </FlagTarget>
                  )
                }

                const v = desc.full?.(item as AnyItem, cctx)
                if (!v || isEmptyItemView(v)) return null
                return (
                  <FlagTarget key={id} flagged={flagged} onFlag={flag} label={label}>
                    <FullItem v={v} />
                  </FlagTarget>
                )
              }).filter(Boolean)

              if (!blocks.length) return null
              return (
                <section key={s.key} className="rt-section">
                  {heading && <h2 className="rt-heading">{heading}</h2>}
                  {blocks}
                </section>
              )
            })}
          </div>

          <aside className="rt-rail" aria-label="Flagged while reading">
            <div className="rt-rail-head">
              <Flag size={14} /> Flags <span className="rt-rail-count">{flags.length}</span>
            </div>
            {flags.length === 0 ? (
              <p className="rt-rail-empty">
                Nothing flagged yet. Click the flag beside anything that reads
                wrong — stale, underselling, repetitive — and deal with it after
                the read.
              </p>
            ) : (
              <ul className="rt-rail-list">
                {flags.map((f) => (
                  <li key={f.id} className="rt-rail-item">
                    <div className="rt-rail-item-head">
                      <span className="rt-rail-label">{f.label}</span>
                      <button
                        className="rt-rail-btn" onClick={() => persist(removeFlag(flags, f.id))}
                        title="Remove this flag" aria-label={`Remove the flag on ${f.label}`}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                    <input
                      className="rt-rail-note"
                      value={f.note}
                      placeholder="Why it reads wrong…"
                      onChange={(e) => persist(updateFlagNote(flags, f.id, e.target.value))}
                      aria-label={`Note for the flag on ${f.label}`}
                    />
                    {f.itemId && (
                      <button className="rt-rail-open" onClick={() => openInEditor(f)}>
                        Open in editor <ArrowRight size={12} />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </aside>
        </div>
      </div>
      <style>{`
        .rt-backdrop { position: fixed; inset: 0; background: var(--paper); z-index: 100; }
        .rt-shell { height: 100%; display: flex; flex-direction: column; }
        .rt-bar {
          display: flex; align-items: center; gap: 14px;
          padding: 10px 20px; border-bottom: 1px solid var(--line);
          background: var(--paper-raised); flex-shrink: 0;
        }
        .rt-bar-title { display: inline-flex; align-items: center; gap: 7px; font-weight: 700; font-size: 13.5px; color: var(--accent); }
        .rt-bar-hint { font-size: 12.5px; color: var(--ink-faint); }
        .rt-close {
          margin-left: auto; display: inline-flex; align-items: center; gap: 6px;
          padding: 7px 14px; font-size: 13px; font-weight: 600;
          border: 1px solid var(--line-strong); border-radius: var(--r-sm);
          color: var(--ink-soft); transition: color .12s, border-color .12s;
        }
        .rt-close:hover { color: var(--accent); border-color: var(--accent); }
        .rt-columns { flex: 1; display: flex; min-height: 0; }
        .rt-doc {
          flex: 1; overflow-y: auto; overscroll-behavior: contain;
          padding: 44px clamp(24px, 8vw, 96px) 80px;
          font-size: 15.5px; line-height: 1.7; color: var(--ink);
          max-width: 860px; margin: 0 auto;
        }
        .rt-name { font-size: 34px; margin-bottom: 2px; }
        .rt-title { color: var(--ink-soft); font-size: 16px; margin-bottom: 26px; }
        .rt-heading {
          font-size: 22px; color: var(--accent); margin: 34px 0 12px;
          border-bottom: 1.5px solid var(--secondary-line); padding-bottom: 5px;
        }
        .rt-section { margin-bottom: 8px; }
        .rt-para { margin-bottom: 0.6em; }
        .rt-line { margin-bottom: 4px; }
        .rt-item-title { font-size: 16.5px; font-weight: 600; margin-bottom: 1px; }
        .rt-meta { font-size: 13px; color: var(--ink-faint); margin-bottom: 6px; }
        .rt-meta-inline { color: var(--ink-soft); }
        .rt-below { display: block; }
        .rt-points { margin: 6px 0 6px 22px; }
        .rt-points li { margin-bottom: 3px; }
        .rt-tags { font-size: 13px; color: var(--ink-faint); font-style: italic; margin-top: 4px; }
        .rt-extra { font-size: 13px; color: var(--ink-faint); margin-top: 2px; }
        .rt-quote { border-left: 3px solid var(--secondary-line); padding-left: 14px; font-style: italic; color: var(--ink-soft); }
        .rt-attrib { font-size: 13px; color: var(--ink-faint); margin-top: 4px; }

        /* Flag affordance: quiet gutter button that shows on hover/focus,
           stays visible once flagged. */
        .rt-flagwrap { position: relative; padding: 6px 0 10px; border-radius: var(--r-sm); }
        .rt-flagwrap:hover { background: var(--paper-raised); }
        .rt-flagbtn {
          position: absolute; top: 6px; right: 4px;
          width: 30px; height: 30px; display: grid; place-items: center;
          border-radius: var(--r-sm); color: var(--ink-faint);
          opacity: 0; transition: opacity .12s, color .12s, background .12s;
        }
        .rt-flagwrap:hover .rt-flagbtn, .rt-flagbtn:focus-visible { opacity: 1; }
        .rt-flagbtn:hover { background: var(--accent-wash); color: var(--accent); }
        .rt-flagbtn.rt-flagged { opacity: 1; color: var(--accent); }
        .rt-flagwrap.rt-has-flag { background: var(--accent-wash); }

        /* Flag rail */
        .rt-rail {
          width: 290px; flex-shrink: 0; border-left: 1px solid var(--line);
          background: var(--paper-raised); overflow-y: auto; overscroll-behavior: contain;
          padding: 18px 16px;
        }
        .rt-rail-head {
          display: flex; align-items: center; gap: 7px;
          font-size: 12px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase;
          color: var(--ink-soft); margin-bottom: 12px;
        }
        .rt-rail-count {
          font-size: 11px; background: var(--accent); color: #fff;
          border-radius: 9px; padding: 1px 7px; font-variant-numeric: tabular-nums;
        }
        .rt-rail-empty { font-size: 12.5px; color: var(--ink-faint); line-height: 1.55; }
        .rt-rail-list { list-style: none; display: flex; flex-direction: column; gap: 12px; }
        .rt-rail-item {
          padding: 9px 10px; background: var(--paper); border: 1px solid var(--line);
          border-radius: var(--r-sm);
        }
        .rt-rail-item-head { display: flex; align-items: center; gap: 6px; margin-bottom: 5px; }
        .rt-rail-label { flex: 1; font-size: 13px; font-weight: 600; color: var(--ink); min-width: 0;
          white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .rt-rail-btn {
          width: 26px; height: 26px; display: grid; place-items: center; flex-shrink: 0;
          border-radius: var(--r-sm); color: var(--ink-faint); transition: color .12s, background .12s;
        }
        .rt-rail-btn:hover { background: var(--paper-sunken); color: var(--err-ink); }
        .rt-rail-note {
          width: 100%; padding: 5px 8px; font-size: 12.5px;
          border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--paper-sunken);
        }
        .rt-rail-note:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-wash); }
        .rt-rail-open {
          display: inline-flex; align-items: center; gap: 4px; margin-top: 6px;
          font-size: 12px; font-weight: 600; color: var(--accent);
          padding: 2px 6px; border-radius: var(--r-sm); transition: background .12s;
        }
        .rt-rail-open:hover { background: var(--accent-wash); }

        @media (max-width: 760px) {
          .rt-columns { flex-direction: column; }
          .rt-rail { width: auto; border-left: none; border-top: 1px solid var(--line); max-height: 40vh; }
        }
      `}</style>
    </div>
  )
}

/** One flaggable block: content + the gutter flag toggle. */
function FlagTarget({ flagged, onFlag, label, children }: {
  flagged: boolean
  onFlag: () => void
  label: string
  children: ReactNode
}) {
  return (
    <div className={`rt-flagwrap${flagged ? ' rt-has-flag' : ''}`}>
      {children}
      <button
        className={`rt-flagbtn${flagged ? ' rt-flagged' : ''}`}
        onClick={onFlag}
        title={flagged ? `Unflag ${label}` : `Flag ${label}`}
        aria-label={flagged ? `Unflag ${label}` : `Flag ${label} as reading wrong`}
        aria-pressed={flagged}
      >
        <Flag size={14} fill={flagged ? 'currentColor' : 'none'} />
      </button>
    </div>
  )
}

/** A full-detail item, rendered from the catalog's data view (no markup in descriptors). */
function FullItem({ v }: { v: ItemView }) {
  if (v.layout === 'inline') {
    const metaTxt = v.meta.filter(Boolean).join(' · ')
    return (
      <>
        <p className="rt-line">
          <strong>{v.title}</strong>
          {metaTxt && <span className="rt-meta-inline"> — {metaTxt}</span>}
        </p>
        {v.extraLines.filter(Boolean).map((l, i) => <p key={i} className="rt-extra">{l}</p>)}
      </>
    )
  }
  if (v.layout === 'quote') {
    const quoted = quoteRich(v)
    const quote = quoted && <div className="rt-quote"><RichBody html={quoted} /></div>
    const who = attributionRuns(v).map((r, i) => (r.bold ? <strong key={i}>{r.text}</strong> : <span key={i}>{r.text}</span>))
    return v.quoteFirst
      ? <>{quote}<p className="rt-attrib">— {who}</p></>
      : <><p className="rt-attrib">{who}</p>{quote}</>
  }
  const { metaSegs, metaFirst } = fullItemLayout(v)
  const meta = metaSegs.length > 0 && (
    <p className="rt-meta">
      {metaSegs.map((m, i) => (
        <span key={i}>{i > 0 && ' · '}{m.bold ? <strong>{m.text}</strong> : m.text}</span>
      ))}
    </p>
  )
  let factIdx = 0
  const factLine = (): ReactNode => {
    const segs = v.factLines?.[factIdx++] ?? []
    return segs.length > 0 && (
      <p className="rt-meta">
        {segs.map((m, i) => <span key={i}>{i > 0 && ' · '}{m.bold ? <strong>{m.text}</strong> : m.text}</span>)}
      </p>
    )
  }
  const detailLines = (from: number, to: number): ReactNode =>
    v.extraLines.slice(from, to).filter(Boolean).map((l, i) => <p key={i} className="rt-extra">{l}</p>)
  const blocks: Record<Exclude<DrawBlock, 'facts'>, ReactNode> = {
    lead: v.plainBody && <p className="rt-para">{v.plainBody}</p>,
    body: v.body && <RichBody html={v.body} />,
    points: v.points.length > 0 && (<>
      {v.pointsLead && <p className="rt-para"><Runs runs={[v.pointsLead]} /></p>}
      <ul className="rt-points">
        {v.points.map((p, i) => (
          <li key={i}>{p.label && <strong>{p.label}: </strong>}<RichInline html={p.body} /></li>
        ))}
      </ul>
    </>),
    tags: v.tags.length > 0 && <p className="rt-tags">{v.tagsLabel}{v.tags.join(', ')}</p>,
    lines: detailLines(0, v.extraLines.length),
    // Plain text here: the read-through is for reading, and a click on a link
    // would leave the page you are annotating.
    links: v.links.map((l, i) => <p key={i} className="rt-extra">{l.text}</p>),
  }
  // A grouped item reads in the order its rows print.
  if (v.rows) {
    const line = (segs: readonly TextRun[], sep: string) => segs.map((t, i) => <Fragment key={i}>{i > 0 && sep}<Runs runs={[t]} /></Fragment>)
    const lines = (ls: ReadonlyArray<readonly TextRun[]>, sep: string) => ls.map((l, i) => <Fragment key={i}>{i > 0 && <br />}{line(l, sep)}</Fragment>)
    return (
      <>
        {v.rows.map((r, i) => {
          switch (r.kind) {
            case 'heading': return (
              <h3 key={i} className="rt-item-title">
                {r.lines.map((l, li) => (
                  <Fragment key={li}>
                    {li > 0 && <br />}
                    {l.map((t, ti) => <span key={ti}>{ti > 0 && r.sep}<span style={{ fontWeight: t.bold ? undefined : 400 }}>{t.text}</span></span>)}
                  </Fragment>
                ))}
              </h3>
            )
            case 'details': return <p key={i} className="rt-meta">{lines(r.lines, r.sep)}</p>
            case 'facts': return <p key={i} className="rt-meta">{line(r.segs, r.sep)}</p>
            case 'block': return <Fragment key={i}>{r.lines ? detailLines(...r.lines) : blocks[r.block]}</Fragment>
          }
        })}
      </>
    )
  }
  return (
    <>
      {metaFirst && meta}
      {v.title && (
        <h3 className="rt-item-title">
          {v.titleSegs
            ? v.titleSegs.map((t, i) => (
              <span key={i}>{i > 0 && headingSep(v)}<span style={{ fontWeight: t.bold ? undefined : 400 }}>{t.text}</span></span>
            ))
            : v.title}
        </h3>
      )}
      {!metaFirst && meta}
      {blockOrderOf(v).map((b, i) => <Fragment key={`${b}-${i}`}>{b === 'facts' ? factLine() : blocks[b]}</Fragment>)}
    </>
  )
}

function Runs({ runs }: { runs: RichRun[] }) {
  return (
    <>
      {runs.map((r, i) => {
        let node: ReactNode = r.text
        if (r.bold) node = <strong>{node}</strong>
        if (r.italic) node = <em>{node}</em>
        if (r.underline) node = <u>{node}</u>
        return <span key={i}>{node}</span>
      })}
    </>
  )
}

/**
 * Rich text as React nodes — parseRichBlocks means no markup string ever
 * reaches the DOM raw (the house rule: no dangerouslySetInnerHTML).
 */
function RichBody({ html }: { html: string }) {
  const blocks = parseRichBlocks(html)
  const out: ReactNode[] = []
  let list: RichBlock[] = []
  const flushList = (key: string) => {
    if (!list.length) return
    const ordered = list[0].kind === 'list-item' && list[0].ordered
    const items = list.map((b, i) => <li key={i}><Runs runs={b.runs} /></li>)
    out.push(ordered ? <ol key={key} className="rt-points">{items}</ol> : <ul key={key} className="rt-points">{items}</ul>)
    list = []
  }
  blocks.forEach((b, i) => {
    if (b.kind === 'list-item') { list.push(b); return }
    flushList(`l${i}`)
    out.push(<p key={i} className="rt-para"><Runs runs={b.runs} /></p>)
  })
  flushList('tail')
  return <>{out}</>
}

/** A point's body inline (a highlight is one line; its breaks read as spaces). */
function RichInline({ html }: { html: string }) {
  const runs = parseRichBlocks(html).flatMap((b) => b.runs)
  return <Runs runs={runs} />
}
