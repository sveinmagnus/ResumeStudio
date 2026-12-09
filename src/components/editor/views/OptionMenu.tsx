import { useEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'

/**
 * A part row's option as a compact menu button: a short fixed label ("Format",
 * "Ongoing") instead of a select showing the chosen value, so a row with three
 * options still fits on one line. The chosen value is in the accessible name
 * and the tooltip, and a dot marks a row whose option differs from its default.
 */
export function OptionMenu({ label, name, title, value, options, disabled, onChange }: {
  /** The short visible label. */
  label: string
  /** The accessible name's start, e.g. "Dates format". */
  name: string
  title?: string
  value: string
  /** [value, label] — the first is the default. */
  options: ReadonlyArray<readonly [string, string]>
  /** Shown but inactive: the option has no effect in the current mode. */
  disabled?: boolean
  onChange: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const current = options.find(([v]) => v === value)?.[1] ?? options[0]?.[1] ?? ''
  const isSet = value !== (options[0]?.[0] ?? '')

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div className="rv-optmenu" ref={ref}>
      <button
        type="button"
        className={`rv-optmenu-btn${isSet ? ' is-set' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        aria-label={`${name}: ${current}`}
        title={`${title ?? name}: ${current}`}
        onClick={() => setOpen((o) => !o)}
      >
        {label}<ChevronDown size={11} aria-hidden="true" />
      </button>
      {open && (
        <div className="rv-optmenu-pop" role="menu" aria-label={name}>
          {options.map(([v, l]) => (
            <button
              key={v}
              type="button"
              role="menuitemradio"
              aria-checked={v === value}
              data-value={v}
              className={`rv-optmenu-item${v === value ? ' is-on' : ''}`}
              onClick={() => { onChange(v); setOpen(false) }}
            >
              {l}
            </button>
          ))}
        </div>
      )}
      <style>{`
        .rv-optmenu { position: relative; flex-shrink: 0; }
        .rv-optmenu-btn {
          display: inline-flex; align-items: center; gap: 2px; padding: 1px 5px;
          font-size: 11px; color: var(--ink-soft); background: var(--paper);
          border: 1px solid var(--line); border-radius: var(--r-sm); cursor: pointer;
          transition: border-color .12s, color .12s;
        }
        .rv-optmenu-btn:hover { border-color: var(--accent); color: var(--accent); }
        .rv-optmenu-btn.is-set { color: var(--accent); border-color: var(--accent); background: var(--accent-wash); }
        .rv-optmenu-btn:disabled { color: var(--ink-faint); border-color: var(--line); background: var(--paper-sunken); cursor: default; }
        .rv-optmenu-pop {
          position: absolute; right: 0; top: calc(100% + 3px); z-index: 20; min-width: 10rem;
          background: var(--paper-raised); border: 1px solid var(--line-strong); border-radius: var(--r-sm);
          box-shadow: var(--shadow-md); padding: 3px; display: flex; flex-direction: column;
        }
        .rv-optmenu-item {
          text-align: left; font-size: 12px; padding: 4px 8px; border-radius: var(--r-sm);
          color: var(--ink); background: none; border: none; cursor: pointer; white-space: nowrap;
        }
        .rv-optmenu-item:hover { background: var(--paper-sunken); }
        .rv-optmenu-item.is-on { font-weight: 600; color: var(--accent); }
      `}</style>
    </div>
  )
}
