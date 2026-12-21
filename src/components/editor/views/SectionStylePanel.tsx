import type { SectionStyle, SectionDetail, Density, DividerStyle, BulletStyle, LocalizedString, SortMode, ViewStyle, SectionNotePosition, SectionNoteAlign, SectionNoteSpace } from '../../../../shared/types'
import { Sliders, RotateCcw, Bold, Italic, AlignLeft, AlignCenter, AlignRight } from 'lucide-react'
import { OptionMenu } from './OptionMenu'
import { availableSortModes, SORT_LABELS } from '../../../lib/editor/sectionSort'
import { supportsViewOrder, VIEW_ORDER } from '../../../lib/views/viewOrder'
import { renderKeyFor } from '../../../lib/views/viewSectionPlan'
import { sectionParts } from '../../../lib/views/itemParts'
import { tabulatesNow, type SectionMode } from '../../../lib/views/sectionMode'
import { MATRIX_SORT_MODES, MATRIX_SORT_LABELS } from '../../../lib/views/skillMatrix'
import { lookup } from '../../../../shared/lookup'
import { localizedSectionHeading } from '../../../lib/core/sections'
import { DualField } from '../../ui/DualField'
import { PartsEditor } from './PartsEditor'
import { BULLET_STYLE_OPTIONS } from './styleOptions'

export { SUMMARY_LAYOUT_OPTIONS, FULL_LAYOUT_OPTIONS, DATE_FORMAT_OPTIONS, BULLET_STYLE_OPTIONS } from './styleOptions'

const anyLocale = (v: LocalizedString): boolean => Object.values(v).some((x) => (x ?? '').trim() !== '')

// ─── Section note toolbar ───────────────────────────────────────────────────

const NOTE_ALIGNS: Array<[SectionNoteAlign, string, typeof AlignLeft]> = [
  ['left', 'Align left', AlignLeft], ['center', 'Centre', AlignCenter], ['right', 'Align right', AlignRight],
]

/**
 * The note's look as one row of the part rows' small controls: bold, italic and
 * alignment as toggles, placement and spacing as compact menus — no full-width
 * selects. Alignment is left out beside the heading, where the note follows it.
 */
function NoteTools({ style: s, onChange }: { style: SectionStyle; onChange: (patch: Partial<SectionStyle>) => void }) {
  const italic = s.note_italic !== false
  const align = s.note_align ?? 'left'
  return (
    <div className="rv-note-tools" role="group" aria-label="Section note style">
      <button type="button" className="rv-part-btn" aria-pressed={!!s.note_bold} aria-label="Bold note"
        title={s.note_bold ? 'Note in bold' : 'Note not bold'}
        onClick={() => onChange({ note_bold: s.note_bold ? undefined : true })}>
        <Bold size={13} />
      </button>
      <button type="button" className="rv-part-btn" aria-pressed={italic} aria-label="Italic note"
        title={italic ? 'Note in italics' : 'Note not italic'}
        onClick={() => onChange({ note_italic: italic ? false : undefined })}>
        <Italic size={13} />
      </button>
      {s.note_position !== 'beside' && (
        <>
          <span className="rv-note-sep" aria-hidden="true" />
          {NOTE_ALIGNS.map(([v, label, Icon]) => (
            <button key={v} type="button" className="rv-part-btn" aria-pressed={align === v} aria-label={`${label} note`}
              title={label} onClick={() => onChange({ note_align: v === 'left' ? undefined : v })}>
              <Icon size={13} />
            </button>
          ))}
        </>
      )}
      <span className="rv-note-sep" aria-hidden="true" />
      <OptionMenu label="Placement" name="Section note placement" value={s.note_position ?? 'below'}
        options={[['below', 'Under the heading'], ['beside', 'Next to the heading'], ['after', 'Under the project list']]}
        onChange={(v) => onChange({ note_position: v === 'below' ? undefined : v as SectionNotePosition })} />
      <OptionMenu label="Space" name="Section note spacing" title="Space between the note and the items, scaled with the section's density"
        value={s.note_space ?? 'normal'}
        options={[['normal', 'Normal'], ['tight', 'Tight'], ['loose', 'Roomy']]}
        onChange={(v) => onChange({ note_space: v === 'normal' ? undefined : v as SectionNoteSpace })} />
    </div>
  )
}

