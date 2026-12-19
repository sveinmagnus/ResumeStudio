import type { ReactNode } from 'react'
import { X } from 'lucide-react'
import { useDialog } from './useDialog'

/**
 * The frame the titled dialogs share: a dimmed overlay that closes on a click
 * outside it, the card, and a head with the title and a close button. Focus,
 * the Tab trap and Esc come from useDialog.
 *
 * `className` names the card (`aim-modal`, `sh-modal`, …) so the dialog's own
 * style block can give it a size. The frame's CSS is rendered ahead of the
 * children for that reason: a dialog's block comes later and wins.
 */
export function ModalShell({ className, label, title, onClose, children }: {
  className: string
  /** The dialog's accessible name. */
  label: string
  title: ReactNode
  onClose: () => void
  children: ReactNode
}) {
  const ref = useDialog(onClose)
  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" aria-label={label} onClick={onClose}>
      <style>{`
        .modal-overlay {
          position: fixed; inset: 0; background: rgba(15, 23, 42, .45);
          display: flex; align-items: center; justify-content: center;
          z-index: 100; padding: 24px; animation: fadeIn .15s ease;
        }
        .modal-card {
          background: var(--paper); border-radius: var(--r-lg);
          box-shadow: var(--shadow-lg); width: 100%;
          display: flex; flex-direction: column;
          padding: 22px 24px; animation: fadeUp .2s ease;
          overscroll-behavior: contain;
        }
        .modal-head { display: flex; align-items: center; justify-content: space-between; }
        .modal-title { display: flex; align-items: center; gap: 8px; font-size: 18px; font-weight: 600; }
        .modal-close { color: var(--ink-faint); padding: 4px; border-radius: var(--r-sm); transition: color .12s, background .12s; }
        .modal-close:hover { background: var(--paper-sunken); color: var(--ink); }
      `}</style>
      <div className={`modal-card ${className}`} ref={ref} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <span className="modal-title">{title}</span>
          <button className="modal-close" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        {children}
      </div>
    </div>
  )
}
