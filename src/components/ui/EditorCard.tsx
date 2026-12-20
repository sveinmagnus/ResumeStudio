import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useStore } from '../../store/useStore'
import { useShallow } from 'zustand/react/shallow'
import { useReorderGuard } from '../../store/useReorderGuard'
import { useAgentInbox } from '../../store/useAgentInbox'
import {
  ChevronDown, Star, Eye, EyeOff, ArrowUp, ArrowDown, Trash2, GripVertical,
} from 'lucide-react'
import type { SectionKey } from '../../../shared/types'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { confirmDialog } from './ConfirmDialog'
import { sanitizeRich } from '../../lib/core/richText'
import { deleteItemNote } from '../../lib/core/merge'

type ArraySection = SectionKey

interface EditorCardProps {
  section: ArraySection
  id: string
  title: string
  subtitle?: string
  meta?: string
  /**
   * Short structured facts shown under the subtitle (a country, a team size —
   * lib/editor/cardFacts), so a list can be scanned for them without opening cards.
   */
  facts?: readonly string[]
  /**
   * Full descriptive text shown in the COLLAPSED list view, below the title
   * row: the stored value itself (rich HTML or plain text), drawn with its
   * bold, italics and lists but compact paragraph spacing. No truncation — the
   * point is to let the user scan the full content while looking over the
   * list. Hidden when the card is open (the same text is being edited below).
   */
  preview?: string
  starred?: boolean
  disabled?: boolean
  canStar?: boolean
  canDisable?: boolean
  /**
   * The field the star toggles. A skill's star IS its highlight — the flag the
   * Skills Showcase reads — so the registry shares one control with every
   * other section instead of a second checkbox meaning the same thing.
   */
  starField?: 'starred' | 'is_highlighted'
  /** What starring and hiding mean here, where it is not a view's "starred only". */
  starHint?: string
  hideHint?: string
  /**
   * Whether to render the drag handle and wire up dnd-kit's sortable for
   * this card. Default true. Pass `false` from editors that intentionally
   * don't reorder (e.g. alphabetically-sorted Skills, References without a
   * sort_order field) so the grip doesn't lie about being draggable.
   */
  sortable?: boolean
  children: ReactNode
}

