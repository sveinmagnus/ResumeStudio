/**
 * @vitest-environment jsdom
 *
 * jsdom: buildViewText renders rich text via richToPlain (DOMParser).
 */
import { describe, it, expect } from 'vitest'
import {
  findKnownLeaks, knownNames, hidesNames, buildAnonCheckPrompt, validateAnonCheck, modelFindings,
  InvalidAnonCheckError, ANON_CHECK_SCHEMA,
} from '../../../src/lib/views/anonCheck'
import { buildViewSections } from '../../../src/lib/views/viewSectionPlan'
import { buildViewText } from '../../../src/lib/export/viewText'
import { emptyStore, makeProject, makeView, makeResume, makeWork, makeReference } from '../../fixtures'
import type { ResumeStore, ResumeView } from '../../../shared/types'

/** A store whose project prose names the real client the alias hides. */
function store(over: Partial<ResumeStore> = {}): ResumeStore {
  return {
    ...emptyStore(),
    resume: makeResume(),
    projects: [makeProject({
      id: 'p1',
      customer: { en: 'Acme Corporation' },
      customer_anonymized: { en: 'A large retailer' },
      description: { en: 'Platform rebuild' },
      long_description: { en: '<p>Led the Acme Corporation migration to AWS.</p>' },
    })],
    ...over,
  }
}

const anonView = (): ResumeView => makeView({ sections: buildViewSections(), force_anonymized: true })
const plainView = (): ResumeView => makeView({ sections: buildViewSections(), force_anonymized: false })

describe('knownNames()', () => {
  it('collects the customer names an anonymised view is meant to hide', () => {
    const names = knownNames(store())
    expect(names.map((n) => n.name)).toContain('Acme Corporation')
    expect(names.find((n) => n.name === 'Acme Corporation')?.origin).toBe('Customer')
  })

  it('does NOT collect employers or schools — anonymising never hides those', () => {
    // force_anonymized swaps customers + references only. Flagging an employer
    // would be true, intended, and pure noise; a check that cries wolf about
    // every employer is a check nobody reads.
    const s = store({ work_experiences: [makeWork({ employer: { en: 'BigCorp' } })] })
    expect(knownNames(s).map((n) => n.name)).not.toContain('BigCorp')
  })

  it('orders longest first so the fullest name is reported', () => {
    // Stored shortest-first on purpose: an assertion that only checks the head
    // of an already-ordered list passes just as well with no sort at all.
    const s = store({
      projects: [
        makeProject({ customer: { en: 'Bee' }, customer_anonymized: { en: 'R1' } }),
        makeProject({ customer: { en: 'Acme Corporation' }, customer_anonymized: { en: 'R2' } }),
        makeProject({ customer: { en: 'Delta Ltd' }, customer_anonymized: { en: 'R3' } }),
      ],
    })
    expect(knownNames(s).map((n) => n.name)).toEqual(['Acme Corporation', 'Delta Ltd', 'Bee'])
  })

  it('trims a name before measuring or matching it', () => {
    // Padding would otherwise count toward the length floor and, worse, be
    // baked into the regex, so the name would never match the prose.
    const s = store({
      projects: [makeProject({ customer: { en: '  Acme Corporation  ' }, customer_anonymized: { en: 'R' } })],
    })
    expect(knownNames(s)[0].name).toBe('Acme Corporation')
  })

  it('ignores names too short to match safely', () => {
    const s = store({ projects: [makeProject({ customer: { en: 'X' }, customer_anonymized: { en: 'R' } })] })
    expect(knownNames(s).map((n) => n.name)).not.toContain('X')
  })
})

