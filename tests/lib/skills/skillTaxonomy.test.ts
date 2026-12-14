import { describe, it, expect, afterEach } from 'vitest'
import {
  matchTaxonomy, loadSkillTaxonomy, suggestSkillNames, setSkillTaxonomyForTest,
  loadSkillRelations, relatedSkillSuggestions, setSkillRelationsForTest,
  loadSkillClassifications, setSkillClassificationsForTest,
  loadSkillDomains, setSkillDomainsForTest,
  loadSkillDomainModel, setSkillDomainModelForTest,
} from '../../../src/lib/skills/skillTaxonomy'
import taxonomy from '../../../src/generated/skillTaxonomy.json'
import relations from '../../../src/generated/skillRelations.json'
import classifications from '../../../src/generated/skillClassifications.json'

afterEach(() => {
  setSkillTaxonomyForTest(null)
  setSkillRelationsForTest(null)
  setSkillClassificationsForTest(null)
  setSkillDomainsForTest(null)
  setSkillDomainModelForTest(null)
})

describe('generated taxonomy file', () => {
  it('is a sizeable, deduped, sorted list of names', () => {
    expect(Array.isArray(taxonomy)).toBe(true)
    expect(taxonomy.length).toBeGreaterThan(1000)
    const lower = (taxonomy as string[]).map((n) => n.toLowerCase())
    expect(new Set(lower).size).toBe(lower.length)
    // No padded names (the source has some) and no empties.
    expect((taxonomy as string[]).every((n) => n === n.trim() && n.length > 0)).toBe(true)
  })
})

describe('matchTaxonomy', () => {
  const names = ['TypeScript', 'Type Theory', 'Scripting', 'Java', 'JavaScript']

  it('ranks prefix matches above substring matches (input order within bands)', () => {
    expect(matchTaxonomy(names, 'type')).toEqual(['TypeScript', 'Type Theory'])
    expect(matchTaxonomy(names, 'script')).toEqual(['Scripting', 'TypeScript', 'JavaScript'])
  })

  it('requires at least two characters', () => {
    expect(matchTaxonomy(names, 'j')).toEqual([])
    expect(matchTaxonomy(names, ' ')).toEqual([])
    // Exactly two is enough — the floor is where the suggestions start, and
    // only the short side of it had been tested.
    expect(matchTaxonomy(names, 'ja')).toEqual(['Java', 'JavaScript'])
    // Measured after trimming: a padded single character is still one.
    expect(matchTaxonomy(names, '  j  ')).toEqual([])
  })

  it('ignores padding and case in the query', () => {
    expect(matchTaxonomy(names, '  TYPE ')).toEqual(['TypeScript', 'Type Theory'])
  })

  it('excludes names already in the registry, case-insensitively', () => {
    expect(matchTaxonomy(names, 'java', ['JAVA'])).toEqual(['JavaScript'])
  })

  it('ignores padding around an excluded name', () => {
    // The exclusions come from the live registry, where a name may have been
    // typed with a stray space; an untrimmed comparison re-suggests it.
    expect(matchTaxonomy(names, 'java', ['  Java  '])).toEqual(['JavaScript'])
  })

  it('takes no exclusions at all', () => {
    expect(matchTaxonomy(names, 'java')).toEqual(['Java', 'JavaScript'])
  })

  it('caps at the limit', () => {
    expect(matchTaxonomy(names, 'a', [], 2)).toEqual([]) // 1 char → none
    expect(matchTaxonomy(names, 'ja', [], 1)).toEqual(['Java'])
  })
})

describe('loadSkillTaxonomy / suggestSkillNames', () => {
  it('lazy-loads and memoizes the generated list', async () => {
    const first = await loadSkillTaxonomy()
    expect(first.length).toBe((taxonomy as string[]).length)
    expect(await loadSkillTaxonomy()).toBe(first) // same reference (memoized)
  })

  it('suggester filters against live registry names', async () => {
    setSkillTaxonomyForTest(['Kubernetes', 'Kubernetes Operations', 'Java'])
    const suggest = suggestSkillNames(() => ['Kubernetes'])
    expect(await suggest('kube')).toEqual(['Kubernetes Operations'])
    expect(await suggest('k')).toEqual([]) // under min length
  })
})

