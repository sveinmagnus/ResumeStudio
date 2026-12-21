import { useId, useState } from 'react'
import { DndContext, DragOverlay, PointerSensor, KeyboardSensor, useSensor, useSensors, closestCenter, type DragEndEvent, type DragStartEvent } from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy, useSortable, arrayMove } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ArrowRightToLine, Bold, Eye, EyeOff, GripVertical, Italic, WrapText } from 'lucide-react'
import type { SectionStyle, ViewStyle, DateFormat, TagStyle, FullGroupId, SizeStep } from '../../../../shared/types'
import {
  sectionParts, offered, offeredRoles, normalizeRoles, defaultRoles,
  normalizeGroups, defaultGroups, FULL_GROUP_LABELS, DEFAULT_GROUP_SIZE,
  type PartDef, type PartLayout, type PartRole, type ResolvedGroup, quoteBlock,
  quoteParts, quoteChoice, withQuoteChoice, type QuoteText,
} from '../../../lib/views/itemParts'
import { assignRoleGroups, groupedIds, groupRowId, moveInGroups } from '../../../lib/views/partGroupsEdit'
import { resolveSectionStyle, deriveTokens, stepPt, withDefaults, ROLE_SEPARATOR_AND } from '../../../lib/views/viewStyle'
import { DATE_FORMAT_OPTIONS } from './styleOptions'
import { OptionMenu } from './OptionMenu'

const FOLD = '__fold'

/** One row of a list: what it is, and which per-row controls it gets. */
interface ListItem {
  key: string
  label: string
  /** Takes lines of its own: never above the fold (a summary's lead excepted). */
  block: boolean
  /** A summary's short description may sit on line one, trailing it. */
  lead?: boolean
  boldable: boolean
  option?: 'date_format' | 'role_separator' | 'tag_style' | 'team_format' | 'country_display' | 'link_lead'
}
interface ListSetting { key: string; show: boolean; bold: boolean; italic?: boolean; head: boolean; tab?: boolean; group?: FullGroupId; br?: boolean }

/** A size step's point size, for the Size menus (heading: from the item-heading size). */
type PtOf = (step: number, heading?: boolean) => number

const STEPS: readonly SizeStep[] = [-2, -1, 0, 1, 2]

/** A Size menu over the five steps, the default first (so the menu can mark a change). */
function SizeMenu({ name, value, def, ptOf, heading = false, disabled, onChange }: {
  name: string
  value: number
  def: SizeStep
  ptOf: PtOf
  heading?: boolean
  disabled?: boolean
  onChange: (v: SizeStep | undefined) => void
}) {
  const label = (s: number) => `${ptOf(s, heading)} pt${s === def ? ' (default)' : ''}`
  const options: Array<[string, string]> = [[String(def), label(def)], ...STEPS.filter((s) => s !== def).map((s): [string, string] => [String(s), label(s)])]
  return (
    <OptionMenu label="Size" name={`${name} size`} title="Text size, in steps from the view's body size"
      value={String(value)} options={options} disabled={disabled}
      onChange={(v) => { const n = Number(v) as SizeStep; onChange(n === def ? undefined : n) }} />
  )
}
/** The style fields a row's option reads and writes. */
interface OptionValues {
  date_format?: DateFormat; role_separator?: string; tag_style?: TagStyle
  team_format?: string; ongoing_label?: string; duration?: string
  country_display?: 'always' | 'foreign'
  link_lead?: string; link_bold?: boolean; link_italic?: boolean; link_lead_bold?: boolean; link_lead_italic?: boolean
}

/**
 * The draggable list itself, shared by a section's parts and the view-wide
 * role default: drag to order, drag the fold line to choose what sits above it
 * (the heading in a full item, line one of a summary), the eye to show or hide,
 * B for bold, and the row's own option.
 */
