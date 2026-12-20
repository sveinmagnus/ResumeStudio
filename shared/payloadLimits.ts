/**
 * How large a resume document may be on the wire — the one number the server's
 * body parser enforces on the resume routes and the editor's weight readout
 * measures against.
 *
 * It sits well above the readout's own warning levels (`src/lib/sync/storage.ts`:
 * "large" at 1 MB, offline-quota "risk" at 2.5 MB), so a resume the editor calls
 * merely heavy always saves. It was once 2 MB, below the risk warning, and a CV
 * between the two failed every save with a generic error and a Retry that could
 * not work. Every save resends the whole document, base64 images included.
 */
export const RESUME_BODY_LIMIT_BYTES = 10_000_000
