import { useId } from 'react'
import { DndContext, PointerSensor, KeyboardSensor, useSensor, useSensors, closestCenter, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy, useSortable, arrayMove } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Bold, Eye, EyeOff, GripVertical } from 'lucide-react'
import type { SectionStyle, ViewStyle, DateFormat, TagStyle } from '../../../types'
import { sectionParts, offered, type PartDef, type PartLayout } from '../../../lib/itemParts'
import { resolveSectionStyle, ROLE_SEPARATOR_AND } from '../../../lib/viewStyle'
import { DATE_FORMAT_OPTIONS } from './styleOptions'

const FOLD = '__fold'

/**
 * A section's item parts as one list: drag to order, drag the fold line to
 * choose what sits above it (the heading in a full item, line one of a
 * summary), the eye to show or hide, B for bold, and the part's own option
 * (date format, role separator, tag style) on its row.
 *
 * The list always shows the RESOLVED layout — the stored one, or the default
 * derived from the view's older settings — and the first edit stores it whole.
 * That is what lets a view saved before parts existed open here looking
 * exactly like what it renders.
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
  const headId = useId()
  const sp = sectionParts(renderKey)
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  if (!sp) return null

  const resolved = resolveSectionStyle(viewStyle, style, renderKey)
  const layout: PartLayout | null = mode === 'full' ? resolved.full_parts : resolved.summary_parts
  if (!layout) return null
  const defs = new Map(offered(sp, mode).map((d) => [d.key, d]))
  const parts = layout.parts.filter((p) => defs.has(p.key))
  const head = parts.filter((p) => p.head)
  const below = parts.filter((p) => !p.head)
  const ids = tabulated ? parts.map((p) => p.key) : [...head.map((p) => p.key), FOLD, ...below.map((p) => p.key)]

  const field = mode === 'full' ? 'full_parts' : 'summary_parts'
  // A full item's heading part is bold unless it says otherwise, so its bold
  // is stored either way; elsewhere bold is stored only when on.
  const write = (next: typeof parts) =>
    onChange({
      [field]: next.map((p) => ({
        key: p.key, show: p.show,
        bold: mode === 'full' && p.head ? p.bold : (p.bold || undefined),
        head: p.head || undefined,
      })),
    })

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    const order = arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id)))
    const fold = order.indexOf(FOLD)
    const byKey = new Map(parts.map((p) => [p.key, p]))
    const next = order.filter((k) => k !== FOLD).map((k) => {
      const p = byKey.get(k)!
      // In a grid the fold is not drawn, so a move keeps each part's side.
      if (tabulated) return p
      const head = order.indexOf(k) < fold
      // Crossing the fold in full mode takes on that side's weight: into the
      // heading reads as heading (bold), out of it as a detail (plain).
      return mode === 'full' && head !== p.head ? { ...p, head, bold: head } : { ...p, head }
    })
    // A block (description, highlights…) takes lines of its own: it can never
    // join the heading or the summary line.
    if (next.some((p) => p.head && defs.get(p.key)?.kind !== 'inline' && defs.get(p.key)?.kind !== 'lead')) return
    if (mode === 'full' && next.some((p) => p.head && defs.get(p.key)?.kind === 'lead')) return
    write(next)
  }

  // B is offered only where it changes the export: every inline part of a
  // summary line (and the skills a showcase line lists), and every inline part
  // of a full item in the standard shape — heading parts included, so a less
  // important part of the heading can drop to plain weight. A quote's
  // attribution and a language line have no bold.
  const shape = sp.shape ?? 'default'
  const canBold = (d: PartDef): boolean => mode === 'summary'
    ? d.kind === 'inline' || d.kind === 'tags'
    : shape === 'default' && d.kind === 'inline'
  // The switch only means something where there is a details line to move.
  const hasDetailsLine = shape === 'default' && sp.parts.some((d) => d.kind === 'inline' && !d.head)

  const update = (key: string, patch: Partial<(typeof parts)[number]>) =>
    write(parts.map((p) => (p.key === key ? { ...p, ...patch } : p)))

  const foldLabels = mode === 'full'
    ? { above: 'Heading', below: 'Below the heading' }
    : { above: 'Line 1 — the summary line', below: 'Line 2 — below it' }

  return (
    <div className="rv-parts">
      <span className="rv-parts-head" id={headId}>Item parts</span>
      {!tabulated && <span className="rv-parts-zone">{foldLabels.above}</span>}
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <ul className="rv-parts-list" aria-labelledby={headId}>
            {ids.map((id) => id === FOLD
              ? <FoldRow key={FOLD} label={foldLabels.below} />
              : (
                <PartRow
                  key={id}
                  def={defs.get(id)!}
                  part={parts.find((p) => p.key === id)!}
                  boldable={canBold(defs.get(id)!)}
                  style={style}
                  onShow={(show) => update(id, { show })}
                  onBold={(bold) => update(id, { bold })}
                  onOption={onChange}
                />
              ))}
          </ul>
        </SortableContext>
      </DndContext>
      {mode === 'full' && hasDetailsLine && (
        <label className="rv-toggle rv-parts-flip">
          <input
            type="checkbox"
            checked={layout.detailsFirst}
            onChange={(e) => onChange({ details_first: e.target.checked })}
          />
          <span>Details line above the heading</span>
        </label>
      )}
      <style>{`
        .rv-parts { display: flex; flex-direction: column; gap: 3px; font-size: 12px; color: var(--ink-soft); }
        .rv-parts-head { font-size: 11px; font-weight: 600; letter-spacing: .03em; text-transform: uppercase; color: var(--ink-faint); }
        .rv-parts-zone { font-size: 11px; color: var(--ink-faint); margin-top: 2px; }
        .rv-parts-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 3px; }
        .rv-part {
          display: flex; align-items: center; gap: 6px; padding: 2px 4px; min-height: 28px;
          border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--paper);
        }
        .rv-part.is-dragging { box-shadow: var(--shadow-md); position: relative; z-index: 2; }
        .rv-part.is-block .rv-part-name::after { content: ' (block)'; color: var(--ink-faint); font-size: 11px; }
        .rv-part-grip {
          display: grid; place-items: center; width: 20px; height: 22px; cursor: grab;
          color: var(--ink-faint); background: none; border: none; padding: 0; touch-action: none;
        }
        .rv-part-name { flex: 1; min-width: 0; color: var(--ink); }
        .rv-part.is-hidden .rv-part-name { color: var(--ink-faint); text-decoration: line-through; }
        .rv-part-opt {
          max-width: 9.5rem; font-size: 11px; padding: 1px 4px;
          border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--paper);
        }
        .rv-part-sep { width: 4.5rem; font-size: 11px; padding: 1px 4px; border: 1px solid var(--line); border-radius: var(--r-sm); }
        .rv-part-btn {
          display: grid; place-items: center; width: 24px; height: 22px; padding: 0;
          border: 1px solid transparent; border-radius: var(--r-sm); background: none;
          color: var(--ink-faint); cursor: pointer;
          transition: color .12s, background .12s, border-color .12s;
        }
        .rv-part-btn:hover { color: var(--accent); }
        .rv-part-btn[aria-pressed="true"] { color: var(--accent); background: var(--accent-wash); border-color: var(--accent); }
        .rv-part-btn.is-spacer { visibility: hidden; }
        .rv-fold {
          display: flex; align-items: center; gap: 6px; padding: 2px 4px; margin: 3px 0;
          font-size: 11px; color: var(--secondary-ink-text);
        }
        .rv-fold::before, .rv-fold::after { content: ''; flex: 1; border-top: 2px dashed var(--secondary-line); }
        .rv-parts-flip { margin-top: 6px; }
      `}</style>
    </div>
  )
}

function FoldRow({ label }: { label: string }) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: FOLD })
  return (
    <li ref={setNodeRef} className="rv-fold" style={{ transform: CSS.Transform.toString(transform), transition }}>
      <button type="button" className="rv-part-grip" aria-label="Move the fold line" {...attributes} {...listeners}>
        <GripVertical size={13} />
      </button>
      {label}
    </li>
  )
}

const ROLE_SEPS: Array<[string, string]> = [
  [', ', 'A, B'], [ROLE_SEPARATOR_AND, 'A and B'], [' / ', 'A / B'], [' & ', 'A & B'],
]

function PartRow({ def, part, boldable, style, onShow, onBold, onOption }: {
  def: PartDef
  part: { key: string; show: boolean; bold: boolean; head: boolean }
  boldable: boolean
  style: SectionStyle
  onShow: (show: boolean) => void
  onBold: (bold: boolean) => void
  onOption: (patch: SectionStyle) => void
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: def.key })
  const name = def.label
  const block = def.kind !== 'inline'
  const sepPreset = style.role_separator === undefined ? ', '
    : ROLE_SEPS.some(([v]) => v === style.role_separator) ? style.role_separator : 'custom'
  return (
    <li
      ref={setNodeRef}
      className={`rv-part${isDragging ? ' is-dragging' : ''}${part.show ? '' : ' is-hidden'}${block ? ' is-block' : ''}`}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      <button type="button" className="rv-part-grip" aria-label={`Move ${name}`} {...attributes} {...listeners}>
        <GripVertical size={13} />
      </button>
      <span className="rv-part-name">{name}</span>
      {def.option === 'date_format' && (
        <select className="rv-part-opt" aria-label={`${name} format`} value={style.date_format ?? ''}
          onChange={(e) => onOption({ date_format: (e.target.value || undefined) as DateFormat | undefined })}>
          <option value="">View default</option>
          {DATE_FORMAT_OPTIONS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        </select>
      )}
      {def.option === 'role_separator' && (
        <>
          <select className="rv-part-opt" aria-label={`${name} separator`} value={sepPreset}
            onChange={(e) => {
              const v = e.target.value
              onOption({ role_separator: v === 'custom' ? ' og ' : v === ', ' ? undefined : v })
            }}>
            {ROLE_SEPS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            <option value="custom">Custom…</option>
          </select>
          {sepPreset === 'custom' && (
            <input type="text" className="rv-part-sep" aria-label={`${name} custom separator`} maxLength={12}
              value={style.role_separator ?? ''} onChange={(e) => onOption({ role_separator: e.target.value })} />
          )}
        </>
      )}
      {def.option === 'tag_style' && (
        <select className="rv-part-opt" aria-label={`${name} style`} value={style.tag_style ?? ''}
          onChange={(e) => onOption({ tag_style: (e.target.value || undefined) as TagStyle | undefined })}>
          <option value="">View default</option>
          <option value="chips">Chips</option>
          <option value="inline">Inline list</option>
        </select>
      )}
      <button type="button" className="rv-part-btn" aria-pressed={!part.show}
        aria-label={`Hide ${name}`} title={part.show ? `Hide ${name}` : `Show ${name}`}
        onClick={() => onShow(!part.show)}>
        {part.show ? <Eye size={13} /> : <EyeOff size={13} />}
      </button>
      {boldable
        ? (
          <button type="button" className="rv-part-btn" aria-pressed={part.bold}
            aria-label={`Bold ${name}`} title={part.bold ? `${name} in bold` : `${name} not bold`}
            onClick={() => onBold(!part.bold)}>
            <Bold size={13} />
          </button>
        )
        : <span className="rv-part-btn is-spacer" aria-hidden="true" />}
    </li>
  )
}
