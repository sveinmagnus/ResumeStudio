import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { HEADER_TOOLBAR_SLOT_ID } from '../../layout/headerSlot'
import { useStore } from '../../../store/useStore'
import { useShallow } from 'zustand/react/shallow'
import { SECTIONS, canStarSection, viewSectionLabel } from '../../../lib/core/sections'
import { sortItems } from '../../../lib/editor/sectionSort'
import { applyViewOrder, moveId, supportsViewOrder, VIEW_ORDER } from '../../../lib/views/viewOrder'
import { ViewOrderList, ViewOrderRow } from './ViewOrderList'
import { DndContext, PointerSensor, KeyboardSensor, useSensor, useSensors, closestCenter, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { LOCALE_LABELS } from '../../../lib/core/locales'
import {
  getItemTitle, getItemSubtitle, selectedViewProfile, selectedMasterProfile, viewIntroduction,
} from '../../../lib/views/viewFilter'
import { activeVariant, overrideField, rebaseVariant, viewVariant } from '../../../lib/views/viewProfile'
import {
  planViewSections, reorderViewSections, normalizeViewSections, isExportableSection,
  promotedStarredOnly, sectionPlacement,
} from '../../../lib/views/viewSectionPlan'
import { DEFAULT_VIEW_STYLE, normalizeFullLayout, resolveSectionStyle } from '../../../lib/views/viewStyle'
import { summaryLayoutLabel } from '../../../lib/views/itemLayout'
import { getDefaultFonts, onDefaultFontsChanged } from '../../../lib/core/appPrefs'
import { skillCategoryList } from '../../../lib/skills/skillCategorize'
import { withHeaderDefaults, withFooterDefaults } from '../../../lib/views/viewHeader'
import { ItemSelectTools } from './ItemSelectTools'
import { AnonCheckPanel } from './AnonCheckPanel'
import { PageFitPanel } from './PageFitPanel'
import { selectOnly, isSingleSelectSection, matchesItemQuery } from '../../../lib/views/viewItemSelect'
import { VIEW_TEMPLATES, getTemplate, applyTemplate } from '../../../lib/views/viewTemplates'
import { useViewPreview } from './useViewPreview'
import { useViewExport, viewExportLocale } from './useViewExport'
import { ExportMenu } from './ExportMenu'
import type {
  ResumeView, ViewStyle, SectionStyle, ViewSection,
  ViewHeaderConfig, ViewFooterConfig, SortMode,
} from '../../../../shared/types'
import {
  Trash2, ChevronUp, ChevronDown, ChevronRight, GripVertical, Pencil,
  ArrowLeft, Star,
  PanelRight, PanelRightClose, PanelRightOpen, ExternalLink, BookOpen,
  ScanSearch, X,
} from 'lucide-react'
import { ReadThroughMode } from './ReadThroughMode'
import { countFlags } from '../../../lib/views/readThrough'
import {
  DetailToggle, SectionStylePanel, ShowItemsSelect,
  SUMMARY_LAYOUT_OPTIONS, FULL_LAYOUT_OPTIONS,
} from './SectionStylePanel'
import { Select } from './Select'
import { ViewStyleControls } from './ViewStyleControls'
import { ViewHeaderPersonal, ViewHeaderLayout } from './ViewHeaderControls'
import { CollapsibleSection } from '../../ui/CollapsibleSection'
import { ViewFooterControls } from './ViewFooterControls'
import { Styles } from './Styles'
import { IntroDraftPanel } from '../../ui/IntroDraftPanel'
import { lookup } from '../../../../shared/lookup'
import { useAgentInbox } from '../../../store/useAgentInbox'
import { sectionModes, sectionModeOf, withSectionMode, type SectionMode } from '../../../lib/views/sectionMode'
import { unreviewedInView } from '../../../lib/agents/agentInbox'

// Loaded with the first open view rather than with the app shell.
const ViewProfilePicker = lazy(() => import('./ViewProfilePanel').then((m) => ({ default: m.ViewProfilePicker })))
// Its term extraction carries word lists for eight languages, which nobody
// needs until they check a posting.
const AtsAuditPanel = lazy(() => import('../../ui/AtsAuditPanel').then((m) => ({ default: m.AtsAuditPanel })))
const ViewPackageField = lazy(() => import('./ViewProfilePanel').then((m) => ({ default: m.ViewPackageField })))
const ViewPackageDraft = lazy(() => import('./ViewProfilePanel').then((m) => ({ default: m.ViewPackageDraft })))

// ─── Content sections (excludes non-content + the skill/role registries) ─────
const CONTENT_SECTIONS = SECTIONS.filter(isExportableSection)

// The tag line is a profile's identity and doubles as the resume title, so it
// is HIDDEN in the profile body by default. This single per-view toggle lets a
// view show it alongside the description (e.g. when the resume title is
// overridden). Short-vs-long is the section MODE, not a toggle.

// Compact labels for the collapsed-section overview chips.
const LAYOUT_LABEL = new Map<string, string>(SUMMARY_LAYOUT_OPTIONS)
const FULL_LAYOUT_LABEL = new Map<string, string>(FULL_LAYOUT_OPTIONS)
const DATE_FORMAT_LABEL: Record<string, string> = {
  'month-year': 'Mar 2021', 'year-month': '2021 Mar',
  'month-year-num': '03/2021', 'year-month-num': '2021/03', 'year-only': '2021',
}
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

/**
 * Where a profile part edited up here actually prints: its section can be
 * moved anywhere in the list below, or switched off.
 */
function PlacementNote({ view, sectionKey }: { view: ResumeView; sectionKey: string }) {
  const at = sectionPlacement(view, sectionKey)
  return (
    <p className="rv-block-desc" role="note">
      {at.off
        ? 'Off in this view — kept, but not printed. Turn it on under Sections below.'
        : `Printed as section ${at.position} of ${at.of} — move it under Sections below.`}
    </p>
  )
}

/**
 * Short chips summarising a section's chosen options, shown on the collapsed
 * row so the whole section list reads as an overview. Only non-default choices
 * appear; an untouched section shows nothing (caller renders "Default styling").
 */
function sectionConfigChips(vs: ViewSection, viewStyle: ViewStyle): string[] {
  const s = vs.style ?? {}
  const chips: string[] = []
  if (vs.detail === 'summary') {
    // 'Tabulated' belongs to the mode button, so it never doubles as a chip.
    if (s.summary_parts) chips.push('Arranged parts')
    else if (s.summary_layout) chips.push(LAYOUT_LABEL.get(s.summary_layout) ?? summaryLayoutLabel(s.summary_layout))
  } else if (vs.detail === 'full') {
    if (s.full_parts) chips.push('Arranged parts')
    else if (s.date_position) {
      const fl = normalizeFullLayout(s.date_position)
      chips.push(FULL_LAYOUT_LABEL.get(fl) ?? fl)
    }
    if (s.details_first) chips.push('Details first')
  }
  if (s.page_break_before) chips.push('New page')
  if (s.hide_heading) chips.push('No heading')
  else if (s.heading_text && Object.values(s.heading_text).some((v) => (v ?? '').trim())) chips.push('Custom heading')
  if (s.note_text && Object.values(s.note_text).some((v) => (v ?? '').trim())) chips.push('Note')
  if (s.hide_dates) chips.push('No dates')
  if (s.item_bullets !== undefined) chips.push(s.item_bullets ? 'Bullets' : 'No bullets')
  if (s.date_format) chips.push(lookup(DATE_FORMAT_LABEL, s.date_format, s.date_format))
  if (s.density) chips.push(cap(s.density))
  if (s.item_divider === false) chips.push('No divider')
  else if (s.divider_style) chips.push(`${cap(s.divider_style)} rule`)
  if (s.tag_style) chips.push(s.tag_style === 'chips' ? 'Chip tags' : 'Inline tags')
  // Read from the part list this detail prints with — the Title part's own
  // switch, which the older tag-line setting only seeds.
  if (vs.key === 'key_qualifications') {
    const r = resolveSectionStyle(viewStyle, s, 'key_qualifications')
    const parts = vs.detail === 'summary' ? r.summary_parts : r.full_parts
    if (parts?.parts.some((p) => p.key === 'tagline' && p.show)) chips.push('Title shown')
  }
  return chips
}

/**
 * A draggable section row in the view's section list. Provides a grip handle to
 * the children via render-prop; the accessible up/down buttons stay too.
 */
function SortableSecRow({ id, off, children }: {
  id: string; off: boolean; children: (handle: ReactNode) => ReactNode
}) {
  const { setNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id })
  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform), transition,
    opacity: isDragging ? 0.5 : 1, position: 'relative', zIndex: isDragging ? 5 : undefined,
  }
  const handle = (
    <button type="button" className="rv-sec-grip" {...attributes} {...listeners}
      title="Drag to reorder" aria-label="Drag section to reorder">
      <GripVertical size={14} />
    </button>
  )
  return (
    <div ref={setNodeRef} style={style} className={`rv-sec-row ${off ? 'rv-sec-off' : 'rv-sec-on'}${isDragging ? ' rv-sec-dragging' : ''}`}>
      {children(handle)}
      <style>{`
        .rv-sec-grip { color: var(--ink-faint); cursor: grab; display: grid; place-items: center; padding: 2px; touch-action: none; }
        .rv-sec-grip:active { cursor: grabbing; }
        .rv-sec-grip:hover { color: var(--accent); }
        .rv-sec-dragging { box-shadow: var(--shadow-md); }
      `}</style>
    </div>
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
  // Seed from the view's persisted export locale (F11) when it's still a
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

  // ── Live preview, pop-out and page counts (see useViewPreview) ────────────
  const {
    html: previewHtml, iframeRef, pageCount, exactPages,
    showPreview, setShowPreview, poppedOut, popOut, popIn,
  } = useViewPreview(data, view, exportLocale, globalFonts)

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

  // The 4-way mode (Off / Tabulated / Summary / Full) over the stored
  // detail + tabulate pair, the view's own "Aligned columns" included.
  const modeOf = (vs: ViewSection): SectionMode => sectionModeOf(vs, view.style?.tabulate)

  const setSectionMode = (key: string, mode: SectionMode) => {
    onUpdate({
      sections: sections.map((s) => (s.key === key ? withSectionMode(s, mode, view.style?.tabulate) : s)),
    })
  }

  /**
   * `seed`: the order on screen when switching to the view's own order, so
   * arranging starts from what the person was looking at rather than from the
   * master order. A stored order is kept when switching away, so switching back
   * restores it.
   */
  const setSectionSort = (key: string, sort: SortMode, seed?: string[]) => {
    onUpdate({
      // Drop the field when it's the default so the view stays lean.
      sections: sections.map((s) => {
        if (s.key !== key) return s
        const next = { ...s, sort: sort === 'custom' ? undefined : sort }
        if (sort === VIEW_ORDER && !s.order?.length && seed?.length) next.order = seed
        return next
      }),
    })
  }

  /** The view's own order for a section's items; undefined goes back to the master order. */
  const setSectionOrder = (key: string, order: string[] | undefined) => {
    onUpdate({ sections: sections.map((s) => (s.key === key ? { ...s, order } : s)) })
  }

  const setSectionStyle = (key: string, patch: SectionStyle | null) => {
    onUpdate({
      sections: sections.map((s) => {
        if (s.key !== key) return s
        if (patch === null) {
          const { style: _drop, ...rest } = s
          void _drop
          return rest
        }
        return { ...s, style: { ...(s.style ?? {}), ...patch } }
      }),
    })
  }

  const moveSection = (key: string, dir: 'up' | 'down') => {
    onUpdate({ sections: reorderViewSections(sections, key, dir) })
  }

  // Drag-and-drop reorder of the section list (keyboard up/down buttons kept).
  const onSectionDragEnd = (e: DragEndEvent) => {
    const { active, over } = e
    if (!over || active.id === over.id) return
    const from = sections.findIndex((s) => s.key === active.id)
    const to = sections.findIndex((s) => s.key === over.id)
    if (from < 0 || to < 0) return
    const next = [...sections]
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved)
    onUpdate({ sections: next.map((s, i) => ({ ...s, sort_order: i })) })
  }

  const toggleItem = (itemId: string) => {
    const ex = view.excluded_item_ids
    const next = ex.includes(itemId) ? ex.filter((id) => id !== itemId) : [...ex, itemId]
    onUpdate({ excluded_item_ids: next })
  }

  // Radio single-select (Profile): keep exactly `keepId` of this section's ids.
  const selectOnlyItem = (sectionIds: string[], keepId: string) => {
    // Picking another profile carries what this view wrote for itself along.
    const next = data.key_qualifications.find((k) => k.id === keepId)
    const variant = viewVariant(view)
    const carry = next && variant && variant.source_id !== null && sectionIds.includes(variant.source_id)
    onUpdate({ excluded_item_ids: selectOnly(view.excluded_item_ids, sectionIds, keepId), ...(carry ? { profile: rebaseVariant(variant, next) } : {}) })
  }

  const viewStyle: ViewStyle = view.style ?? DEFAULT_VIEW_STYLE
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
  // and what was set aside survive closing the panel to edit something.
  const [keywords, setKeywords] = useState<'never' | 'open' | 'closed'>('never')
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
  // planViewSections already drops the 'off' sections and resolves each
  // section's detail, so this only has to skip the synthetics (which share
  // another section's storeKey and would double-count).
  const totalItems = planViewSections(view).reduce((acc, s) => {
    if (!s.storeKey || s.virtual) return acc
    return acc + (data[s.storeKey] as unknown[]).filter(
      (it) => !(it as { disabled?: boolean }).disabled
    ).length
  }, 0)
  const visibleItems = totalItems - view.excluded_item_ids.length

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
            onClick={() => setKeywords((k) => (k === 'open' ? 'closed' : 'open'))}
            aria-expanded={keywords === 'open'}
            title="Check this view's export against a job posting"
          >
            <ScanSearch size={15} />
            Keyword check
          </button>
          <button
            className="rv-prev-ctrl"
            onClick={() => setShowPreview((v) => !v)}
            title={showPreview ? 'Hide preview' : 'Show preview'}
          >
            {showPreview ? <PanelRightClose size={15} /> : <PanelRight size={15} />}
            {showPreview ? 'Hide preview' : 'Show preview'}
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

      <div className={`rv-editor-grid${showPreview ? '' : ' rv-grid-solo'}`}>
        <div className="rv-editor-controls">

      {/* The blocks below follow the document from the top: the heading (name,
          purpose and the images it prints), the title and contact under the
          name, the introduction, the profile description and the competencies.
          The last four are the view's profile PACKAGE — each part follows the
          profile the view presents, or is the view's own (ViewProfilePanel). */}

      {/* ── Name + purpose — both "note to self" identity, display-only until
          opened with a pencil — with the photo and logo the heading prints. */}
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
        <ViewHeaderPersonal
          part="images"
          header={header}
          masterPhoto={data.resume?.profile_photo ?? null}
          masterLogo={data.resume?.company_logo ?? null}
          profileImageUrl={data.resume?.profile_image_url ?? null}
          onChange={updateHeader}
        />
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

        {/* Only meaningful once the view claims to be anonymised — and then it
            matters a lot, because the alias only covers structured fields. */}
        {view.force_anonymized && <AnonCheckPanel view={view} locale={primaryLocale} />}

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
          How the document looks — set once per view. Picking a template seeds the styling,
          header, footer and section detail; tweak freely afterwards. Per-section overrides
          live on each section below, under the same headings.
        </p>
        <div className="rv-setup">
          <CollapsibleSection title="Styling" defaultOpen={false}>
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
            <ViewStyleControls style={viewStyle} onChange={updateViewStyle} />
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
          {sections.map((vs, idx) => {
            const def = CONTENT_SECTIONS.find((s) => s.key === vs.key)
            const label = viewSectionLabel(vs.key)
            if (!def || !def.storeKey) return null
            // Virtual technology_categories (Skills Showcase) excludes whole
            // CATEGORIES, not individual skills — its storeKey ('skills') would
            // otherwise list every skill here. Promoted Projects only lists the
            // starred projects (its source set). Key Competencies are scoped to
            // the view's SELECTED profile bundle, in bundle order — not the whole
            // library (see selectedViewProfile / applyView).
            // Honour the section's chosen sort mode so this list matches the
            // editor's order (and, for date modes, the export order). The
            // Skills Showcase AND the Skill Matrix are toggled by CATEGORY.
            // In "Custom (this view)" the list shows, and drags into, the view's own order.
            const ordering = vs.sort === VIEW_ORDER && supportsViewOrder(vs.key)
            const storeItems = (vs.key === 'technology_categories' || vs.key === 'skill_matrix')
              ? skillCategoryList(data).map((c) => ({ id: c.id, name: c.name, disabled: false, starred: false }))
              : vs.key === 'key_competencies'
              ? ((): Array<{ id: string; sort_order: number; disabled?: boolean; starred?: boolean }> => {
                  const bundleProfile = selectedViewProfile(data, view)
                  const compById = new Map(data.key_competencies.map((c) => [c.id, c]))
                  return (bundleProfile?.competency_ids ?? [])
                    .map((cid) => compById.get(cid))
                    .filter((c): c is (typeof data.key_competencies)[number] => !!c && !c.disabled)
                })()
              : ordering
              ? applyViewOrder(
                  data[def.storeKey] as unknown as Array<{ id: string; sort_order: number; disabled?: boolean; starred?: boolean }>,
                  vs.order,
                )
              : sortItems(
                  vs.key,
                  data[def.storeKey] as unknown as Array<{ id: string; sort_order: number; disabled?: boolean; starred?: boolean }>,
                  sectionSort[vs.key] ?? 'custom',
                  primaryLocale,
                )
                  .filter((it) => !it.disabled)
                  .filter((it) => vs.key !== 'promoted_projects' || !promotedStarredOnly(view) || it.starred)

            const off = vs.detail === 'off'
            const hasStyle = !!vs.style && Object.keys(vs.style).length > 0
            const isOpen = openSections.has(vs.key)
            const chips = off ? [] : sectionConfigChips(vs, viewStyle)
            const searchable = !ordering && !isSingleSelectSection(vs.key) && storeItems.length > 5
            const query = searchable ? (itemQuery[vs.key] ?? '') : ''

            return (
              <SortableSecRow key={vs.key} id={vs.key} off={off}>
                {(handle) => (
                <>
                <div className="rv-sec-controls">
                  {handle}
                  <button className="rv-ord-btn" aria-label={`Move ${label} up`} onClick={() => moveSection(vs.key, 'up')} disabled={idx === 0}>
                    <ChevronUp size={14} />
                  </button>
                  <button className="rv-ord-btn" aria-label={`Move ${label} down`} onClick={() => moveSection(vs.key, 'down')} disabled={idx === sections.length - 1}>
                    <ChevronDown size={14} />
                  </button>
                </div>

                <div
                  className="rv-sec-content rv-sec-clickable"
                  onClick={(e) => {
                    const t = e.target as HTMLElement
                    // The detail toggle owns its own clicks; and when expanded, a
                    // click inside the item list / style-override / KQ-parts panel
                    // must not collapse the section.
                    if (t.closest('.rv-detail-toggle')) return
                    if (isOpen && t.closest('.rv-secstyle, .rv-item-frame')) return
                    toggleSection(vs.key)
                  }}
                >
                  <div className="rv-sec-top">
                    <div className="rv-sec-title-line">
                      <span className="rv-sec-title">{label}</span>
                      <span className="rv-sec-count">
                        {off
                          ? 'omitted'
                          : `${storeItems.filter((it) => !view.excluded_item_ids.includes(it.id)).length}/${storeItems.length}`}
                      </span>
                    </div>
                    {/* Grouped + pushed flush right (margin-left: auto on the
                        group, not space-between on the row) so the toggle sits
                        right next to the expand arrow on every row, regardless
                        of the title's length or whether this section's toggle
                        has 2 or 4 buttons (key_qualifications / skill_matrix
                        offer fewer modes than the rest). */}
                    <div className="rv-sec-mode-group">
                      <DetailToggle
                        value={modeOf(vs)}
                        modes={sectionModes(vs.key)}
                        onChange={(m) => setSectionMode(vs.key, m)}
                      />
                      {/* The expander is ALWAYS present (even when Off) so the
                          Off/Summary/Full group never shifts. An Off section still
                          expands — to preview which items it holds — but shows no
                          style overrides (there's nothing to style when hidden). */}
                      <button
                        type="button"
                        className="rv-sec-expand"
                        aria-expanded={isOpen}
                        aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${label}${off ? ' items' : ' settings'}`}
                        onClick={(e) => { e.stopPropagation(); toggleSection(vs.key) }}
                      >
                        <ChevronRight size={16} className={isOpen ? 'rv-chev-open' : ''} />
                      </button>
                    </div>
                  </div>

                  {/* Collapsed: a one-line overview of the chosen options so the
                      whole section list can be scanned and sorted at a glance. */}
                  {!off && !isOpen && (
                    <div className="rv-sec-config">
                      {chips.length
                        ? chips.map((c, i) => <span key={i} className="rv-sec-chip">{c}</span>)
                        : <span className="rv-sec-config-empty">Default styling</span>}
                    </div>
                  )}

                  {/* Expanded: the item list (always), plus — when the section
                      is ON — the KQ parts and style overrides. */}
                  {isOpen && (
                    <>
                      {!off && (
                        <SectionStylePanel
                          sectionKey={vs.key}
                          detail={vs.detail}
                          style={vs.style}
                          onChange={(patch) => setSectionStyle(vs.key, patch)}
                          onReset={() => setSectionStyle(vs.key, null)}
                          hasStyle={hasStyle}
                          sort={vs.sort ?? 'custom'}
                          onSortChange={(m) => setSectionSort(vs.key, m, m === VIEW_ORDER
                            ? sortItems(vs.key, storeItems as Array<{ id: string; sort_order: number }>,
                                vs.sort ?? view.style?.sort ?? 'custom', primaryLocale).map((it) => it.id)
                            : undefined)}
                          viewStyle={viewStyle}
                        />
                      )}

                      <div className="rv-item-frame" role="group" aria-label={`${label} items`}>
                      {storeItems.length > 0 ? (
                        <>
                        {/* Which items can show (starred or all), then the
                            bulk selection — both decide what the list holds. */}
                        <div className="rv-item-frame-head">
                          {!off && !isSingleSelectSection(vs.key) && canStarSection(vs.key) && (
                            <ShowItemsSelect
                              style={vs.style}
                              onChange={(patch) => setSectionStyle(vs.key, patch)}
                              defaultLabel={vs.key === 'promoted_projects' ? 'Default (starred)' : undefined}
                            />
                          )}
                          <ItemSelectTools
                            sectionKey={vs.key}
                            items={storeItems}
                            excludedIds={view.excluded_item_ids}
                            locale={primaryLocale}
                            roles={data.roles}
                            sectionLabel={label}
                            onChange={(excluded_item_ids) => onUpdate({ excluded_item_ids })}
                          />
                          {/* Quick find hides rows only; it is off while dragging
                              a view order, where every row must stay in place. */}
                          {searchable && (
                            <input
                              type="search"
                              className="rv-item-search"
                              placeholder="Find…"
                              aria-label={`Find ${label} items`}
                              value={query}
                              onChange={(e) => setItemQuery((q) => ({ ...q, [vs.key]: e.target.value }))}
                            />
                          )}
                        </div>
                        <div className="rv-item-list">
                          {(() => {
                            // Profile is single-select: exactly one block shows,
                            // so its rows are radios. If a saved view excludes
                            // ALL of them (or none is marked), default the visible
                            // radio to the first item so the control never reads
                            // as "nothing chosen" for a section that must show one.
                            const single = isSingleSelectSection(vs.key)
                            const includedIds = storeItems.filter((it) => !view.excluded_item_ids.includes(it.id)).map((it) => it.id)
                            const radioSelected = single ? (includedIds[0] ?? storeItems[0]?.id) : null
                            const rows = storeItems.flatMap((item) => {
                            const excluded = view.excluded_item_ids.includes(item.id)
                            const title = getItemTitle(vs.key, item, primaryLocale)
                            const subtitle = getItemSubtitle(vs.key, item, primaryLocale)
                            if (searchable && !matchesItemQuery(query, [title, subtitle])) return []
                            const checked = single ? item.id === radioSelected : !excluded
                            const row = (
                              <label key={item.id} className={`rv-item-row ${checked ? '' : 'rv-item-hidden'}`}>
                                <input
                                  type={single ? 'radio' : 'checkbox'}
                                  name={single ? `rv-profile-${view.id}` : undefined}
                                  checked={checked}
                                  onChange={() => single ? selectOnlyItem(storeItems.map((i) => i.id), item.id) : toggleItem(item.id)}
                                  className="rv-item-check"
                                />
                                <span className="rv-item-info">
                                  <span className="rv-item-title">{title}</span>
                                  {item.starred && <Star size={11} className="rv-item-star" />}
                                  {subtitle && <span className="rv-item-sub">{subtitle}</span>}
                                </span>
                              </label>
                            )
                            return ordering
                              ? <ViewOrderRow key={item.id} id={item.id} label={title}>{row}</ViewOrderRow>
                              : row
                            })
                            if (!ordering) {
                              return rows.length ? rows : <div className="rv-item-empty">No items match “{query.trim()}”</div>
                            }
                            const ids = storeItems.map((it) => it.id)
                            return (
                              <>
                                <div className="rv-order-head">
                                  <span>Drag to arrange this view’s order — the master order is unchanged.</span>
                                  <button type="button" className="rv-link" onClick={() => setSectionOrder(vs.key, undefined)}>
                                    Reset to master order
                                  </button>
                                </div>
                                <ViewOrderList ids={ids} onMove={(id, overId) => setSectionOrder(vs.key, moveId(ids, id, overId))}>
                                  {rows}
                                </ViewOrderList>
                              </>
                            )
                          })()}
                        </div>
                        </>
                      ) : vs.key === 'key_competencies' ? (
                        <div className="rv-item-empty">
                          {selectedViewProfile(data, view)
                            ? 'This profile has no competencies yet — add them on the Profile page.'
                            : 'Pick a profile for this view to show its competencies.'}
                        </div>
                      ) : (
                        <div className="rv-item-empty">No items in master CV</div>
                      )}
                      </div>
                    </>
                  )}
                </div>
                </>
                )}
              </SortableSecRow>
            )
          })}
          </SortableContext>
          </DndContext>
        </div>
      </div>

        </div>

        {showPreview && (
        <aside className="rv-preview-pane">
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

      {keywords !== 'never' && (
        <KeywordDrawer open={keywords === 'open'} onClose={() => setKeywords('closed')}>
          <Suspense fallback={null}>
            <AtsAuditPanel view={view} onUpdate={onUpdate} />
          </Suspense>
        </KeywordDrawer>
      )}
      {reading && (
        <ReadThroughMode view={view} locale={exportLocale} onClose={() => setReading(false)} />
      )}

      <Styles />
    </div>
  )
}

/**
 * The keyword check's side panel. Not a modal: the point of having it open is
 * to edit the view and the CV beside it, so nothing behind it is blocked. Esc
 * closes it while focus is inside, and opening it moves focus to it.
 */
function KeywordDrawer({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => { if (open) ref.current?.focus() }, [open])
  return (
    <aside
      ref={ref}
      className="rv-kw-drawer"
      hidden={!open}
      tabIndex={-1}
      aria-labelledby="rv-kw-title"
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }}
    >
      <div className="rv-kw-head">
        <h2 id="rv-kw-title"><ScanSearch size={16} /> Keyword check</h2>
        <button type="button" className="rv-kw-close" onClick={onClose} aria-label="Close keyword check"><X size={16} /></button>
      </div>
      {children}
      <style>{`
        .rv-kw-drawer {
          position: fixed; top: 0; right: 0; bottom: 0; z-index: 60;
          width: min(460px, 100vw); overflow-y: auto; overscroll-behavior: contain;
          padding: 16px 18px 24px; background: var(--paper);
          border-left: 1px solid var(--line); box-shadow: var(--shadow-lg);
          display: flex; flex-direction: column; gap: 10px;
        }
        .rv-kw-drawer[hidden] { display: none; }
        .rv-kw-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
        .rv-kw-head h2 {
          display: flex; align-items: center; gap: 7px; margin: 0;
          font-family: var(--serif); font-weight: 400; font-size: 20px; color: var(--ink);
        }
        .rv-kw-head h2 svg { color: var(--secondary-ink); }
        .rv-kw-close { color: var(--ink-faint); padding: 4px; border-radius: var(--r-sm); background: none; border: none; cursor: pointer; transition: color .12s, background .12s; }
        .rv-kw-close:hover { background: var(--paper-sunken); color: var(--ink); }
      `}</style>
    </aside>
  )
}
