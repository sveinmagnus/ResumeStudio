/**
 * @vitest-environment jsdom
 *
 * jsdom: rich fields are split and rebuilt through DOMParser.
 */
import { describe, it, expect, vi } from 'vitest'
import { MAX_QUOTA_WAIT_MS, QUOTA_BACKOFF_MS } from '../../../../src/lib/ai/summarizeBatch'
import {
  UNPICKED_GROUPS, applyFill, defaultPair, draftAsText, draftFromText, draftSlot, fillBaseline, fillSlots, groupSlots, missingIn,
  parseFillReply, reviewFill, runFill, withDraft, type FillHooks, type FillReply,
} from '../../../../src/lib/ai/advanced/fillLanguage'
import {
  emptyStore, makeIndustry, makeKQ, makeProject, makeProjectIndustry, makeProjectRole, makeProjectSkill, makeReference,
  makeResume, makeRole, makeSkill, makeSkillCategory, makeSpokenLanguage, makeWork,
} from '../../../fixtures'
import type { ResumeStore } from '../../../../shared/types'

function store(): ResumeStore {
  const s = emptyStore()
  s.resume = makeResume({ title: { en: 'Consultant', no: 'Konsulent' } })
  s.projects = [makeProject({
    id: 'p1', customer: { en: 'Acme' }, description: { en: 'Billing' },
    long_description: { en: '<p>First.</p><ul><li>One</li><li>Two</li></ul>' },
    highlights: [{ en: 'Cut the cost', no: 'Kuttet kostnaden' }, { en: 'Shipped it' }],
  })]
  return s
}

const keys = (s: ResumeStore, from = 'en', to = 'no') => missingIn(s, from, to).map((x) => x.key)

const hooks = (over: Partial<FillHooks> = {}): FillHooks => ({
  translate: async (t) => `no:${t}`, sleep: async () => {}, cancelled: () => false, ...over,
})

