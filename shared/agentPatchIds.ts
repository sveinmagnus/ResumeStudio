/**
 * The item (or view) an agent's patch touches — its own module so the
 * editor's first load can mark agent additions without carrying the patch
 * applier (`agentPatches`, which re-exports this).
 */

import type { Patch } from './agentPatches'

/** The item (or view) a patch touches, for markers and labels. */
export function touchedId(p: Patch): string {
  switch (p.kind) {
    case 'insert_item': return String(p.item.id)
    case 'insert_view': return String(p.view.id)
    case 'remove_view':
    case 'update_view': return p.viewId
    default: return p.itemId
  }
}