// ─── Detail toggle ──────────────────────────────────────────────────────────

/**
 * The section render mode as one 4-way control over the stored detail +
 * tabulate pair (lib/views/sectionMode, which also says which modes a section
 * offers).
 */
const MODE_OPTIONS: Array<[SectionMode, string]> = [
  ['off', 'Off'], ['tabulated', 'Tabulated'], ['summary', 'Summary'], ['full', 'Full'],
]

export function DetailToggle({ value, onChange, modes }: { value: SectionMode; onChange: (m: SectionMode) => void; modes?: SectionMode[] }) {
  const shown = modes ? MODE_OPTIONS.filter(([m]) => modes.includes(m)) : MODE_OPTIONS
  return (
    <div className="rv-detail-toggle" role="radiogroup" aria-label="Section detail level">
      {shown.map(([mode, label]) => (
        <button
          key={mode}
          type="button"
          role="radio"
          aria-checked={value === mode}
          className={`rv-detail-opt ${value === mode ? 'is-active' : ''}`}
          onClick={() => onChange(mode)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

// ─── Per-section style panel ────────────────────────────────────────────────

interface SectionStylePanelProps {
  sectionKey: string
  detail: SectionDetail
  style: SectionStyle | undefined
  onChange: (patch: SectionStyle) => void
  onReset: () => void
  hasStyle: boolean
  /** This view's item sort for the section (default 'custom'). */
  sort: SortMode
  onSortChange: (mode: SortMode) => void
  /** The view's own style: the parts list derives its defaults from it. */
  viewStyle: ViewStyle
}

/**
 * A section's settings, from the outside in. On top, what applies to the
 * SECTION as a whole — its heading, page break, icon and summary columns —
 * side by side, with the custom heading under them. Below, in two columns,
 * how each ITEM is drawn: LEFT what an item is made of (the parts list —
 * order, fold, show/hide, bold, and each part's own option), RIGHT how the
 * items are ordered and set (sort, density, divider, bullets). Which items
 * appear is decided in the item list itself (`ShowItemsSelect`).
 *
 * Everything that describes ONE PART of an item lives on that part's row —
 * the date format on Dates, the separator on Roles, chips or a list on
 * Skills — so no setting elsewhere has to be matched to a part by name.
 */
export function SectionStylePanel({
  sectionKey, detail, style, onChange, onReset, hasStyle, sort, onSortChange, viewStyle,
}: SectionStylePanelProps) {
  const s: SectionStyle = style ?? {}
  const renderKey = renderKeyFor(sectionKey)
  const matrix = sectionKey === 'skill_matrix'
  // "Custom (this view)" only where a view can arrange the items by hand. The
  // matrix's rows are computed, so it has its own orders; a profile's
  // competencies print in the bundle's order, which the profile decides.
  const sortModes = matrix ? [...MATRIX_SORT_MODES]
    : [...availableSortModes(sectionKey), ...(supportsViewOrder(sectionKey) ? [VIEW_ORDER] : [])]
  const sortLabel = (m: SortMode) => (matrix ? lookup(MATRIX_SORT_LABELS, m, SORT_LABELS[m]) ?? SORT_LABELS[m] : SORT_LABELS[m])
  const showSort = sectionKey !== 'key_competencies'
  const hasParts = !!sectionParts(renderKey)
  const mode = detail === 'summary' ? 'summary' : 'full'
  // The grid draws no bullets and has no columns; Summary and Full lines do.
  // The view's "Aligned columns" counts too: a section without its own
  // setting follows it.
  const tabulatedNow = mode === 'summary' && tabulatesNow({ key: sectionKey, style }, viewStyle.tabulate)
  const gridNote = 'No effect in Tabulated mode — the items are rows of a grid'
  return (
    <div className="rv-secstyle">
      <div className="rv-secstyle-header">
        <Sliders size={11} /> Section settings
        {hasStyle && <span className="rv-secstyle-badge">custom</span>}
        {hasStyle && (
          <button
            type="button"
            className="rv-secstyle-reset"
            onClick={onReset}
            title="Use view defaults for this section"
          >
            <RotateCcw size={10} /> Reset
          </button>
        )}
      </div>

      <div className="rv-secstyle-whole" role="group" aria-label="Whole section">
        <span className="rv-group-head">Section</span>
        <div className="rv-secstyle-row">
          <div className="rv-secstyle-checks">
            <label className="rv-toggle">
              <input
                type="checkbox"
                checked={!!s.hide_heading}
                onChange={(e) => onChange({ hide_heading: e.target.checked || undefined })}
              />
              <span>Hide section heading</span>
            </label>
            <label className="rv-toggle">
              <input
                type="checkbox"
                checked={!!s.page_break_before}
                onChange={(e) => onChange({ page_break_before: e.target.checked || undefined })}
              />
              <span>Start on a new page</span>
            </label>
            {/* The matrix has no part list, so its last-used column keeps the
                one switch older views stored for dates. */}
            {matrix && (
              <label className="rv-toggle">
                <input
                  type="checkbox"
                  checked={!s.hide_dates}
                  onChange={(e) => onChange({ hide_dates: e.target.checked ? undefined : true })}
                />
                <span>Show the “last used” column</span>
              </label>
            )}
          </div>
          <div className="rv-sel">
            <span>Section icon</span>
            <select
              aria-label="Section icon override"
              value={s.show_icon === undefined ? '' : (s.show_icon ? 'on' : 'off')}
              onChange={(e) => {
                const v = e.target.value
                onChange({ show_icon: v === '' ? undefined : v === 'on' })
              }}
            >
              <option value="">— view default —</option>
              <option value="on">Show</option>
              <option value="off">Hide</option>
            </select>
          </div>
          {mode === 'summary' && !matrix && (
            <div className={`rv-sel${tabulatedNow ? ' is-off' : ''}`}
              title={tabulatedNow ? gridNote : 'Flow the items into side-by-side columns, reading down then across'}>
              <span>Summary columns</span>
              <select
                aria-label="Section summary columns"
                disabled={tabulatedNow}
                value={s.summary_columns === undefined ? '' : String(s.summary_columns)}
                onChange={(e) => onChange({ summary_columns: e.target.value === '' ? undefined : Number(e.target.value) })}
              >
                <option value="">— view default —</option>
                <option value="1">One column</option>
                <option value="2">Two columns</option>
                <option value="3">Three columns</option>
              </select>
            </div>
          )}
        </div>
        {s.page_break_before && (
          <label className="rv-toggle rv-toggle-sub">
            <input
              type="checkbox"
              checked={s.spill_fit !== false}
              onChange={(e) => onChange({ spill_fit: e.target.checked ? undefined : false })}
            />
            <span>
              Avoid a short last page before it — tighten the spacing of the sections
              above when only a few lines spill over (PDF exact, Word close)
            </span>
          </label>
        )}
        {!s.hide_heading && (
          <div className="rv-secstyle-heading">
            <DualField
              label="Custom heading (replaces the section title)"
              value={s.heading_text ?? {}}
              onChange={(v) => onChange({ heading_text: anyLocale(v) ? v : undefined })}
              placeholder={`Leave blank for the default heading — “${localizedSectionHeading(sectionKey, 'en')}” in English`}
            />
          </div>
        )}
        {sectionKey === 'promoted_projects' && (
          <div className="rv-secstyle-heading rv-secstyle-note">
            <DualField
              label="Section note (e.g. that full descriptions follow)"
              value={s.note_text ?? {}}
              onChange={(v) => onChange({ note_text: anyLocale(v) ? v : undefined })}
              placeholder="e.g. Full descriptions follow under Projects. Leave blank for no note."
            />
            <NoteTools style={s} onChange={onChange} />
          </div>
        )}
      </div>

      <div className={`rv-secstyle-body${hasParts ? '' : ' rv-secstyle-single'}`}>
        {hasParts && (
          <div className="rv-secstyle-parts">
            <PartsEditor
              renderKey={renderKey}
              mode={mode}
              tabulated={tabulatedNow}
              style={s}
              viewStyle={viewStyle}
              onChange={onChange}
            />
          </div>
        )}
        <div className="rv-secstyle-selects" role="group" aria-label="Items">
          <span className="rv-group-head">Items</span>
          {showSort && (
            <div className="rv-sel">
              <span>{matrix ? 'Sort rows' : 'Sort items'}</span>
              <select
                aria-label="Section item sort"
                value={sortModes.includes(sort) ? sort : 'custom'}
                onChange={(e) => onSortChange(e.target.value as SortMode)}
              >
                {sortModes.map((m) => (
                  <option key={m} value={m}>{sortLabel(m)}</option>
                ))}
              </select>
            </div>
          )}
          <div className="rv-sel">
            <span>Density</span>
            <select
              aria-label="Section density override"
              value={s.density ?? ''}
              onChange={(e) => onChange({ density: (e.target.value || undefined) as Density | undefined })}
            >
              <option value="">— view default —</option>
              <option value="compact">Compact</option>
              <option value="normal">Normal</option>
              <option value="spacious">Spacious</option>
            </select>
          </div>
          <div className="rv-sel">
            <span>{matrix ? 'Row divider' : 'Item divider'}</span>
            <select
              aria-label="Section item-divider override"
              value={s.item_divider === false ? 'off' : (s.divider_style ?? '')}
              onChange={(e) => {
                const v = e.target.value
                if (v === '') onChange({ item_divider: undefined, divider_style: undefined })
                else if (v === 'off') onChange({ item_divider: false, divider_style: undefined })
                else onChange({ item_divider: true, divider_style: v as DividerStyle })
              }}
            >
              <option value="">— view default —</option>
              <option value="off">None</option>
              <option value="line">Full line</option>
              <option value="short">Short line</option>
              <option value="thick">Thick line</option>
              <option value="dashed">Dashed</option>
              <option value="dotted">Dotted</option>
              <option value="double">Double</option>
              <option value="space">Space only</option>
            </select>
          </div>
          {!matrix && (
          <div className={`rv-sel${tabulatedNow ? ' is-off' : ''}`} title={tabulatedNow ? gridNote : undefined}>
            <span>Item bullets</span>
            <select
              aria-label="Section item-bullet override"
              disabled={tabulatedNow}
              value={s.item_bullets === undefined ? '' : (s.item_bullets ? (s.bullet_style ?? 'disc') : 'off')}
              onChange={(e) => {
                const v = e.target.value
                if (v === '') onChange({ item_bullets: undefined, bullet_style: undefined })
                else if (v === 'off') onChange({ item_bullets: false, bullet_style: undefined })
                else onChange({ item_bullets: true, bullet_style: v as BulletStyle })
              }}
            >
              <option value="">— view default —</option>
              <option value="off">None</option>
              {BULLET_STYLE_OPTIONS.map(([v, label]) => (
                <option key={v} value={v}>{label}</option>
              ))}
            </select>
          </div>
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * Which of a section's items the view shows: the view-wide "starred only", or
 * an override either way. It sits with the item list, because it decides what
 * the list's checkboxes can include. Tri-state, since an explicit "All items"
 * is a real choice inside a starred-only view.
 */
export function ShowItemsSelect({ style, onChange, defaultLabel = 'View default' }: {
  style: SectionStyle | undefined
  onChange: (patch: SectionStyle) => void
  /** What "no override" means for this section, when it is not the view's setting. */
  defaultLabel?: string
}) {
  const v = style?.starred_only
  return (
    <label className="rv-show-items">
      <span>Show</span>
      <select
        aria-label="Section item selection"
        value={v === undefined ? '' : v ? 'starred' : 'all'}
        onChange={(e) => onChange({
          starred_only: e.target.value === '' ? undefined : e.target.value === 'starred',
        })}
      >
        <option value="">{defaultLabel}</option>
        <option value="starred">Starred only</option>
        <option value="all">All items</option>
      </select>
    </label>
  )
}