/** The part rows' look, shared by the plain and the grouped list. */
const PARTS_CSS = `
        .rv-parts { display: flex; flex-direction: column; gap: 3px; font-size: 12px; color: var(--ink-soft); }
        .rv-parts-head { font-size: 11px; font-weight: 600; letter-spacing: .03em; text-transform: uppercase; color: var(--ink-faint); }
        .rv-parts-zone { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; font-size: 11px; color: var(--ink-faint); margin-top: 2px; }
        .rv-parts-zone > span { flex: 1 1 auto; }
        .rv-parts-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 3px; }
        /* The buttons never wrap: they stay at the right of the first line, so
           every row's eye, bold and tab stop line up down the list. What wraps
           is the name and its options, inside .rv-part-main — a row with three
           date dropdowns moves them under the name instead of pushing the
           buttons onto a line of their own. */
        .rv-part {
          display: flex; align-items: flex-start; gap: 6px; padding: 2px 4px; min-height: 28px;
          border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--paper);
        }
        .rv-part.is-dragging { box-shadow: var(--shadow-md); position: relative; z-index: 2; }
        .rv-part.is-block .rv-part-name::after { content: ' (block)'; color: var(--ink-faint); font-size: 11px; }
        .rv-part-grip {
          display: grid; place-items: center; width: 20px; height: 22px; cursor: grab;
          color: var(--ink-faint); background: none; border: none; padding: 0; touch-action: none;
        }
        .rv-part-main { flex: 1 1 auto; min-width: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 2px 6px; min-height: 22px; }
        /* A floor before the options wrap: in a narrow column they drop to a
           line of their own rather than squeezing the name to a letter. */
        .rv-part-name { flex: 1 1 8rem; min-width: 0; color: var(--ink); line-height: 22px; }
        .rv-part-opts { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 6px; }
        .rv-part-tools { flex: none; display: flex; align-items: center; gap: 6px; }
        .rv-part.is-hidden .rv-part-name { color: var(--ink-faint); text-decoration: line-through; }
        .rv-part-opt {
          max-width: 9.5rem; font-size: 11px; padding: 1px 4px;
          border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--paper);
        }
        .rv-part-sep { width: 4.5rem; font-size: 11px; padding: 1px 4px; border: 1px solid var(--line); border-radius: var(--r-sm); }
        .rv-part-wording { width: 8rem; }
        /* The lead-in's own B and I, beside its wording menu. */
        .rv-part-look { display: inline-flex; gap: 2px; }
        .rv-fold {
          display: flex; align-items: center; gap: 6px; padding: 2px 4px; margin: 3px 0;
          font-size: 11px; color: var(--secondary-ink-text);
        }
        .rv-fold::before, .rv-fold::after { content: ''; flex: 1; border-top: 2px dashed var(--secondary-line); }
        .rv-parts-flip { margin-top: 6px; }
        /* Inactive in this mode: shown, greyed, not hidden. A token colour, never opacity (§6). */
        .rv-parts-zone.is-off, .rv-parts-flip.is-off { color: var(--ink-faint); cursor: default; }
        .rv-parts-note { margin: 2px 0 0; font-size: 11px; color: var(--ink-faint); }
      `

function PartList({ title, items, settings, mode, tabulated, opts, onWrite, onOption, defaultLabel, headSep, lineSizes, tabStops = false, quote = false }: {
  title: string
  items: ListItem[]
  settings: ListSetting[]
  mode: 'full' | 'summary'
  tabulated: boolean
  opts: OptionValues
  onWrite: (next: ListSetting[]) => void
  onOption: (patch: OptionValues) => void
  /** What an empty option select falls back to ("View default" / "App default"). */
  defaultLabel: string
  /** The heading separator control, beside the heading zone; absent where the
   *  section draws no separator of its own (a quote, the showcase's colon). */
  headSep?: { value: string | undefined; onChange: (v: string | undefined) => void }
  /** A summary list's Size menus for line one (beside the separator) and line two (on the fold). */
  lineSizes?: { line1: React.ReactNode; line2: React.ReactNode }
  /** Offer a tab stop after each line-one part (a section's summary list). */
  tabStops?: boolean
  /** A quote-shaped section: the quoted text leads when it sits above the fold. */
  quote?: boolean
}) {
  const headId = useId()
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const byKey = new Map(items.map((d) => [d.key, d]))
  const rows = settings.filter((p) => byKey.has(p.key))
  const ids = tabulated
    ? rows.map((p) => p.key)
    : [...rows.filter((p) => p.head).map((p) => p.key), FOLD, ...rows.filter((p) => !p.head).map((p) => p.key)]

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    const order = arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id)))
    const fold = order.indexOf(FOLD)
    const setting = new Map(rows.map((p) => [p.key, p]))
    const next = order.filter((k) => k !== FOLD).map((k) => {
      const p = setting.get(k)!
      // In a grid the fold is not drawn, so a move keeps each row's side.
      if (tabulated) return p
      const head = order.indexOf(k) < fold
      // Crossing the fold in full mode takes on that side's weight: into the
      // heading reads as heading (bold), out of it as a detail (plain).
      // A tab stop belongs to line one; leaving it drops the stop.
      const moved = head ? { ...p, head } : { ...p, head, tab: false }
      return mode === 'full' && head !== p.head ? { ...moved, bold: head } : moved
    })
    // A block (description, highlights…) takes lines of its own: it can never
    // join the heading or the summary line. A summary's short description can
    // — it then trails line one.
    if (next.some((p) => p.head && byKey.get(p.key)!.block && !(mode === 'summary' && byKey.get(p.key)!.lead))) return
    onWrite(next)
  }

  const update = (key: string, patch: Partial<ListSetting>) =>
    onWrite(rows.map((p) => (p.key === key ? { ...p, ...patch } : p)))

  const foldLabels = quote
    ? { above: 'Name line', below: 'After the name line' }
    : mode === 'full'
      ? { above: 'Heading', below: 'Below the heading' }
      : { above: 'Line 1 — the summary line', below: 'Line 2 — below it' }

  return (
    <div className="rv-parts">
      <span className="rv-parts-head" id={headId}>{title}</span>
      {/* In a grid every part is its own column: there is no line to fold
          and nothing between the parts, so the separator is shown inactive
          rather than hidden — the setting is still there for the line modes. */}
      <div className={`rv-parts-zone${tabulated ? ' is-off' : ''}`}>
        <span>{tabulated ? 'Columns — one per part' : foldLabels.above}</span>
        {headSep && (
          <WordingOption
            label="Separator" name={`${foldLabels.above} separator`}
            title={tabulated
              ? 'No effect in Tabulated mode — every part is its own column'
              : 'The mark between the parts of the heading line'}
            value={headSep.value} presets={HEAD_SEPS} customSeed=" ~ " defaultLabel={`${defaultLabel} (•)`} maxLength={12}
            disabled={tabulated}
            onChange={headSep.onChange}
          />
        )}
        {lineSizes?.line1}
      </div>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <ul className="rv-parts-list" aria-labelledby={headId}>
            {ids.map((id) => id === FOLD
              ? <FoldRow key={FOLD} label={foldLabels.below} extra={lineSizes?.line2} />
              : (
                <PartRow
                  key={id}
                  item={byKey.get(id)!}
                  part={rows.find((p) => p.key === id)!}
                  opts={opts}
                  defaultLabel={defaultLabel}
                  onShow={(show) => update(id, { show })}
                  onBold={(bold) => update(id, { bold })}
                  onItalic={(italic) => update(id, { italic })}
                  onTab={tabStops && !tabulated && rows.find((p) => p.key === id)?.head && byKey.get(id)!.boldable
                    ? (tab) => update(id, { tab })
                    : undefined}
                  onOption={onOption}
                />
              ))}
          </ul>
        </SortableContext>
      </DndContext>
      <style>{PARTS_CSS}</style>
    </div>
  )
}

