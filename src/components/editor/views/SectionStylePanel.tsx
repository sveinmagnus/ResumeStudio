import type { SectionStyle, SectionDetail, Density, TagStyle, DividerStyle, SummaryLayout, FullLayout, DateFormat, BulletStyle, LocalizedString, SortMode } from '../../../types'
import { Sliders, RotateCcw } from 'lucide-react'
import { availableSortModes, SORT_LABELS } from '../../../lib/sectionSort'
import { extrasFor } from '../../../lib/sectionExtras'
import { renderKeyFor } from '../../../lib/viewSectionPlan'
import { ROLE_SEPARATOR_AND } from '../../../lib/viewStyle'
import { DualField } from '../../ui/DualField'

// Item-layout option lists, shared with the view-wide controls. "Org" is the
// item's organisation/role descriptor; "Date" its date or start–end range.
// Listed alphabetically by slot order, so Date → Title → Org (the default) leads.
export const SUMMARY_LAYOUT_OPTIONS: Array<[SummaryLayout, string]> = [
  ['date-title-org', 'Date → Title → Org'],
  ['date-org-title', 'Date → Org → Title'],
  ['org-title-date', 'Org → Title → Date'],
  ['org-date-title', 'Org → Date → Title'],
  ['title-org-date', 'Title → Org → Date'],
  ['title-date-org', 'Title → Date → Org'],
]
// Full-item layout: title-first vs. details-line-first, each with the date
// before or after the organisation. The description always follows the head.
export const FULL_LAYOUT_OPTIONS: Array<[FullLayout, string]> = [
  ['title-org-date', 'Title first (org, date)'],
  ['title-date-org', 'Title first (date, org)'],
  ['lead-org-date',  'Date/org first (org, date)'],
  ['lead-date-org',  'Date/org first (date, org)'],
]
export const DATE_FORMAT_OPTIONS: Array<[DateFormat, string]> = [
  ['month-year',     'Month Year (Mar 2021)'],
  ['year-month',     'Year Month (2021 Mar)'],
  ['month-year-num', 'Month/Year numeric (03/2021)'],
  ['year-month-num', 'Year/Month numeric (2021/03)'],
  ['year-only',      'Year only (2021)'],
]
// Bullet glyph options — the label shows the actual glyph so the picker is a
// visual preview. Shared with the view-wide controls.
export const BULLET_STYLE_OPTIONS: Array<[BulletStyle, string]> = [
  ['disc',   '• Dot'],
  ['dash',   '– Dash'],
  ['arrow',  '› Arrow'],
  ['square', '▪ Square'],
]

// Sections whose items actually render skill tags — the only place a per-section
// "Tag style" override is meaningful (see lib/sectionCatalog.ts: projects,
// key_qualifications and the Skills Showcase set `tags`).
const TAG_SECTIONS = new Set(['projects', 'key_qualifications', 'technology_categories'])

// The summary slots a view can set in bold, in the order the checkboxes show.
const BOLD_SLOT_OPTIONS: Array<['title' | 'org' | 'date', string]> = [
  ['title', 'Title'], ['org', 'Org'], ['date', 'Date'],
]
const DEFAULT_BOLD: Array<'title' | 'org' | 'date'> = ['title']

// How a project's roles are joined. 'custom' reveals a free-text field; any
// stored value that is not a preset reads as custom.
const ROLE_SEPARATOR_PRESETS: Array<[string, string]> = [
  [', ', 'Comma (A, B, C)'],
  [ROLE_SEPARATOR_AND, 'List with “and” (A, B and C — in the export language)'],
  [' / ', 'Slash (A / B)'],
  [' & ', 'Ampersand (A & B)'],
]

const anyLocale = (v: LocalizedString): boolean => Object.values(v).some((x) => (x ?? '').trim() !== '')

// ─── Detail toggle ──────────────────────────────────────────────────────────

/**
 * The section render mode as one 4-way control. 'tabulated' and 'summary' both
 * map to `detail:'summary'` — 'tabulated' additionally sets `style.tabulate`.
 * (The store keeps detail + tabulate separate; this is the UI presentation.)
 */
export type SectionMode = 'off' | 'tabulated' | 'summary' | 'full'
const MODE_OPTIONS: Array<[SectionMode, string]> = [
  ['off', 'Off'], ['tabulated', 'Tabulated'], ['summary', 'Summary'], ['full', 'Full'],
]

/**
 * Which render modes a section offers. The professional summary is a single
 * prose block (Off / Full only); the Skill Matrix is always a table (Off /
 * Tabulated only). Everything else offers all four.
 */
