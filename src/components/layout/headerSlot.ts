/**
 * The id of the row inside the sticky app header that a page can render its
 * own toolbar into (through a portal). The header renders it only on pages
 * that use it, so it takes no space elsewhere.
 *
 * The view editor docks its toolbar there: its preview and export controls
 * then stay in reach however far down the view settings you scroll, without a
 * second sticky bar guessing at the header's height.
 */
export const HEADER_TOOLBAR_SLOT_ID = 'app-header-toolbar'

/**
 * The slot inside the side dock that a page-scoped pane portals into, so the
 * pane's state stays with the page that owns it (layout/SideDock).
 */
export const SIDE_DOCK_SLOT_ID = 'app-side-dock'