/** Groups as stored: order and visibility always, a separator or size only when set. */
function storedGroups(groups: readonly ResolvedGroup[]) {
  return groups.map((g) => ({
    id: g.id, show: g.show,
    ...(g.sep !== undefined ? { sep: g.sep } : {}),
    ...(g.size !== DEFAULT_GROUP_SIZE[g.id] ? { size: g.size } : {}),
  }))
}

/**
 * A full item's parts in their groups (.claude/architecture/views-and-exports.md): each group a
 * header with a grip that moves the group and its parts together, its eye, its
 * size and (heading and details) its separator; the parts below it in order,
 * draggable within the group and into another. A block stays in Content; a
 * part dropped into a hidden group turns the group on, so it never silently
 * disappears.
 */
function GroupedPartList({ title, items, settings, groups, opts, onWrite, onOption, defaultLabel, headSepDefault, ptOf }: {
  title: string
  items: ListItem[]
  settings: ListSetting[]
  groups: ResolvedGroup[]
  opts: OptionValues
  onWrite: (parts: ListSetting[], groups: ResolvedGroup[]) => void
  onOption: (patch: OptionValues) => void
  defaultLabel: string
  /** The separator the heading falls back to (the section's or view's heading separator). */
  headSepDefault: string
  ptOf: PtOf
}) {
  const headId = useId()
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const byKey = new Map(items.map((d) => [d.key, d]))
  const rows = settings.filter((p) => byKey.has(p.key))
  const partsOf = (g: FullGroupId) => rows.filter((p) => p.group === g)
  const ids = groupedIds(rows, groups)

  // A dragged group carries its parts: they dim in place while a copy of the
  // whole group (header and parts) follows the pointer.
  const [dragging, setDragging] = useState<FullGroupId | null>(null)
  const onDragStart = ({ active }: DragStartEvent) =>
    setDragging(groups.find((g) => groupRowId(g.id) === String(active.id))?.id ?? null)
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragging(null)
    if (!over) return
    const moved = moveInGroups(rows, groups, String(active.id), String(over.id), (k) => !!byKey.get(k)?.block)
    if (moved) onWrite(moved.entries, moved.groups)
  }

  const update = (key: string, patch: Partial<ListSetting>) =>
    onWrite(rows.map((p) => (p.key === key ? { ...p, ...patch } : p)), groups)
  const setGroup = (id: FullGroupId, patch: Partial<ResolvedGroup>) =>
    onWrite(rows, groups.map((g) => (g.id === id ? { ...g, ...patch } : g)))

  return (
    <div className="rv-parts">
      <span className="rv-parts-head" id={headId}>{title}</span>
      <DndContext sensors={sensors} collisionDetection={closestCenter}
        onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setDragging(null)}>
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <ul className="rv-parts-list" aria-labelledby={headId}>
            {groups.map((g) => {
              const label = FULL_GROUP_LABELS[g.id]
              const parts = partsOf(g.id)
              return [
                <GroupRow
                  key={groupRowId(g.id)}
                  group={g}
                  label={label}
                  empty={!parts.length}
                  onShow={(show) => setGroup(g.id, { show })}
                  size={<SizeMenu name={`${label} group`} value={g.size} def={DEFAULT_GROUP_SIZE[g.id]} ptOf={ptOf}
                    heading={g.id === 'heading'} onChange={(v) => setGroup(g.id, { size: v ?? DEFAULT_GROUP_SIZE[g.id] })} />}
                  sep={g.id === 'content' ? null : (
                    <WordingOption
                      label="Separator" name={`${label} group separator`} title={`The mark between the parts of a ${label.toLowerCase()} line`}
                      value={g.sep} presets={HEAD_SEPS} customSeed=" ~ " maxLength={12}
                      defaultLabel={g.id === 'heading' ? `${defaultLabel} (${headSepDefault.trim()})` : 'Default (·)'}
                      onChange={(v) => setGroup(g.id, { sep: v })}
                    />
                  )}
                />,
                ...parts.map((p, i) => {
                  const item = byKey.get(p.key)!
                  return (
                    <PartRow
                      key={p.key}
                      item={item}
                      part={p}
                      carried={dragging === g.id}
                      opts={opts}
                      defaultLabel={defaultLabel}
                      onShow={(show) => update(p.key, { show })}
                      onBold={(bold) => update(p.key, { bold })}
                      onItalic={(italic) => update(p.key, { italic })}
                      onBreak={item.block ? undefined : i > 0 ? (br) => update(p.key, { br }) : null}
                      onOption={onOption}
                    />
                  )
                }),
              ]
            })}
          </ul>
        </SortableContext>
        <DragOverlay dropAnimation={null}>
          {dragging && (
            <div className="rv-group-carry" aria-hidden="true">
              <div className="rv-group">
                <GripVertical size={13} />
                <span className="rv-group-name">{FULL_GROUP_LABELS[dragging]}</span>
              </div>
              {partsOf(dragging).map((p) => (
                <div key={p.key} className={`rv-part${p.show ? '' : ' is-hidden'}`}>
                  <span className="rv-part-grip"><GripVertical size={13} /></span>
                  <span className="rv-part-name">{byKey.get(p.key)!.label}</span>
                </div>
              ))}
            </div>
          )}
        </DragOverlay>
      </DndContext>
      <style>{PARTS_CSS}</style>
      <style>{`
        .rv-group {
          display: flex; align-items: center; gap: 6px; padding: 2px 4px; margin-top: 6px; min-height: 28px;
          border-radius: var(--r-sm); background: var(--paper-sunken); color: var(--ink-soft); font-size: 11px;
        }
        .rv-group:first-child { margin-top: 0; }
        .rv-group.is-dragging { box-shadow: var(--shadow-md); position: relative; z-index: 2; }
        .rv-group-name { flex: 1 1 auto; font-weight: 600; text-transform: uppercase; letter-spacing: .03em; }
        .rv-group-empty { font-weight: 400; text-transform: none; letter-spacing: 0; color: var(--ink-faint); }
        .rv-group.is-hidden .rv-group-name { color: var(--ink-faint); text-decoration: line-through; }
        .rv-group-opts { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 6px; }
        /* The group being moved: its rows dim where they were; the copy under
           the pointer is the whole group, so it reads as one block in transit. */
        .rv-part.is-carried, .rv-group.is-dragging { opacity: .35; }
        .rv-group.is-dragging { box-shadow: none; }
        .rv-group-carry {
          display: flex; flex-direction: column; gap: 3px; padding: 4px;
          background: var(--paper); border: 1px solid var(--accent); border-radius: var(--r-md);
          box-shadow: var(--shadow-lg); cursor: grabbing;
        }
        .rv-group-carry .rv-group { margin-top: 0; }
      `}</style>
    </div>
  )
}

