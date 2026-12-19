import { useState, useMemo, useRef, useEffect, useId, type ReactNode } from 'react'
import { useStore } from '../../../store/useStore'
import { DualField } from '../../ui/DualField'
import { confirmDialog } from '../../ui/ConfirmDialog'
import { isMissingTranslation, type RegistryFilter, type NamedItem } from '../useRegistryFilter'
import { TranslationPopover } from '../../ui/TranslationPopover'
import { resolve } from '../../../lib/core/locales'
import { fmtYearsMonths, splitMonths, monthsToYears, type ExperienceSummary } from '../../../lib/core/experience'
import type { Skill, LocalizedString } from '../../../../shared/types'
import { Plus, Combine, Filter as FilterIcon, Check, Search, X } from 'lucide-react'

/**
 * The free-text filter over a registry's names (every language) — what makes a
 * 300-skill registry navigable without scrolling. Display-only, like the
 * chips: it hides cards, never data, and is not remembered across visits.
 */
/** What a star means on a role or industry: a marker of its own, read by nothing else. */
export const REGISTRY_STAR_HINT = 'A starred entry is marked as featured in this registry.'

export function RegistrySearch({ query, onChange, noun, matched, total }: {
  query: string
  onChange: (q: string) => void
  /** Plural, lower-case: "skills". */
  noun: string
  matched: number
  total: number
}) {
  const id = useId()
  const active = query.trim() !== ''
  return (
    <div className="rs-wrap">
      <Search size={14} className="rs-icon" aria-hidden="true" />
      <label htmlFor={id} className="sr-only">Filter {noun} by name</label>
      <input
        id={id}
        type="search"
        className="rs-input"
        placeholder={`Filter ${noun} by name, in any language…`}
        value={query}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape' && active) { e.stopPropagation(); onChange('') } }}
        autoComplete="off"
        spellCheck={false}
      />
      {/* A live region must stay mounted to be announced; it is emptied, never removed. */}
      <span className="rs-count" role="status">{active ? `${matched} of ${total}` : ''}</span>
      {active && (
        <button type="button" className="rs-clear" onClick={() => onChange('')} aria-label="Clear the filter">
          <X size={13} />
        </button>
      )}
      <style>{`
        .rs-wrap {
          position: relative; display: flex; align-items: center; gap: 8px; margin-bottom: 10px;
        }
        .rs-icon { position: absolute; left: 10px; color: var(--ink-faint); pointer-events: none; }
        .rs-input {
          flex: 1; min-width: 0; padding: 8px 10px 8px 31px; font: inherit; font-size: 13.5px;
          color: var(--ink); background: var(--paper); border: 1px solid var(--line);
          border-radius: var(--r-md);
        }
        .rs-input:focus { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-wash); outline: none; }
        .rs-input::-webkit-search-cancel-button { display: none; }
        .rs-count { font-size: 12px; color: var(--ink-faint); white-space: nowrap; }
        .rs-clear {
          display: inline-flex; align-items: center; justify-content: center;
          width: 26px; height: 26px; padding: 0; border-radius: var(--r-sm); cursor: pointer;
          color: var(--ink-soft); background: transparent; border: 1px solid var(--line);
        }
        .rs-clear:hover { color: var(--accent); border-color: var(--accent); }
      `}</style>
    </div>
  )
}

/**
 * One filter chip. Declared at module level, not inside FilterBar: a component
 * created during render is a brand-new type on every render, so React unmounts
 * and remounts it rather than updating it — which resets any state it grows
 * later and throws away focus. Harmless for a stateless button today, and
 * exactly the kind of thing that stops being harmless quietly.
 */
export function FilterBtn({ value, label, count, filter, onChange }: {
  value: RegistryFilter
  label: string
  count: number
  filter: RegistryFilter
  onChange: (f: RegistryFilter) => void
}) {
  return (
    <button
      type="button"
      className={`fb-btn ${filter === value ? 'active' : ''}`}
      onClick={() => onChange(value)}
      aria-pressed={filter === value}
    >
      {label} <span className="fb-count">{count}</span>
    </button>
  )
}

