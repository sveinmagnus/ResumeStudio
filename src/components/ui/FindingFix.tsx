/**
 * "Suggest a fix" under one review finding: a narrow writing pass for just the
 * text the finding is about (lib/ai/advanced/findingFix), reviewed as before →
 * after and applied as one undo step by the shared proposals panel.
 *
 * Its run is scoped to the finding (and to the review run it came from), so
 * several fixes can be in flight at once, each survives navigating to the item
 * to look, and a re-run review never shows an old fix under a new finding.
 * Applying a fix marks the finding done; it can be reopened like any other.
 */

import { Wand2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useStore } from '../../store/useStore'
import { selectRun, useAdvisors, type AdvisorId } from '../../store/useAdvisors'
import { useAdvisorRun, jsonReply } from '../../store/useAdvisorRun'
import type { Finding } from '../../lib/ai/advanced/assistFindings'
import {
  buildFindingFixPrompt, findingFixBaseline, findingFixScope, findingFixTokens, validateFindingFix, type FindingFixResult,
} from '../../lib/ai/advanced/findingFix'
import { AssistRun } from './AssistRun'
import { AssistProposalsPanel } from './AssistProposalsPanel'

export interface FixSource {
  /** The advisor whose run produced the findings. */
  parent: AdvisorId
  /** That run's start time: finding keys are only unique within one run. */
  startedAt: number
}

interface Props {
  finding: Finding
  source: FixSource
  /** Called once a suggested rewrite has been applied. */
  onFixed: () => void
}

/** The button, and the fix itself once asked for (or already run). */
export function FindingFixSlot({ finding, source, onFixed }: Props) {
  const resumeId = useStore((s) => s.currentResumeId) ?? ''
  const scope = findingFixScope(source.parent, source.startedAt, finding.key)
  const hasRun = useAdvisors((s) => !!selectRun(s.runs, 'fix', resumeId, scope))
  const [open, setOpen] = useState(false)

  if (!open && !hasRun) {
    return (
      <button type="button" className="ffx-ask" onClick={() => setOpen(true)}
        aria-label={`Suggest a fix: ${finding.title}`}>
        <Wand2 size={12} /> Suggest a fix
        <style>{`
          .ffx-ask {
            align-self: flex-start; display: inline-flex; align-items: center; gap: 5px;
            margin-top: 6px; padding: 4px 9px; border-radius: var(--r-sm); cursor: pointer;
            font-size: 12px; font-weight: 600;
            border: 1px solid var(--secondary-line); background: var(--secondary-tint);
            color: var(--secondary-ink-text);
          }
          .ffx-ask:hover { border-color: var(--secondary-ink); }
        `}</style>
      </button>
    )
  }
  return <FindingFix finding={finding} scope={scope} onFixed={onFixed} />
}

function FindingFix({ finding, scope, onFixed }: { finding: Finding; scope: string; onFixed: () => void }) {
  const locale = useStore((s) => s.primaryLocale)
  const data = useStore((s) => s.data)
  const maxTokens = useMemo(() => findingFixTokens(findingFixBaseline(data, finding, locale)), [data, finding, locale])
  const { ref, run, result, parseError, resolveMany } = useAdvisorRun<FindingFixResult>(
    'fix',
    jsonReply((json, r) => validateFindingFix(json, useStore.getState().data, r.baseline, finding)),
    scope,
  )

  return (
    <div className="ffx">
      <AssistRun
        buildPrompt={() => buildFindingFixPrompt(useStore.getState().data, finding, locale)}
        label="Suggest a fix"
        maxTokens={maxTokens}
        advanced
        advisor={{ ...ref, takeBaseline: () => findingFixBaseline(useStore.getState().data, finding, locale) }}
        hasManualPath={false}
      />
      {parseError && <p className="ffx-err" role="alert">{parseError}</p>}
      {result?.note && <p className="ffx-note">{result.note}</p>}
      {result && result.proposals.length === 0 && !result.note && result.dropped.length === 0 && (
        <p className="ffx-note">No rewrite proposed: the model found nothing it could change without new facts.</p>
      )}
      <AssistProposalsPanel
        result={result}
        run={run}
        onResolve={(keys, how) => {
          resolveMany(keys, how)
          if (how === 'accepted' && keys.length) onFixed()
        }}
      />
      <style>{`
        .ffx {
          display: flex; flex-direction: column; gap: 8px; margin-top: 8px;
          padding: 10px; border-radius: var(--r-sm);
          background: var(--paper-raised); border: 1px solid var(--secondary-line);
        }
        .ffx-note { margin: 0; font-size: 12.5px; line-height: 1.5; color: var(--secondary-ink-text); }
        .ffx-err { margin: 0; font-size: 12.5px; color: var(--err-ink); }
      `}</style>
    </div>
  )
}