describe('missingIn', () => {
  it('lists what has text in the source and none in the target, list entries one by one', () => {
    expect(keys(store())).toEqual(['projects:p1:description', 'projects:p1:long_description', 'projects:p1:highlights#1'])
  })

  it('never offers the name of an organisation', () => {
    const s = store()
    s.work_experiences = [makeWork({ id: 'w1', employer: { en: 'BigCo' }, role_title: { en: 'Engineer' } })]
    expect(keys(s)).toContain('work_experiences:w1:role_title')
    expect(keys(s).filter((k) => /:(customer|employer)$/.test(k))).toEqual([])
  })

  it('reads raw slots: text only in a third language is not text in the source', () => {
    const s = emptyStore()
    s.projects = [makeProject({ id: 'p1', description: { de: 'Abrechnung' }, long_description: {} })]
    expect(keys(s)).toEqual([])
  })

  it('treats markup with no words as empty, on either side', () => {
    const s = emptyStore()
    s.projects = [
      makeProject({ id: 'a', description: {}, long_description: { en: '<p>Text</p>', no: '<p></p>' } }),
      makeProject({ id: 'b', description: {}, long_description: { en: '<ul><li></li></ul>' } }),
    ]
    expect(keys(s)).toEqual(['projects:a:long_description'])
  })

  it('leaves out what no export prints: disabled items and unused registry names', () => {
    const s = emptyStore()
    s.projects = [
      makeProject({ id: 'off', disabled: true }),
      makeProject({ id: 'on', description: {}, long_description: {}, skills: [makeProjectSkill({ skill_id: 'used' })] }),
    ]
    s.skills = [makeSkill({ id: 'used', name: { en: 'Leadership' } }), makeSkill({ id: 'spare', name: { en: 'Fax' } })]
    expect(keys(s)).toEqual(['skills:used:name'])
  })

  it('covers the printed text no assist rewrites: an alias, a language, a referee', () => {
    const s = emptyStore()
    s.projects = [makeProject({ id: 'p1', description: {}, long_description: {}, customer_anonymized: { en: 'A large bank' } })]
    s.spoken_languages = [makeSpokenLanguage({ id: 'l1' })]
    s.references = [makeReference({ id: 'r1' })]
    expect(keys(s)).toEqual([
      'projects:p1:customer_anonymized', 'spoken_languages:l1:name', 'spoken_languages:l1:level', 'references:r1:relationship',
    ])
  })

  it('skips a stored value of the wrong shape', () => {
    const s = emptyStore()
    s.resume = null
    s.projects = [
      { ...makeProject({ id: 'p1', long_description: {} }), customer_anonymized: null, description: 'text', highlights: [null, { en: 'Kept' }] } as never,
      { ...makeProject(), id: undefined } as never,
    ]
    s.references = 'gone' as never
    s.spoken_languages = [null, makeSpokenLanguage({ id: 'l1', level: {} })] as never
    delete (s as Partial<ResumeStore>).skill_categories
    expect(keys(s)).toEqual(['projects:p1:highlights#1', 'spoken_languages:l1:name'])
    expect(fillSlots(s).map((x) => x.key)).not.toContain('projects:p1:description')
  })

  it('offers no language or referee that is switched off', () => {
    const s = emptyStore()
    s.spoken_languages = [makeSpokenLanguage({ disabled: true })]
    s.references = [{ ...makeReference(), disabled: true } as never]
    expect(keys(s)).toEqual([])
  })

  it('finds nothing to fill from a language into itself', () => {
    expect(missingIn(store(), 'en', 'en')).toEqual([])
  })

  it('says where each slot is, in the editor’s words', () => {
    const s = emptyStore()
    s.resume = makeResume({ title: { en: 'Consultant' } })
    s.projects = [makeProject({
      id: 'p1', customer: { en: 'Acme' }, description: { en: 'Billing' }, long_description: {}, customer_anonymized: { en: 'A bank' },
      highlights: [{ en: 'One' }, { en: 'Two' }],
    })]
    s.spoken_languages = [makeSpokenLanguage()]
    s.references = [makeReference()]
    const slots = missingIn(s, 'en', 'no')
    expect(slots.map((x) => [x.group, x.fieldLabel])).toEqual([
      ['Personal Details', 'Title'],
      ['Projects', 'Project name'], ['Projects', 'Highlights 1'], ['Projects', 'Highlights 2'], ['Projects', 'Anonymized customer'],
      ['Languages', 'Language'], ['Languages', 'Level'], ['References', 'Relationship'],
    ])
    expect(slots[1].itemLabel).toBe('Acme')
  })

  it('offers the registry names in use, each registry a group, with skill names not picked', () => {
    const s = emptyStore()
    s.skill_categories = [makeSkillCategory({ id: 'c' })]
    s.skills = [makeSkill({ id: 's', category_id: 'c' })]
    s.roles = [makeRole({ id: 'r' })]
    s.industries = [makeIndustry({ id: 'i' })]
    s.projects = [makeProject({
      description: {}, long_description: {}, skills: [makeProjectSkill({ skill_id: 's' })],
      roles: [makeProjectRole({ role_id: 'r' })], industries: [makeProjectIndustry({ industry_id: 'i' })],
    })]
    expect(missingIn(s, 'en', 'no').map((x) => [x.key, x.group, x.itemLabel, x.fieldLabel])).toEqual([
      ['skills:s:name', 'Skill names', 'TypeScript', 'Name'],
      ['skill_categories:c:name', 'Skill categories', 'Frontend', 'Name'],
      ['roles:r:name', 'Role names', 'Developer', 'Name'],
      ['industries:i:name', 'Industries', 'Finance', 'Name'],
    ])
    expect([...UNPICKED_GROUPS]).toEqual(['Skill names'])
  })

  it('counts the groups for picking', () => {
    expect(groupSlots(missingIn(store(), 'en', 'no'))).toEqual([{ group: 'Projects', count: 3 }])
  })
})

describe('defaultPair', () => {
  it('goes from the fullest language into the emptiest, and needs two', () => {
    expect(defaultPair(store(), ['no', 'en'])).toEqual({ source: 'en', target: 'no' })
    expect(defaultPair(store(), ['en'])).toBeNull()
  })
})

