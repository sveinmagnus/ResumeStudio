import { DEFAULT_VIEW_STYLE } from '../../../lib/views/viewStyle'
import { fontOptions } from '../../../lib/views/fonts'
import { neededFontInstalls } from '../../../lib/views/fontDetect'
import { getDefaultFonts } from '../../../lib/core/appPrefs'
import type { ViewStyle, Density, BodySize, PageMargin, DividerStyle, BulletStyle, SortMode } from '../../../../shared/types'
import { SORT_LABELS } from '../../../lib/editor/sectionSort'
import { RotateCcw, Download } from 'lucide-react'
import { Select } from './Select'
import { BULLET_STYLE_OPTIONS } from './styleOptions'
import { DefaultPartsEditor } from './PartsEditor'
import { CollapsibleSection } from '../../ui/CollapsibleSection'

// The view-wide item sort (overrides each section editor's order; a per-section
// sort override still wins). Same modes the per-section control offers.
const VIEW_SORT_OPTIONS: Array<[SortMode, string]> = (
  ['custom', 'alpha', 'start', 'start_asc', 'end', 'end_asc', 'date', 'date_asc'] as SortMode[]
).map((m) => [m, SORT_LABELS[m]])

// Font <select> options: "Inherit global default" first, then the catalog.
const FONT_SELECT_OPTIONS: Array<[string, string]> = [
  ['inherit', 'Inherit global default'],
  ...fontOptions().map((f): [string, string] => [f.id, f.label]),
]

/** Resolve a stored font value (possibly 'inherit') to a concrete catalog id. */
function effectiveFont(value: string | undefined, fallback: string): string {
  return !value || value === 'inherit' ? fallback : value
}

// ─── View styling controls ──────────────────────────────────────────────────
//
// Grouped as a section's own settings are — the DOCUMENT as a whole, then
// what applies to every SECTION, then how ITEMS are set — so a view-wide
// default and the per-section override that replaces it sit under the same
// heading in both places.