/** A group's header row: drag it to move the group and its parts; its own eye, size and separator. */
function GroupRow({ group, label, empty, onShow, size, sep }: {
  group: ResolvedGroup
  label: string
  empty: boolean
  onShow: (show: boolean) => void
  size: React.ReactNode
  sep: React.ReactNode
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: groupRowId(group.id) })
  return (
    <li
      ref={setNodeRef}
      className={`rv-group${group.show ? '' : ' is-hidden'}${isDragging ? ' is-dragging' : ''}`}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      <button type="button" className="rv-part-grip" aria-label={`Move ${label} group`} {...attributes} {...listeners}>
        <GripVertical size={13} />
      </button>
      <span className="rv-group-name">
        {label}{empty && <span className="rv-group-empty"> — empty, drop parts here</span>}
      </span>
      <div className="rv-group-opts">{size}{sep}</div>
      <button type="button" className="rv-part-btn" aria-pressed={!group.show}
        aria-label={`Hide ${label} group`} title={group.show ? `Hide the ${label} group` : `Show the ${label} group`}
        onClick={() => onShow(!group.show)}>
        {group.show ? <Eye size={13} /> : <EyeOff size={13} />}
      </button>
    </li>
  )
}

/**
 * A section's item parts. The list always shows the RESOLVED layout — the
 * section's own, the view's role default applied to this section, or the
 * default derived from the older settings — and the first edit stores it
 * whole. That is what lets a section opened here look exactly like what it
 * renders.
 */