describe('draftSlot', () => {
  const slot = (s: ResumeStore, key: string) => fillSlots(s).find((x) => x.key === key)!

  it('translates a rich field unit by unit and keeps its paragraphs and lists', async () => {
    const translate = vi.fn(async (t: string) => `no:${t}`)
    const s = store()
    const out = await draftSlot(s, slot(s, 'projects:p1:long_description'), 'en', 'no', translate)
    expect(translate.mock.calls.map((c) => c[0])).toEqual(['First.', 'One', 'Two'])
    expect(out).toBe('<p>no:First.</p><ul><li>no:One</li><li>no:Two</li></ul>')
  })

  it('keeps a plain field plain, without the spaces around it', async () => {
    const s = store()
    s.projects[0].description = { en: '  R&D <core>  ' }
    const translate = vi.fn(async (t: string) => ` ${t} `)
    expect(await draftSlot(s, slot(s, 'projects:p1:description'), 'en', 'no', translate)).toBe('R&D <core>')
    expect(translate.mock.calls[0][0]).toBe('R&D <core>')
  })

  it('sends the glossary the field’s own Draft button sends', async () => {
    const s = store()
    s.projects[0].description = { en: 'Billing for Acme' }
    const translate = vi.fn(async (_t: string, _f: string, _to: string, _g?: { keep: string[] }) => 'x')
    await draftSlot(s, slot(s, 'projects:p1:description'), 'en', 'no', translate)
    expect(translate.mock.calls[0][3]?.keep).toContain('Acme')
  })
})