export function ViewStyleControls({ style, onChange }: { style: ViewStyle; onChange: (patch: Partial<ViewStyle>) => void }) {
  const resetAll = () => onChange({ ...DEFAULT_VIEW_STYLE })
  return (
    <>
      <div className="rv-vs-group" role="group" aria-label="Document">
        <span className="rv-group-head">Document</span>
        <div className="rv-vs-grid">
          <Select<BodySize>
            label="Body size"
            value={style.body_size}
            options={[
              ['small',  'Small (9pt)'],
              ['normal', 'Normal (11pt)'],
              ['large',  'Large (12pt)'],
            ]}
            onChange={(body_size) => onChange({ body_size })}
          />
          <Select<string>
            label="Heading font"
            value={style.heading_font ?? 'inherit'}
            options={FONT_SELECT_OPTIONS}
            onChange={(heading_font) => onChange({ heading_font })}
          />
          <Select<string>
            label="Body font"
            value={style.body_font ?? 'inherit'}
            options={FONT_SELECT_OPTIONS}
            onChange={(body_font) => onChange({ body_font })}
          />
          <Select<PageMargin>
            label="Page margins"
            value={style.page_margin}
            options={[
              ['tight',    'Tight'],
              ['normal',   'Normal'],
              ['generous', 'Generous'],
            ]}
            onChange={(page_margin) => onChange({ page_margin })}
          />
          <div className="rv-vs-field">
            <span className="rv-vs-label">Heading colour</span>
            <div className="rv-vs-color-row">
              <input
                type="color"
                className="rv-vs-color"
                aria-label="Heading colour"
                value={style.heading_color ?? style.accent_color}
                onChange={(e) => onChange({ heading_color: e.target.value })}
              />
              <input
                type="text"
                className="rv-vs-hex"
                aria-label="Heading colour hex value"
                value={style.heading_color ?? style.accent_color}
                onChange={(e) => {
                  const v = e.target.value.trim()
                  if (/^#[0-9a-fA-F]{6}$/.test(v)) onChange({ heading_color: v })
                }}
              />
            </div>
          </div>
          <div className="rv-vs-field">
            <span className="rv-vs-label">Accent colour</span>
            <div className="rv-vs-color-row">
              <input
                type="color"
                className="rv-vs-color"
                aria-label="Accent colour"
                value={style.accent_color}
                onChange={(e) => onChange({ accent_color: e.target.value })}
              />
              <input
                type="text"
                className="rv-vs-hex"
                aria-label="Accent colour hex value"
                value={style.accent_color}
                onChange={(e) => {
                  const v = e.target.value.trim()
                  if (/^#[0-9a-fA-F]{6}$/.test(v)) onChange({ accent_color: v })
                }}
              />
            </div>
          </div>
        </div>
      </div>
      <div className="rv-vs-group" role="group" aria-label="Sections">
        <span className="rv-group-head">Sections</span>
        <div className="rv-vs-grid">
          <Select<string>
            label="Section icon"
            value={style.section_icons ? 'on' : 'off'}
            options={[
              ['off', 'Hidden'],
              ['on', 'Show before headings'],
            ]}
            onChange={(v) => onChange({ section_icons: v === 'on' })}
          />
          <Select<string>
            label="Summary sections"
            value={style.tabulate ? 'on' : 'off'}
            options={[
              ['off', 'Summary (lines)'],
              ['on',  'Tabulated (columns)'],
            ]}
            onChange={(v) => onChange({ tabulate: v === 'on' })}
          />
          <Select<string>
            label="Summary columns"
            value={String(style.summary_columns ?? 1)}
            options={[['1', 'One column'], ['2', 'Two columns'], ['3', 'Three columns']]}
            onChange={(v) => onChange({ summary_columns: v === '1' ? undefined : Number(v) })}
          />
        </div>
      </div>
      <div className="rv-vs-group" role="group" aria-label="Items">
        <span className="rv-group-head">Items</span>
        <div className="rv-vs-grid">
          <Select<SortMode>
            label="Sort items"
            value={style.sort ?? 'custom'}
            options={VIEW_SORT_OPTIONS}
            onChange={(sort) => onChange({ sort: sort === 'custom' ? undefined : sort })}
          />
          <Select<Density>
            label="Density"
            value={style.density}
            options={[
              ['compact',  'Compact'],
              ['normal',   'Normal'],
              ['spacious', 'Spacious'],
            ]}
            onChange={(density) => onChange({ density })}
          />
          <Select<string>
            label="Item divider"
            value={style.item_divider === false ? 'off' : (style.divider_style ?? 'line')}
            options={[
              ['line',   'Full line'],
              ['short',  'Short line'],
              ['thick',  'Thick line'],
              ['dashed', 'Dashed'],
              ['dotted', 'Dotted'],
              ['double', 'Double'],
              ['space',  'Space only'],
              ['off',    'None'],
            ]}
            onChange={(v) => onChange(v === 'off'
              ? { item_divider: false }
              : { item_divider: true, divider_style: v as DividerStyle })}
          />
          <Select<string>
            label="Item bullets"
            value={style.item_bullets ? (style.bullet_style ?? 'disc') : 'off'}
            options={[['off', 'None'], ...BULLET_STYLE_OPTIONS]}
            onChange={(v) => onChange(v === 'off'
              ? { item_bullets: false }
              : { item_bullets: true, bullet_style: v as BulletStyle })}
          />
        </div>
      </div>
      {(() => {
        // Offer to install the chosen fonts that aren't guaranteed on the
        // machine, so Word (and the reader's copy) matches the preview.
        const g = getDefaultFonts()
        // Only for a font this computer doesn't already have (lib/views/fontDetect).
        const installs = neededFontInstalls([effectiveFont(style.heading_font, g.heading), effectiveFont(style.body_font, g.body)])
        if (!installs.length) return null
        return (
          <p className="rv-vs-fonthint">
            {installs.map((f) => (
              <a key={f.url} className="rv-vs-fontlink" href={f.url} target="_blank" rel="noopener noreferrer">
                <Download size={12} /> Install “{f.label}” so Word/PDF match
              </a>
            ))}
          </p>
        )
      })()}
      {/* The default item parts, by role: what every section takes its order,
          heading and bold from until it is arranged in its own settings. The
          date format and skill style live on their rows here. Folded until the
          view has been arranged: two sortable lists are the heaviest thing on
          this screen and most views never change them, and a closed fold
          mounts nothing. */}
      <div className="rv-vs-parts">
        <CollapsibleSection
          title={(
            <span className="rv-vs-parts-title">
              <strong>Default item parts</strong>
              <span className="rv-vs-parts-sub">The order, heading and bold of each item’s facts, for every section</span>
            </span>
          )}
          defaultOpen={!!(style.default_full_parts || style.default_summary_parts)}
        >
          <p className="rv-vs-parts-lede">
            Every section follows these until you arrange its own. The left list is for
            sections set to <strong>Summary</strong> or <strong>Tabulated</strong>, the right
            for sections set to <strong>Full</strong>. Hiding a role hides it
            everywhere; optional facts (team size, contact details…) are still switched on
            per section.
          </p>
          {/* One column per list — each editor renders more than one element
              (the full list carries its "details line" switch), so without a
              wrapper the grid lays those out as cells of their own. Summary
              first, as the section rows order their detail levels. */}
          <div className="rv-vs-parts-grid">
            <div className="rv-vs-parts-col">
              <DefaultPartsEditor mode="summary" style={style} onChange={onChange} />
            </div>
            <div className="rv-vs-parts-col">
              <DefaultPartsEditor mode="full" style={style} onChange={onChange} />
            </div>
          </div>
        </CollapsibleSection>
      </div>
      <button type="button" className="rv-vs-reset" onClick={resetAll}>
        <RotateCcw size={12} /> Reset to defaults
      </button>
    </>
  )
}
