import { useState } from 'react'

/**
 * Copy text to the clipboard and flag it as copied: for `ms`, or until the
 * next attempt when `ms` is 0. Resolves false when the clipboard refuses (an
 * insecure origin, a denied permission) so a caller can offer another way out.
 * The flag is never set for a copy that did not happen.
 */
export function useCopyFlash(ms = 1800): [copied: boolean, copy: (text: string) => Promise<boolean>] {
  const [copied, setCopied] = useState(false)
  const copy = async (text: string): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      if (ms) setTimeout(() => setCopied(false), ms)
      return true
    } catch {
      setCopied(false)
      return false
    }
  }
  return [copied, copy]
}