export function sectionModes(key: string): SectionMode[] {
  if (key === 'key_qualifications') return ['off', 'summary', 'full']
  if (key === 'skill_matrix') return ['off', 'tabulated']
  return ['off', 'tabulated', 'summary', 'full']
}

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

// ─── Per-section style panel (collapsed by default) ─────────────────────────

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
}

export function SectionStylePanel({ sectionKey, detail, style, onChange, onReset, hasStyle, sort, onSortChange }: SectionStylePanelProps) {
  const s: SectionStyle = style ?? {}
  const showTag = TAG_SECTIONS.has(sectionKey)
  const isSummary = detail === 'summary'
  // Tabulated is a summary variant; the short-description line is a plain-summary
  // feature (it's what separates the two modes), so it's hidden when tabulated.
  const isPlainSummary = isSummary && !s.tabulate
  const sortModes = availableSortModes(sectionKey)
  // Optional content groups, keyed on the RENDER section so a synthetic
  // section (promoted_projects) offers the same groups as the one it renders as.
  const extraGroups = extrasFor(renderKeyFor(sectionKey))
  const hasRoles = renderKeyFor(sectionKey) === 'projects'
  const bold = s.bold_slots ?? DEFAULT_BOLD
  const toggleBold = (slot: 'title' | 'org' | 'date', wanted: boolean) => {
    const next = BOLD_SLOT_OPTIONS.map(([k]) => k)
      .filter((k) => (k === slot ? wanted : bold.includes(k)))
    // Title-only is the default, so it is stored as absent.
    onChange({ bold_slots: next.length === 1 && next[0] === 'title' ? undefined : next })
  }
  const roleSepPreset = s.role_separator === undefined ? ', '
    : ROLE_SEPARATOR_PRESETS.some(([v]) => v === s.role_separator) ? s.role_separator : 'custom'
  const enabledExtras = new Set(s.extras ?? [])
  const toggleExtra = (key: string, wanted: boolean) => {
    const next = new Set(enabledExtras)
    if (wanted) next.add(key)
    else next.delete(key)
    // Stored in declaration order, not click order, so two views that enable
    // the same groups hold equal arrays.
    const keys = extraGroups.filter((g) => next.has(g.key)).map((g) => g.key)
    onChange({ extras: keys.length ? keys : undefined })
  }
  // Rendered inline whenever its section row is expanded — the row is the
  // collapse unit, so the overrides need no second click. They're almost always
  // what the user opened the row to adjust.
  return (
    <div className="rv-secstyle">
      <div className="rv-secstyle-header">
        <Sliders size={11} /> Style overrides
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
      <div className="rv-secstyle-body">
        {/* LEFT — CONTENT selection (what shows, its order, and the text). */}
        <div className="rv-secstyle-toggles">
          <div className="rv-sel">
            <span>Sort items</span>
            <select
              aria-label="Section item sort"
              value={sort}
              onChange={(e) => onSortChange(e.target.value as SortMode)}
            >
              {sortModes.map((m) => (
                <option key={m} value={m}>{SORT_LABELS[m]}</option>
              ))}
            </select>
          </div>
          {/* Tri-state: inherit the view-wide starred_only, or override it
              either way for this section. An explicit "All items" is a real
              choice inside a starred-only view, so it can't be a checkbox. */}
          <div className="rv-sel">
            <span>Show items</span>
            <select
              aria-label="Section item selection"
              value={s.starred_only === undefined ? '' : s.starred_only ? 'starred' : 'all'}
              onChange={(e) => onChange({
                starred_only: e.target.value === '' ? undefined : e.target.value === 'starred',
              })}
            >
              <option value="">— view default —</option>
              <option value="starred">Starred only</option>
              <option value="all">All items</option>
            </select>
          </div>
          {extraGroups.length > 0 && (
            <div className="rv-extras">
              <span className="rv-extras-head">Optional fields</span>
              {extraGroups.map((g) => (
                <label className="rv-toggle rv-extra" key={g.key}>
                  <input
                    type="checkbox"
                    checked={enabledExtras.has(g.key)}
                    onChange={(e) => toggleExtra(g.key, e.target.checked)}
                  />
                  <span>{g.label}<em>{g.hint}</em></span>
                </label>
              ))}
            </div>
          )}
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
              checked={!!s.hide_dates}
              onChange={(e) => onChange({ hide_dates: e.target.checked || undefined })}
            />
            <span>Hide dates</span>
          </label>
          <div className="rv-sel">
            <span>Date format</span>
            <select
              aria-label="Section date format"
              value={s.date_format ?? ''}
              onChange={(e) => onChange({ date_format: (e.target.value || undefined) as DateFormat | undefined })}
            >
              <option value="">— view default —</option>
              {DATE_FORMAT_OPTIONS.map(([v, label]) => (
                <option key={v} value={v}>{label}</option>
              ))}
            </select>
          </div>
          {/* Plain-summary only: where the item's short description sits. */}
          {isPlainSummary && (
            <div className="rv-sel">
              <span>Short description</span>
              <select
                aria-label="Section short-description placement"
                value={s.short_desc_line ?? ''}
                onChange={(e) => onChange({ short_desc_line: (e.target.value || undefined) as 'inline' | 'below' | undefined })}
              >
                <option value="">— view default (below) —</option>
                <option value="below">On its own line below</option>
                <option value="inline">Same line as the core info</option>
                <option value="off">Hidden</option>
              </select>
            </div>
          )}
          {hasRoles && (
            <div className="rv-sel">
              <span>Role separator</span>
              <select
                aria-label="Section role separator"
                value={roleSepPreset}
                onChange={(e) => {
                  const v = e.target.value
                  if (v === 'custom') onChange({ role_separator: ' og ' })
                  else onChange({ role_separator: v === ', ' ? undefined : v })
                }}
              >
                {ROLE_SEPARATOR_PRESETS.map(([v, label]) => (
                  <option key={v} value={v}>{label}</option>
                ))}
                <option value="custom">Custom text…</option>
              </select>
              {roleSepPreset === 'custom' && (
                <input
                  type="text"
                  className="rv-sep-input"
                  aria-label="Custom role separator"
                  maxLength={12}
                  value={s.role_separator ?? ''}
                  onChange={(e) => onChange({ role_separator: e.target.value })}
                  placeholder="e.g. “ og ”"
                />
              )}
            </div>
          )}
        </div>
        {/* RIGHT — VISUAL adjustments. Labelled by their visible span (not a
            wrapping <label>) so they don't collide with the identically-named
            view-wide controls in automated/AT queries. */}
        <div className="rv-secstyle-selects">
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
          {isSummary && (
            <fieldset className="rv-bold">
              <legend>Bold</legend>
              {BOLD_SLOT_OPTIONS.map(([k, label]) => (
                <label className="rv-toggle" key={k}>
                  <input
                    type="checkbox"
                    checked={bold.includes(k)}
                    onChange={(e) => toggleBold(k, e.target.checked)}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </fieldset>
          )}
          {/* Item layout — its options depend on the section's detail level:
              summary sections reorder the Title/Org/Date slots; full sections
              choose where the date/details block sits. */}
          {isSummary ? (
            <div className="rv-sel">
              <span>Item layout</span>
              <select
                aria-label="Section summary layout"
                value={s.summary_layout ?? ''}
                onChange={(e) => onChange({ summary_layout: (e.target.value || undefined) as SummaryLayout | undefined })}
              >
                <option value="">— view default —</option>
                {SUMMARY_LAYOUT_OPTIONS.map(([v, label]) => (
                  <option key={v} value={v}>{label}</option>
                ))}
              </select>
            </div>
          ) : (
            <div className="rv-sel">
              <span>Item layout</span>
              <select
                aria-label="Section item layout"
                value={s.date_position ?? ''}
                onChange={(e) => onChange({ date_position: (e.target.value || undefined) as FullLayout | undefined })}
              >
                <option value="">— view default —</option>
                {FULL_LAYOUT_OPTIONS.map(([v, label]) => (
                  <option key={v} value={v}>{label}</option>
                ))}
              </select>
            </div>
          )}
          {showTag && (
            <div className="rv-sel">
              <span>Tag style</span>
              <select
                aria-label="Section tag-style override"
                value={s.tag_style ?? ''}
                onChange={(e) => onChange({ tag_style: (e.target.value || undefined) as TagStyle | undefined })}
              >
                <option value="">— view default —</option>
                <option value="chips">Chips</option>
                <option value="inline">Inline list</option>
              </select>
            </div>
          )}
          <div className="rv-sel">
            <span>Item divider</span>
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
          <div className="rv-sel">
            <span>Item bullets</span>
            <select
              aria-label="Section item-bullet override"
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
        </div>
      </div>
      {!s.hide_heading && (
        <div className="rv-secstyle-heading">
          <DualField
            label="Custom heading (replaces the section title)"
            value={s.heading_text ?? {}}
            onChange={(v) => onChange({ heading_text: anyLocale(v) ? v : undefined })}
            placeholder="Leave blank to keep the default title"
          />
        </div>
      )}
    </div>
  )
}
