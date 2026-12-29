/**
 * PURE: propose the skills a project's prose demonstrates, and resolve each
 * proposal against the SHARED skill registry.
 *
 * Why the resolving matters more than the extracting: the Skill Matrix and every
 * skill-filtered view are only as good as the project→skill links, and linking
 * by hand is the chore nobody does. But a model asked for "skills" will happily
 * answer "React.js" when the registry already says "React" — and a registry that
 * grows a near-duplicate for every project is worse than no suggestions at all.
 * So every proposal is interned against what the resume ALREADY has
 * (`distinctSkillKey` in shared/skillKey), and only genuinely-new names are
 * offered as registry additions.
 *
 * The model never writes to the store: `extractionResult` is a proposal the user
 * ticks. Existing-registry hits are pre-ticked (linking an existing skill is
 * cheap and reversible); NEW registry entries are not (growing the shared
 * registry deserves a deliberate click).
 */

import type { LocalizedString, Project, ProjectSkill, ResumeStore, Skill } from '../../../shared/types'
import { resolve } from '../core/locales'
import { distinctSkillKey } from '../../../shared/skillKey'
import { newSkill } from '../../../shared/itemTemplates'
import { richToPlain } from '../core/richText'
import { replyArray } from './replyShape'
import { nameMask } from '../core/nameMask'

export const SKILL_EXTRACT_SCHEMA = 'resumestudio-skills/v1'

export interface SkillExtractV1 {
  $schema: string
  /** Skills the project's own text gives evidence for. */
  skills: string[]
  /**
   * Skills a project of this kind, in these roles, for this customer would
   * normally involve, that the text does NOT mention - the forgotten ones.
   * Optional: an older reply, or a pasted one, may carry only `skills`.
   */
  likely?: string[]
}

export class InvalidSkillExtractError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InvalidSkillExtractError'
  }
}

/**
 * The prompt asks for TWO lists, kept apart on purpose.
 *
 * `skills` is what the text evidences - the original task. `likely` is what a
 * project like this one (these roles, this kind of customer and industry, this
 * period) would normally have involved but the text never says: a consultant
 * writing up a project forgets the build tool, the cloud it ran on, the method
 * the team worked in. Those are the gaps worth a prompt. They stay a separate
 * list because they are a guess, and a guessed skill on a CV has to be
 * defended in an interview - the panel never pre-ticks one.
 *
 * Every fact the model needs to make that guess is in the prompt: name,
 * customer, roles, industries, period and the skills already linked (so it
 * does not re-suggest them). `known` seeds the registry's existing vocabulary
 * so the model reaches for "React" rather than "React.js" in the first place.
 *
 * An anonymised project is sent as its exports print it: the customer line
 * carries the alias, and the client's name is taken out of the prose too.
 */