describe('runFill', () => {
  it('drafts everything, in the order asked for however the replies come back', async () => {
    const s = store()
    const slots = missingIn(s, 'en', 'no')
    const reply = await runFill(s, slots, 'en', 'no', hooks({
      translate: (t) => new Promise((r) => setTimeout(() => r(`no:${t}`), t === 'Billing' ? 20 : 1)),
    }))
    expect(reply.drafts.map((d) => d.key)).toEqual(slots.map((x) => x.key))
    expect(reply).toMatchObject({ failed: [], stopped: null, asked: 3 })
  })

  it('keeps no more than three requests in flight', async () => {
    const s = emptyStore()
    s.projects = Array.from({ length: 9 }, (_, i) => makeProject({ id: `p${i}`, long_description: {} }))
    let now = 0
    let most = 0
    await runFill(s, missingIn(s, 'en', 'no'), 'en', 'no', hooks({
      translate: async () => { most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 1)); now--; return 'x' },
    }))
    expect(most).toBe(3)
  })

  it('keeps what is drafted when it is cancelled, and asks for nothing more', async () => {
    const s = emptyStore()
    s.projects = Array.from({ length: 9 }, (_, i) => makeProject({ id: `p${i}`, long_description: {} }))
    let calls = 0
    const reply = await runFill(s, missingIn(s, 'en', 'no'), 'en', 'no', hooks({
      translate: async () => { calls++; return 'x' }, cancelled: () => calls >= 4,
    }))
    expect(calls).toBeLessThan(9)
    expect(reply.drafts.length).toBe(calls)
    expect(reply.stopped).toBe('cancelled')
  })

  it('notes a field that fails and goes on', async () => {
    const s = store()
    const reply = await runFill(s, missingIn(s, 'en', 'no'), 'en', 'no', hooks({
      translate: async (t) => { if (t === 'Billing') throw new Error('too hard'); return 'x' },
    }))
    expect(reply.failed).toEqual([{ key: 'projects:p1:description', reason: 'too hard' }])
    expect(reply.drafts).toHaveLength(2)
  })

  it('stops asking a service that is down, and keeps what it gave', async () => {
    const s = emptyStore()
    s.projects = Array.from({ length: 20 }, (_, i) => makeProject({ id: `p${i}`, long_description: {} }))
    let calls = 0
    const reply = await runFill(s, missingIn(s, 'en', 'no'), 'en', 'no', hooks({
      translate: async () => { if (++calls > 2) throw new Error('down'); return 'x' },
    }))
    expect(calls).toBeLessThan(10)
    expect(reply).toMatchObject({ stopped: 'failed', asked: 20 })
    expect(reply.drafts).toHaveLength(2)
  })

  it('fails outright when nothing came back at all', async () => {
    const s = store()
    await expect(runFill(s, missingIn(s, 'en', 'no'), 'en', 'no', hooks({
      translate: async () => { throw new Error('down') },
    }))).rejects.toThrow('down')
  })

  it('waits out a request limit and asks again', async () => {
    const s = store()
    const slept: number[] = []
    let refused = false
    const reply = await runFill(s, missingIn(s, 'en', 'no').slice(0, 1), 'en', 'no', hooks({
      translate: async () => {
        if (!refused) { refused = true; throw Object.assign(new Error('slow down'), { status: 429, retryAfterMs: 7000 }) }
        return 'x'
      },
      sleep: async (ms) => { slept.push(ms) },
    }))
    expect(slept).toEqual([7000])
    expect(reply.drafts).toHaveLength(1)
  })

  const many = (n: number) => {
    const s = emptyStore()
    s.projects = Array.from({ length: n }, (_, i) => makeProject({ id: `p${i}`, description: { en: `t${i}` }, long_description: {} }))
    return s
  }
  const fill = (s: ResumeStore, over: Partial<FillHooks>) => runFill(s, missingIn(s, 'en', 'no'), 'en', 'no', hooks(over))
  const limited = (over: object = {}) => Object.assign(new Error('slow down'), { status: 429, ...over })

  it('stops at the third failure in a row, and keeps what was already on its way', async () => {
    const asked: string[] = []
    const reply = await fill(many(12), {
      translate: async (t) => {
        asked.push(t)
        if (['t0', 't1', 't2'].includes(t)) throw new Error('down')
        await new Promise((r) => setTimeout(r, 1))
        return 'x'
      },
    })
    expect(asked).toEqual(['t0', 't1', 't2', 't3', 't4'])
    expect(reply.drafts.map((d) => d.key)).toEqual(['projects:p3:description', 'projects:p4:description'])
    expect(reply).toMatchObject({ stopped: 'failed', asked: 12 })
    expect(reply.failed).toHaveLength(3)
  })

  it('goes on through failures with a success between them', async () => {
    let turn: Promise<unknown> = Promise.resolve()
    const reply = await fill(many(9), {
      // One answer at a time, so "in a row" is the order of the fields.
      translate: (t) => {
        const mine = turn.then(() => new Promise((r) => setTimeout(r, 0))).then(() => {
          if (Number(t.slice(1)) % 3 !== 2) throw new Error('hard')
          return 'x'
        })
        turn = mine.catch(() => {})
        return mine
      },
    })
    expect(reply).toMatchObject({ stopped: null, asked: 9 })
    expect([reply.drafts.length, reply.failed.length]).toEqual([3, 6])
  })

  it('counts an empty translation as a failure, and one with no message as one', async () => {
    const reply = await fill(many(3), {
      translate: async (t) => { if (t === 't1') throw undefined; return t === 't0' ? ' ' : 'x' },
    })
    expect(reply.failed).toEqual(expect.arrayContaining([
      { key: 'projects:p0:description', reason: 'The translation came back empty.' },
      { key: 'projects:p1:description', reason: 'Translation failed' },
    ]))
    expect(reply.drafts).toEqual([{ key: 'projects:p2:description', text: 'x' }])
  })

  it('fails with the reason when the only fields asked for failed', async () => {
    await expect(fill(many(1), { translate: async () => { throw new Error('too hard') } })).rejects.toThrow('too hard')
  })

  it('reports each field as it is done, and each wait as it starts and ends', async () => {
    const done: number[] = []
    const waits: number[] = []
    let refused = false
    await fill(many(4), {
      translate: async () => { if (!refused) { refused = true; throw limited({ retryAfterMs: 5 }) } return 'x' },
      onProgress: (n) => done.push(n), onWait: (ms) => waits.push(ms),
    })
    expect(done).toEqual([1, 2, 3, 4])
    expect(waits).toEqual([5, 0])
  })

  it('waits longer each time a limit names no wait, then gives up', async () => {
    const slept: number[] = []
    let calls = 0
    await expect(fill(many(1), {
      translate: async () => { calls++; throw limited() }, sleep: async (ms) => { slept.push(ms) },
    })).rejects.toThrow('slow down')
    expect(slept).toEqual([...QUOTA_BACKOFF_MS])
    expect(calls).toBe(QUOTA_BACKOFF_MS.length + 1)
  })

  it('waits as long as the limit allows and no longer', async () => {
    const run = async (retryAfterMs: number) => {
      const slept: number[] = []
      let calls = 0
      const reply = await fill(many(5), {
        translate: async (t) => { calls++; if (t === 't3' && !slept.length) throw limited({ retryAfterMs, message: '' }); return 'x' },
        sleep: async (ms) => { slept.push(ms) },
      })
      return { slept, calls, reply }
    }
    const longest = await run(MAX_QUOTA_WAIT_MS)
    expect(longest.slept).toEqual([MAX_QUOTA_WAIT_MS])
    expect(longest.reply).toMatchObject({ failed: [], stopped: null })
    const over = await run(MAX_QUOTA_WAIT_MS + 1)
    expect(over.slept).toEqual([])
    expect(over.reply.stopped).toBe('failed')
    expect(over.reply.failed[0]).toEqual({ key: 'projects:p3:description', reason: 'Translation failed' })
  })

  it('says a refused service refused, when the service does not', async () => {
    await expect(fill(many(1), {
      translate: async () => { throw limited({ retryAfterMs: MAX_QUOTA_WAIT_MS + 1, message: '' }) },
    })).rejects.toThrow('The translation service refused more requests.')
  })

  it('asks for nothing more when it is cancelled during a wait, and calls no field failed for it', async () => {
    let cancelled = false
    const asked: string[] = []
    const reply = await fill(many(4), {
      translate: async (t) => { asked.push(t); if (t === 't0') throw limited({ retryAfterMs: 5 }); return 'x' },
      sleep: async () => { cancelled = true }, cancelled: () => cancelled,
    })
    expect(asked.filter((t) => t === 't0')).toHaveLength(1)
    expect(reply).toMatchObject({ stopped: 'cancelled', failed: [], asked: 4 })
    expect(reply.drafts.map((d) => d.key)).not.toContain('projects:p0:description')
  })

  it('does not throw when it is cancelled with nothing drafted', async () => {
    let cancelled = false
    const reply = await fill(many(4), {
      translate: async () => { cancelled = true; throw new Error('hard') }, cancelled: () => cancelled,
    })
    expect(reply).toMatchObject({ drafts: [], stopped: 'cancelled' })
  })
})

