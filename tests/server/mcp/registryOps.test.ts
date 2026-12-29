/**
 * Which items a registry removal or merge touches. A person accepts the entry
 * as one unit, so an item changed along the way that had nothing to do with it
 * is a change nobody was shown the reason for.
 *
 * tests/server/mcpRegistryOps.test.ts covers what the two ops do.
 */
import { describe, it, expect } from 'vitest'
import { mergeRegistryEntries, removeRegistryEntry } from '../../../server/mcp/registryOps'
import type { OpContext, OpResult } from '../../../server/mcp/ops'
import { emptyStore, makeProject, makeProjectSkill, makeSkill } from '../../fixtures'

type Rec = Record<string, unknown>

const WHY = 'Same skill spelled two ways'
const link = (id: string, skill_id: string) => makeProjectSkill({ id, skill_id })

function ctx(over: Rec): OpContext {
  const skills = [makeSkill({ id: 's1' }), makeSkill({ id: 's2' }), makeSkill({ id: 's3' })]
  return { data: { ...emptyStore(), skills, ...over }, locales: ['en'], primary: 'en', writableLocales: null, ownUnreviewed: new Map() }
}
const touched = (r: OpResult) => (r.ok ? r.resolved.patches.map((p) => ('itemId' in p ? p.itemId : '')) : r.error)

describe('registry ops leave alone a project that never named the entry', () => {
  it('even one whose links could do with tidying', () => {
    // The same skill twice, and a damaged link: rewriting the list would drop one.
    const c = ctx({
      projects: [
        makeProject({ id: 'p1', skills: [link('a', 's1')] }),
        { ...makeProject({ id: 'p2' }), skills: [null, link('b', 's3'), link('c', 's3')] },
      ],
    })
    expect(touched(removeRegistryEntry(c, { kind: 'skill', entry_id: 's1', why: WHY }))).toEqual(['s1', 'p1'])
    expect(touched(mergeRegistryEntries(c, { kind: 'skill', from_id: 's1', into_id: 's2', why: WHY }))).toEqual(['s1', 'p1'])
  })
})

describe('registry ops name an entry by a text id', () => {
  it('refuses a number, even where a damaged entry carries it: no patch could find it again', () => {
    const c = ctx({ skills: [makeSkill({ id: 's1' }), { ...makeSkill(), id: 7 }] })
    expect(touched(removeRegistryEntry(c, { kind: 'skill', entry_id: 7, why: WHY }))).toMatch(/^no skill with id 7/)
    expect(touched(mergeRegistryEntries(c, { kind: 'skill', from_id: 's1', into_id: 7, why: WHY }))).toMatch(/^no skill with id 7 \(into_id/)
  })
})