export function FilterBar({
  filter, onChange, counts, extra,
}: {
  filter: RegistryFilter
  onChange: (f: RegistryFilter) => void
  counts: { all: number; unused: number; missing: number }
  /** Optional right-aligned controls (e.g. the Skills category selector). */
  extra?: ReactNode
}) {
  const chip = { filter, onChange }
  return (
    <div className="fb-wrap">
      <FilterIcon size={13} className="fb-icon" />
      <FilterBtn {...chip} value="all" label="All" count={counts.all} />
      <FilterBtn {...chip} value="unused" label="Unused" count={counts.unused} />
      <FilterBtn {...chip} value="missing-translation" label="Missing translation" count={counts.missing} />
      {extra && <div className="fb-extra">{extra}</div>}
      <style>{`
        .fb-wrap {
          display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-bottom: 14px;
          padding: 8px 10px; background: var(--paper-sunken); border-radius: var(--r-md);
        }
        .fb-extra { margin-left: auto; display: flex; align-items: center; gap: 6px; }
        .fb-icon { color: var(--ink-faint); margin-right: 2px; }
        .fb-btn {
          display: inline-flex; align-items: center; gap: 5px;
          padding: 5px 10px; font-size: 12.5px; font-weight: 600;
          color: var(--ink-soft); background: transparent;
          border: 1px solid transparent; border-radius: var(--r-sm);
          transition: color .12s, background .12s, border-color .12s, box-shadow .12s; cursor: pointer;
        }
        .fb-btn:hover { background: var(--paper-raised); }
        .fb-btn.active {
          background: var(--paper-raised); color: var(--accent);
          border-color: var(--accent);
        }
        .fb-count {
          font-size: 11px; font-weight: 700; padding: 1px 6px;
          border-radius: 999px; background: var(--paper-sunken); color: var(--ink-faint);
        }
        .fb-btn.active .fb-count { background: var(--accent-wash); color: var(--accent); }
      `}</style>
    </div>
  )
}

/**
 * Batch translation surface for the "Missing translation" filter: a compact
 * list of DualFields (name only — the one translatable registry field) so the
 * consultant can type/Copy translations for many entries without opening each
 * card. `missing` should come from useFrozenMissing so rows don't vanish on the
 * first keystroke; a **Show all** toggle swaps to `all` for reviewing/correcting
 * every translation. Any row can expand to the **full editor** in place
 * (`renderEditor`) — the quick DualField is replaced by the full body (which
 * still carries the name field), so nothing is lost.
 */
