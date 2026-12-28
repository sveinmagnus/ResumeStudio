import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { HEADER_TOOLBAR_SLOT_ID, SIDE_DOCK_SLOT_ID } from '../../layout/headerSlot'
import { SidePane } from '../../layout/SideDock'
import { ResizeHandle } from '../../ui/ResizeHandle'
import { useSidePane } from '../../../store/useSidePane'
import { PREVIEW_MIN, previewSplit } from '../../../lib/editor/paneLayout'
import { useStore } from '../../../store/useStore'
import { useShallow } from 'zustand/react/shallow'
import { DndContext, PointerSensor, KeyboardSensor, useSensor, useSensors, closestCenter, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { LOCALE_LABELS } from '../../../lib/core/locales'
import { selectedMasterProfile, viewIntroduction } from '../../../lib/views/viewFilter'
import { activeVariant, overrideField } from '../../../lib/views/viewProfile'
import { normalizeViewSections, sectionPlacement } from '../../../lib/views/viewSectionPlan'
import { withDefaults } from '../../../lib/views/viewStyle'
import { getDefaultFonts, onDefaultFontsChanged, getPaneWidth, setPaneWidth } from '../../../lib/core/appPrefs'
import { withHeaderDefaults, withFooterDefaults } from '../../../lib/views/viewHeader'
import { AnonCheckPanel } from './AnonCheckPanel'
import { hidesNames } from '../../../lib/views/anonCheck'
import { PageFitPanel } from './PageFitPanel'
import { VIEW_TEMPLATES, getTemplate, applyTemplate } from '../../../lib/views/viewTemplates'
import { useViewPreview } from './useViewPreview'
import { ViewSectionRow } from './ViewSectionRow'
import { countPrintedItems, withSectionMoved } from '../../../lib/views/viewEdits'
import { useViewExport, viewExportLocale } from './useViewExport'
import { ExportMenu } from './ExportMenu'
import type { ResumeView, ViewStyle, ViewHeaderConfig, ViewFooterConfig } from '../../../../shared/types'
import {
  Trash2, Pencil, ArrowLeft, PanelRight, PanelRightClose, PanelRightOpen, ExternalLink, BookOpen, ScanSearch,
} from 'lucide-react'
import { ReadThroughMode } from './ReadThroughMode'
import { ViewAssistButtons, ViewAssistPanes } from './ViewAssistPanes'
import { PreSendButton, PreSendPane } from './PreSendPane'
import { countFlags } from '../../../lib/views/readThrough'
import { Select } from './Select'
import { ViewStyleControls } from './ViewStyleControls'
import { ViewHeaderPersonal, ViewHeaderLayout } from './ViewHeaderControls'
import { CollapsibleSection } from '../../ui/CollapsibleSection'
import { ViewFooterControls } from './ViewFooterControls'
import { Styles } from './Styles'
import { IntroDraftPanel } from '../../ui/IntroDraftPanel'
import { useAgentInbox } from '../../../store/useAgentInbox'
import { unreviewedInView } from '../../../lib/agents/agentInbox'

// Loaded with the first open view rather than with the app shell.
const ViewProfilePicker = lazy(() => import('./ViewProfilePanel').then((m) => ({ default: m.ViewProfilePicker })))
// Its term extraction carries word lists for eight languages, which nobody
// needs until they check a posting.
const AtsAuditPanel = lazy(() => import('../../ui/AtsAuditPanel').then((m) => ({ default: m.AtsAuditPanel })))
const ViewPackageField = lazy(() => import('./ViewProfilePanel').then((m) => ({ default: m.ViewPackageField })))
const ViewPackageDraft = lazy(() => import('./ViewProfilePanel').then((m) => ({ default: m.ViewPackageDraft })))


// The tag line is a profile's identity and doubles as the resume title, so it
// is HIDDEN in the profile body by default. This single per-view toggle lets a
// view show it alongside the description (e.g. when the resume title is
// overridden). Short-vs-long is the section MODE, not a toggle.

/**
 * Where a profile part edited up here actually prints: its section can be
 * moved anywhere in the list below, or switched off.
 */
function PlacementNote({ view, sectionKey }: { view: ResumeView; sectionKey: string }) {
  const at = sectionPlacement(view, sectionKey)
  return (
    <p className="rv-block-desc" role="note">
      {at.off
        ? 'Off in this view — kept, but not printed. Turn it on under Sections above.'
        : `Printed as section ${at.position} of ${at.of} — move it under Sections above.`}
    </p>
  )
}

// ─── View editor ──────────────────────────────────────────────────────────────

export function ViewEditor({ view, onBack, onDelete, onUpdate }: {
  view: ResumeView
  onBack: () => void
  onDelete: () => void
  onUpdate: (patch: Partial<ResumeView>) => void
}) {
  const { data, primaryLocale } = useStore(useShallow((s) => ({ data: s.data, primaryLocale: s.primaryLocale })))
  const sectionSort = useStore((s) => s.sectionSort)
  // Items an AI agent added that no person has looked at yet, which this view
  // would export. Said before an export, never discovered in one.
  const agentUnreviewed = useAgentInbox((s) => s.unreviewed)
  const unreviewedHere = useMemo(() => unreviewedInView(data, view, agentUnreviewed), [data, view, agentUnreviewed])
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  // Seed from the view's persisted export locale when it's still a
  // supported locale; else the resume's first locale. Lazy init = once on mount.
  const [exportLocale, setExportLocale] = useState(() => viewExportLocale(data, view, primaryLocale))
  // Persist the choice on the view so a Board CV always exports in its language.
  const changeExportLocale = (lc: string) => {
    setExportLocale(lc)
    onUpdate({ export_locale: lc })
  }

  // App-wide default fonts a view inherits (edited in Settings); refresh the
  // preview when they change so an "inherit" view follows the new default.
  const [globalFonts, setGlobalFonts] = useState(getDefaultFonts)
  useEffect(() => onDefaultFontsChanged(() => setGlobalFonts(getDefaultFonts())), [])

  // ── Preview width ────────────────────────────────────────────────────────
  // The grid's own width, not the window's: an open side pane narrows it too,
  // and the preview gives way (hides) before the form gets unusably narrow.
  const [gridEl, setGridEl] = useState<HTMLDivElement | null>(null)
  const [gridWidth, setGridWidth] = useState<number | null>(null)
  useLayoutEffect(() => {
    if (!gridEl) return
    // 0 means not laid out (a hidden tab, jsdom): no evidence of a narrow
    // screen, so it must not hide the preview.
    const measure = () => setGridWidth(gridEl.clientWidth || null)
    measure()
    // The window listener too: an emulated or zoomed viewport change does not
    // always reach the observer, and a missed one would leave the preview hidden.
    window.addEventListener('resize', measure)
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    ro?.observe(gridEl)
    return () => { ro?.disconnect(); window.removeEventListener('resize', measure) }
  }, [gridEl])
  const [previewWidth, setPreviewWidth] = useState(() => getPaneWidth('preview'))
  const split = gridWidth == null ? null : previewSplit(gridWidth, previewWidth)

  // ── Live preview, pop-out and page counts (see useViewPreview) ────────────
  const {
    html: previewHtml, iframeRef, pageCount, exactPages,
    showPreview, wantPreview, setShowPreview, poppedOut, popOut, popIn, jumpAfterRebuild, showSection,
  } = useViewPreview(data, view, exportLocale, globalFonts, split?.fits ?? true)
  const outOfRoom = wantPreview && !showPreview

  // Only the EXACT count may say you're over. The estimate is a different
  // render engine's height and runs ~30% high on a real CV — driving the
  // warning (and the AI's cut advice) off it would tell you to cut a document
  // that already fits, then quietly retract. Better to say nothing for a second.
  const overLimit =
    view.page_limit != null && exactPages != null && exactPages > view.page_limit

  // Normalized so sections added after this view was created (e.g. Key
  // Competencies, Recommendations, Promoted Projects) still appear and are
  // configurable. Section edits write the full normalized list back.
  const sections = normalizeViewSections(view.sections)

  // Drag-and-drop reorder of the section list (the rows keep up/down buttons).
  const onSectionDragEnd = (e: DragEndEvent) => {
    if (!e.over) return
    const next = withSectionMoved(sections, String(e.active.id), String(e.over.id))
    if (next) {
      onUpdate({ sections: next })
      jumpAfterRebuild(String(e.active.id))
    }
  }

  const viewStyle: ViewStyle = withDefaults(view.style)
  const updateViewStyle = (patch: Partial<ViewStyle>) => {
    onUpdate({ style: { ...viewStyle, ...patch } })
  }

  const header = withHeaderDefaults(view.header)
  const updateHeader = (patch: Partial<ViewHeaderConfig>) => {
    onUpdate({ header: { ...header, ...patch } })
  }
  const footer = withFooterDefaults(view.footer)
  const updateFooter = (patch: Partial<ViewFooterConfig>) => {
    onUpdate({ footer: { ...footer, ...patch } })
  }

  // ── Exports (see useViewExport) ───────────────────────────────────────────
  const stampExported = () => onUpdate({ last_exported_at: new Date().toISOString() })
  const {
    pdfBusy, docxBusy, htmlBusy, error: exportError, clearError,
    exportPdf, exportDocx, exportHtml, exportTextual,
  } = useViewExport(data, view, exportLocale, globalFonts, stampExported)

  // A blocked pop-up is reported through the same banner as an export failure:
  // both are "the thing you just clicked didn't happen", and one dismissible
  // alert is less noisy than two.
  const [popupBlocked, setPopupBlocked] = useState(false)
  const togglePopOut = () => {
    if (poppedOut) { popIn(); return }
    setPopupBlocked(!popOut())
  }
  const notice = exportError ?? (popupBlocked ? 'Please allow pop-ups to open the preview window.' : null)
  const dismissNotice = () => { clearError(); setPopupBlocked(false) }

  // The view name and purpose are display-only until opened with the pencil —
  // both are "note to self" identity, not editable-every-time config.
  const [editingName, setEditingName] = useState(false)
  const [editingPurpose, setEditingPurpose] = useState(false)
  // Read-through mode (full-screen reading overlay). The flag count re-reads
  // localStorage only when the overlay opens/closes, not per keystroke.
  const [reading, setReading] = useState(false)
  // Mounted on first open and kept, only hidden when closed: the pasted posting
  // and what was set aside survive closing the panel to edit something. It
  // lives in the side dock, which belongs to the shell, so leaving the view
  // editor closes it rather than leaving the dock open and empty.
  const keywordsOpen = useSidePane((s) => s.active === 'keywords')
  const toggleSidePane = useSidePane((s) => s.toggle)
  const closeSidePane = useSidePane((s) => s.close)
  const [keywordsMounted, setKeywordsMounted] = useState(false)
  useEffect(() => { if (keywordsOpen) setKeywordsMounted(true) }, [keywordsOpen])
  useEffect(() => () => closeSidePane('keywords'), [closeSidePane])
  const [dockSlot, setDockSlot] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => { setDockSlot(document.getElementById(SIDE_DOCK_SLOT_ID)) }, [])
  const flagCount = useMemo(
    () => countFlags(data.resume?.id ?? '', view.id),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `reading` is the refresh trigger: flags change only inside the overlay
    [data.resume?.id, view.id, reading],
  )
  // Which section rows are expanded (item list + style overrides shown). All
  // collapsed by default so the list reads as a sortable overview.
  const [openSections, setOpenSections] = useState<Set<string>>(() => new Set())
  const [itemQuery, setItemQuery] = useState<Record<string, string>>({})
  const toggleSection = (key: string) => setOpenSections((prev) => {
    const next = new Set(prev)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  })

  const locales = data.resume?.supported_locales ?? [primaryLocale]
  // What the view prints — applyView's count, so excluded, disabled,
  // switched-off and unstarred items are all left out (lib/views/viewEdits).
  const visibleItems = useMemo(() => countPrintedItems(data, view), [data, view])

  // The toolbar docks in the sticky app header when the header offers a slot
  // for it (always, in the app), so hiding the preview or exporting never
  // needs a scroll back to the top. Rendered in place otherwise.
  const [toolbarSlot, setToolbarSlot] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => { setToolbarSlot(document.getElementById(HEADER_TOOLBAR_SLOT_ID)) }, [])

  const toolbar = (
      <div className={`rv-editor-header${toolbarSlot ? ' rv-editor-header-docked' : ''}`}>
        <button className="rv-back-btn" onClick={onBack}>
          <ArrowLeft size={15} /> All views
        </button>
        <div className="rv-editor-stats">
          {visibleItems} items visible
        </div>
        <div className="rv-preview-controls">
          {/* The export language drives the LIVE preview too (buildViewHtml uses
              exportLocale), so the pane always shows what will be exported. */}
          <select
            className="rv-locale-select"
            aria-label="Export language"
            value={exportLocale}
            onChange={(e) => changeExportLocale(e.target.value)}
            title="Language for the preview and export"
          >
            {locales.map((lc) => (
              <option key={lc} value={lc}>
                {LOCALE_LABELS[lc]?.flag} {LOCALE_LABELS[lc]?.name ?? lc}
              </option>
            ))}
          </select>
          <ExportMenu
            label="Export view"
            onPdf={exportPdf}
            onDocx={exportDocx}
            onHtml={exportHtml}
            onText={() => exportTextual('txt')}
            onMarkdown={() => exportTextual('md')}
            onEuropass={() => exportTextual('xml')}
            onJsonResume={() => exportTextual('jsonresume')}
            pdfBusy={pdfBusy}
            docxBusy={docxBusy}
            htmlBusy={htmlBusy}
            lastExportedAt={view.last_exported_at}
          />
          <button
            className="rv-prev-ctrl"
            onClick={() => setReading(true)}
            title="Read the whole view as one document and flag what reads wrong"
          >
            <BookOpen size={15} />
            Read through{flagCount > 0 ? ` (${flagCount})` : ''}
          </button>
          <button
            className="rv-prev-ctrl"
            onClick={() => toggleSidePane('keywords')}
            aria-expanded={keywordsOpen}
            title="Check this view's export against a job posting"
          >
            <ScanSearch size={15} />
            Keyword check
          </button>
          <ViewAssistButtons />
          <PreSendButton />
          <button
            className="rv-prev-ctrl"
            onClick={() => setShowPreview((v) => !v)}
            aria-pressed={wantPreview}
            title={outOfRoom
              ? 'Not enough room for the preview beside the settings: close the side panel, widen the window, or pop the preview out'
              : wantPreview ? 'Hide preview' : 'Show preview'}
          >
            {wantPreview ? <PanelRightClose size={15} /> : <PanelRight size={15} />}
            {outOfRoom ? 'Preview: no room' : wantPreview ? 'Hide preview' : 'Show preview'}
          </button>
          <button
            className="rv-prev-ctrl"
            onClick={togglePopOut}
            title={poppedOut
              ? 'Close the separate preview window and bring the preview back inside'
              : 'Open the preview in a separate window'}
          >
            {poppedOut ? <PanelRightOpen size={14} /> : <ExternalLink size={14} />}
            {poppedOut ? 'Pop in' : 'Pop out'}
          </button>
        </div>
        <button className="rv-btn-del rv-del-view" onClick={onDelete} title="Delete this view">
          <Trash2 size={14} /> Delete view
        </button>
      </div>
  )

  return (
    <div className="rv-pane">
      {/* ── Header ── */}
      {toolbarSlot ? createPortal(toolbar, toolbarSlot) : toolbar}

      {notice && (
        <div className="rv-export-error rv-export-error-top" role="alert">
          {notice}
          <button className="rv-export-error-x" onClick={dismissNotice} aria-label="Dismiss">×</button>
        </div>
      )}

      {unreviewedHere > 0 && (
        <div className="rv-agent-warn" role="status">
          {unreviewedHere === 1 ? '1 item' : `${unreviewedHere} items`} in this view {unreviewedHere === 1 ? 'was' : 'were'} added
          by an AI agent and {unreviewedHere === 1 ? "hasn't" : "haven't"} been reviewed yet. Check them in the Agent inbox
          (the robot button at the top) before you send this CV.
          <style>{`
            .rv-agent-warn {
              margin: 0 0 12px; padding: 10px 14px; border-radius: var(--r-md);
              background: var(--warn-wash); color: var(--warn-ink); font-size: 13px; line-height: 1.5;
              border: 1px solid var(--warn-ink);
            }
          `}</style>
        </div>
      )}

      <div
        ref={setGridEl}
        className={`rv-editor-grid${showPreview ? '' : ' rv-grid-solo'}`}
        style={showPreview && split ? { gridTemplateColumns: `minmax(0, 1fr) ${split.width}px` } : undefined}
      >
        <div className="rv-editor-controls">

      {/* The blocks below follow the document from the top: the heading (name,
          purpose and the images it prints), the title and contact under the
          name, the introduction, the profile description and the competencies.
          The last four are the view's profile PACKAGE — each part follows the
          profile the view presents, or is the view's own (ViewProfilePanel). */}

      {/* ── Name + purpose — both "note to self" identity, display-only until
          opened with a pencil. Then the template and the sections — the actual
          job — before the profile package and the document setup. */}
      <div className="rv-section-block">
        {editingName ? (
          <>
            <label className="rv-field-label" htmlFor="rv-name-input">View name</label>
            <input
              id="rv-name-input"
              className="rv-name-input"
              value={view.name}
              // eslint-disable-next-line jsx-a11y/no-autofocus -- appears only after the user clicks the edit affordance; not focusing what they just asked for costs a keystroke
              autoFocus
              onChange={(e) => onUpdate({ name: e.target.value })}
              onBlur={() => setEditingName(false)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); setEditingName(false) }
              }}
              placeholder="e.g. Board CV, Consultant CV…"
            />
          </>
        ) : (
          <div className="rv-name-display">
            <h2 className="rv-view-name">{view.name || 'Untitled view'}</h2>
            <button
              type="button"
              className="rv-name-edit-btn"
              onClick={() => setEditingName(true)}
              aria-label="Edit view name"
              title="Edit view name"
            >
              <Pencil size={14} />
            </button>
          </div>
        )}

        {/* Purpose — a note to self, never exported (see ResumeView.purpose).
            Read-only with a pencil, like the name; the "never exported" caveat
            only shows while editing, but the "Purpose" label always does. */}
        <div className="rv-purpose">
          {editingPurpose ? (
            <>
              <label className="rv-field-label" htmlFor="rv-purpose-input">
                Purpose <span className="rv-label-note">— your note, never exported</span>
              </label>
              <textarea
                id="rv-purpose-input"
                className="rv-purpose-input"
                value={view.purpose ?? ''}
                // eslint-disable-next-line jsx-a11y/no-autofocus -- appears only after the user clicks the edit affordance; not focusing what they just asked for costs a keystroke
                autoFocus
                onChange={(e) => onUpdate({ purpose: e.target.value })}
                onBlur={() => setEditingPurpose(false)}
                onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setEditingPurpose(false) } }}
                rows={2}
                placeholder="Why this view exists — e.g. tailored for the Equinor lead-architect posting; keep to 2 pages"
              />
            </>
          ) : (
            <>
              <div className="rv-purpose-head">
                <span className="rv-field-label rv-purpose-label">Purpose</span>
                <button
                  type="button"
                  className="rv-name-edit-btn"
                  onClick={() => setEditingPurpose(true)}
                  aria-label="Edit purpose"
                  title="Edit purpose"
                >
                  <Pencil size={14} />
                </button>
              </div>
              {view.purpose?.trim()
                ? <p className="rv-purpose-display">{view.purpose}</p>
                : <p className="rv-purpose-display rv-purpose-empty">A reminder to yourself about why this view exists.</p>}
            </>
          )}
        </div>
      </div>

      {/* ── Template — seeds the styling, header, footer and section detail. ── */}
      <div className="rv-section-block">
        <div className="rv-block-heading">Template</div>
        <p className="rv-block-desc">
          Seeds the styling, header, footer and section detail — tweak freely afterwards under
          Sections and Document setup.
        </p>
        <div className="rv-vs-grid">
          <Select<string>
            label="Template"
            value={getTemplate(view.template_id)?.id ?? ''}
            options={[
              ['', 'None (custom)'],
              ...VIEW_TEMPLATES.map((t): [string, string] => [t.id, t.name]),
            ]}
            onChange={(id) => {
              const patch = applyTemplate(view, id)
              if (patch) onUpdate(patch)
            }}
          />
        </div>
        {getTemplate(view.template_id) && (
          <p className="rv-block-desc">{getTemplate(view.template_id)!.description}</p>
        )}
      </div>

      {/* ── Sections ── */}
      <div className="rv-section-block">
        <div className="rv-block-heading">Sections</div>
        <p className="rv-block-desc">
          Pick a detail level per section. <strong>Off</strong> omits the section,
          <strong> Summary</strong> shows one line per item (no descriptions),
          <strong> Full</strong> renders every field.
        </p>

        <div className="rv-section-list">
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onSectionDragEnd}>
          <SortableContext items={sections.map((s) => s.key)} strategy={verticalListSortingStrategy}>
          {sections.map((vs, idx) => (
            <ViewSectionRow
              key={vs.key}
              vs={vs}
              idx={idx}
              sections={sections}
              view={view}
              data={data}
              primaryLocale={primaryLocale}
              viewStyle={viewStyle}
              editorSort={sectionSort[vs.key]}
              isOpen={openSections.has(vs.key)}
              onToggle={() => toggleSection(vs.key)}
              query={itemQuery[vs.key] ?? ''}
              onQuery={(q) => setItemQuery((cur) => ({ ...cur, [vs.key]: q }))}
              onUpdate={onUpdate}
              onEdited={(now, items) => jumpAfterRebuild(vs.key, now, items)}
              onShowInPreview={() => showSection(vs.key)}
            />
          ))}
          </SortableContext>
          </DndContext>
        </div>
      </div>

      {/* ── Title and contact — what sits under the name. ── */}
      <div className="rv-section-block">
        <div className="rv-block-heading">Title and contact</div>
        <Suspense fallback={null}>
          <ViewProfilePicker view={view} onUpdate={onUpdate} />
          <ViewPackageField view={view} part="tag_line" onUpdate={onUpdate} />
        </Suspense>
        <ViewHeaderPersonal
          part="contact"
          header={header}
          masterPhoto={data.resume?.profile_photo ?? null}
          masterLogo={data.resume?.company_logo ?? null}
          profileImageUrl={data.resume?.profile_image_url ?? null}
          onChange={updateHeader}
        />
      </div>

      {/* ── Introduction — opens the document, above the sections. ── */}
      <div className="rv-section-block">
        <div className="rv-block-heading">Introduction</div>
        <Suspense fallback={null}>
          <ViewPackageField view={view} part="summary_short" onUpdate={onUpdate}>
            <IntroDraftPanel
              view={view}
              intro={viewIntroduction(data, view)}
              onApply={(intro) => onUpdate({ profile: overrideField(activeVariant(view, selectedMasterProfile(data, view)), selectedMasterProfile(data, view), 'summary_short', intro) })}
            />
          </ViewPackageField>
        </Suspense>
      </div>

      {/* ── Profile description ── */}
      <div className="rv-section-block">
        <div className="rv-block-heading">Profile description</div>
        <PlacementNote view={view} sectionKey="key_qualifications" />
        <Suspense fallback={null}>
          <ViewPackageField view={view} part="summary" onUpdate={onUpdate} />
          <ViewPackageDraft view={view} />
        </Suspense>
      </div>

      {/* ── Competencies ── */}
      <div className="rv-section-block">
        <div className="rv-block-heading">Competencies</div>
        <PlacementNote view={view} sectionKey="key_competencies" />
        <Suspense fallback={null}>
          <ViewPackageField view={view} part="competency_ids" onUpdate={onUpdate} />
        </Suspense>
      </div>

      {/* ── This export — what else is adjusted each time the view is sent:
          which items it may show, whether it is anonymised, and how long it
          may run. ── */}
      <div className="rv-section-block">
        <div className="rv-block-heading">This export</div>
        <p className="rv-block-desc">
          <strong>Anonymize clients</strong> renders anonymized customer names on every project
          and redacts reference names to initials — for agency/broker submissions.
        </p>
        <div className="rv-hdr-sub">Options</div>
        <div className="rv-options-row">
          <label className="rv-opt-check">
            <input
              type="checkbox"
              checked={view.starred_only}
              onChange={(e) => onUpdate({ starred_only: e.target.checked })}
            />
            Starred items only
          </label>
          <label className="rv-opt-check" title="Render anonymized customer names on every project and redact reference names to initials — for agency/broker submissions.">
            <input
              type="checkbox"
              checked={view.force_anonymized ?? false}
              onChange={(e) => onUpdate({ force_anonymized: e.target.checked })}
            />
            Anonymize clients
          </label>
          <label className="rv-opt-num">
            <span>Page limit</span>
            <input
              type="number"
              min={1} max={20}
              value={view.page_limit ?? ''}
              placeholder="—"
              onChange={(e) => onUpdate({ page_limit: e.target.value ? parseInt(e.target.value) : null })}
              className="rv-page-input"
            />
          </label>
        </div>

        {/* Only meaningful once something is anonymised, and then it matters a
            lot, because the alias only covers structured fields. Checked in the
            language being exported: that is the text the client reads. */}
        {hidesNames(data, view) && <AnonCheckPanel view={view} locale={exportLocale} />}

        {/* Nothing to fit until the view is genuinely over its limit. `overLimit`
            is gated on the exact count, so this never asks the model to trim a
            document that already fits. */}
        {overLimit && exactPages != null && view.page_limit != null && (
          <PageFitPanel
            view={view}
            locale={primaryLocale}
            pages={exactPages}
            limit={view.page_limit}
            onUpdate={onUpdate}
          />
        )}
      </div>


      {/* ── Document setup — decided once per view and rarely touched again,
          so folded away; each fold opens on its own. ── */}
      <div className="rv-section-block">
        <div className="rv-block-heading">Document setup</div>
        <p className="rv-block-desc">
          How the document looks — set once per view: styling, the photo and logo the
          heading prints, the header layout and the footer. Per-section overrides live on
          each section under Sections, under the same headings.
        </p>
        <div className="rv-setup">
          <CollapsibleSection title="Styling" defaultOpen={false}>
            <ViewStyleControls style={viewStyle} onChange={updateViewStyle} />
          </CollapsibleSection>
          <CollapsibleSection title="Photo and logo" defaultOpen={false}>
            <ViewHeaderPersonal
              part="images"
              header={header}
              masterPhoto={data.resume?.profile_photo ?? null}
              masterLogo={data.resume?.company_logo ?? null}
              profileImageUrl={data.resume?.profile_image_url ?? null}
              onChange={updateHeader}
            />
          </CollapsibleSection>
          <CollapsibleSection title="Header layout — typography and detail rows" defaultOpen={false}>
            <ViewHeaderLayout header={header} primaryLocale={primaryLocale} onChange={updateHeader} />
          </CollapsibleSection>
          <CollapsibleSection title="Footer" defaultOpen={false}>
            <p className="rv-block-desc">
              A closing visual at the end of the document — an optional separator line and a
              short copyright statement.
            </p>
            <ViewFooterControls
              footer={footer}
              hasCompany={!!(data.resume?.company_name ?? '').trim()}
              onChange={updateFooter}
            />
          </CollapsibleSection>
        </div>
      </div>


        </div>

        {showPreview && (
        <aside className="rv-preview-pane">
          {split && (
            <ResizeHandle
              className="rv-preview-handle"
              label="Preview width"
              width={split.width}
              min={PREVIEW_MIN}
              max={split.max}
              onResize={setPreviewWidth}
              onResizeEnd={(w) => setPaneWidth('preview', w)}
            />
          )}
          <div className="rv-preview-header">
            <span className="rv-preview-label">Preview</span>
            {pageCount != null && (
              <span
                className={`rv-preview-pages${overLimit ? ' rv-preview-over' : ''}`}
                // The "≈" is load-bearing: it disappears the moment the count
                // comes from real pagination rather than a height estimate.
                title={exactPages != null
                  ? 'Exact page count, from the PDF layout'
                  : 'Estimated from the preview height — the exact count is being worked out'}
              >
                {exactPages != null ? '' : '≈ '}{pageCount} page{pageCount !== 1 ? 's' : ''}
                {view.page_limit != null ? ` / ${view.page_limit}` : ''}
              </span>
            )}
            <div className="rv-preview-head-actions">
              <button
                className="rv-preview-iconbtn"
                onClick={togglePopOut}
                title={poppedOut ? 'Close the separate preview window' : 'Open in a separate window'}
                aria-label={poppedOut ? 'Pop in preview' : 'Pop out preview'}
              >
                {poppedOut ? <PanelRightOpen size={14} /> : <ExternalLink size={14} />}
              </button>
              <button className="rv-preview-iconbtn" onClick={() => setShowPreview(false)} title="Hide preview" aria-label="Hide preview">
                <PanelRightClose size={15} />
              </button>
            </div>
          </div>
          {/*
            sandbox="allow-same-origin" disables script execution inside the
            preview but keeps the document same-origin so the parent can still
            measure scrollHeight for the page-count badge. Defence in depth on
            top of the escape-at-render + CSP in buildViewHtml.
          */}
          <iframe
            ref={iframeRef}
            className="rv-preview-frame"
            srcDoc={previewHtml}
            title="Resume View preview"
            sandbox="allow-same-origin"
          />
        </aside>
        )}
      </div>

      {keywordsMounted && dockSlot && createPortal(
        <SidePane
          id="keywords"
          titleId="rv-kw-title"
          title={<><ScanSearch size={16} /> Keyword check</>}
          closeLabel="Close keyword check"
        >
          <Suspense fallback={null}>
            <AtsAuditPanel view={view} onUpdate={onUpdate} />
          </Suspense>
        </SidePane>,
        dockSlot,
      )}
      <ViewAssistPanes view={view} locale={exportLocale} onUpdate={onUpdate} />
      <PreSendPane view={view} locale={exportLocale} />
      {reading && (
        <ReadThroughMode view={view} locale={exportLocale} onClose={() => setReading(false)} />
      )}

      <Styles />
    </div>
  )
}

