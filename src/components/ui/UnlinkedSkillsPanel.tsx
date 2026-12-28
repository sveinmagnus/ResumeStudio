/**
 * Skills the text names but the item does not link (lib/skills/unlinkedSkills),
 * offered for ticking on the Skill Registry page. Needs no AI, and changes
 * nothing until Link is pressed; the whole batch is one undo step.
 */

import { useDeferredValue, useMemo, useState } from 'react'
import { ArrowRight, Link2 } from 'lucide-react'
import { newId, useStore } from '../../store/useStore'
import { findUnlinkedSkills, linkFoundSkills, sureKeys, type UnlinkedItem, type UnlinkedSkill } from '../../lib/skills/unlinkedSkills'
import { sectionLabel } from '../../lib/core/sections'
import { CollapsibleSection } from './CollapsibleSection'

const PAGE = 10

export function UnlinkedSkillsPanel() {
  const data = useDeferredValue(useStore((s) => s.data))
  const locale = useStore((s) => s.primaryLocale)
  const replaceData = useStore((s) => s.replaceData)
  const setActiveSection = useStore((s) => s.setActiveSection)
  const openItem = useStore((s) => s.openItem)
  // Only what the person changed, so a row that appears later starts as its
  // own certainty says, and an edit elsewhere never resets a decision.
  const [choices, setChoices] = useState<Readonly<Record<string, boolean>>>({})
  const [showAll, setShowAll] = useState(false)
  const [done, setDone] = useState('')

  const items = useMemo(() => findUnlinkedSkills(data, locale), [data, locale])
  const sure = useMemo(() => sureKeys(items), [items])
  const all = items.flatMap((i) => i.skills)
  const isPicked = (s: UnlinkedSkill) => choices[s.key] ?? sure.has(s.key)
  const picked = all.filter(isPicked)
  const shown = showAll ? items : items.slice(0, PAGE)
  // What Link applies is what is on screen: a ticked row behind "Show all"
  // has not been offered for a decision yet.
  const pickedShown = shown.flatMap((i) => i.skills).filter(isPicked)

  if (!data.skills.length) return null

  const link = () => {
    const next = linkFoundSkills(useStore.getState().data, pickedShown, locale, newId)
    if (next) replaceData(next)
    setChoices({})
    setDone(next ? `Linked ${pickedShown.length} skill${pickedShown.length === 1 ? '' : 's'}. Undo with Ctrl+Z.` : 'Those skills are linked already.')
  }

  const goTo = (i: UnlinkedItem) => {
    setActiveSection(i.section)
    openItem(i.itemId)
  }

  return (
    <div className="usp">
      <CollapsibleSection
        title={<><Link2 size={15} /> Skills named in the text but not linked</>}
        count={all.length}
        defaultOpen={all.length > 0}
      >
        <p className="usp-help">
          The skill matrix, filters and &ldquo;who knows what&rdquo; count linked skills only. These registry skills
          are named in an item&rsquo;s own text without a link. Distinctive names start ticked; check the rest
          against the sentence. No AI is used.
        </p>
        {!all.length && <p className="usp-help">Every registry skill named in a project, course or certification is linked.</p>}
        <ul className="usp-items">
          {shown.map((i) => (
            <li key={`${i.section}:${i.itemId}`} className="usp-item">
              <div className="usp-head">
                <span className="usp-where"><strong>{i.itemLabel}</strong> · {sectionLabel(i.section)}</span>
                <button type="button" className="usp-open" onClick={() => goTo(i)} aria-label={`Open ${i.itemLabel}`}>
                  Open <ArrowRight size={12} aria-hidden="true" />
                </button>
              </div>
              <ul className="usp-skills">
                {i.skills.map((s) => (
                  <li key={s.key}>
                    <label className="usp-row">
                      <input
                        type="checkbox"
                        checked={isPicked(s)}
                        onChange={(e) => { setDone(''); setChoices((c) => ({ ...c, [s.key]: e.target.checked })) }}
                        aria-label={`Link ${s.skillName} to ${i.itemLabel}`}
                      />
                      <span className="usp-name">{s.skillName}</span>
                      <span className="usp-snippet">{s.fieldLabel}: {s.snippet}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
        {items.length > PAGE && (
          <button type="button" className="usp-more" onClick={() => setShowAll((v) => !v)}>
            {showAll ? 'Show fewer' : `Show all ${items.length} items${picked.length > pickedShown.length ? ` (${picked.length - pickedShown.length} more ticked)` : ''}`}
          </button>
        )}
        {all.length > 0 && (
          <button type="button" className="usp-link" onClick={link} disabled={!pickedShown.length}>
            <Link2 size={13} aria-hidden="true" /> Link {pickedShown.length} selected
          </button>
        )}
      </CollapsibleSection>
      <p className="usp-done" role="status">{done}</p>

      <style>{`
        .usp { padding: 14px 16px; border: 1px solid var(--line); border-radius: var(--r-md); background: var(--paper-raised); }
        .usp-help { margin: 0; font-size: 12.5px; line-height: 1.5; color: var(--ink-soft); }
        .usp-items, .usp-skills { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
        .usp-items { gap: 8px; }
        .usp-item { padding: 9px 11px; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--paper); }
        .usp-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
        .usp-where { font-size: 12.5px; color: var(--ink-soft); min-width: 0; overflow-wrap: anywhere; }
        .usp-where strong { color: var(--ink); }
        .usp-row { display: grid; grid-template-columns: auto minmax(90px, auto) 1fr; gap: 8px; align-items: baseline; padding: 4px 0; cursor: pointer; }
        .usp-name { font-size: 13px; font-weight: 600; color: var(--ink); }
        .usp-snippet { font-size: 12px; line-height: 1.45; color: var(--ink-soft); overflow-wrap: anywhere; }
        .usp-open, .usp-more, .usp-link {
          display: inline-flex; align-items: center; gap: 5px; border: 1px solid var(--line); border-radius: var(--r-sm);
          padding: 4px 9px; font-size: 12px; font-weight: 600; background: var(--paper-sunken); color: var(--ink-soft); cursor: pointer;
        }
        .usp-open { flex-shrink: 0; }
        .usp-more, .usp-link { align-self: flex-start; }
        .usp-open:hover, .usp-more:hover { border-color: var(--accent); color: var(--accent); }
        .usp-link { padding: 7px 12px; background: var(--accent); border-color: var(--accent); color: #fff; }
        .usp-link:hover:not(:disabled) { background: var(--accent-bright); }
        .usp-link:disabled { background: var(--paper-sunken); border-color: var(--line); color: var(--ink-faint); cursor: default; }
        .usp-done { margin: 0; font-size: 12.5px; color: var(--ok-ink); }
        .usp-done:not(:empty) { margin-top: 8px; }
      `}</style>
    </div>
  )
}