describe('the review and the apply', () => {
  const setup = () => {
    const data = store()
    const slots = missingIn(data, 'en', 'no')
    const reply: FillReply = { drafts: slots.map((s) => ({ key: s.key, text: s.rich ? '<p>Utkast</p>' : 'Utkast' })), failed: [], asked: 3, stopped: null }
    return { data, baseline: fillBaseline(slots, 'en'), reply }
  }
  const edit = (data: ResumeStore, patch: Partial<ResumeStore['projects'][number]>): ResumeStore =>
    ({ ...data, projects: [{ ...data.projects[0], ...patch }] })

  it('writes every accepted draft into its slot and touches nothing else', () => {
    const { data, baseline, reply } = setup()
    const { rows } = reviewFill(reply, data, baseline, 'no')
    const out = applyFill(data, rows, baseline, 'no')
    expect(out.applied).toHaveLength(3)
    expect(out.data.projects[0].description).toEqual({ en: 'Billing', no: 'Utkast' })
    expect(out.data.projects[0].highlights).toEqual([{ en: 'Cut the cost', no: 'Kuttet kostnaden' }, { en: 'Shipped it', no: 'Utkast' }])
    expect(out.data.projects[0].customer).toBe(data.projects[0].customer)
    expect(data.projects[0].description).toEqual({ en: 'Billing' })
  })

  it('writes the header’s own fields', () => {
    const data = emptyStore()
    data.resume = makeResume({ title: {}, nationality: { en: 'Norwegian' } })
    const slots = missingIn(data, 'en', 'no')
    const baseline = fillBaseline(slots, 'en')
    const { rows } = reviewFill({ drafts: [{ key: slots[0].key, text: 'Norsk' }], failed: [], asked: 1, stopped: null }, data, baseline, 'no')
    expect(applyFill(data, rows, baseline, 'no').data.resume?.nationality).toEqual({ en: 'Norwegian', no: 'Norsk' })
  })

  it('never overwrites a slot filled since the run started', () => {
    const { data, baseline, reply } = setup()
    const { rows } = reviewFill(reply, data, baseline, 'no')
    const typed = edit(data, { description: { en: 'Billing', no: 'Skrevet selv' } })
    const out = applyFill(typed, rows, baseline, 'no')
    expect(out.data.projects[0].description.no).toBe('Skrevet selv')
    expect(out.skipped).toEqual(['projects:p1:description'])
    expect(reviewFill(reply, typed, baseline, 'no').rows[0].stale).toMatch(/has text now/)
  })

  it('skips a field whose source changed since the run started', () => {
    const { data, baseline, reply } = setup()
    const { rows } = reviewFill(reply, data, baseline, 'no')
    const changed = edit(data, { description: { en: 'Billing, rewritten' } })
    const out = applyFill(changed, rows, baseline, 'no')
    expect(out.data.projects[0].description).toEqual({ en: 'Billing, rewritten' })
    expect(out.skipped).toEqual(['projects:p1:description'])
    expect(reviewFill(reply, changed, baseline, 'no').rows[0].stale).toMatch(/changed the source/)
  })

  it('does not put a list entry’s draft on the entry that took its place', () => {
    const { data, baseline, reply } = setup()
    const { rows } = reviewFill(reply, data, baseline, 'no')
    const moved = edit(data, { highlights: [{ en: 'Shipped it' }, { en: 'Something else' }] })
    expect(applyFill(moved, rows, baseline, 'no').data.projects[0].highlights).toEqual(moved.projects[0].highlights)
  })

  it('drops a draft whose item is gone, and counts what was never reached', () => {
    const { data, baseline, reply } = setup()
    const review = reviewFill({ ...reply, asked: 8 }, { ...data, projects: [] }, baseline, 'no')
    expect(review).toMatchObject({ rows: [], gone: 3, notReached: 5 })
    expect(applyFill({ ...data, projects: [] }, reviewFill(reply, data, baseline, 'no').rows, baseline, 'no').skipped).toHaveLength(3)
  })

  it('names what failed, counts it as reached, and passes on why the run stopped', () => {
    const { data, baseline, reply } = setup()
    const failed = [{ key: 'projects:p1:highlights#1', reason: 'hard' }, { key: 'projects:nope:description', reason: 'down' }]
    const review = reviewFill({ drafts: reply.drafts.slice(0, 1), failed, asked: 8, stopped: 'failed' }, data, baseline, 'no')
    expect(review).toMatchObject({ gone: 0, notReached: 5, stopped: 'failed' })
    expect(review.failed).toEqual([
      { label: expect.stringMatching(/ · Highlights 2$/), reason: 'hard' }, { label: 'A field that is gone', reason: 'down' },
    ])
  })

  it('writes to the one item, skips a draft edited down to nothing, and returns the same store when nothing is written', () => {
    const { data, baseline, reply } = setup()
    data.projects.push(makeProject({ id: 'p2', description: { en: 'Billing' } }))
    const { rows } = reviewFill(reply, data, baseline, 'no')
    expect(applyFill(data, rows, baseline, 'no').data.projects[1]).toBe(data.projects[1])
    const emptied = applyFill(data, rows.map((r) => ({ ...r, draft: '<p> </p>' })), baseline, 'no')
    expect(emptied).toMatchObject({ applied: [], skipped: rows.map((r) => r.slot.key) })
    expect(emptied.data).toBe(data)
  })

  it('refuses a run that did not record what it was sent', () => {
    const { data, reply } = setup()
    expect(() => reviewFill(reply, data, undefined, 'no')).toThrow(/Run it again/)
  })

  it('fills the project links that carry the same registry name, and leaves a renamed one', () => {
    const data = emptyStore()
    const link = (name: Record<string, string>) => makeProjectSkill({ skill_id: 's1', name })
    data.skills = [makeSkill({ id: 's1', name: { en: 'Leadership' } })]
    data.projects = [makeProject({
      id: 'p1', description: {}, long_description: {},
      skills: [link({ en: 'Leadership' }), link({ en: 'Leading' }), link({ en: 'Leadership', no: 'Lederskap' })],
    })]
    const slots = missingIn(data, 'en', 'no')
    const baseline = fillBaseline(slots, 'en')
    const { rows } = reviewFill({ drafts: [{ key: 'skills:s1:name', text: 'Ledelse' }], failed: [], asked: 1, stopped: null }, data, baseline, 'no')
    const out = applyFill(data, rows, baseline, 'no').data
    expect(out.skills[0].name.no).toBe('Ledelse')
    expect(out.projects[0].skills.map((x) => x.name.no)).toEqual(['Ledelse', undefined, 'Lederskap'])
  })
})