export function EditorCard({
  section, id, title, subtitle, meta, facts, preview, starred, disabled,
  canStar = true, canDisable = true, starField = 'starred', starHint, hideHint, sortable = true, children,
}: EditorCardProps) {
  const { open, setExpandedItem, updateItem, removeItem, reorderItem } = useStore(useShallow((s) => ({ open: s.expandedItemId === id, setExpandedItem: s.setExpandedItem, updateItem: s.updateItem, removeItem: s.removeItem, reorderItem: s.reorderItem })))
  const secondaryLocale = useStore((s) => s.secondaryLocale)
  const guard = useReorderGuard(section)
  // An AI agent added this and nobody has reviewed it yet (see AgentInbox).
  const byAgent = useAgentInbox((s) => s.unreviewed.has(id))

  // Scroll a newly-opened card into view. This matters when expansion is
  // triggered programmatically — jumping from a registry usage link, or the
  // Overview "needs attention" list — where the target card can be far down a
  // long (and re-sorted) list and would otherwise open off-screen, so the user
  // sees some other item at the top and thinks the wrong one opened.
  //
  // What must be visible is the title row (name, star, hide, delete), so the
  // card is aligned by its TOP, under the sticky header (scroll-margin-top),
  // and only when that row is off screen — a manual click on a visible card
  // does not move the page. `nearest` was wrong for an open card taller than
  // the window: it aligned the bottom edge and put the title far above view.
  const wasOpen = useRef(false)
  useEffect(() => {
    if (open && !wasOpen.current) {
      const el = document.querySelector<HTMLElement>(`[data-card-id="${id}"]`)
      if (el && typeof el.scrollIntoView === 'function') {
        const header = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--app-header-h')) || 0
        const top = el.getBoundingClientRect().top
        if (top < header || top > window.innerHeight - 60) el.scrollIntoView({ block: 'start', behavior: 'smooth' })
      }
    }
    wasOpen.current = open
  }, [open, id])
  // Two languages need the width to edit side by side, and the whole list
  // takes it, not only the open card: a collapsed preview held to the narrow
  // column wraps onto twice the lines the open card would. One language needs
  // neither (see the .ec-wide rule).
  const wide = !!secondaryLocale

  // useSortable is called unconditionally because hooks may not be
  // conditional. When `sortable` is false we still pay the (tiny) hook
  // cost, but we don't render the grip and we ignore the transform so the
  // card looks identical to its old static self.
  const {
    attributes, listeners, setNodeRef, transform, transition, isDragging, index, items,
  } = useSortable({ id })

  // Whether this card can actually move. `index`/`items` come from the
  // SortableContext, so they describe the list the user is LOOKING at — after
  // the type filter and after the expanded-card pin — which is what the arrows
  // act on. Deriving it from the raw section array instead would disagree with
  // the screen whenever a filter is on.
  //
  // Disabled rather than merely inert: pressing Move up on the top row used to
  // raise the "Switch to custom order?" prompt, and answering it rewrote
  // sort_order and dropped the section back to Custom without moving anything.
  // Only when this card is actually inside a SortableContext: outside one
  // `index` is -1 and `items` empty, which would read as "both ends at once"
  // and disable both arrows on a card that can still be reordered through the
  // store. Unknown position therefore means unchanged behaviour.
  // The displayed order, from the SortableContext this card sits in. Passed
  // to the store so a reorder is interpreted against the list on screen.
  const visibleIds = items.map(String)
  const placed = items.length > 0 && index >= 0
  const atStart = placed && index === 0
  const atEnd = placed && index === items.length - 1

  const style: React.CSSProperties = sortable
    ? { transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.5 : 1 }
    : {}

  return (
    <div
      ref={sortable ? setNodeRef : undefined}
      style={style}
      data-card-id={id}
      className={`ec ${open ? 'open' : ''} ${wide ? 'ec-wide' : ''} ${disabled ? 'is-disabled' : ''} ${isDragging ? 'is-dragging' : ''}`}
    >
      <div className="ec-head" onClick={() => setExpandedItem(id)}>
        {sortable && (
          <button
            className="ec-grip"
            {...attributes}
            {...listeners}
            onClick={(e) => e.stopPropagation()}
            title="Drag to reorder"
            aria-label="Drag handle"
          >
            <GripVertical size={15} />
          </button>
        )}
        <span className="ec-chev" aria-hidden="true"><ChevronDown size={17} /></span>
        {/* The title block is the keyboard/AT toggle: a real button carrying
            aria-expanded. The head div's onClick stays as a pointer-only
            convenience for the padding around it. */}
        <button
          type="button"
          className="ec-titles"
          aria-expanded={open}
          onClick={(e) => { e.stopPropagation(); setExpandedItem(id) }}
        >
          <span className="ec-title">
            {starred && <Star size={13} className="ec-star-ind" fill="currentColor" aria-hidden="true" />}
            {title || <span className="ec-untitled">Untitled</span>}
          </span>
          {subtitle && <span className="ec-subtitle">{subtitle}</span>}
          {facts && facts.length > 0 && <span className="ec-facts">{facts.join(' · ')}</span>}
          {byAgent && <span className="ec-agent">Added by an AI agent — not yet reviewed</span>}
        </button>
        {meta && <div className="ec-meta">{meta}</div>}
        <div className="ec-actions" onClick={(e) => e.stopPropagation()}>
          {canStar && (
            <button className={`ec-act ${starred ? 'on' : ''}`}
              title={starHint
                ? `${starred ? 'Starred — click to unstar' : 'Star this item'}. ${starHint}`
                : starred
                  ? 'Starred — click to unstar. A view set to “Starred items only” shows just the starred items.'
                  : 'Star this item — a view set to “Starred items only” shows just the starred items.'}
              aria-label={starred ? 'Unstar this item' : 'Star this item'} aria-pressed={!!starred}
              onClick={() => updateItem(section, id, { [starField]: !starred } as never)}>
              <Star size={15} fill={starred ? 'currentColor' : 'none'} />
            </button>
          )}
          {canDisable && (
            <button className={`ec-act ${disabled ? 'on-off' : ''}`}
              title={hideHint
                ? `${disabled ? 'Hidden — click to show again' : 'Shown — click to hide'}. ${hideHint}`
                : disabled
                  ? 'Hidden from every view and export — click to show again'
                  : 'Shown in views — click to hide from every view and export'}
              aria-label={disabled ? 'Show in all views' : 'Hide from all views'} aria-pressed={!!disabled}
              onClick={() => updateItem(section, id, { disabled: !disabled } as never)}>
              {disabled ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          )}
          {sortable && (
            <>
              <button className="ec-act" disabled={atStart}
                title={atStart ? 'Already first in this section' : 'Move up in this section'}
                aria-label="Move up in this section"
                onClick={() => guard(() => reorderItem(section, id, 'up', visibleIds))}><ArrowUp size={15} /></button>
              <button className="ec-act" disabled={atEnd}
                title={atEnd ? 'Already last in this section' : 'Move down in this section'}
                aria-label="Move down in this section"
                onClick={() => guard(() => reorderItem(section, id, 'down', visibleIds))}><ArrowDown size={15} /></button>
            </>
          )}
          <button className="ec-act ec-del" title="Delete this item from the resume" aria-label="Delete this item"
            onClick={() => void confirmDialog({
              title: 'Delete item?',
              // Read at click time: counting references for every card on
              // every store change would tax a 200-skill registry.
              message: deleteItemNote(useStore.getState().data, section, id),
              confirmLabel: 'Delete', danger: true, undoHint: true,
            }).then((ok) => { if (ok) removeItem(section, id) })}>
            <Trash2 size={15} />
          </button>
        </div>
      </div>
      {!open && preview && <RichPreview html={preview} onClick={() => setExpandedItem(id)} />}
      {open && <div className="ec-body">{children}</div>}

      <style>{`
        .ec {
          background: var(--paper-raised); border: 1px solid var(--line);
          border-radius: var(--r-md); margin-bottom: 10px; overflow: hidden;
          transition: box-shadow .2s, border-color .2s;
          /* Scrolling a card into view must clear the sticky header, or its title
             row (name, star, hide, delete) lands underneath it. AppHeader
             publishes its live height, which grows when the header wraps. */
          scroll-margin-top: calc(var(--app-header-h, 0px) + 12px);
        }
        .ec.open { box-shadow: var(--shadow-md); border-color: var(--line-strong); overflow: visible; }
        /* When editing in two languages, the card itself breaks out wider than
           the ~930px content column (up to the viewport) so each language column
           of the main description gets a comfortable width — WITHOUT any field
           overflowing the card. max(100%, …) never shrinks it below the normal
           column width (narrow viewports / the sidebar drawer stay normal); the
           cap keeps ultra-wide screens sane. overflow:visible (above) lets the
           chip translation popovers escape; nothing else exceeds the card. */
        .ec.ec-wide { width: min(1240px, max(100%, calc(100vw - 350px))); }
        .ec.is-disabled { opacity: .55; }
        .ec.is-dragging { box-shadow: var(--shadow-lg); border-color: var(--accent); z-index: 5; position: relative; }
        .ec-head {
          display: flex; align-items: center; gap: 8px; padding: 13px 15px; cursor: pointer;
        }
        .ec-head:hover { background: var(--paper-sunken); }
        .ec-grip {
          color: var(--ink-faint); cursor: grab; padding: 4px 2px;
          display: grid; place-items: center; touch-action: none;
        }
        .ec-grip:active { cursor: grabbing; }
        .ec-grip:hover { color: var(--accent); }
        .ec-chev { color: var(--ink-faint); transition: transform .2s; display: grid; place-items: center; }
        .ec.open .ec-chev { transform: rotate(180deg); }
        .ec-agent {
          align-self: flex-start; margin-top: 3px; font-size: 11px; font-weight: 600;
          padding: 1px 7px; border-radius: 8px; background: var(--warn-wash); color: var(--warn-ink);
        }
        .ec-titles {
          flex: 1; min-width: 0; text-align: left; padding: 0; cursor: pointer;
        }
        .ec-title {
          font-size: 15px; font-weight: 600; display: flex; align-items: center; gap: 7px;
          overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        }
        .ec-star-ind { color: var(--gold); flex-shrink: 0; }
        .ec-untitled { color: var(--ink-faint); font-weight: 400; font-style: italic; }
        .ec-subtitle { display: block; font-size: 12.5px; color: var(--ink-faint); margin-top: 1px; }
        .ec-facts { font-size: 12px; color: var(--ink-soft); }
        .ec-meta { font-size: 12px; color: var(--ink-faint); white-space: nowrap; font-variant-numeric: tabular-nums; }
        .ec-actions { display: flex; gap: 1px; }
        .ec-act {
          width: 30px; height: 30px; display: grid; place-items: center; border-radius: var(--r-sm);
          color: var(--ink-faint); transition: color .13s, background .13s, border-color .13s, box-shadow .13s;
        }
        .ec-act:hover:not(:disabled) { background: var(--paper); color: var(--ink); }
        .ec-act:disabled { opacity: .35; cursor: default; }
        .ec-act.on { color: var(--gold); }
        .ec-act.on-off { color: var(--accent); }
        .ec-del:hover { background: var(--accent-wash); color: var(--accent); }
        .ec-preview {
          padding: 0 18px 14px;
          font-size: 13px;
          line-height: 1.55;
          color: var(--ink-soft);
          cursor: pointer;
          overflow-wrap: anywhere;
        }
        /* Compact: a paragraph break is a small gap, not a blank line — the
           list is for scanning, the open card for reading. */
        .ec-preview p { margin: 0 0 .3em; }
        .ec-preview ul, .ec-preview ol { margin: 0 0 .3em; padding-left: 1.3em; }
        .ec-preview li { margin: 0; }
        .ec-preview > :last-child { margin-bottom: 0; }
        .ec-preview strong, .ec-preview b { color: var(--ink); font-weight: 600; }
        .ec-body {
          padding: 6px 18px 20px; border-top: 1px solid var(--line);
          animation: fadeIn .25s ease;
        }
      `}</style>
    </div>
  )
}

/**
 * Wraps a list section's items with an "add" button at BOTH the top and the
 * bottom, so the user never has to scroll back to the top to add another item.
 * The bottom button only appears once the list is non-empty — an empty section
 * shows a single top button, not two stacked ones. `SortableList` renders its
 * children through this when given `addLabel`/`onAdd`; flat (non-reorderable)
 * lists use it directly.
 */
export function AddButtons({
  label, onClick, hasItems, children,
}: { label: string; onClick: () => void; hasItems: boolean; children: ReactNode }) {
  return (
    <>
      <AddButton label={label} onClick={onClick} />
      {children}
      {hasItems && <AddButton label={label} onClick={onClick} />}
    </>
  )
}

export function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button className="add-btn" onClick={onClick}>
      + {label}
      <style>{`
        .add-btn {
          width: 100%; padding: 13px; margin-bottom: 10px;
          border: 1.5px dashed var(--line-strong);
          border-radius: var(--r-md); color: var(--ink-soft); font-weight: 600; font-size: 14px;
          transition: color .15s, background .15s, border-color .15s, box-shadow .15s; background: transparent;
        }
        .add-btn:hover { border-color: var(--accent); color: var(--accent); background: var(--accent-wash); }
      `}</style>
    </button>
  )
}

export function FieldRow({ children }: { children: ReactNode }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 14 }}>
      {children}
    </div>
  )
}

/**
 * The collapsed card's text with its formatting. The value is SANITISED here
 * before it reaches the DOM — the store can hold an untrusted import — and set
 * through a ref, as RichField does, rather than with dangerouslySetInnerHTML.
 */
function RichPreview({ html, onClick }: { html: string; onClick: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const clean = useMemo(() => sanitizeRich(html), [html])
  useLayoutEffect(() => {
    if (ref.current) ref.current.innerHTML = clean
  }, [clean])
  return <div ref={ref} className="ec-preview" onClick={onClick} />
}