export function PartsEditor({ renderKey, mode, tabulated, style, viewStyle, onChange }: {
  renderKey: string
  /** Which list: full items, or summary/tabulated lines. */
  mode: 'full' | 'summary'
  /** Tabulated: every shown part is a column, so there is no fold to draw. */
  tabulated: boolean
  style: SectionStyle
  viewStyle: ViewStyle
  onChange: (patch: SectionStyle) => void
}) {
  const sp = sectionParts(renderKey)
  if (!sp) return null
  const resolved = resolveSectionStyle(viewStyle, style, renderKey)
  const layout: PartLayout | null = mode === 'full' ? resolved.full_parts : resolved.summary_parts
  if (!layout) return null

  // A section whose Summary detail is drawn in the full shape (the profile, a
  // recommendation) edits its summary list as a full item: a heading, then
  // blocks — never a summary line with tab stops.
  const drawnFull = mode === 'full' || !!sp.summaryFromFull
  // B and I are offered wherever they change the export: every part of a
  // summary line or a full item, its blocks included, but never the long
  // description (rich text carries its own emphasis); in a quote, each part of
  // the name line. A language line has no emphasis.
  const shape = sp.shape ?? 'default'
  const canBold = (d: PartDef): boolean => drawnFull
    ? shape !== 'inline' && d.kind !== 'body' && (d.kind === 'inline' || shape === 'default')
    : d.kind === 'inline' || d.kind === 'tags' || d.kind === 'lead'
  const tokens = deriveTokens(resolved)
  const ptOf: PtOf = (step, heading = false) => stepPt(tokens, step, heading)

  // A quote's text is not a part you hide or drag: the section always quotes
  // something, so it gets its own two choices above the list instead.
  const quotes = shape === 'quote' ? quoteParts(renderKey, mode) : null
  const items: ListItem[] = offered(sp, mode).filter((d) => !quotes || !quoteBlock(sp, d)).map((d) => ({
    key: d.key, label: d.label, block: d.kind !== 'inline', lead: d.kind === 'lead',
    boldable: canBold(d), option: d.option,
  }))
  const field = mode === 'full' ? 'full_parts' : 'summary_parts'
  const quoteRows = layout.parts.filter((p) => { const d = sp.parts.find((x) => x.key === p.key); return !!d && quoteBlock(sp, d) })
  const choice = quotes ? quoteChoice(renderKey, layout.parts) : null
  // A full item's heading part is bold unless it says otherwise, so its bold
  // is stored either way; elsewhere (a quote's name line included) bold is
  // stored only when on.
  const write = (rows: ListSetting[]) => {
    const next = quotes ? [...quoteRows, ...rows.filter((r) => !quoteRows.some((q) => q.key === r.key))] : rows
    writeAll(quotes && choice ? withQuoteChoice(renderKey, next, choice) : next)
  }
  const writeAll = (next: ListSetting[]) => onChange({
    [field]: next.map((p) => ({
      key: p.key, show: p.show,
      bold: mode === 'full' && p.head && shape !== 'quote' ? p.bold : (p.bold || undefined),
      italic: p.italic || undefined,
      head: p.head || undefined,
      tab: (mode === 'summary' && p.head && p.tab) || undefined,
    })),
  })

  const quoteOptions: Array<[QuoteText, string]> = quotes
    ? [
        ...(quotes.body ? [['body', quotes.body.label] as [QuoteText, string]] : []),
        ...(quotes.lead ? [['lead', quotes.lead.label] as [QuoteText, string]] : []),
        ...(quotes.body && quotes.lead ? [['both', `${quotes.lead.label}, then ${quotes.body.label.toLowerCase()}`] as [QuoteText, string]] : []),
      ]
    : []
  const setQuote = (patch: Partial<NonNullable<typeof choice>>) => {
    if (!choice) return
    writeAll(withQuoteChoice(renderKey, layout.parts, { ...choice, ...patch }))
  }

  // A full item of the default shape is laid out in groups.
  if (mode === 'full' && layout.groups) {
    const writeGrouped = (parts: ListSetting[], groups: ResolvedGroup[]) => onChange({
      full_parts: parts.map((p) => ({
        key: p.key, show: p.show,
        bold: p.group === 'heading' ? p.bold : (p.bold || undefined),
        italic: !!p.italic,
        head: p.group === 'heading' || undefined,
        group: p.group,
        br: p.br || undefined,
      })),
      full_groups: storedGroups(groups),
    })
    return (
      <GroupedPartList
        title="Item parts"
        items={items}
        settings={layout.parts}
        groups={layout.groups}
        opts={style}
        defaultLabel="View default"
        onWrite={writeGrouped}
        onOption={onChange}
        headSepDefault={resolved.heading_separator}
        ptOf={ptOf}
      />
    )
  }
  const sizes = resolved.summary_sizes
  const setSize = (line: 'line1' | 'line2', v: SizeStep | undefined) =>
    onChange({ summary_sizes: { ...style.summary_sizes, [line]: v } })

  return (
    <>
      {choice && !tabulated && (
        <div className="rv-quote">
          <span className="rv-parts-head">Quote</span>
          <div className="rv-quote-opts">
            <OptionMenu label="Text" name="Quoted text" value={choice.text}
              options={quoteOptions} onChange={(v) => setQuote({ text: v as QuoteText })} />
            <OptionMenu label="Placement" name="Quote placement" value={choice.first ? 'first' : 'after'}
              options={[['first', 'Above the name'], ['after', 'Below the name']]}
              onChange={(v) => setQuote({ first: v === 'first' })} />
          </div>
          <p className="rv-parts-note">An item without the chosen text quotes the other one instead.</p>
          <style>{`.rv-quote { display: flex; flex-direction: column; gap: 3px; margin-bottom: 6px; }
            .rv-quote-opts { display: flex; flex-wrap: wrap; gap: 6px; }`}</style>
        </div>
      )}
      <PartList
        title="Item parts"
        items={items}
        settings={layout.parts}
        mode={drawnFull ? 'full' : mode}
        tabulated={tabulated}
        opts={style}
        defaultLabel="View default"
        onWrite={write}
        onOption={onChange}
        tabStops={!drawnFull}
        quote={shape === 'quote' && !tabulated}
        headSep={shape !== 'quote' && sp.sep !== ':'
          ? { value: style.heading_separator, onChange: (v) => onChange({ heading_separator: v }) }
          : undefined}
        lineSizes={!drawnFull && !tabulated ? {
          line1: <SizeMenu name="Line 1" value={sizes.line1} def={-1} ptOf={ptOf} onChange={(v) => setSize('line1', v)} />,
          line2: <SizeMenu name="Line 2" value={sizes.line2} def={-2} ptOf={ptOf} onChange={(v) => setSize('line2', v)} />,
        } : undefined}
      />
    </>
  )
}