// ─── Related-skill suggestions (F12 pt3) ──────────────────────────────────────

describe('generated relations file', () => {
  it('is a non-empty, symmetric, self-loop-free adjacency map of known names', () => {
    const names = new Set((taxonomy as string[]).map((n) => n.toLowerCase()))
    const rel = relations as Record<string, string[]>
    const keys = Object.keys(rel)
    expect(keys.length).toBeGreaterThan(100)
    let checked = 0
    for (const [name, list] of Object.entries(rel)) {
      expect(names.has(name.toLowerCase())).toBe(true) // key is a real skill
      for (const other of list) {
        expect(other).not.toBe(name)                   // no self-loops
        expect(names.has(other.toLowerCase())).toBe(true)
        // Bidirectional: the reverse edge exists.
        if (checked < 50) {
          expect(rel[other]?.some((b) => b.toLowerCase() === name.toLowerCase())).toBe(true)
          checked++
        }
      }
    }
  })
})

describe('relatedSkillSuggestions', () => {
  const REL = {
    Scrum: ['Agile Software Development', 'Kanban'],
    'Agile Software Development': ['Scrum', 'Kanban'],
    Kanban: ['Scrum', 'Agile Software Development'],
    React: ['TypeScript'],
    TypeScript: ['React'],
  }

  it('suggests related skills the user does not already have', () => {
    const out = relatedSkillSuggestions(['Scrum'], REL)
    expect(out.map((s) => s.name)).toEqual(['Agile Software Development', 'Kanban'])
  })

  it('excludes skills the user already has (case-insensitive)', () => {
    const out = relatedSkillSuggestions(['scrum', 'KANBAN'], REL)
    expect(out.map((s) => s.name)).toEqual(['Agile Software Development'])
  })

  it('ranks by how many of the user’s skills point to a suggestion', () => {
    // Both Scrum and Kanban point to Agile Software Development → weight 2;
    // each also points to the other (already held) → excluded.
    const out = relatedSkillSuggestions(['Scrum', 'Kanban'], REL)
    expect(out[0]).toEqual({ name: 'Agile Software Development', weight: 2 })
  })

  it('returns nothing for skills with no relations or empty input', () => {
    expect(relatedSkillSuggestions([], REL)).toEqual([])
    expect(relatedSkillSuggestions(['Unknown Skill'], REL)).toEqual([])
  })

  it('honours the limit', () => {
    expect(relatedSkillSuggestions(['Scrum'], REL, 1)).toHaveLength(1)
  })

  it('produces real suggestions against the generated graph', async () => {
    const rel = await loadSkillRelations()
    // Pick any key with relations and confirm we get a non-held suggestion.
    const key = Object.keys(rel).find((k) => rel[k].length > 0)!
    const out = relatedSkillSuggestions([key], rel)
    expect(out.length).toBeGreaterThan(0)
    expect(out.every((s) => s.name.toLowerCase() !== key.toLowerCase())).toBe(true)
  })
})

// ─── Classifications (F12 pt4) ────────────────────────────────────────────────

describe('generated classifications file', () => {
  it('maps known skill names to non-empty classification strings', () => {
    const names = new Set((taxonomy as string[]).map((n) => n.toLowerCase()))
    const cls = classifications as Record<string, string>
    const keys = Object.keys(cls)
    expect(keys.length).toBeGreaterThan(500)
    for (const [name, ce] of Object.entries(cls)) {
      expect(names.has(name.toLowerCase())).toBe(true)
      expect(ce.length).toBeGreaterThan(0)
    }
  })

  it('loadSkillClassifications memoizes the generated map', async () => {
    const first = await loadSkillClassifications()
    expect(first).toBe(await loadSkillClassifications())
    expect(Object.keys(first).length).toBe(Object.keys(classifications).length)
  })
})

describe('lazy loaders memoize the generated chunk', () => {
  /**
   * Each loader is the only thing standing between an autocomplete keystroke and
   * a repeated import of a large JSON chunk, so the memo is the feature. Identity
   * (toBe) is the assertion: an equal-but-fresh object means the cache is dead.
   */
  const loaders: Array<[string, () => Promise<unknown>]> = [
    ['taxonomy', loadSkillTaxonomy],
    ['relations', loadSkillRelations],
    ['classifications', loadSkillClassifications],
    ['domains', loadSkillDomains],
    ['domain model', loadSkillDomainModel],
  ]
  for (const [name, load] of loaders) {
    it(`returns the same ${name} object on a second call`, async () => {
      const first = await load()
      expect(first).toBeTruthy()
      expect(await load()).toBe(first)
    })
  }
})