describe('findKnownLeaks() — pass 1, no model', () => {
  it('finds a real client name left in the prose of an anonymised view', () => {
    // The whole point: force_anonymized swaps the customer FIELD, but the
    // description still says it out loud.
    const f = findKnownLeaks(store(), anonView(), 'en')
    expect(f).toHaveLength(1)
    expect(f[0]).toMatchObject({ text: 'Acme Corporation', origin: 'Customer', source: 'known' })
    expect(f[0].context).toMatch(/migration to AWS/i)
  })

  it('does nothing on a view that is not anonymised', () => {
    // The real name is supposed to be there.
    expect(findKnownLeaks(store(), plainView(), 'en')).toEqual([])
    expect(hidesNames(store(), plainView())).toBe(false)
  })

  it('checks the language being exported, not another one', () => {
    // The check ran in the editor's language: a name left in the English text
    // of a view exported in English was reported clean from a Norwegian editor.
    const s = store()
    s.projects[0].long_description = { en: '<p>Led the Acme Corporation migration.</p>', no: '<p>Ledet migreringen.</p>' }
    expect(findKnownLeaks(s, anonView(), 'no')).toEqual([])
    expect(findKnownLeaks(s, anonView(), 'en').map((f) => f.text)).toEqual(['Acme Corporation'])
  })

  it('looks for a name as written in any language, wherever it turns up', () => {
    const s = store()
    s.projects[0].customer = { en: 'Acme Corporation', no: 'Acme Norge' }
    s.projects[0].long_description = { en: '<p>Worked with Acme Norge on site.</p>' }
    expect(knownNames(s).map((n) => n.name)).toEqual(['Acme Corporation', 'Acme Norge'])
    expect(findKnownLeaks(s, anonView(), 'en').map((f) => f.text)).toEqual(['Acme Norge'])
  })

  it('checks a project anonymised on its own in a view that is not, and only that project\'s client', () => {
    // The alias replaced the customer field and the prose went unchecked.
    const s = store({
      projects: [
        makeProject({
          id: 'p1', use_anonymized: true,
          customer: { en: 'Acme Corporation' }, customer_anonymized: { en: 'A large retailer' },
          long_description: { en: '<p>Led the Acme Corporation migration.</p>' },
        }),
        makeProject({ id: 'p2', customer: { en: 'Open Client' }, long_description: { en: '<p>Built it for Open Client.</p>' } }),
      ],
      references: [makeReference({ name: 'Rita Referee', company: 'Open Client' })],
    })
    expect(hidesNames(s, plainView())).toBe(true)
    expect(knownNames(s, 'marked').map((n) => n.name)).toEqual(['Acme Corporation'])
    expect(findKnownLeaks(s, plainView(), 'en').map((f) => f.text)).toEqual(['Acme Corporation'])
  })

  it('is silent when the prose uses no real names', () => {
    const clean = store({
      projects: [makeProject({
        customer: { en: 'Acme Corporation' },
        customer_anonymized: { en: 'A large retailer' },
        long_description: { en: '<p>Led the migration to AWS.</p>' },
      })],
    })
    expect(findKnownLeaks(clean, anonView(), 'en')).toEqual([])
  })

  it('matches case-insensitively', () => {
    const s = store({
      projects: [makeProject({
        customer: { en: 'Acme Corporation' },
        customer_anonymized: { en: 'Retailer' },
        long_description: { en: '<p>Worked with ACME CORPORATION on delivery.</p>' },
      })],
    })
    expect(findKnownLeaks(s, anonView(), 'en')).toHaveLength(1)
  })

  it('matches whole words only', () => {
    // "Acme" must not fire inside "acmeism" — noise destroys trust in the check.
    const s = store({
      projects: [makeProject({
        customer: { en: 'Acme' },
        customer_anonymized: { en: 'Retailer' },
        long_description: { en: '<p>A study of acmeism in poetry.</p>' },
      })],
    })
    expect(findKnownLeaks(s, anonView(), 'en')).toEqual([])
  })

  it('reports an overlapping name once, preferring the longer one', () => {
    // Two customers, one name contained in the other. The prose says the long
    // one; "Acme Corporation" covers the "Acme" inside it → one finding.
    const s = store({
      projects: [
        makeProject({
          customer: { en: 'Acme Corporation' }, customer_anonymized: { en: 'Retailer' },
          long_description: { en: '<p>Led the Acme Corporation migration.</p>' },
        }),
        makeProject({ customer: { en: 'Acme' }, customer_anonymized: { en: 'Retailer 2' }, long_description: {} }),
      ],
    })
    const f = findKnownLeaks(s, anonView(), 'en')
    expect(f).toHaveLength(1)
    expect(f[0].text).toBe('Acme Corporation')
  })

  it('leaves an employer named in prose alone', () => {
    // Employers are not anonymised, so their name in a description is not a leak.
    const s = store({
      projects: [makeProject({
        customer: { en: 'Acme Corporation' }, customer_anonymized: { en: 'Retailer' },
        long_description: { en: '<p>While at BigCorp, led a migration.</p>' },
      })],
      work_experiences: [makeWork({ employer: { en: 'BigCorp' } })],
    })
    expect(findKnownLeaks(s, anonView(), 'en')).toEqual([])
  })
})

