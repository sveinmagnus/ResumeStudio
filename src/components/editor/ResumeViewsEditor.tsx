import { useEffect, useState, type MouseEvent } from 'react'
import { useStore, newId } from '../../store/useStore'
import { useShallow } from 'zustand/react/shallow'
import { buildViewSections } from '../../lib/views/viewSectionPlan'
import { DEFAULT_VIEW_STYLE } from '../../lib/views/viewStyle'
import { DEFAULT_VIEW_HEADER, DEFAULT_VIEW_FOOTER, defaultHeaderFields } from '../../lib/views/viewHeader'
import { getDefaultFonts, onDefaultFontsChanged } from '../../lib/core/appPrefs'
import { LOCALE_LABELS } from '../../lib/core/locales'
import { Link, isPlainLeftClick } from '../../lib/core/router'
import type { TailorResult } from '../../lib/ai/viewTailor'
import type { ResumeStore, ResumeView } from '../../../shared/types'
import type { GlobalFonts } from '../../lib/views/fonts'
import { Plus, Pencil, Trash2, LayoutList, Wand2, ChevronUp, ChevronDown } from 'lucide-react'
import { useSortedItems } from '../../store/useSortedItems'
import { useReorderGuard } from '../../store/useReorderGuard'
import { SortBar } from '../ui/SortBar'
import { ViewEditor } from './views/ViewEditor'
import { TailorViewModal } from './views/TailorViewModal'
import { ExportMenu } from './views/ExportMenu'
import { useViewsExport } from './views/useViewExport'
import { Styles } from './views/Styles'

// ─── Main component ───────────────────────────────────────────────────────────

export function ResumeViewsEditor() {
  // activeViewId lives in the store so the sidebar can deep-link a view.
  const { data, addItem, removeItem, updateItem, activeViewId, setActiveView } = useStore(useShallow((s) => ({ data: s.data, addItem: s.addItem, removeItem: s.removeItem, updateItem: s.updateItem, activeViewId: s.activeViewId, setActiveView: s.setActiveView })))

  const views = data.views
  // The list in the order the person chose (sort bar on this page); the sidebar
  // reads the same hook, so both always agree.
  const sortedViews = useSortedItems('views')

  const createView = () => {
    const now = new Date().toISOString()
    const view: ResumeView = {
      id: newId(),
      name: 'New View',
      sections: buildViewSections(),
      excluded_item_ids: [],
      include_photo: false,
      starred_only: false,
      page_limit: null,
      template_id: null,
      export_locale: null,
      style: { ...DEFAULT_VIEW_STYLE },
      header: { ...DEFAULT_VIEW_HEADER, fields: defaultHeaderFields() },
      footer: { ...DEFAULT_VIEW_FOOTER, copyright_custom: {}, note: {} },
      last_exported_at: null,
      sort_order: 0,
      created_at: now,
      updated_at: now,
    }
    addItem('views', view)
    setActiveView(view.id)
  }

  const deleteView = (id: string) => {
    if (activeViewId === id) setActiveView(null)
    removeItem('views', id)
  }

  const [showTailor, setShowTailor] = useState(false)
  const applyTailored = (result: TailorResult) => {
    addItem('views', result.view)
    setShowTailor(false)
    setActiveView(result.view.id)
  }

  if (activeViewId !== null) {
    const view = views.find((v) => v.id === activeViewId)
    if (!view) { setActiveView(null); return null }
    return (
      <ViewEditor
        view={view}
        onBack={() => setActiveView(null)}
        onDelete={() => deleteView(view.id)}
        onUpdate={(patch) => updateItem('views', view.id, patch)}
      />
    )
  }

  return (
    <>
      <ViewList
        views={sortedViews}
        onCreate={createView}
        onTailor={() => setShowTailor(true)}
        onEdit={setActiveView}
        onDelete={deleteView}
      />
      {showTailor && <TailorViewModal onApply={applyTailored} onClose={() => setShowTailor(false)} />}
    </>
  )
}

// ─── View list ────────────────────────────────────────────────────────────────

/**
 * One view's export dropdown on the list, so a routine re-export (same view,
 * same format, newer content) never requires opening the editor. A batch of
 * one through the same engine as "Export all", so the toolbar's language
 * selector (primary/secondary/both) governs a row identically — "both" from a
 * row is two locale-named files of that one view.
 */
