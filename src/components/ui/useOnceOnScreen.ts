import { useEffect, useId, useSyncExternalStore } from 'react'
import { claimNotice, noticeOwner, releaseNotice, subscribeNotices } from '../../lib/core/onceOnScreen'

/**
 * True for exactly one mounted caller per `key` that `wants` the notice: the
 * earliest one still on screen. See `lib/core/onceOnScreen`.
 */
export function useOnceOnScreen(key: string, wants: boolean): boolean {
  const id = useId()
  useEffect(() => {
    if (!wants) return
    claimNotice(key, id)
    return () => releaseNotice(key, id)
  }, [key, id, wants])
  const owner = useSyncExternalStore(subscribeNotices, () => noticeOwner(key), () => noticeOwner(key))
  return wants && owner === id
}