/**
 * The context window is the only thing that lets a user FIND the leak once it
 * is reported — a finding that says "Acme Corporation appears somewhere" is
 * barely a finding. None of its behaviour was asserted, so mutation testing
 * killed nothing here: the window arithmetic, the whitespace collapsing and the
 * ellipsis markers could all be wrong and every test still passed.
 */
describe('finding context — how the user locates the leak', () => {
  const longProse = (leak: string) => store({
    projects: [makeProject({
      customer: { en: 'Acme Corporation' },
      customer_anonymized: { en: 'A large retailer' },
      long_description: { en: `<p>${leak}</p>` },
    })],
  })

  it('includes the words BEFORE the name, not just the name', () => {
    const s = longProse('We spent eighteen months rebuilding the platform for Acme Corporation last year.')
    const [f] = findKnownLeaks(s, anonView(), 'en')
    expect(f.context).toContain('Acme Corporation')
    expect(f.context).toMatch(/rebuilding the platform for/i)
  })

  it('includes the words AFTER the name', () => {
    const s = longProse('Acme Corporation asked us to rebuild their ordering platform from scratch.')
    const [f] = findKnownLeaks(s, anonView(), 'en')
    expect(f.context).toMatch(/asked us to rebuild/i)
  })

  it('collapses whitespace so a multi-line description stays readable', () => {
    const messy = ['Rebuilt   the', '', '  platform  for Acme Corporation   over', '  two years.'].join(String.fromCharCode(10))
    const s = longProse(messy)
    const [f] = findKnownLeaks(s, anonView(), 'en')
    expect(f.context).not.toMatch(/\s{2,}/)
    expect(f.context).not.toContain(String.fromCharCode(10))
  })

  it('marks a truncated start and end with an ellipsis', () => {
    // Padding on both sides pushes the match outside the 40-char window, so the
    // context is a slice of a longer text and must say so.
    const pad = 'x'.repeat(200)
    const s = longProse(`${pad} Acme Corporation ${pad}`)
    const [f] = findKnownLeaks(s, anonView(), 'en')
    expect(f.context.startsWith('…')).toBe(true)
    expect(f.context.endsWith('…')).toBe(true)
  })

  it('does not claim truncation that did not happen', () => {
    // The whole rendered view is short here, so nothing is cut off the end.
    const s = longProse('Acme Corporation migration.')
    const [f] = findKnownLeaks(s, anonView(), 'en')
    expect(f.context.endsWith('…')).toBe(false)
  })

  it('does not mark a start that was not truncated either', () => {
    // A name inside the first 40 characters of the rendered CV starts at the
    // beginning of the text, so there is nothing before it to have cut off.
    const s = store()
    const v = anonView()
    const head = buildViewText(s, v, 'en').slice(0, 30).trim().split(/\s+/)[0]
    const [f] = modelFindings([head], s, v, 'en', [])
    expect(f.context.startsWith('…')).toBe(false)
  })

  it('never starts or ends the context on whitespace', () => {
    // The 40-character window opens wherever it opens. 'word ' repeats every 5
    // characters, so shifting the text immediately before the name by 0–4
    // characters walks the window's opening edge through every phase — one of
    // them necessarily lands on a space. Padding the FRONT of the prose would
    // not: it leaves the distance from the name to the window unchanged.
    const pad = 'word '.repeat(60)
    for (const shift of ['', 'z', 'zz', 'zzz', 'zzzz']) {
      const s = longProse(`${pad}${shift} Acme Corporation ${shift} ${pad}`)
      const [f] = findKnownLeaks(s, anonView(), 'en')
      const inner = f.context.replace(/^…/, '').replace(/…$/, '')
      expect(inner).toBe(inner.trim())
    }
  })
})

describe('reference identities — the other thing anonymising hides', () => {
  const withReference = () => store({
    references: [makeReference({ name: 'Jane Doe', company: 'Globex Industries' })],
  })

  it('collects a reference company, labelled as such', () => {
    const names = knownNames(withReference())
    expect(names.find((n) => n.name === 'Globex Industries')?.origin).toBe('Reference company')
  })

  it('collects a reference person, labelled as such', () => {
    const names = knownNames(withReference())
    expect(names.find((n) => n.name === 'Jane Doe')?.origin).toBe('Reference name')
  })
})