const ROLE_OPTION: Partial<Record<PartRole, ListItem['option']>> = {
  date: 'date_format', role: 'role_separator', tags: 'tag_style',
}

/**
 * The view-wide default: one list of part ROLES (title, organisation, dates,
 * description…) that every section takes its order, fold and bold from until
 * it is arranged itself. Sections do not share parts, but every one of them
 * has these roles. Hiding a role hides it in every section; the optional facts
 * a section keeps off stay off — those are switched on per section.
 */
export function DefaultPartsEditor({ mode, style, onChange }: {
  mode: 'full' | 'summary'
  style: ViewStyle
  onChange: (patch: Partial<ViewStyle>) => void
}) {
  const roles = normalizeRoles(mode === 'full' ? style.default_full_parts : style.default_summary_parts, mode)
    ?? defaultRoles(mode, style)
  const tokens = deriveTokens(withDefaults(style))
  const ptOf: PtOf = (step, heading = false) => stepPt(tokens, step, heading)
  const items: ListItem[] = offeredRoles(mode).map((r) => ({
    key: r.role, label: r.label, block: r.block, lead: r.role === 'short',
    boldable: r.role !== 'body',
    option: ROLE_OPTION[r.role],
  }))
  const field = mode === 'full' ? 'default_full_parts' : 'default_summary_parts'
  const write = (next: ListSetting[]) => onChange({
    [field]: next.map((p) => ({
      role: p.key, show: p.show,
      bold: mode === 'full' && p.head ? p.bold : (p.bold || undefined),
      italic: p.italic || undefined,
      head: p.head || undefined,
    })),
  })
  if (mode === 'full') {
    const grouped = assignRoleGroups(roles)
    const groups = normalizeGroups(style.default_full_groups)
      ?? defaultGroups(style.default_details_first ?? (style.date_position ?? '').startsWith('lead'))
    return (
      <GroupedPartList
        title="Sections set to Full"
        items={items}
        settings={grouped.map((r) => ({ key: r.role, show: r.show, bold: r.bold, italic: r.italic, head: r.head, group: r.group, br: r.br }))}
        groups={groups}
        opts={style}
        defaultLabel="App default"
        onWrite={(parts, next) => onChange({
          default_full_parts: parts.map((p) => ({
            role: p.key, show: p.show,
            bold: p.group === 'heading' ? p.bold : (p.bold || undefined),
            italic: !!p.italic,
            head: p.group === 'heading' || undefined,
            group: p.group,
            br: p.br || undefined,
          })),
          default_full_groups: storedGroups(next),
        })}
        onOption={(patch) => onChange(patch as Partial<ViewStyle>)}
        headSepDefault={style.heading_separator ?? ' • '}
        ptOf={ptOf}
      />
    )
  }
  const sizes = style.default_summary_sizes ?? {}
  const setSize = (line: 'line1' | 'line2', v: SizeStep | undefined) =>
    onChange({ default_summary_sizes: { ...sizes, [line]: v } })
  return (
    <PartList
      // Named after the section detail levels they serve, which is how the
      // view editor's per-section toggle names them.
      title="Sections set to Summary or Tabulated"
      items={items}
      settings={roles.map((r) => ({ key: r.role, show: r.show, bold: r.bold, italic: r.italic, head: r.head }))}
      mode={mode}
      tabulated={false}
      opts={style}
      defaultLabel="App default"
      onWrite={write}
      onOption={(patch) => onChange(patch as Partial<ViewStyle>)}
      headSep={{ value: style.heading_separator, onChange: (v) => onChange({ heading_separator: v }) }}
      lineSizes={{
        line1: <SizeMenu name="Line 1" value={sizes.line1 ?? -1} def={-1} ptOf={ptOf} onChange={(v) => setSize('line1', v)} />,
        line2: <SizeMenu name="Line 2" value={sizes.line2 ?? -2} def={-2} ptOf={ptOf} onChange={(v) => setSize('line2', v)} />,
      }}
    />
  )
}

function FoldRow({ label, extra }: { label: string; extra?: React.ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: FOLD })
  return (
    <li ref={setNodeRef} className="rv-fold" style={{ transform: CSS.Transform.toString(transform), transition }}>
      <button type="button" className="rv-part-grip" aria-label="Move the fold line" {...attributes} {...listeners}>
        <GripVertical size={13} />
      </button>
      {label}
      {extra}
    </li>
  )
}

const HEAD_SEPS: Array<[string, string]> = [
  [' • ', 'A • B'], [' · ', 'A · B'], [' – ', 'A – B'], [' — ', 'A — B'],
  [' | ', 'A | B'], [', ', 'A, B'], [' / ', 'A / B'],
]

const ROLE_SEPS: Array<[string, string]> = [
  [', ', 'A, B'], [ROLE_SEPARATOR_AND, 'A and B'], [' / ', 'A / B'], [' & ', 'A & B'],
]