describe('suggestSkillNames — the two-character floor', () => {
  it('returns nothing for a one-character query, and something for two', async () => {
    setSkillTaxonomyForTest(['Java', 'JavaScript'])
    const suggest = suggestSkillNames(() => [])
    expect(await suggest('J')).toEqual([])
    expect(await suggest('Ja')).toContain('Java')
  })

  it('measures the length AFTER trimming, so a padded single letter is still too short', async () => {
    setSkillTaxonomyForTest(['Java'])
    const suggest = suggestSkillNames(() => [])
    expect(await suggest('  J  ')).toEqual([])
  })

  it('reads the existing names at call time, not when the suggester was built', async () => {
    setSkillTaxonomyForTest(['Java'])
    let have: string[] = []
    const suggest = suggestSkillNames(() => have)
    expect(await suggest('Java')).toEqual(['Java'])
    have = ['Java']
    expect(await suggest('Java')).toEqual([])
  })
})

describe('relatedSkillSuggestions — weighting and case', () => {
  const rel = {
    Go: ['Kubernetes', 'Docker'],
    Rust: ['Kubernetes', 'WebAssembly'],
  }

  it('ranks by how many held skills point at a suggestion', () => {
    expect(relatedSkillSuggestions(['Go', 'Rust'], rel)).toEqual([
      { name: 'Kubernetes', weight: 2 },
      { name: 'Docker', weight: 1 },
      { name: 'WebAssembly', weight: 1 },
    ])
  })

  it('breaks a weight tie alphabetically, not by discovery order', () => {
    // 'Docker' is discovered before 'WebAssembly'; both weigh 1.
    const out = relatedSkillSuggestions(['Rust', 'Go'], rel).filter((s) => s.weight === 1)
    expect(out.map((s) => s.name)).toEqual(['Docker', 'WebAssembly'])
  })

  it('looks the graph up case- and whitespace-insensitively', () => {
    expect(relatedSkillSuggestions(['  go  '], rel).map((s) => s.name))
      .toEqual(['Docker', 'Kubernetes'])
  })

  it('excludes a skill already held even when its spelling is padded or recased', () => {
    const out = relatedSkillSuggestions(['Go', ' kubernetes '], rel)
    expect(out.map((s) => s.name)).toEqual(['Docker'])
  })

  it('honours the limit after ranking, keeping the heaviest', () => {
    expect(relatedSkillSuggestions(['Go', 'Rust'], rel, 1)).toEqual([{ name: 'Kubernetes', weight: 2 }])
  })

  it('returns nothing when no held skill appears in the graph', () => {
    expect(relatedSkillSuggestions(['COBOL'], rel)).toEqual([])
  })
})

/**
 * The test seams are load-bearing, not decoration: the loaders memoize a large
 * generated chunk, and a dynamic import of the same module hands back the same
 * namespace object every time — so comparing two real loads by identity passes
 * even with the memo removed. Setting a FAKE through the seam is the only way to
 * observe that the cache is consulted at all.
 */
describe('the lazy loaders read their cache, and the seam fills it', () => {
  it('returns the injected relations graph rather than the generated one', async () => {
    setSkillRelationsForTest({ Widget: ['Gadget'] })
    expect(await loadSkillRelations()).toEqual({ Widget: ['Gadget'] })
  })

  it('returns the injected classifications', async () => {
    setSkillClassificationsForTest({ Widget: 'Fictional' })
    expect(await loadSkillClassifications()).toEqual({ Widget: 'Fictional' })
  })

  it('returns the injected domains', async () => {
    setSkillDomainsForTest({ Widget: ['Imaginary'] } as never)
    expect(await loadSkillDomains()).toEqual({ Widget: ['Imaginary'] })
  })

  it('returns the injected domain model', async () => {
    setSkillDomainModelForTest({ domains: [] } as never)
    expect(await loadSkillDomainModel()).toEqual({ domains: [] })
  })
})