export function MissingTranslationList({ label, missing, all, onSet, renderEditor }: {
  label: string
  missing: NamedItem[]
  all: NamedItem[]
  onSet: (id: string, name: LocalizedString) => void
  renderEditor: (id: string) => ReactNode
}) {
  const primary = useStore((s) => s.primaryLocale)
  const secondary = useStore((s) => s.secondaryLocale)
  const [showAll, setShowAll] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const items = showAll ? all : missing

  return (
    <div className="mtl">
      <div className="mtl-toolbar">
        <label className="check-row mtl-toggle">
          <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
          Show all ({all.length})
        </label>
        <span className="mtl-note">
          {showAll
            ? `${missing.length} still missing a translation`
            : 'Type or Copy each secondary-language name. Completed rows stay (✓) until you switch filters.'}
        </span>
      </div>
      {items.length === 0 && (
        <div className="registry-empty">
          {showAll ? 'Nothing to show yet.' : 'No entries are missing a translation — toggle "Show all" to review everything.'}
        </div>
      )}
      {items.map((it) => {
        const done = !isMissingTranslation(it.name, primary, secondary)
        const open = openId === it.id
        return (
          <div key={it.id} className={`mtl-row ${done ? 'is-done' : ''} ${open ? 'is-open' : ''}`}>
            <div className="mtl-row-actions">
              {done && !open && <span className="mtl-done" role="status"><Check size={13} /> done</span>}
              <button type="button" className="mtl-open"
                onClick={() => setOpenId(open ? null : it.id)}
                aria-expanded={open}>
                {open ? 'Close editor' : 'Open full editor'}
              </button>
            </div>
            {open
              ? <div className="mtl-full">{renderEditor(it.id)}</div>
              : <DualField label={label} value={it.name} onChange={(v) => onSet(it.id, v)} />}
          </div>
        )
      })}
      <style>{`
        .mtl { margin-top: 4px; }
        .mtl-toolbar {
          display: flex; align-items: center; flex-wrap: wrap; gap: 8px 14px; margin-bottom: 12px;
        }
        .mtl-toggle { font-weight: 600; }
        .mtl-note { font-size: 12px; color: var(--ink-faint); }
        .mtl-row {
          position: relative; padding: 12px 14px 12px; margin-bottom: 8px;
          background: var(--paper-raised); border: 1px solid var(--line); border-radius: var(--r-md);
        }
        .mtl-row .df-wrap { margin-bottom: 0; }
        .mtl-row.is-done { border-color: var(--ok-ink); background: var(--ok-wash); }
        .mtl-row.is-open { background: var(--paper-sunken); }
        .mtl-row-actions {
          position: absolute; top: 10px; right: 12px; z-index: 1;
          display: flex; align-items: center; gap: 10px;
        }
        .mtl-done { display: inline-flex; align-items: center; gap: 3px; font-size: 11px; font-weight: 700; color: var(--ok-ink); }
        .mtl-open {
          font-size: 11.5px; font-weight: 600; color: var(--accent);
          padding: 3px 9px; border: 1px solid var(--line); border-radius: var(--r-sm);
          background: var(--paper); transition: color .12s, border-color .12s, background .12s;
        }
        .mtl-open:hover { border-color: var(--accent); background: var(--accent-wash); }
        /* Give the quick DualField room so its locale tags clear the actions. */
        .mtl-row:not(.is-open) .df-label { padding-right: 120px; }
      `}</style>
    </div>
  )
}

/**
 * The Skill/Role registry **category** control: a styled autocomplete bound to
 * the free-text category value. Unlike a native `<datalist>` it (a) stores the
 * raw text so spaces work while typing (trims only on blur), (b) renders a real
 * custom dropdown of existing categories, and (c) shows a distinct "New
 * category" row so it's obvious when you're creating one vs. picking an existing.
 */