// Wording presets, labelled with examples (the export wording follows the
// view's export language — lib/export/exportStrings).
const TEAM_OPTIONS: Array<[string, string]> = [
  ['{team_of}', 'Team of 5'], ['{team_size}', 'Team size: 5'], ['{people}', '5 people'],
]
const LINK_LEAD_OPTIONS: Array<[string, string]> = [
  ['{read_more}', 'Read more: / Les mer:'], ['{more_info}', 'More information: / Mer informasjon:'],
]
const DURATION_OPTIONS: Array<[string, string]> = [
  ['off', 'No duration'], ['compact', '(3y 2m)'], ['mid', '(3 yrs 2 mths)'], ['full', '(3 years 2 months)'],
]
const ONGOING_OPTIONS: Array<[string, string]> = [
  ['{present}', '– Present / Nå'], ['{today}', '– Today / d.d.'], ['{ongoing}', '– Ongoing / Pågående'],
  ['{open}', '2021 – (open)'],
]

/**
 * A preset-or-your-own-text option: a select of presets plus Custom…, which
 * reveals a text field. Empty is "inherit" (the view's wording for a section,
 * the first preset for the view).
 */
function WordingOption({ label, name, title, value, presets, customSeed, defaultLabel, maxLength, disabled, onChange }: {
  /** The menu's short visible label. */
  label: string
  name: string
  title: string
  value: string | undefined
  presets: Array<[string, string]>
  customSeed: string
  defaultLabel: string
  /** The normaliser's cap for this wording (viewStyle). */
  maxLength: number
  disabled?: boolean
  onChange: (v: string | undefined) => void
}) {
  const preset = value === undefined ? '' : presets.some(([v]) => v === value) ? value : 'custom'
  return (
    <>
      <OptionMenu label={label} name={name} title={title} value={preset} disabled={disabled}
        options={[['', defaultLabel], ...presets, ['custom', 'Custom…']]}
        onChange={(v) => onChange(v === 'custom' ? customSeed : v === '' ? undefined : v)} />
      {preset === 'custom' && (
        <input type="text" disabled={disabled} className="rv-part-sep rv-part-wording" aria-label={`${name} custom text`} title={title}
          maxLength={maxLength} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />
      )}
    </>
  )
}

