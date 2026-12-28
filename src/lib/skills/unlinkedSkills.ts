/**
 * PURE: registry skills an item's own text names but the item does not link.
 *
 * The skill matrix, the filters and "who knows what" count links, not words,
 * so a skill written only in a description is invisible to all three. Matching
 * is on the registry's names in every language, as whole words, the longest
 * name first: "Spring Boot" is never also a mention of "Spring".
 *
 * Proposal only. `sure` marks what may start ticked: a name no ordinary
 * sentence contains by accident (TypeScript, AWS, Azure DevOps), written
 * exactly as the registry writes it.
 */

import type { LocalizedString, ResumeStore } from '../../../shared/types'
import { fieldsOf, itemsOf } from '../../../shared/cvFields'
import { lookup } from '../../../shared/lookup'
import { ORGANISATION_FIELDS } from '../ai/glossary'
import { linkSuggestedSkills } from '../ai/skillExtract'
import { resolve } from '../core/locales'
import { richToPlain } from '../core/richText'
import { findTerm, opensSentence, snippetAt, type TermHit } from '../core/termMatch'
import { getItemTitle } from '../views/itemTitle'

/** The sections whose items link skills. */
const LINKING_SECTIONS = ['projects', 'courses', 'certifications'] as const
export type LinkingSection = (typeof LINKING_SECTIONS)[number]

export interface UnlinkedSkill {
  key: string
  section: LinkingSection
  itemId: string
  skillId: string
  skillName: string
  fieldLabel: string
  snippet: string
  sure: boolean
}

export interface UnlinkedItem {
  section: LinkingSection
  itemId: string
  itemLabel: string
  skills: UnlinkedSkill[]
}

type Rec = Record<string, unknown>

/**
 * Skill names that are also everyday words. They count only with their capital
 * letter, and not where a sentence start would have given them one anyway.
 */
const EVERYDAY_WORDS = new Set([
  'access', 'ant', 'basic', 'chef', 'consul', 'cypress', 'dart', 'echo', 'ember', 'excel', 'express', 'fiber', 'flask',
  'flutter', 'gin', 'go', 'helm', 'hive', 'jest', 'lean', 'linear', 'make', 'maven', 'next', 'node', 'nomad', 'notion',
  'oracle', 'outlook', 'packer', 'pig', 'processing', 'project', 'puppet', 'react', 'rest', 'ruby', 'rust', 'salt',
  'scratch', 'segment', 'shell', 'sketch', 'slack', 'soap', 'spark', 'spring', 'square', 'storm', 'stripe', 'swift',
  'teams', 'unity', 'vault', 'word', 'zoom',
])

const isAcronym = (name: string): boolean => /^\p{Lu}[\p{Lu}\p{N}]+$/u.test(name)