export function buildSkillExtractPrompt(project: Project, locale: string, known: readonly string[] = []): string {
  const names = (list: Array<{ name: LocalizedString }>) =>
    list.map((x) => resolve(x.name, locale)).filter(Boolean).join(', ')
  const period = [project.start?.year, project.end?.year ?? (project.start ? 'ongoing' : '')]
    .filter(Boolean).join(' - ')
  const customer = resolve(project.use_anonymized ? project.customer_anonymized : project.customer, locale)
  const hide = project.use_anonymized
    ? nameMask(Object.values(project.customer ?? {})
      .map((v) => (v ?? '').trim())
      .filter((name) => name.length > 2)
      .map((name) => ({ name, alias: customer || 'the client' })))
    : (text: string) => text
  const context = [
    // A project with no name and no client to show still needs a subject, or
    // the context block reads as a list of facts about nothing.
    ['Project', hide(resolve(project.description, locale)) || (customer ? '' : 'this project')],
    ['Customer', customer],
    ['Role(s)', names(project.roles.filter((r) => !r.disabled))],
    ['Industry', names(project.industries)],
    ['Period', period],
    ['Already listed skills', names(project.skills)],
  ].filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`)
  const body = [
    resolve(project.short_description, locale),
    richToPlain(resolve(project.long_description, locale)),
    ...project.highlights.map((h) => resolve(h, locale)),
  ].filter(Boolean).map(hide).join('\n')

  const vocab = known.length
    ? `\nPrefer these exact names where they fit (they already exist in this CV):\n${known.slice(0, 120).join(', ')}\n`
    : ''

  return [
    'Read the project below and return two lists of technologies, tools, languages, platforms and methods.',
    '"skills" - what the description gives concrete evidence for. Only what the text actually supports:',
    'do NOT infer or pad this list - a wrong skill on a CV has to be defended in an interview.',
    '"likely" - what someone in these roles, on a project of this kind, for this customer and industry,',
    'in that period, would normally and quite probably have used, but the text does NOT mention. These',
    'are prompts for a consultant who forgot to write them down, so: only things that are typical for',
    'this kind of work (not merely possible), at most 12, most probable first, and nothing already in',
    '"skills" or already listed.',
    'For both lists:',
    '- Each entry is a short proper name ("TypeScript", "Kubernetes", "Scrum"), not a phrase.',
    '- No duplicates, no soft skills, no company or client names.',
    vocab,
    `Reply with ONLY this JSON, no prose:\n{"$schema":"${SKILL_EXTRACT_SCHEMA}","skills":["\u2026"],"likely":["\u2026"]}`,
    ...context,
    body || '(no description)',
  ].filter(Boolean).join('\n')
}

/** Validate a reply into the schema, or throw. */
export function validateSkillExtract(json: unknown): SkillExtractV1 {
  replyArray(json, 'skills', InvalidSkillExtractError, 'has')
  const o = json as Record<string, unknown>
  const clean = (v: unknown): string[] => (Array.isArray(v) ? v : [])
    .filter((s): s is string => typeof s === 'string')
    .map((s) => s.trim())
    .filter(Boolean)
  const skills = clean(o.skills)
  const likely = clean(o.likely)
  if (!skills.length && !likely.length) throw new InvalidSkillExtractError('The reply listed no skills.')
  return { $schema: String(o.$schema ?? SKILL_EXTRACT_SCHEMA), skills, likely }
}

/** One proposal, resolved against the registry. */
export interface SkillSuggestion {
  /** The name to show — the REGISTRY's spelling when matched, else the model's. */
  label: string
  /** Set when this resolves to an existing registry Skill. */
  skillId: string | null
  /** True when the project already links this skill (shown, but not offered). */
  alreadyLinked: boolean
}

export interface ExtractionResult {
  /** Matched an existing registry skill, not yet linked → pre-ticked. */
  existing: SkillSuggestion[]
  /** Not in the registry → a NEW registry entry, so unticked by default. */
  novel: SkillSuggestion[]
  /** Already on the project — surfaced so the list explains itself, never re-added. */
  alreadyLinked: SkillSuggestion[]
  /**
   * NOT in the text - what a project like this usually involves. Never
   * pre-ticked, whether or not the registry has it: it is a guess about the
   * user's own work, and only they know whether it is true.
   */
  inferred: SkillSuggestion[]
}

/** Index the registry by match key, across every locale a skill is named in. */
function registryIndex(skills: readonly Skill[]): Map<string, Skill> {
  const idx = new Map<string, Skill>()
  for (const s of skills) {
    for (const name of Object.values(s.name as LocalizedString)) {
      const key = distinctSkillKey(name ?? '')
      // First writer wins: the registry's own order decides ties.
      if (key && !idx.has(key)) idx.set(key, s)
    }
  }
  return idx
}

/**
 * Resolve the model's names against the registry and the project's existing
 * links. Dedupes on the same normalized key the app matches on elsewhere, so
 * "React.js" and "react" collapse onto the registry's "React".
 */
export function resolveSuggestions(
  names: readonly string[],
  project: Project,
  registry: readonly Skill[],
  locale: string,
  likely: readonly string[] = [],
): ExtractionResult {
  const idx = registryIndex(registry)
  const linked = new Set(
    project.skills
      .map((ps) => registry.find((s) => s.id === ps.skill_id))
      .filter((s): s is Skill => !!s)
      .flatMap((s) => Object.values(s.name as LocalizedString).map((n) => distinctSkillKey(n ?? '')))
      .filter(Boolean),
  )

  const out: ExtractionResult = { existing: [], novel: [], alreadyLinked: [], inferred: [] }
  const seen = new Set<string>()

  for (const raw of names) {
    const key = distinctSkillKey(raw)
    if (!key || seen.has(key)) continue
    seen.add(key)

    const hit = idx.get(key)
    if (linked.has(key)) {
      out.alreadyLinked.push({ label: hit ? resolve(hit.name, locale) : raw, skillId: hit?.id ?? null, alreadyLinked: true })
    } else if (hit) {
      // Show the REGISTRY's spelling — that's the name the CV will render.
      out.existing.push({ label: resolve(hit.name, locale), skillId: hit.id, alreadyLinked: false })
    } else {
      out.novel.push({ label: raw, skillId: null, alreadyLinked: false })
    }
  }
  // After the evidenced pass, so a name in both lists counts as evidenced.
  // An inferred skill already on the project is simply dropped: suggesting
  // what is there says nothing.
  for (const raw of likely) {
    const key = distinctSkillKey(raw)
    if (!key || seen.has(key) || linked.has(key)) continue
    seen.add(key)
    const hit = idx.get(key)
    out.inferred.push({ label: hit ? resolve(hit.name, locale) : raw, skillId: hit?.id ?? null, alreadyLinked: false })
  }
  return out
}

/**
 * The document with every picked suggestion linked to the project, new names
 * added to the registry once each. One document, so the caller applies the
 * batch through `replaceData` as one undo step. Null when nothing changes.
 */
export function linkSuggestedSkills(
  data: ResumeStore,
  projectId: string,
  picked: readonly SkillSuggestion[],
  locale: string,
  makeId: () => string,
  now: string = new Date().toISOString(),
): ResumeStore | null {
  const project = data.projects.find((p) => p.id === projectId)
  if (!project) return null

  const skills = [...data.skills]
  const byName = registryIndex(skills)
  const links: ProjectSkill[] = [...project.skills]

  for (const s of picked) {
    const key = distinctSkillKey(s.label)
    let entry = s.skillId ? skills.find((x) => x.id === s.skillId) : byName.get(key)
    if (!entry) {
      // A matched entry deleted since the run is not re-created unasked.
      if (s.skillId || !key) continue
      entry = newSkill(makeId(), { [locale]: s.label }, now)
      skills.push(entry)
      byName.set(key, entry)
    }
    const { id: skillId, name } = entry
    if (links.some((l) => l.skill_id === skillId)) continue
    links.push({ id: makeId(), skill_id: skillId, name, sort_order: links.length })
  }

  if (links.length === project.skills.length) return null
  return {
    ...data,
    skills,
    projects: data.projects.map((p) => (p.id === projectId ? { ...p, skills: links } : p)),
  }
}

/** The registry names to seed the prompt with (deduped, primary-locale spelling). */
export function registryVocabulary(registry: readonly Skill[], locale: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const s of registry) {
    const name = resolve(s.name, locale).trim()
    const key = distinctSkillKey(name)
    if (!name || !key || seen.has(key)) continue
    seen.add(key)
    out.push(name)
  }
  return out
}