describe('a filled registry name', () => {
  it.each([
    ['skills', 'skill_id', makeSkill, makeProjectSkill], ['roles', 'role_id', makeRole, makeProjectRole],
    ['industries', 'industry_id', makeIndustry, makeProjectIndustry],
  ] as const)('of %s reaches the links to that entry only', (list, idKey, entry, link) => {
    const data = emptyStore()
    const name = { en: 'Same name' }
    Object.assign(data, { [list]: [entry({ id: 'mine', name })] })
    data.projects = [
      makeProject({ description: {}, long_description: {}, [list]: [link({ [idKey]: 'mine', name }), link({ [idKey]: 'other', name })] }),
      makeProject({ description: {}, long_description: {} }),
    ]
    const baseline = fillBaseline(missingIn(data, 'en', 'no'), 'en')
    const { rows } = reviewFill({ drafts: [{ key: `${list}:mine:name`, text: 'Samme navn' }], failed: [], asked: 1, stopped: null }, data, baseline, 'no')
    const out = applyFill(data, rows, baseline, 'no').data
    expect(out.projects[0][list].map((l) => l.name)).toEqual([{ en: 'Same name', no: 'Samme navn' }, name])
    expect(out.projects[1]).toBe(data.projects[1])
  })
})

describe('the stored reply', () => {
  it('reads back, dropping what is not a draft, and takes an edit', () => {
    const raw = JSON.stringify({ drafts: [{ key: 'a', text: 'x' }, { key: 1 }, null], failed: 'no', asked: 3, stopped: 'odd' })
    expect(parseFillReply(raw)).toEqual({ drafts: [{ key: 'a', text: 'x' }], failed: [], asked: 3, stopped: null })
    expect(parseFillReply(withDraft(raw, 'a', 'mine')).drafts).toEqual([{ key: 'a', text: 'mine' }])
    for (const bad of ['{}', 'null', '[]']) expect(() => parseFillReply(bad), bad).toThrow('The stored drafts could not be read.')
  })

  it('keeps every part of a whole reply, and counts the drafts where the number asked for is missing', () => {
    for (const stopped of ['cancelled', 'failed', null] as const) {
      const reply: FillReply = { drafts: [{ key: 'a', text: 'x' }, { key: 'b', text: 'y' }], failed: [{ key: 'c', reason: 'hard' }], asked: 9, stopped }
      expect(parseFillReply(JSON.stringify(reply))).toEqual(reply)
      expect(parseFillReply(withDraft(JSON.stringify(reply), 'a', 'mine'))).toEqual({ ...reply, drafts: [{ key: 'a', text: 'mine' }, reply.drafts[1]] })
    }
    expect(parseFillReply(JSON.stringify({ drafts: [{ key: 'a', text: 'x' }, { key: 'b' }] }))).toEqual(
      { drafts: [{ key: 'a', text: 'x' }], failed: [], asked: 2, stopped: null })
  })

  it('edits a rich draft as lines, keeping the list while the line count holds', () => {
    const slot = fillSlots(store()).find((s) => s.key === 'projects:p1:long_description')!
    const stored = '<p>En</p><ul><li>To</li></ul>'
    expect(draftAsText(slot, stored)).toBe('En\nTo')
    expect(draftFromText(slot, stored, 'En\nTre <b>')).toBe('<p>En</p><ul><li>Tre &lt;b&gt;</li></ul>')
    expect(draftFromText(slot, stored, 'Alt i ett')).toBe('<p>Alt i ett</p>')
    expect(draftFromText(slot, stored, '\n En \n  \n Tre \n')).toBe('<p>En</p><ul><li>Tre</li></ul>')
  })

  it('edits a plain draft as it stands, trimmed', () => {
    const slot = fillSlots(store()).find((s) => s.key === 'projects:p1:description')!
    expect(draftAsText(slot, 'R&D')).toBe('R&D')
    expect(draftFromText(slot, 'R&D', ' R&D <x> ')).toBe('R&D <x>')
  })
})

it('a profile’s title, introduction and description are all offered', () => {
  const s = emptyStore()
  s.key_qualifications = [makeKQ({ id: 'k', tag_line: { en: 'Architect' }, summary_short: { en: '<p>Hi</p>' }, summary: { en: '<p>Long</p>' } })]
  expect(keys(s)).toEqual(['key_qualifications:k:tag_line', 'key_qualifications:k:summary_short', 'key_qualifications:k:summary'])
})

describe('fillSlots: where a slot says it is', () => {
  it('has nothing in an empty document', () => {
    expect(fillSlots({ ...emptyStore(), resume: null })).toEqual([])
  })

  it('names the personal details as the editor does', () => {
    const s = emptyStore()
    s.resume = makeResume({ title: { en: 'Consultant' } })
    expect(fillSlots(s)[0]).toMatchObject({ group: 'Personal Details', itemLabel: 'Personal Details', fieldLabel: 'Title' })
  })
})