function isDistinctive(name: string): boolean {
  return /\p{Ll}\p{Lu}|\p{L}[+#\d]|\p{L}\.\p{L}/u.test(name)
    || (isAcronym(name) && name.length >= 3)
    || /^\p{Lu}\S*\s+\p{Lu}/u.test(name)
}

/** A character that puts a short name inside another expression: R&D, C-level, Go-live. */
const JOINER = /[-–&.'’]/

function hitsFor(text: string, name: string): TermHit[] {
  const short = name.length <= 3
  const everyday = EVERYDAY_WORDS.has(name.toLowerCase())
  const exact = short || isAcronym(name) || everyday
  // A registry that writes "react" still means the name, never the verb.
  const term = everyday ? name.charAt(0).toUpperCase() + name.slice(1) : name
  // A sentence start makes "Go" of the verb, but never "REST" or "C#" of a word.
  const capitalByPosition = (everyday || short) && name.length > 1 && !isAcronym(name) && !isDistinctive(name)
  return findTerm(text, term, exact).filter((h) => {
    const next = text[h.end] ?? ''
    // "Node" is not named by "Node.js", nor "C" by "C.V.".
    if (next === '.' && /[\p{L}\p{N}]/u.test(text[h.end + 1] ?? '')) return false
    if (short && (JOINER.test(text[h.start - 1] ?? '') || (next !== '.' && JOINER.test(next)))) return false
    return !(capitalByPosition && opensSentence(text, h.start))
  })
}

interface SkillName { skillId: string; name: string }

/** Every registry name, longest first, with the skills hidden from pickers left out. */
function registryNames(store: ResumeStore): SkillName[] {
  const out: SkillName[] = []
  const seen = new Set<string>()
  for (const s of store.skills) {
    if (s.disabled) continue
    for (const raw of Object.values(s.name)) {
      const name = typeof raw === 'string' ? raw.trim() : ''
      if (!/\p{L}/u.test(name) || seen.has(name.toLowerCase())) continue
      seen.add(name.toLowerCase())
      out.push({ skillId: s.id, name })
    }
  }
  return out.sort((a, b) => b.name.length - a.name.length)
}

/** Clients, employers, schools: "Go Ahead" in a description is the company, not the language. */
function organisationNames(store: ResumeStore): string[] {
  const out = new Set<string>()
  for (const [section, fields] of Object.entries(ORGANISATION_FIELDS)) {
    for (const it of itemsOf(store, section)) {
      for (const f of fields) {
        for (const v of Object.values((it[f] ?? {}) as LocalizedString)) if (typeof v === 'string' && v.trim()) out.add(v.trim())
      }
    }
  }
  return [...out]
}

/** Between two entries of a written list: "Python, R and SQL", "C / C++". */
const LIST_GAP = /^\s*(?:[,;/|•()]|(?:and|og|och|und|et|y|e|en|ja|i|&)\s)\s*(?:(?:and|og|och|und)\s+)?$/iu

interface Found extends SkillName { hit: TermHit }

function scanText(text: string, names: readonly SkillName[], organisations: readonly string[]): Found[] {
  const orgs = organisations.flatMap((o) => findTerm(text, o))
  const found: Found[] = []
  for (const n of names) {
    for (const hit of hitsFor(text, n.name)) {
      const overlaps = (o: TermHit) => hit.start < o.end && hit.end > o.start
      if (found.some((f) => overlaps(f.hit))) continue
      if (orgs.some((o) => overlaps(o) && o.end - o.start > hit.end - hit.start)) continue
      found.push({ ...n, hit })
    }
  }
  // One letter names a skill only among other skills: "Vitamin C" and
  // "Series C" are neither, and "Python, R and SQL" is.
  return found.filter((f) => f.name.length > 1 || found.some((o) => o.name.length > 1 && (
    LIST_GAP.test(text.slice(o.hit.end, f.hit.start)) || LIST_GAP.test(text.slice(f.hit.end, o.hit.start)))))
}

function linkedIds(section: LinkingSection, item: Rec): Set<string> {
  const raw = section === 'projects'
    ? ((item.skills ?? []) as Array<{ skill_id: string }>).map((s) => s.skill_id)
    : ((item.skill_ids ?? []) as string[])
  return new Set(raw)
}

/** Every item whose text names a registry skill it does not link, in CV order. */
export function findUnlinkedSkills(store: ResumeStore, locale: string): UnlinkedItem[] {
  const names = registryNames(store)
  if (!names.length) return []
  const organisations = organisationNames(store)
  const byId = new Map(store.skills.map((s) => [s.id, s]))
  const out: UnlinkedItem[] = []
  for (const section of LINKING_SECTIONS) {
    const orgFields = lookup(ORGANISATION_FIELDS, section, [])
    for (const item of itemsOf(store, section)) {
      const linked = linkedIds(section, item)
      const skills = new Map<string, UnlinkedSkill>()
      for (const f of fieldsOf(section)) {
        if (orgFields.includes(f.key)) continue
        const values = (f.list ? item[f.key] ?? [] : [item[f.key] ?? {}]) as LocalizedString[]
        for (const raw of values.flatMap((v) => Object.values(v))) {
          const text = typeof raw === 'string' ? richToPlain(raw) : ''
          if (!text) continue
          for (const { skillId, name, hit } of scanText(text, names, organisations)) {
            if (linked.has(skillId)) continue
            const sure = isDistinctive(name) && text.slice(hit.start, hit.end) === name
            const had = skills.get(skillId)
            if (had && (had.sure || !sure)) continue
            skills.set(skillId, {
              key: `${section}:${String(item.id)}:${skillId}`, section, itemId: String(item.id), skillId,
              skillName: resolve(byId.get(skillId)?.name, locale), fieldLabel: f.label, snippet: snippetAt(text, hit), sure,
            })
          }
        }
      }
      if (skills.size) {
        out.push({ section, itemId: String(item.id), itemLabel: getItemTitle(section, item, locale), skills: [...skills.values()] })
      }
    }
  }
  return out
}

/** The keys that start ticked. */
export function sureKeys(items: readonly UnlinkedItem[]): Set<string> {
  return new Set(items.flatMap((i) => i.skills.filter((s) => s.sure).map((s) => s.key)))
}

/**
 * The document with the picked skills linked, for one `replaceData`. Null when
 * nothing changes: an item or a skill deleted since the scan is skipped.
 */
export function linkFoundSkills(
  store: ResumeStore, picked: readonly UnlinkedSkill[], locale: string, makeId: () => string,
): ResumeStore | null {
  let next = store
  const known = new Set(store.skills.map((s) => s.id))
  for (const section of LINKING_SECTIONS) {
    const byItem = new Map<string, UnlinkedSkill[]>()
    for (const p of picked) {
      if (p.section === section && known.has(p.skillId)) byItem.set(p.itemId, [...(byItem.get(p.itemId) ?? []), p])
    }
    if (!byItem.size) continue
    if (section === 'projects') {
      for (const [id, list] of byItem) {
        next = linkSuggestedSkills(next, id, list.map((p) => ({ label: p.skillName, skillId: p.skillId, alreadyLinked: false })), locale, makeId) ?? next
      }
      continue
    }
    const add = <T extends { id: string; skill_ids: string[] }>(items: T[]): T[] => {
      let changed = false
      const mapped = items.map((it) => {
        const fresh = [...new Set((byItem.get(it.id) ?? []).map((p) => p.skillId))].filter((id) => !(it.skill_ids ?? []).includes(id))
        if (!fresh.length) return it
        changed = true
        return { ...it, skill_ids: [...(it.skill_ids ?? []), ...fresh] }
      })
      return changed ? mapped : items
    }
    if (section === 'courses') {
      const courses = add(next.courses)
      if (courses !== next.courses) next = { ...next, courses }
    } else {
      const certifications = add(next.certifications)
      if (certifications !== next.certifications) next = { ...next, certifications }
    }
  }
  return next === store ? null : next
}