function PartRow({ item, part, carried, opts, defaultLabel, onShow, onBold, onItalic, onTab, onBreak, onOption }: {
  item: ListItem
  part: ListSetting
  /** Its group is being dragged: the row dims while the group's copy moves. */
  carried?: boolean
  opts: OptionValues
  defaultLabel: string
  onShow: (show: boolean) => void
  onBold: (bold: boolean) => void
  onItalic: (italic: boolean) => void
  /** Present where a tab stop after this part means something. */
  onTab?: (tab: boolean) => void
  /** A grouped list's "start a new line" toggle; null keeps its place empty (a group's first part). */
  onBreak?: ((br: boolean) => void) | null
  onOption: (patch: OptionValues) => void
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.key })
  const name = item.label
  // Empty is "inherit": the view's separator for a section, ', ' for the view.
  const sepPreset = opts.role_separator === undefined ? ''
    : ROLE_SEPS.some(([v]) => v === opts.role_separator) ? opts.role_separator : 'custom'
  return (
    <li
      ref={setNodeRef}
      className={`rv-part${isDragging ? ' is-dragging' : ''}${carried ? ' is-carried' : ''}${part.show ? '' : ' is-hidden'}${item.block ? ' is-block' : ''}`}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      <button type="button" className="rv-part-grip" aria-label={`Move ${name}`} {...attributes} {...listeners}>
        <GripVertical size={13} />
      </button>
      <div className="rv-part-main">
        <span className="rv-part-name">{name}</span>
        {item.option && (
          <div className="rv-part-opts">
            {item.option === 'date_format' && (
              <>
                <OptionMenu label="Format" name={`${name} format`} value={opts.date_format ?? ''}
                  options={[['', defaultLabel], ...DATE_FORMAT_OPTIONS]}
                  onChange={(v) => onOption({ date_format: (v || undefined) as DateFormat | undefined })} />
                <OptionMenu label="Duration" name={`${name} duration`} title="Write how long each item lasted after its dates"
                  value={opts.duration ?? ''} options={[['', defaultLabel], ...DURATION_OPTIONS]}
                  onChange={(v) => onOption({ duration: v || undefined })} />
                <WordingOption
                  label="Ongoing" name={`${name} ongoing`} title="How an ongoing end date reads"
                  value={opts.ongoing_label} presets={ONGOING_OPTIONS} customSeed="d.d." defaultLabel={defaultLabel} maxLength={24}
                  onChange={(v) => onOption({ ongoing_label: v })}
                />
              </>
            )}
            {item.option === 'country_display' && (
              <OptionMenu label="Shown" name={`${name} shown`}
                title="Print every country, or only those that are not your home country (Place of residence)"
                value={opts.country_display ?? ''} options={[['', 'Always'], ['foreign', 'Only if not home country']]}
                onChange={(v) => onOption({ country_display: v === 'foreign' ? 'foreign' : undefined })} />
            )}
            {item.option === 'team_format' && (
              <WordingOption
                label="Wording" name={`${name} wording`} title="How the team size reads — your own text uses {n} for the number"
                value={opts.team_format} presets={TEAM_OPTIONS} customSeed="{n} konsulenter" defaultLabel={defaultLabel} maxLength={40}
                onChange={(v) => onOption({ team_format: v })}
              />
            )}
            {item.option === 'role_separator' && (
              <>
                <OptionMenu label="Separator" name={`${name} separator`} value={sepPreset}
                  options={[['', defaultLabel], ...ROLE_SEPS, ['custom', 'Custom…']]}
                  onChange={(v) => onOption({ role_separator: v === 'custom' ? ' og ' : v === '' ? undefined : v })} />
                {sepPreset === 'custom' && (
                  <input type="text" className="rv-part-sep" aria-label={`${name} custom separator`} maxLength={12}
                    value={opts.role_separator ?? ''} onChange={(e) => onOption({ role_separator: e.target.value })} />
                )}
              </>
            )}
            {item.option === 'link_lead' && (
              <WordingOption
                label="Lead-in" name={`${name} lead-in`} title="Words printed before the link, e.g. “Read more:” — the presets follow the export language"
                value={opts.link_lead} presets={LINK_LEAD_OPTIONS} customSeed="Case study:" defaultLabel="None" maxLength={40}
                onChange={(v) => onOption({ link_lead: v })}
              />
            )}
            {item.option === 'link_lead' && opts.link_lead !== undefined && (
              <span className="rv-part-look" role="group" aria-label="Lead-in style">
                <button type="button" className="rv-part-btn" aria-pressed={!!opts.link_lead_bold}
                  aria-label="Bold lead-in" title={opts.link_lead_bold ? 'Lead-in in bold' : 'Lead-in not bold'}
                  onClick={() => onOption({ link_lead_bold: opts.link_lead_bold ? undefined : true })}>
                  <Bold size={12} />
                </button>
                <button type="button" className="rv-part-btn" aria-pressed={!!opts.link_lead_italic}
                  aria-label="Italic lead-in" title={opts.link_lead_italic ? 'Lead-in in italics' : 'Lead-in not italic'}
                  onClick={() => onOption({ link_lead_italic: opts.link_lead_italic ? undefined : true })}>
                  <Italic size={12} />
                </button>
              </span>
            )}
            {item.option === 'tag_style' && (
              <OptionMenu label="Style" name={`${name} style`} value={opts.tag_style ?? ''}
                options={[['', defaultLabel], ['chips', 'Chips'], ['inline', 'Inline list']]}
                onChange={(v) => onOption({ tag_style: (v || undefined) as TagStyle | undefined })} />
            )}
          </div>
        )}
      </div>
      <div className="rv-part-tools">
        <button type="button" className="rv-part-btn" aria-pressed={!part.show}
          aria-label={`Hide ${name}`} title={part.show ? `Hide ${name}` : `Show ${name}`}
          onClick={() => onShow(!part.show)}>
          {part.show ? <Eye size={13} /> : <EyeOff size={13} />}
        </button>
        {item.option === 'link_lead'
          ? (
            <>
              <button type="button" className="rv-part-btn" aria-pressed={!!opts.link_bold}
                aria-label={`Bold ${name}`} title={opts.link_bold ? `${name} in bold` : `${name} not bold`}
                onClick={() => onOption({ link_bold: opts.link_bold ? undefined : true })}>
                <Bold size={13} />
              </button>
              <button type="button" className="rv-part-btn" aria-pressed={!!opts.link_italic}
                aria-label={`Italic ${name}`} title={opts.link_italic ? `${name} in italics` : `${name} not italic`}
                onClick={() => onOption({ link_italic: opts.link_italic ? undefined : true })}>
                <Italic size={13} />
              </button>
            </>
          )
          : item.boldable
          ? (
            <>
              <button type="button" className="rv-part-btn" aria-pressed={part.bold}
                aria-label={`Bold ${name}`} title={part.bold ? `${name} in bold` : `${name} not bold`}
                onClick={() => onBold(!part.bold)}>
                <Bold size={13} />
              </button>
              <button type="button" className="rv-part-btn" aria-pressed={!!part.italic}
                aria-label={`Italic ${name}`} title={part.italic ? `${name} in italics` : `${name} not italic`}
                onClick={() => onItalic(!part.italic)}>
                <Italic size={13} />
              </button>
            </>
          )
          : (
            <>
              <span className="rv-part-btn is-spacer" aria-hidden="true" />
              <span className="rv-part-btn is-spacer" aria-hidden="true" />
            </>
          )}
        {onBreak === null && <span className="rv-part-btn is-spacer" aria-hidden="true" />}
        {onBreak && (
          <button type="button" className="rv-part-btn" aria-pressed={!!part.br}
            aria-label={`New line before ${name}`}
            title={part.br ? `${name} starts a new line of its group` : `${name} continues the line — click to start a new line`}
            onClick={() => onBreak(!part.br)}>
            <WrapText size={13} />
          </button>
        )}
        {onTab && (
          <button type="button" className="rv-part-btn" aria-pressed={!!part.tab}
            aria-label={`Tab stop after ${name}`}
            title={part.tab
              ? `Tab stop after ${name}: what follows starts in a column lined up across the items`
              : `No tab stop after ${name} — click to line up what follows across the items`}
            onClick={() => onTab(!part.tab)}>
            <ArrowRightToLine size={13} />
          </button>
        )}
      </div>
    </li>
  )
}
