/**
 * Tiny app-wiring hook exposing whether translation assist is available
 * (i.e. the server has a LibreTranslate instance configured). Lives beside the
 * other store hooks (useUndoRedo, useResumePersistence) by convention.
 *
 * Backed by the memoized probe in lib/ai/translateClient, so mounting many
 * DualFields triggers at most one /api/translate/status request.
 */
import { useEffect, useState } from 'react'
import { getTranslationAvailability } from '../lib/ai/translateClient'
import { getLlmAvailability } from '../lib/ai/llmClient'

function useProbe(probe: () => Promise<boolean>): boolean {
  const [available, setAvailable] = useState(false)

  useEffect(() => {
    let active = true
    void probe().then((ok) => {
      if (active) setAvailable(ok)
    })
    return () => { active = false }
  }, [probe])

  return available
}

export function useTranslationAvailable(): boolean {
  return useProbe(getTranslationAvailability)
}

/**
 * Whether the server has an LLM summarize backend configured. Backed by the
 * memoized probe in lib/ai/llmClient, so many DualFields share one request.
 */
export function useSummarizeAvailable(): boolean {
  return useProbe(getLlmAvailability)
}