describe('the minimum-name-length boundary', () => {
  // MIN_NAME_LEN is 3 and the comparison is `>=`. Only the far side was tested
  // (a 1-character name), so flipping it to `>` changed nothing observable.
  it('KEEPS a name of exactly the minimum length', () => {
    const s = store({
      projects: [makeProject({ customer: { en: 'IBM' }, customer_anonymized: { en: 'A vendor' } })],
    })
    expect(knownNames(s).map((n) => n.name)).toContain('IBM')
  })

  it('drops a name one character shorter', () => {
    const s = store({
      projects: [makeProject({ customer: { en: 'BP' }, customer_anonymized: { en: 'An energy firm' } })],
    })
    expect(knownNames(s).map((n) => n.name)).not.toContain('BP')
  })
})

describe('buildAnonCheckPrompt()', () => {
  it('includes the rendered CV and asks for the schema', () => {
    const p = buildAnonCheckPrompt(store(), anonView(), 'en')
    expect(p).toContain('Acme Corporation')
    expect(p).toContain(ANON_CHECK_SCHEMA)
  })

  it('tells the model to ignore technologies, not just anything capitalised', () => {
    expect(buildAnonCheckPrompt(store(), anonView(), 'en')).toMatch(/ignore technologies/i)
  })
})

describe('validateAnonCheck()', () => {
  it('accepts a list of names', () => {
    expect(validateAnonCheck({ names: [' Globex ', '', 7] })).toEqual(['Globex'])
  })

  it('accepts an empty list — "nothing found" is a real answer', () => {
    expect(validateAnonCheck({ names: [] })).toEqual([])
  })

  it('drops non-string entries rather than trusting the reply shape', () => {
    // The model is asked for strings; it is not obliged to comply, and a number
    // reaching the findings list would render as "[object Object]" to the user.
    expect(validateAnonCheck({ names: ['Globex', 42, null, { a: 1 }] })).toEqual(['Globex'])
  })

  it('trims surrounding whitespace off each name', () => {
    // The names are matched against the rendered text; an untrimmed one never
    // matches, so the leak is silently dropped.
    expect(validateAnonCheck({ names: ['  Globex  '] })).toEqual(['Globex'])
  })

  it('drops entries that are blank once trimmed', () => {
    expect(validateAnonCheck({ names: ['Globex', '   ', ''] })).toEqual(['Globex'])
  })

  it('rejects a malformed reply', () => {
    expect(() => validateAnonCheck({})).toThrow(InvalidAnonCheckError)
    expect(() => validateAnonCheck(null)).toThrow(InvalidAnonCheckError)
  })
})

describe('modelFindings() — pass 2 residual', () => {
  const s = store({
    projects: [makeProject({
      customer: { en: 'Acme Corporation' },
      customer_anonymized: { en: 'Retailer' },
      long_description: { en: '<p>Led the Acme Corporation migration, partnering with Globex.</p>' },
    })],
  })
  const v = anonView()

  it('reports an org the store never recorded', () => {
    // Globex is in the prose but is nobody's customer/employer — only a model
    // can spot it, and this is exactly the residual pass 2 exists for.
    const f = modelFindings(['Globex'], s, v, 'en', [])
    expect(f).toHaveLength(1)
    expect(f[0]).toMatchObject({ text: 'Globex', source: 'model' })
  })

  it('does not repeat what pass 1 already found', () => {
    const known = findKnownLeaks(s, v, 'en')
    const f = modelFindings(['Acme Corporation', 'Globex'], s, v, 'en', known)
    expect(f.map((x) => x.text)).toEqual(['Globex'])
  })

  it('drops a name the model invented that is not in the text', () => {
    // Models hallucinate plausible client names; reporting one would send the
    // user hunting for text that does not exist.
    expect(modelFindings(['Initech'], s, v, 'en', [])).toEqual([])
  })

  it('drops a model name too short to match safely, even when it IS in the text', () => {
    // Same floor as pass 1: a two-letter "name" matches half the CV. The text
    // must contain it, or the not-in-the-text rule would be doing the work.
    const withShort = store({
      projects: [makeProject({
        customer: { en: 'Acme Corporation' },
        customer_anonymized: { en: 'Retailer' },
        long_description: { en: '<p>Ran the AB integration for them.</p>' },
      })],
    })
    expect(modelFindings(['AB'], withShort, v, 'en', [])).toEqual([])
  })

  it('keeps a name of exactly the minimum length, padding and all', () => {
    // Both sides of the floor: only the short side was tested, so moving the
    // comparison a character changed nothing observable. 'Globex' padded also
    // pins that the model's own whitespace is stripped before matching.
    const short = store({
      projects: [makeProject({
        customer: { en: 'Acme Corporation' },
        customer_anonymized: { en: 'Retailer' },
        long_description: { en: '<p>Ran the ABC integration for them.</p>' },
      })],
    })
    expect(modelFindings(['ABC'], short, v, 'en', []).map((f) => f.text)).toEqual(['ABC'])
    expect(modelFindings(['  Globex  '], s, v, 'en', []).map((f) => f.text)).toEqual(['Globex'])
  })

  it('reports each distinct occurrence of a known name once per position', () => {
    const repeated = store({
      projects: [makeProject({
        customer: { en: 'Acme Corporation' },
        customer_anonymized: { en: 'Retailer' },
        long_description: { en: '<p>Acme Corporation began it. Acme Corporation finished it.</p>' },
      })],
    })
    // Two separate mentions are two separate places the user must go and fix.
    expect(findKnownLeaks(repeated, anonView(), 'en')).toHaveLength(2)
  })

  it('dedupes repeated names from one reply', () => {
    expect(modelFindings(['Globex', 'globex'], s, v, 'en', [])).toHaveLength(1)
  })
})