export function CategoryField({ value, categories, onChange, ariaLabel }: {
  value: string | null
  categories: string[]
  onChange: (v: string | null) => void
  ariaLabel?: string
}) {
  // Local input state so spaces type freely; the store is updated only on
  // commit (pick / Enter / blur), which also keeps the suggestion list from
  // matching the in-progress text against the item's own (uncommitted) value.
  const [input, setInput] = useState(value ?? '')
  const [open, setOpen] = useState(false)
  const [hl, setHl] = useState(-1)
  const wrapRef = useRef<HTMLDivElement>(null)
  const focused = useRef(false)
  const listId = useId()

  // Re-seed from the external value when it changes and we're not editing
  // (e.g. the lightbox switches to a different item).
  useEffect(() => { if (!focused.current) setInput(value ?? '') }, [value])

  const q = input.trim().toLowerCase()
  const matches = useMemo(() => {
    return categories
      .map((c) => {
        const lc = c.toLowerCase()
        if (!q) return { c, s: 1 }
        if (lc === q) return { c, s: 0 }
        if (lc.startsWith(q)) return { c, s: 1 }
        if (lc.includes(q)) return { c, s: 2 }
        return { c, s: -1 }
      })
      .filter((x) => x.s >= 0)
      .sort((a, b) => a.s - b.s || a.c.localeCompare(b.c))
      .map((x) => x.c)
      .slice(0, 8)
  }, [categories, q])

  const exact = q.length > 0 && categories.some((c) => c.trim().toLowerCase() === q)
  const showAdd = q.length > 0 && !exact
  const rowCount = matches.length + (showAdd ? 1 : 0)

  const commit = (v: string) => {
    setInput(v)
    onChange(v.trim() || null)
    setOpen(false)
    setHl(-1)
  }

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setHl((h) => Math.min(rowCount - 1, h + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHl((h) => Math.max(-1, h - 1)) }
    else if (e.key === 'Enter' && open && hl >= 0) {
      e.preventDefault()
      if (hl < matches.length) commit(matches[hl])
      else if (showAdd) commit(input)
    } else if (e.key === 'Escape') { setOpen(false); setHl(-1) }
  }

  return (
    <div className="cf-wrap" ref={wrapRef}>
      <input
        type="text"
        className="pf-input"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open && rowCount > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        value={input}
        placeholder="Uncategorized"
        onChange={(e) => { setInput(e.target.value); setOpen(true); setHl(-1) }}
        onFocus={() => { focused.current = true; setOpen(true) }}
        // Commit (and trim) on blur. Option clicks preventDefault, so blur won't
        // fire before them; a genuine blur (Tab/click-away) commits the text.
        onBlur={() => { focused.current = false; commit(input) }}
        onKeyDown={onKey}
      />
      {open && rowCount > 0 && (
        <div className="cf-pop" role="listbox" id={listId}>
          {matches.map((c, i) => (
            <button key={c} type="button" role="option" aria-selected={i === hl}
              className={`cf-row ${i === hl ? 'is-hl' : ''}`}
              onMouseEnter={() => setHl(i)}
              onMouseDown={(e) => { e.preventDefault(); commit(c) }}>
              {c}
            </button>
          ))}
          {showAdd && (
            <button type="button" role="option" aria-selected={hl === matches.length}
              className={`cf-row cf-row-add ${hl === matches.length ? 'is-hl' : ''}`}
              onMouseDown={(e) => { e.preventDefault(); commit(input) }}>
              <Plus size={12} /> <span>New category <em>“{input.trim()}”</em></span>
            </button>
          )}
        </div>
      )}
      <style>{`
        .cf-wrap { position: relative; display: block; }
        .cf-pop {
          position: absolute; top: calc(100% + 4px); left: 0; right: 0; z-index: 30;
          background: var(--paper-raised); border: 1px solid var(--line-strong);
          border-radius: var(--r-sm); box-shadow: var(--shadow-md);
          max-height: 240px; overflow-y: auto; padding: 4px;
        }
        .cf-row {
          display: flex; align-items: center; gap: 6px; width: 100%; text-align: left;
          padding: 6px 10px; border-radius: var(--r-sm); font-size: 13px; color: var(--ink);
          background: transparent; transition: background .08s; cursor: pointer;
        }
        .cf-row.is-hl, .cf-row:hover { background: var(--accent-wash); }
        .cf-row-add {
          border-top: 1px solid var(--line); margin-top: 2px; padding-top: 8px;
          color: var(--accent); font-weight: 600; font-size: 12.5px;
        }
        .cf-row-add em { font-style: normal; font-weight: 500; }
      `}</style>
    </div>
  )
}

/**
 * Read-only computed experience + editable ± adjustment (years/months) + a
 * read-only total. Shared by the Skill and Role editors. The experience itself
 * is derived from assignments (`lib/core/experience.ts`) and can't be typed; the two
 * small inputs edit a single signed decimal-year offset value.
 */
