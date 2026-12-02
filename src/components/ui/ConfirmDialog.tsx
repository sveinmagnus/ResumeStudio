/**
 * Promise-based confirmation dialog — a branded replacement for window.confirm.
 *
 * Native confirm() can't be styled, and browsers offer a "prevent this page
 * from creating more dialogs" checkbox that silently disables it mid-session
 * (which would neuter a delete confirmation). This renders the app's own modal
 * instead, reusing useDialog (focus trap / Esc / focus restore).
 *
 * Imperative + self-portaling on purpose: call `await confirmDialog({…})` from
 * anywhere (event handlers, hooks) without threading a provider through the
 * tree — and it works in isolated component tests, which render a single
 * component with no app-level provider mounted.
 *
 *   if (await confirmDialog({ message: 'Delete this?', danger: true })) { … }
 */
import { useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { useDialog } from './useDialog'

export interface ConfirmOptions {
  /** Heading. Defaults to "Are you sure?". */
  title?: string
  /** Body text. Required — this is the actual question. */
  message: string
  /** Confirm-button label. Defaults to "Confirm". */
  confirmLabel?: string
  /** Cancel-button label. Defaults to "Cancel". */
  cancelLabel?: string
  /** Red confirm button for destructive actions. */
  danger?: boolean
  /** Append "You can undo this with Ctrl+Z." — for reversible store mutations. */
  undoHint?: boolean
}

/** One option of a confirmation that also asks HOW (see `confirmChoiceDialog`). */
export interface ConfirmChoice { value: string; label: string; disabled?: boolean }

interface ChoiceOptions extends ConfirmOptions {
  /** Radio options shown under the message; the confirmed value is returned. */
  choices: ConfirmChoice[]
  /** Accessible name of the radio group. */
  choiceLabel: string
  /** Initially selected value. Defaults to the first enabled option. */
  defaultChoice?: string
}

function ConfirmModal({ opts, onChoice }: {
  opts: ConfirmOptions & Partial<Pick<ChoiceOptions, 'choices' | 'choiceLabel' | 'defaultChoice'>>
  onChoice: (ok: boolean, value?: string) => void
}) {
  const ref = useDialog<HTMLDivElement>(() => onChoice(false))
  const [picked, setPicked] = useState(
    () => opts.defaultChoice ?? opts.choices?.find((c) => !c.disabled)?.value,
  )
  const title = opts.title ?? 'Are you sure?'
  const message = opts.undoHint ? `${opts.message} You can undo this with Ctrl+Z.` : opts.message
  return (
    <div className="confirm-overlay" role="dialog" aria-modal="true" aria-label={title} onClick={() => onChoice(false)}>
      <div className="confirm-modal" ref={ref} onClick={(e) => e.stopPropagation()}>
        <h2 className="confirm-title">{title}</h2>
        <p className="confirm-message">{message}</p>
        {opts.choices && (
          <fieldset className="confirm-choices">
            <legend className="sr-only">{opts.choiceLabel}</legend>
            {opts.choices.map((c) => (
              <label key={c.value} className={`confirm-choice${c.disabled ? ' is-disabled' : ''}`}>
                <input
                  type="radio" name="confirm-choice" value={c.value} disabled={c.disabled}
                  checked={picked === c.value} onChange={() => setPicked(c.value)}
                />
                <span>{c.label}</span>
              </label>
            ))}
          </fieldset>
        )}
        <div className="confirm-actions">
          <button className="confirm-cancel" onClick={() => onChoice(false)}>
            {opts.cancelLabel ?? 'Cancel'}
          </button>
          <button
            className={`confirm-ok${opts.danger ? ' confirm-danger' : ''}`}
            data-autofocus
            disabled={!!opts.choices && picked === undefined}
            onClick={() => onChoice(true, picked)}
          >
            {opts.confirmLabel ?? 'Confirm'}
          </button>
        </div>
      </div>

      <style>{`
        .confirm-overlay {
          position: fixed; inset: 0; background: rgba(15, 23, 42, .45);
          display: flex; align-items: center; justify-content: center;
          z-index: 200; padding: 24px; animation: fadeIn .15s ease;
        }
        .confirm-modal {
          background: var(--paper); border-radius: var(--r-lg);
          box-shadow: var(--shadow-lg); width: 100%; max-width: 420px;
          padding: 22px 24px; animation: fadeUp .2s ease;
        }
        .confirm-title { font-size: 17px; font-weight: 600; margin-bottom: 8px; }
        .confirm-message { font-size: 13.5px; color: var(--ink-soft); line-height: 1.55; white-space: pre-line; }
        .confirm-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 20px; }
        .confirm-cancel {
          padding: 9px 16px; border-radius: var(--r-md); font-size: 13px; font-weight: 600;
          border: 1.5px solid var(--line-strong); color: var(--ink-soft);
          transition: color .13s, background .13s, border-color .13s, box-shadow .13s;
        }
        .confirm-cancel:hover { background: var(--paper-sunken); color: var(--ink); }
        .confirm-ok {
          padding: 9px 16px; border-radius: var(--r-md); font-size: 13px; font-weight: 600;
          background: var(--accent); color: #fff; transition: background .13s;
        }
        .confirm-ok:hover { background: var(--accent-bright); }
        .confirm-choices { border: none; margin: 14px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
        .confirm-choice { display: flex; align-items: flex-start; gap: 8px; font-size: 13px; color: var(--ink); cursor: pointer; line-height: 1.45; }
        .confirm-choice input { margin-top: 2px; accent-color: var(--accent); flex-shrink: 0; }
        .confirm-choice.is-disabled { color: var(--ink-soft); cursor: default; }
        .confirm-ok:disabled { background: var(--line-strong); color: var(--ink-soft); cursor: default; }
        .confirm-danger { background: var(--err-ink); }
        .confirm-danger:hover { background: var(--err-ink); filter: brightness(1.1); }
      `}</style>
    </div>
  )
}

/**
 * Show the dialog and resolve to the user's choice (true = confirmed). Mounts
 * its own root, cleans it up on choice. Resolves false if there's no DOM.
 */
export function confirmDialog(opts: ConfirmOptions): Promise<boolean> {
  if (typeof document === 'undefined') return Promise.resolve(false)
  return new Promise<boolean>((resolve) => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root: Root = createRoot(container)
    let settled = false
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      resolve(ok)
      // Defer teardown so we don't unmount during React's own event dispatch.
      setTimeout(() => { root.unmount(); container.remove() }, 0)
    }
    root.render(<ConfirmModal opts={opts} onChoice={finish} />)
  })
}

/**
 * A confirmation that also asks HOW — the radio options sit under the message
 * and the confirmed value comes back, or null on cancel. For an action whose
 * choice only makes sense at the moment it starts (overwrite or skip).
 */
export function confirmChoiceDialog(opts: ChoiceOptions): Promise<string | null> {
  if (typeof document === 'undefined') return Promise.resolve(null)
  return new Promise<string | null>((resolve) => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root: Root = createRoot(container)
    let settled = false
    const finish = (ok: boolean, value?: string) => {
      if (settled) return
      settled = true
      resolve(ok ? value ?? null : null)
      setTimeout(() => { root.unmount(); container.remove() }, 0)
    }
    root.render(<ConfirmModal opts={opts} onChoice={finish} />)
  })
}
