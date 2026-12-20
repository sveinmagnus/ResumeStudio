import { lazy, Suspense, type ComponentProps } from 'react'

/**
 * The dialogs that open on a click, loaded on that click.
 *
 * Each one is a sizeable module (Settings with its seven tabs, the agent inbox's
 * diff view, the bulk-import validator) mounted only while it is open, so it has
 * no place in the first paint, which scripts/check-bundle-size.mjs holds to a
 * budget. Each wrapper keeps the original component's name and props, so a
 * caller swaps the import path and nothing else.
 *
 * The fallback is nothing rather than a spinner: the chunk is small, and the
 * service worker precaches it (vite.config.ts → shellUrls), so the dialog opens
 * a moment later instead of a loading placeholder flashing first.
 */
const SettingsModalChunk = lazy(() => import('./SettingsModal').then((m) => ({ default: m.SettingsModal })))
const AgentInboxChunk = lazy(() => import('./ui/AgentInbox').then((m) => ({ default: m.AgentInbox })))
const BulkImportModalChunk = lazy(() => import('./ui/BulkImportModal').then((m) => ({ default: m.BulkImportModal })))

export function SettingsModal(props: ComponentProps<typeof SettingsModalChunk>) {
  return <Suspense fallback={null}><SettingsModalChunk {...props} /></Suspense>
}

export function AgentInbox(props: ComponentProps<typeof AgentInboxChunk>) {
  return <Suspense fallback={null}><AgentInboxChunk {...props} /></Suspense>
}

export function BulkImportModal(props: ComponentProps<typeof BulkImportModalChunk>) {
  return <Suspense fallback={null}><BulkImportModalChunk {...props} /></Suspense>
}