function RowExport({ data, view, locales, globalFonts, onExported }: {
  data: ResumeStore
  view: ResumeView
  locales: string[]
  globalFonts: GlobalFonts
  onExported: (viewId: string) => void
}) {
  const one = useViewsExport(data, [view], locales, globalFonts, onExported)

  return (
    <>
      <ExportMenu
        label={one.progress ?? 'Export'}
        onPdf={() => one.run('pdf')}
        onDocx={() => one.run('docx')}
        onHtml={() => one.run('html')}
        onText={() => one.run('txt')}
        onMarkdown={() => one.run('md')}
        onEuropass={() => one.run('xml')}
        onJsonResume={() => one.run('jsonresume')}
        pdfBusy={one.busy}
        docxBusy={one.busy}
        htmlBusy={one.busy}
        lastExportedAt={view.last_exported_at}
      />
      {one.error && (
        <div className="rv-export-err" role="alert">
          {one.error}
          <button type="button" className="rv-export-err-x" onClick={one.clearError} aria-label="Dismiss">✕</button>
        </div>
      )}
    </>
  )
}

function ViewList({ views, onCreate, onTailor, onEdit, onDelete }: {
  views: ResumeView[]
  onCreate: () => void
  onTailor: () => void
  onEdit: (id: string) => void
  onDelete: (id: string) => void
}) {
  const data = useStore((s) => s.data)
  const currentResumeId = useStore((s) => s.currentResumeId)
  const updateItem = useStore((s) => s.updateItem)
  const reorderItem = useStore((s) => s.reorderItem)
  const guard = useReorderGuard('views')
  const ids = views.map((v) => v.id)
  const primaryLocale = useStore((s) => s.primaryLocale)
  const secondaryLocale = useStore((s) => s.secondaryLocale)

  // App-wide default fonts an 'inherit' view exports with; track live so a
  // Settings change mid-session reaches an export clicked from this page.
  const [globalFonts, setGlobalFonts] = useState(getDefaultFonts)
  useEffect(() => onDefaultFontsChanged(() => setGlobalFonts(getDefaultFonts())), [])

  const stampExported = (viewId: string) =>
    updateItem('views', viewId, { last_exported_at: new Date().toISOString() })

  // Which language(s) exports from THIS PAGE run in — the toolbar's Export all
  // and every row's Export alike, so one visible choice explains every file
  // the page produces. Guarded against the secondary being turned off after
  // 'secondary'/'both' was picked.
  const [exportLangs, setExportLangs] = useState<'primary' | 'secondary' | 'both'>('primary')
  const exportLocales =
    exportLangs === 'secondary' && secondaryLocale ? [secondaryLocale]
    : exportLangs === 'both' && secondaryLocale ? [primaryLocale, secondaryLocale]
    : [primaryLocale]

  const exportAll = useViewsExport(data, views, exportLocales, globalFonts, stampExported)

  /**
   * The card body is a real link (Ctrl/middle-click opens the view in its own
   * tab — comparing two views side by side is a genuine need), but a PLAIN
   * click routes through onEdit instead: setActiveView writes the URL with the
   * resume's readable address in one step, where following the href would push
   * the id spelling first and rewrite after.
   */
  const openOnPlainClick = (e: MouseEvent<HTMLAnchorElement>, id: string) => {
    if (!isPlainLeftClick(e)) return
    e.preventDefault()
    onEdit(id)
  }

  return (
    <div className="rv-pane">
      <div className="rv-list-intro">
        <p>
          A Resume View is a curated subset of your master CV — choose which sections
          and items appear, write a custom introduction, then export as a targeted document.
          Use views to produce a Board CV, a Consultant project CV, an Employment history,
          or any other variant from the same data.
        </p>
        <div className="rv-create-row">
          <button className="rv-create-btn" onClick={onCreate}>
            <Plus size={15} /> New View
          </button>
          <button className="rv-create-btn rv-tailor-btn" onClick={onTailor} title="Paste a job posting, run a prompt in your own LLM, get a tailored view proposal">
            <Wand2 size={15} /> Tailor from job posting
          </button>
        </div>
      </div>

      {views.length === 0 ? (
        <div className="rv-empty">
          <LayoutList size={36} />
          <p>No views yet.</p>
          <p className="rv-empty-sub">Create your first view to extract a targeted resume.</p>
        </div>
      ) : (
        <>
          <div className="rv-list-toolbar">
            {/* Only offered while a language PAIR is being edited — with one
                language there is nothing to choose. */}
            {secondaryLocale && (
              <select
                className="rv-locale-select"
                aria-label="Export language"
                value={exportLangs}
                onChange={(e) => setExportLangs(e.target.value as 'primary' | 'secondary' | 'both')}
                title="Which language every export from this page produces — each row's Export and Export all alike"
              >
                <option value="primary">
                  {LOCALE_LABELS[primaryLocale]?.flag} {LOCALE_LABELS[primaryLocale]?.name ?? primaryLocale} (primary)
                </option>
                <option value="secondary">
                  {LOCALE_LABELS[secondaryLocale]?.flag} {LOCALE_LABELS[secondaryLocale]?.name ?? secondaryLocale} (secondary)
                </option>
                <option value="both">Both languages</option>
              </select>
            )}
            <ExportMenu
              label={exportAll.progress ?? 'Export all'}
              onPdf={() => exportAll.run('pdf')}
              onDocx={() => exportAll.run('docx')}
              onHtml={() => exportAll.run('html')}
              onText={() => exportAll.run('txt')}
              onMarkdown={() => exportAll.run('md')}
              onEuropass={() => exportAll.run('xml')}
              onJsonResume={() => exportAll.run('jsonresume')}
              pdfBusy={exportAll.busy}
              docxBusy={exportAll.busy}
              htmlBusy={exportAll.busy}
              lastExportedAt={null}
            />
            {exportAll.error && (
              <div className="rv-export-err" role="alert">
                {exportAll.error}
                <button type="button" className="rv-export-err-x" onClick={exportAll.clearError} aria-label="Dismiss">✕</button>
              </div>
            )}
          </div>
          <SortBar section="views" />
          <div className="rv-cards">
            {views.map((v, i) => {
              const full = v.sections.filter((s) => s.detail === 'full').length
              const summary = v.sections.filter((s) => s.detail === 'summary').length
              const hidden = v.excluded_item_ids.length
              return (
                <div key={v.id} className="rv-card">
                  <Link
                    className="rv-card-main"
                    to={{ name: 'editor', id: currentResumeId ?? '', section: 'views', viewId: v.id }}
                    onClick={(e) => openOnPlainClick(e, v.id)}
                  >
                    <div className="rv-card-icon"><LayoutList size={20} /></div>
                    <div className="rv-card-body">
                      <div className="rv-card-name">{v.name}</div>
                      {/* The purpose note earns its keep HERE — this is where you
                          ask "which of these do I reuse?". Only rendered when set. */}
                      {v.purpose?.trim() && <div className="rv-card-purpose">{v.purpose}</div>}
                      <div className="rv-card-meta">
                        {full} full
                        {summary > 0 ? ` · ${summary} summary` : ''}
                        {hidden > 0 ? ` · ${hidden} item${hidden !== 1 ? 's' : ''} hidden` : ''}
                        {v.starred_only ? ' · starred only' : ''}
                      </div>
                    </div>
                  </Link>
                  <div className="rv-card-actions">
                    <div className="rv-card-move">
                      <button type="button" className="rv-btn-move" disabled={i === 0}
                        onClick={() => guard(() => reorderItem('views', v.id, 'up', ids))} aria-label={`Move ${v.name} up`} title="Move up">
                        <ChevronUp size={14} />
                      </button>
                      <button type="button" className="rv-btn-move" disabled={i === views.length - 1}
                        onClick={() => guard(() => reorderItem('views', v.id, 'down', ids))} aria-label={`Move ${v.name} down`} title="Move down">
                        <ChevronDown size={14} />
                      </button>
                    </div>
                    <RowExport data={data} view={v} locales={exportLocales} globalFonts={globalFonts} onExported={stampExported} />
                    <button className="rv-btn-edit" onClick={() => onEdit(v.id)}>
                      <Pencil size={13} /> Edit
                    </button>
                    <button className="rv-btn-del" onClick={() => onDelete(v.id)} title="Delete view">
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}

      <Styles />
    </div>
  )
}
