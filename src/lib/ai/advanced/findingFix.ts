/**
 * "Suggest a fix" for ONE review finding. PURE prompt builder and validator;
 * the reply is the shared proposals shape, reviewed and applied by the same
 * panel as the writing-consistency pass.
 *
 * Findings carry no replacement text, on purpose (assistFindings.ts): the
 * review is not held to the no-invention standard. This is the separate,
 * explicit step that is. It is a WRITING pass, so it carries the voice pass's
 * limits, and one rule of its own: a finding is often "this says too little",
 * and the missing fact is the person's to supply. The model is told to ask
 * (the `note`) rather than write a plausible number into the CV.
 *
 * Narrow by construction: the prompt shows only the finding's item (or its
 * section, for a section-level finding), and any edit aimed elsewhere is
 * dropped, so one fix can never quietly rewrite a neighbouring entry.
 */

import type { ResumeStore } from '../../../../shared/types'
import { itemsOf } from '../../../../shared/cvFields'
import { capStr } from '../../core/coerce'
import { sectionLabel } from '../../core/sections'
import type { Finding } from './assistFindings'
import { buildCvDigest } from './cvDigest'
import {
  proposalsResponseSpec, rewritableFields, rewriteBaseline, validateProposals,
  type ProposalsResult, type RewriteBaseline,
} from './assistProposals'

export interface FindingFixResult extends ProposalsResult {
  /** What the model wants the person to know or answer; '' when nothing. */
  note: string
}

function rewritableKeys(section: string): string[] {
  return rewritableFields(section).map((f) => f.key)
}

/** A finding can only be fixed by rewriting the person's own prose; a section with none has nothing to offer. */
export function canSuggestFix(finding: Pick<Finding, 'section'>): boolean {
  return rewritableKeys(finding.section).length > 0
}

/**
 * The run's scope: the parent run's start time is part of it, because finding
 * keys are positions in ONE reply. A re-run reuses the same keys for different
 * findings, and a fix written for the old third finding must not appear under
 * the new one.
 */
export function findingFixScope(parent: string, parentStartedAt: number, findingKey: string): string {
  return `${parent}@${parentStartedAt}:${findingKey}`
}

/** The store narrowed to what this finding is about, for the digest. */
function narrowed(data: ResumeStore, finding: Pick<Finding, 'section' | 'itemId'>): ResumeStore {
  const items = itemsOf(data, finding.section)
  const kept = finding.itemId ? items.filter((it) => it.id === finding.itemId) : items
  return { ...data, [finding.section]: kept } as ResumeStore
}

/** What a fix for this finding is sent, and so all it may replace. */
export function findingFixBaseline(
  data: ResumeStore, finding: Pick<Finding, 'section' | 'itemId'>, locale: string,
): RewriteBaseline {
  return rewriteBaseline(narrowed(data, finding), locale, [finding.section])
}

/**
 * Room for the reply. "proposed" is always the whole field, so a long field
 * needs more than the default or its rewrite is cut off mid-sentence.
 */
export function findingFixTokens(baseline: RewriteBaseline): number {
  const longest = Math.max(0, ...Object.values(baseline.fields).map((stored) => stored.length))
  // Three characters a token is what Norwegian and the other small languages need.
  return Math.min(16_000, Math.max(3000, 1000 + Math.ceil(longest / 3)))
}

export function buildFindingFixPrompt(
  data: ResumeStore, finding: Finding, locale: string, today: Date = new Date(),
): string {
  const label = sectionLabel(finding.section)
  return [
    'A careful reader reviewed a consultant\'s CV and found ONE problem.',
    'Propose the smallest rewrite of the text below that fixes it.',
    '',
    '--- The problem ---',
    `Where: ${label}${finding.itemId ? ` / ${finding.itemLabel}` : ' (the section as a whole)'}`,
    `Problem: ${finding.title}`,
    ...(finding.detail ? [`Detail: ${finding.detail}`] : []),
    ...(finding.ask ? [`The reviewer's question for the person: ${finding.ask}`] : []),
    '',
    'ABSOLUTE LIMITS — a violation makes the whole edit useless:',
    '- Same facts. No new numbers, metrics, team sizes, technologies, dates,',
    '  clients or outcomes. Never upgrade "helped" to "led", or "improved" to a',
    '  percentage. An invented claim has to be defended in an interview.',
    '- If the problem can only be fixed with a fact that is NOT in the text below,',
    '  do not write it. Return an empty edits list and put the question the person',
    '  must answer in "note".',
    '- Do not remove a fact to make a sentence flow better.',
    '- Same language as the text you are rewriting. Never translate.',
    '- Fix THIS problem only; leave everything else as it is.',
    '',
    `You may ONLY edit these fields of section "${finding.section}": ${rewritableKeys(finding.section).join(', ')}`,
    ...(finding.itemId ? [`and ONLY item ${finding.itemId}.`] : []),
    '',
    proposalsResponseSpec(),
    '- Beside "edits", add "note": one short line for the person — what you',
    '  changed, or what you need from them to fix it properly. Plain text.',
    '',
    '--- CV extract ---',
    buildCvDigest(narrowed(data, finding), { locale, today, sections: [finding.section], includeShort: true, exact: true }),
  ].join('\n')
}

/**
 * The proposals validator, then the fix's own narrowing: an edit outside the
 * finding's item (or section) is dropped with a note, never applied.
 */
export function validateFindingFix(
  json: unknown,
  data: ResumeStore,
  baseline: RewriteBaseline | undefined,
  finding: Pick<Finding, 'section' | 'itemId'>,
): FindingFixResult {
  const base = validateProposals(json, data, baseline)
  const proposals = base.proposals.filter((p) =>
    p.section === finding.section && (finding.itemId === null || p.itemId === finding.itemId))
  const outside = base.proposals.length - proposals.length
  const dropped = outside
    ? [...base.dropped, `${outside} edit(s) aimed outside this finding were left out.`]
    : base.dropped
  // validateProposals has already refused a reply that is not an object.
  const note = capStr((json as Record<string, unknown>).note, 400)
  return { proposals, dropped, note }
}