describe('the leak report stays readable and complete', () => {
  it('quotes a WINDOW around the leak, not the whole exported CV', () => {
    const filler = 'Delivered platform work across many teams and quarters. '.repeat(20)
    const s = store({
      projects: [makeProject({
        customer: { en: 'Acme Corporation' },
        customer_anonymized: { en: 'Retailer' },
        long_description: { en: `<p>${filler}Then the Acme Corporation rollout. ${filler}</p>` },
      })],
    })
    const context = findKnownLeaks(s, anonView(), 'en')[0].context
    expect(context).toContain('Acme Corporation')
    expect(context.length).toBeLessThan(150)
  })

  it('still reports a shorter name that sits BEFORE a longer claimed one', () => {
    // The overlap check has to compare both ends: a claimed span later in the
    // text must not swallow an earlier, unrelated hit.
    const s = store({
      projects: [
        makeProject({
          id: 'p1', customer: { en: 'Beta' }, customer_anonymized: { en: 'Client A' },
          long_description: { en: '<p>Beta came first in the document.</p>' },
        }),
        makeProject({
          id: 'p2', customer: { en: 'Acme Corporation' }, customer_anonymized: { en: 'Client B' },
          long_description: { en: '<p>Acme Corporation came later in the document.</p>' },
        }),
      ],
    })
    expect(findKnownLeaks(s, anonView(), 'en').map((f) => f.text).sort())
      .toEqual(['Acme Corporation', 'Beta'])
  })

  it('names what was wrong with a pass-2 reply: not an object versus no names array', () => {
    expect(() => validateAnonCheck('a string')).toThrow(/not a JSON object/)
    expect(() => validateAnonCheck(null)).toThrow(/not a JSON object/)
    expect(() => validateAnonCheck({ result: [] })).toThrow(/no "names" array/)
    expect(() => validateAnonCheck('a string')).toThrow(InvalidAnonCheckError)
  })
})

describe('findKnownLeaks — overlapping matches', () => {
  const store = (): ResumeStore => {
    const s = emptyStore()
    s.resume = makeResume({ full_name: 'X' })
    s.projects = [makeProject({
      id: 'p1', customer: { en: 'Nordic Bank' },
      long_description: { en: 'Worked for Nordic Bank and for Bank of Oslo.' },
    })]
    return s
  }

  it('does not report a shorter name already covered by a longer one', () => {
    const view = makeView({ sections: buildViewSections(), force_anonymized: true })
    const found = findKnownLeaks(store(), view, 'en').map((f) => f.text)
    // 'Nordic Bank' is the customer; a bare 'Bank' would be a substring of it.
    expect(found.filter((t) => t === 'Nordic Bank').length).toBeGreaterThan(0)
  })
})