export function ExperienceField({ summary, onChangeOffsetYears }: {
  summary: ExperienceSummary
  onChangeOffsetYears: (years: number) => void
}) {
  const yId = useId()
  const mId = useId()
  const adj = splitMonths(summary.adjustmentMonths)
  const setYM = (years: number, months: number) => onChangeOffsetYears(monthsToYears(years * 12 + months))
  return (
    <div className="exp-field" role="group" aria-label="Years of experience">
      <div className="exp-cell">
        <span className="pf-label">
          From assignments{summary.usesFallback ? ' *' : ''}
        </span>
        <span className="exp-value" aria-live="polite">{fmtYearsMonths(summary.computedMonths)}</span>
      </div>
      <div className="exp-cell exp-adjust">
        <span className="pf-label">Adjustment (±)</span>
        <div className="exp-ym">
          <input id={yId} className="pf-input exp-num" type="number" step={1} aria-label="Adjustment years"
            value={adj.years || 0} onChange={(e) => setYM(parseInt(e.target.value, 10) || 0, adj.months)} />
          <label htmlFor={yId} className="exp-unit">yr</label>
          <input id={mId} className="pf-input exp-num" type="number" step={1} aria-label="Adjustment months"
            value={adj.months || 0} onChange={(e) => setYM(adj.years, parseInt(e.target.value, 10) || 0)} />
          <label htmlFor={mId} className="exp-unit">mo</label>
        </div>
      </div>
      <div className="exp-cell">
        <span className="pf-label">Total experience</span>
        <span className="exp-value exp-total">{fmtYearsMonths(summary.totalMonths)}</span>
      </div>
      {summary.usesFallback && (
        <p className="exp-note">* No dated assignments yet — showing the imported figure. Link this to projects/employments to compute it from their dates.</p>
      )}
      <style>{`
        .exp-field {
          display: grid; grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 10px 16px; align-items: end; margin-bottom: 18px;
          padding: 12px 14px; background: var(--paper-sunken); border-radius: var(--r-md);
        }
        .exp-cell { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
        .exp-value { font-size: 15px; font-weight: 700; color: var(--ink); }
        .exp-total { color: var(--accent); }
        .exp-ym { display: flex; align-items: center; gap: 5px; }
        .exp-num { width: 3.5em; text-align: right; }
        .exp-unit { font-size: 12px; color: var(--ink-faint); font-weight: 600; }
        .exp-note {
          grid-column: 1 / -1; margin: 0; font-size: 11.5px; color: var(--ink-faint);
        }
      `}</style>
    </div>
  )
}

/**
 * Show the per-merge confirmation dialog. Returns true if the user accepted
 * AND the merge has a valid (different, both-present) source/target pair.
 */
export async function confirmMerge(
  kind: 'skill' | 'role' | 'industry',
  sourceId: string,
  targetId: string,
  registry: ReadonlyArray<{ id: string; name: LocalizedString }>,
  locale: string,
  refs: number,
): Promise<boolean> {
  if (!targetId || sourceId === targetId) return false
  const source = registry.find((x) => x.id === sourceId)
  const target = registry.find((x) => x.id === targetId)
  if (!source || !target) return false
  const sName = resolve(source.name, locale) || `(unnamed ${kind})`
  const tName = resolve(target.name, locale) || `(unnamed ${kind})`
  const plural = refs === 1 ? '' : 's'
  return confirmDialog({
    title: `Merge ${kind}`,
    message: `Merge "${sName}" into "${tName}"? This rewrites ${refs} reference${plural} and deletes "${sName}".`,
    confirmLabel: 'Merge', undoHint: true,
  })
}

export interface MergeOption { id: string; label: string }

export function MergeRow({
  kind, sourceId, allItems, onMerge,
}: {
  kind: 'skill' | 'role' | 'industry'
  sourceId: string
  allItems: MergeOption[]
  onMerge: (sourceId: string, targetId: string) => void
}) {
  if (allItems.length === 0) return null
  return (
    <div className="merge-row">
      <Combine size={13} />
      <span className="merge-label">Merge this {kind} into:</span>
      <select
        className="merge-sel"
        aria-label={`Merge this ${kind} into another`}
        defaultValue=""
        onChange={(e) => {
          const v = e.target.value
          // reset the select so the same target can be re-attempted if needed
          e.target.value = ''
          if (v) onMerge(sourceId, v)
        }}
      >
        <option value="">— pick a target —</option>
        {allItems
          .filter((x) => x.label.trim())
          .sort((a, b) => a.label.localeCompare(b.label))
          .map((x) => (
            <option key={x.id} value={x.id}>{x.label}</option>
          ))}
      </select>
      <style>{`
        .merge-row {
          display: flex; align-items: center; gap: 8px; margin-top: 14px;
          padding: 10px 12px; background: var(--accent-wash); border-radius: var(--r-sm);
          font-size: 12.5px; color: var(--accent);
        }
        .merge-label { font-weight: 600; }
        .merge-sel {
          flex: 1; padding: 5px 9px; border: 1px solid var(--accent);
          border-radius: var(--r-sm); background: #fff; font-size: 12.5px;
        }
      `}</style>
    </div>
  )
}

