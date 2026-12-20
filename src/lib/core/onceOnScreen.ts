/**
 * "Say this once, however many places could say it."
 *
 * Several mounted controls may each want to show the same notice — every AI
 * assist on a project card used to print "No AI model is configured", three
 * times in one card. Each claims the notice by key; only the earliest claimant
 * still mounted shows it, and when that one unmounts the next takes over, so
 * the notice never disappears while something on the page still needs it.
 *
 * A plain external store, so it stays React-free; components read it through
 * `useSyncExternalStore`.
 */

type Listener = () => void

const claims = new Map<string, string[]>()
const listeners = new Set<Listener>()

function emit(): void {
  for (const l of listeners) l()
}

export function claimNotice(key: string, claimant: string): void {
  const list = claims.get(key) ?? []
  if (list.includes(claimant)) return
  claims.set(key, [...list, claimant])
  emit()
}

export function releaseNotice(key: string, claimant: string): void {
  const list = claims.get(key)
  if (!list?.includes(claimant)) return
  const rest = list.filter((c) => c !== claimant)
  if (rest.length) claims.set(key, rest)
  else claims.delete(key)
  emit()
}

/** The claimant that shows the notice right now, or null when none is mounted. */
export function noticeOwner(key: string): string | null {
  return claims.get(key)?.[0] ?? null
}

export function subscribeNotices(listener: Listener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