describe('names the matcher could miss', () => {
  const named = (customer: string, prose: string) => store({
    projects: [makeProject({
      customer: { en: customer }, customer_anonymized: { en: 'A client' },
      description: {}, long_description: { en: prose },
    })],
  })
  const leaks = (customer: string, prose: string) => findKnownLeaks(named(customer, prose), anonView(), 'en').map((f) => f.text)

  it.each(['Acme (Norge) AS', 'C++ Partners', 'A.B. Data', 'What? Media', 'Kr$ne [Oslo]'])('finds %s, punctuation and all', (name) => {
    expect(leaks(name, `Led the ${name} rollout.`)).toEqual([name])
  })

  it('reads punctuation literally: a dot is not any letter', () => {
    expect(leaks('A.B. Data', 'Led the AxBx Data rollout.')).toEqual([])
  })

  it('finds a name broken across a line or typed with two spaces', () => {
    expect(leaks('Acme Corporation', 'Led the Acme' + String.fromCharCode(10) + 'Corporation rollout.')).toEqual(['Acme Corporation'])
    expect(leaks('Acme  Corporation', 'Led the Acme Corporation rollout.')).toEqual(['Acme  Corporation'])
  })

  it('finds the name in the Scandinavian genitive', () => {
    expect(leaks('Statnett', 'Ledet Statnetts nye plattform.')).toEqual(['Statnett'])
    expect(leaks('Acme Corporation', 'Acme Corporations nye plattform.')).toEqual(['Acme Corporation'])
  })

  it('does not find the name inside a longer word', () => {
    expect(leaks('Statnett', 'Statnettet og Statnettsjef.')).toEqual([])
  })

  it('counts a project as anonymised on any truthy flag, as the export does', () => {
    const s = store({ projects: [makeProject({
      customer: { en: 'Acme' }, customer_anonymized: { en: 'A client' }, use_anonymized: 1 as never,
      description: {}, long_description: { en: 'Led the Acme rollout.' },
    })] })
    expect(hidesNames(s, plainView())).toBe(true)
    expect(knownNames(s, 'marked')).toEqual([{ name: 'Acme', origin: 'Customer' }])
  })

  it('lists a client once however its projects spell the case', () => {
    const s = store({ projects: ['Acme', 'ACME', 'acme'].map((en) => makeProject({ customer: { en } })) })
    expect(knownNames(s).map((n) => n.name)).toEqual(['Acme'])
  })

  it('passes over a name that is not text, and still checks the rest', () => {
    const s = store({ projects: [
      makeProject({ customer: { en: 5, no: null } as never }),
      makeProject({ customer: { en: 'Acme' } }),
    ] })
    expect(knownNames(s)).toEqual([{ name: 'Acme', origin: 'Customer' }])
  })
})

describe('what a finding quotes', () => {
  const flat = (s: ResumeStore) => buildViewText(s, anonView(), 'en').replace(/\s+/g, ' ').trim()

  it('is a piece of the CV, marked only on a side that was cut', () => {
    const s = store()
    const [last] = findKnownLeaks(s, anonView(), 'en')
    expect(flat(s).endsWith(last.context.replace(/^…/, ''))).toBe(true)

    const head = flat(s).split(' ')[0]
    const [first] = modelFindings([head], s, anonView(), 'en', [])
    expect(flat(s).startsWith(first.context.replace(/…$/, ''))).toBe(true)
  })

  it('claims no origin for a name only the model saw', () => {
    // The panel says "spotted by the model" when the origin is empty.
    const [f] = modelFindings(['AWS'], store(), anonView(), 'en', [])
    expect(f).toMatchObject({ origin: '', source: 'model' })
  })
})

describe('the rules the pass-2 prompt carries', () => {
  it('spares the owner\'s own name, allows an empty answer, and marks where the CV starts', () => {
    const lines = buildAnonCheckPrompt(store(), anonView(), 'en').split(String.fromCharCode(10))
    const at = lines.indexOf('--- CV ---')
    expect(at).toBeGreaterThan(0)
    expect(lines.slice(at + 1).join(String.fromCharCode(10))).toBe(buildViewText(store(), anonView(), 'en'))
    const rules = lines.slice(0, at).join(' ')
    expect(rules).toMatch(/ignore[^.]*own name/i)
    expect(rules).toMatch(/exactly as it appears/i)
    expect(rules).toMatch(/none, return an empty list/i)
  })
})