/**
 * Shared popover used by both CategorySkillChip and the ProjectsEditor's
 * project-skill chip. Edits the registry Skill's name — a thin wrapper over
 * the generic TranslationPopover.
 */
export function SkillTranslationPopover({
  skill, onClose, onChange,
}: {
  skill: Skill
  onClose: () => void
  onChange: (name: LocalizedString) => void
}) {
  return (
    <TranslationPopover
      title={`Edit “${Object.values(skill.name)[0] || 'skill'}” translation`}
      fieldLabel="Skill name"
      value={skill.name}
      footnote="Changes the registry — all references update."
      onClose={onClose}
      onChange={onChange}
    />
  )
}

export function RegistryStyles() {
  return (
    <style>{`
      .registry-note {
        font-size: 13.5px; color: var(--ink-soft); background: var(--paper-sunken);
        padding: 11px 15px; border-radius: var(--r-md); margin-bottom: 16px;
        border-left: 3px solid var(--accent);
      }
      .registry-empty {
        font-size: 13px; color: var(--ink-faint); font-style: italic;
        padding: 24px 16px; text-align: center;
        background: var(--paper-sunken); border-radius: var(--r-md); margin-bottom: 12px;
      }
      /* List / By-category view toggle */
      .reg-view-toggle { display: inline-flex; gap: 2px; padding: 3px; margin-bottom: 14px;
        background: var(--paper-sunken); border-radius: var(--r-md); }
      .rvt-btn {
        display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px;
        font-size: 12.5px; font-weight: 600; color: var(--ink-soft);
        border-radius: var(--r-sm); transition: color .12s, background .12s;
      }
      .rvt-btn:hover { color: var(--accent); }
      .rvt-btn.active { background: var(--paper); color: var(--accent); box-shadow: var(--shadow-sm); }
      .rcv-hint { border-left-color: var(--secondary-ink-text, var(--accent)); }
      /* Category view: grouped, compact, drag-to-recategorize */
      .rcv { display: flex; flex-direction: column; gap: 14px; margin-bottom: 12px; }
      /* No overflow: hidden here — the rename popover is absolutely positioned
         off the header and must be able to extend past the group's bottom
         edge (especially for an empty category, whose box is header-height
         only). The header's own border-radius keeps the rounded-corner look. */
      .rcv-group { border: 1px solid var(--line); border-radius: var(--r-md); }
      .rcv-head {
        display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 8px 7px 13px;
        font-size: 12px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase;
        color: var(--ink-soft); background: var(--paper-sunken);
        border-bottom: 1px solid var(--line); transition: background .12s, color .12s, box-shadow .12s;
        border-radius: var(--r-md) var(--r-md) 0 0;
      }
      .rcv-head-label { display: inline-flex; align-items: center; gap: 8px; }
      .rcv-head.is-over { background: var(--accent-wash); color: var(--accent); box-shadow: inset 0 0 0 2px var(--accent); }
      .rcv-head-actions { display: inline-flex; align-items: center; gap: 2px; flex-shrink: 0; }
      .rcv-head-rename {
        display: inline-grid; place-items: center; width: 20px; height: 20px;
        color: var(--ink-faint); border-radius: var(--r-sm); flex-shrink: 0;
        transition: color .12s, background .12s;
      }
      .rcv-head-rename:hover { color: var(--accent); background: var(--paper-raised); }
      .rcv-head-rename-input {
        font: inherit; font-weight: 600; padding: 2px 6px; min-width: 120px;
        border: 1px solid var(--accent); border-radius: var(--r-sm);
        background: var(--paper); color: var(--ink);
      }
      .rcv-head-move {
        display: grid; place-items: center; width: 24px; height: 24px; flex-shrink: 0;
        color: var(--ink-faint); border-radius: var(--r-sm);
        transition: color .12s, background .12s;
      }
      .rcv-head-move:hover:not(:disabled) { color: var(--accent); background: var(--paper-raised); }
      .rcv-head-move:disabled { opacity: .3; cursor: default; }
      .rcv-head-x {
        display: grid; place-items: center; width: 24px; height: 24px; flex-shrink: 0;
        color: var(--ink-faint); border-radius: var(--r-sm);
        transition: color .12s, background .12s;
      }
      .rcv-head-x:hover { color: #b91c1c; background: #fef2f2; }
      .rcv-count { font-weight: 700; color: var(--ink-faint); font-variant-numeric: tabular-nums; }
      /* Floating quick-select drop panel (shown while dragging a chip) */
      .rcv-drop-panel {
        position: fixed; top: 50%; right: 18px; transform: translateY(-50%);
        z-index: 60; width: 232px; max-height: 78vh; display: flex; flex-direction: column;
        background: var(--paper); border: 1px solid var(--line); border-radius: var(--r-md);
        box-shadow: var(--shadow-lg); overflow: hidden; animation: fadeIn .12s ease;
      }
      .rcv-drop-title {
        padding: 9px 12px; font-size: 11px; font-weight: 700; letter-spacing: .05em;
        text-transform: uppercase; color: var(--ink-faint);
        background: var(--paper-sunken); border-bottom: 1px solid var(--line);
      }
      .rcv-drop-list { overflow-y: auto; overscroll-behavior: contain; padding: 6px; display: flex; flex-direction: column; gap: 4px; }
      .rcv-drop-row {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        padding: 9px 11px; border-radius: var(--r-sm); font-size: 13px; font-weight: 600;
        color: var(--ink-soft); background: var(--paper-raised); border: 1px dashed var(--line);
        transition: color .12s, background .12s, border-color .12s, box-shadow .12s;
      }
      .rcv-drop-row.is-over {
        color: var(--accent); background: var(--accent-wash);
        border-color: var(--accent); border-style: solid; box-shadow: 0 0 0 2px var(--accent) inset;
      }
      .rcv-drop-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .rcv-chips { display: flex; flex-wrap: wrap; gap: 7px; padding: 12px 13px; min-height: 20px; }
      .rcv-empty-note { font-size: 12px; color: var(--ink-faint); font-style: italic; padding: 2px 0; }
      .rcv-chip-wrap { display: inline-flex; align-items: stretch; }
      /* Original dims in place while a DragOverlay copy follows the cursor. */
      .rcv-chip-wrap.is-dragging { opacity: .35; }
      .rcv-chip-wrap.is-dragging .rcv-chip { cursor: grabbing; }
      .rcv-chip {
        padding: 6px 12px; font-size: 13px; font-weight: 500; color: var(--ink);
        background: var(--paper-raised); border: 1px solid var(--line); border-radius: 16px;
        cursor: grab; touch-action: none; transition: color .12s, border-color .12s, background .12s;
      }
      /* The floating drag copy. */
      .rcv-chip-overlay {
        display: inline-flex; align-items: center; cursor: grabbing;
        border-color: var(--accent); color: var(--accent); background: #fff;
        box-shadow: var(--shadow-lg); transform: scale(1.03);
      }
      .rcv-chip:hover { border-color: var(--accent); color: var(--accent); background: var(--accent-wash); }
      .rcv-chip.has-x { border-top-right-radius: 0; border-bottom-right-radius: 0; border-right: none; }
      .rcv-chip-x {
        display: grid; place-items: center; width: 24px; flex-shrink: 0;
        color: var(--ink-faint); background: var(--paper-raised);
        border: 1px solid var(--line); border-left: none;
        border-top-right-radius: 16px; border-bottom-right-radius: 16px;
        transition: color .12s, background .12s;
      }
      .rcv-chip-x:hover { color: #b91c1c; background: #fef2f2; }
      /* Related-skill suggestions (F12 pt3) */
      .rsp {
        margin-bottom: 16px; padding: 11px 14px;
        background: var(--accent-wash); border: 1px solid var(--secondary-line, var(--line));
        border-radius: var(--r-md);
      }
      .rsp-label {
        display: inline-flex; align-items: center; gap: 6px;
        font-size: 12px; font-weight: 600; color: var(--accent);
        text-transform: uppercase; letter-spacing: .03em; margin-bottom: 8px;
      }
      .rsp-chips { display: flex; flex-wrap: wrap; gap: 7px; }
      .rsp-chip {
        display: inline-flex; align-items: stretch;
        border: 1px solid var(--accent); border-radius: 14px; overflow: hidden;
        background: var(--paper);
      }
      .rsp-add {
        display: inline-flex; align-items: center; gap: 4px;
        padding: 4px 9px; font-size: 12.5px; font-weight: 500; color: var(--accent);
        background: transparent; transition: background .12s;
      }
      .rsp-add:hover { background: var(--accent); color: #fff; }
      .rsp-x {
        display: grid; place-items: center; width: 22px;
        color: var(--ink-faint); border-left: 1px solid var(--line);
        transition: color .12s, background .12s;
      }
      .rsp-x:hover { color: #b91c1c; background: #fef2f2; }
      /* Auto-categorize panel */
      .acp {
        display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px;
        margin-bottom: 14px; padding: 10px 14px;
        background: var(--accent-wash); border: 1px solid var(--secondary-line, var(--line));
        border-radius: var(--r-md);
      }
      .acp-text {
        display: inline-flex; align-items: center; gap: 6px;
        font-size: 12.5px; color: var(--ink-soft); flex: 1 1 auto; min-width: 220px;
      }
      .acp-text svg { color: var(--accent); flex-shrink: 0; }
      .acp-done { color: var(--ok-ink, var(--accent)); }
      .acp-done svg { color: var(--ok-ink, var(--accent)); }
      .acp-btn {
        display: inline-flex; align-items: center; padding: 6px 14px;
        font-size: 12.5px; font-weight: 600; color: #fff; background: var(--accent);
        border-radius: var(--r-sm); transition: background .12s; flex-shrink: 0;
      }
      .acp-btn:hover { background: var(--accent-bright, var(--accent)); }
      /* Category filter dropdown (skills list view) */
      .skill-cat-filter { display: flex; align-items: center; gap: 8px; margin-bottom: 14px; }
      .scf-label { font-size: 12px; font-weight: 600; color: var(--ink-soft); }
      .scf-select {
        font: inherit; font-size: 13px; padding: 5px 8px;
        border: 1px solid var(--line); border-radius: var(--r-sm);
        background: var(--paper); color: var(--ink); max-width: 320px;
      }
      .scf-clear {
        font: inherit; font-size: 12.5px; font-weight: 500; padding: 5px 11px;
        border: 1px solid var(--line); border-radius: var(--r-sm);
        background: var(--paper); color: var(--ink-soft);
        transition: color .12s, border-color .12s, background .12s;
      }
      .scf-clear:hover { color: #b91c1c; border-color: #f2c2c2; background: #fef2f2; }
      /* .check-row, .sub-block/.sub-head and the .skill-chip-* family live in
         src/index.css (shared across editors — see the note there). */
      .usage-block { margin-top: 14px; padding: 12px 14px; background: var(--paper-sunken); border-radius: var(--r-md); }
      .usage-block.usage-empty { color: var(--ink-faint); font-size: 12.5px; }
      .usage-block.usage-empty strong { color: var(--ink-soft); font-weight: 700; margin-right: 4px; }
      .usage-head { font-size: 12px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: var(--ink-soft); margin-bottom: 8px; }
      .usage-sub { font-size: 11px; font-weight: 600; color: var(--ink-faint); text-transform: uppercase; letter-spacing: .04em; margin: 8px 0 4px; }
      .ur-row {
        display: flex; align-items: center; gap: 8px;
        width: 100%; text-align: left; padding: 6px 8px;
        border-radius: var(--r-sm); background: var(--paper-raised);
        border: 1px solid transparent; transition: color .12s, background .12s, border-color .12s, box-shadow .12s;
        font-size: 13px; color: var(--ink); margin-bottom: 4px;
      }
      .ur-row:hover { border-color: var(--accent); color: var(--accent); }
      .ur-icon { color: var(--ink-faint); display: grid; place-items: center; }
      .ur-row:hover .ur-icon { color: var(--accent); }
      .ur-label { flex: 1; }
    `}</style>
  )
}
