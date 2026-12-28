import { describe, it, expect } from 'vitest'
import { emptyStore, makeIndustry, makeProject, makeProjectSkill, makeRole, makeSkill, makeView } from './fixtures'
import type { ResumeView } from '../shared/types'
import {
  describeModelTally, excludedCarriers, extractPostingTerms, findPostingTerms, modelTally, reportRows,
  validateAtsResponse, buildAtsPrompt, type AtsCoverage,
} from '../src/lib/ai/advanced/atsAudit'
import { lightStem, vocabularyFor } from '../src/lib/ai/advanced/postingWords'

const terms = (posting: string, library: string[] = []) =>
  extractPostingTerms(posting, emptyStore(), 'en', library)

/**
 * The shape of the posting the first pass was reported against: a Norwegian
 * call-off under a framework agreement. Its bullets open with verbs and
 * adjectives, its parties are capitalised as defined terms ("Kunden",
 * "Leverandøren"), its requirements are lower-case compounds, and a table row
 * puts a label and a value on neighbouring lines.
 */
const TENDER = `Avrop: Teknologileder til Riksrevisjonen
Rolle\tTeknologileder
Beskrivelse
Riksrevisjonen har behov for en teknologileder til seksjon for digitalisering. Kunden ønsker en konsulent med bred erfaring fra offentlig sektor.

Oppdragsbeskrivelse
Konsulenten skal inngå i ledergruppen og ha overordnet ansvar for teknisk arkitektur og teknologivalg. Konsulenten skal:
- Bistå ledergruppe og produktledelse med retningsvalg for teknologi og arkitektur
- Koordinere arbeidet på tvers av team, i tråd med Team Topologies og Domain Driven Design
- Hjelpe systemarkitekter og utviklere hos Leverandøren med sikkerhetsarkitektur og personvern
- Presentere teknologi og retningsvalg for ledere og utviklingsteam
- Støtte Kunden i oppfølging av Kontrakten med Leverandøren
- Sørge for kompetanseoverføring til interne ressurser

Krav til kompetanse
Minst 10 års erfaring med teknisk arkitektur i komplekse leveranseprogrammer.
God kjennskap til skyplattformer som Azure og Kubernetes.
Erfaringer fra smidig utvikling og DevOps.
Bred erfaring med sikkerhetsarkitektur, personvern (GDPR) og informasjonssikkerhet.
Vi ønsker dokumentert erfaring fra offentlig sektor, gjerne Nav eller tilsvarende etater.
Personlige egenskaper
Konsulenten må være strukturert og selvstendig, og kunne forklare teknologi for både ledere og utviklingsteam.

Avropets varighet er 12 måneder med opsjon på forlengelse. Kundens kontaktperson er oppgitt i bilag 2. Tilbudsfrist 14.01.2027. Spørsmål sendes til anskaffelser@riksrevisjonen.no.`

describe('a Norwegian tender — the posting the first pass was reported against', () => {
  const out = terms(TENDER)
  const lower = out.map((t) => t.toLowerCase())

  it('offers none of the words that merely open a line or a sentence', () => {
    for (const noise of ['Bistå', 'Koordinere', 'Hjelpe', 'Presentere', 'Støtte', 'Sørge',
      'Minst', 'God', 'Bred', 'Vi', 'Personlige', 'Erfaringer', 'Beskrivelse', 'Rolle']) {
      expect(lower, noise).not.toContain(noise.toLowerCase())
    }
  })

  it('offers none of the parties and paperwork a tender capitalises', () => {
    // "Kunden", "Leverandøren" and "Kontrakten" are capitalised mid-sentence as
    // defined terms, which is exactly what a name looks like.
    for (const noise of ['Kunden', 'Kundens', 'Kunde', 'Leverandøren', 'Leverandør', 'Kontrakten',
      'Konsulenten', 'Avropets', 'Avrop', 'Oppdragsbeskrivelse', 'Tilbudsfrist']) {
      expect(lower, noise).not.toContain(noise.toLowerCase())
    }
  })

  it('does not join a table label to the value on the next line', () => {
    expect(out.some((t) => /teknologileder\s+beskrivelse/i.test(t))).toBe(false)
  })

  it('keeps what the posting names', () => {
    for (const name of ['Riksrevisjonen', 'Nav', 'Team Topologies', 'Domain Driven Design',
      'Azure', 'Kubernetes', 'DevOps', 'GDPR']) {
      expect(out, name).toContain(name)
    }
  })

  it('finds the lower-case requirements a capital-letter rule never sees', () => {
    for (const requirement of ['arkitektur', 'teknisk arkitektur', 'offentlig sektor',
      'sikkerhetsarkitektur', 'teknologileder', 'kompetanseoverføring', 'informasjonssikkerhet']) {
      expect(lower, requirement).toContain(requirement)
    }
  })

  it('does not report an address as a term', () => {
    expect(out.some((t) => t.includes('@') || /riksrevisjonen\.no/i.test(t))).toBe(false)
  })
})

describe('an English advert', () => {
  const ADVERT = `Senior Platform Engineer

About the Role
We are looking for an experienced engineer to join our platform team.

Key Responsibilities
- Design and operate Kubernetes clusters on AWS
- Build CI/CD pipelines with GitHub Actions and Terraform
- Mentor engineers and drive incident response

Requirements
- 5+ years of experience with cloud infrastructure
- Strong knowledge of Go or Python
- Experience with infrastructure as code and incident response
- Kafka

What We Offer
Competitive salary, flexible working hours and a great team.`
  const out = terms(ADVERT)

  it('drops title-case headings and bullet openers', () => {
    for (const noise of ['About', 'Key Responsibilities', 'Requirements', 'What We Offer', 'Design',
      'Build', 'Build CI/CD', 'Mentor', 'Strong', 'Experience', 'Competitive']) {
      expect(out, noise).not.toContain(noise)
    }
  })

  it('keeps the technology, wherever it stands', () => {
    for (const name of ['Kubernetes', 'AWS', 'CI/CD', 'GitHub Actions', 'Terraform', 'Go', 'Python', 'Kafka']) {
      expect(out, name).toContain(name)
    }
  })

  it('offers a phrase the advert returns to', () => {
    expect(out).toContain('incident response')
  })
})

describe('where a capital names something', () => {
  it('takes a positional capital that heads a list of names', () => {
    expect(terms('Kafka, Flink and Spark are used daily.')).toEqual(['Kafka', 'Flink', 'Spark'])
    expect(terms('Tech stack: Kotlin og Gradle i bunn.')).toContain('Kotlin')
  })

  it('does not take a list of ordinary words for one', () => {
    expect(terms('Planlegge, koordinere og følge opp leveransene.')).toEqual([])
  })

  it('treats the word after a colon as positional', () => {
    // "Rolle: Teknologileder", "Location: Remote" — the value is capitalised
    // because it follows the label.
    expect(terms('Vi trenger hjelp. Oppstart: Snarest etter avtale.')).not.toContain('Snarest')
  })

  it('takes an acronym or an unmistakable spelling in any position', () => {
    const out = terms('TOGAF is expected. PostgreSQL too. C# and .NET are the stack, k8s the platform.')
    for (const name of ['TOGAF', 'PostgreSQL', 'C#', '.NET', 'k8s']) expect(out, name).toContain(name)
  })

  it('keeps IT, the one acronym that is also a function word', () => {
    expect(terms('We need an experienced IT architect for it.')).toContain('IT')
  })

  it('drops the abbreviations a posting is furnished with', () => {
    const out = terms('NB! Send CV to Acme AS before the deadline.')
    for (const noise of ['NB', 'CV', 'AS']) expect(out, noise).not.toContain(noise)
    expect(out).toContain('Acme')
  })

  it('reads a heading set in capitals as ordinary words', () => {
    const out = terms('KRAV TIL KOMPETANSE\nVi bruker Kubernetes i drift og forvaltning.')
    expect(out).toEqual(['Kubernetes'])
  })

  it('reports a name once across its genitive, in the base form', () => {
    const out = terms('Vi følger Riksrevisjonens metodikk. Leveransen går til Riksrevisjonen.')
    expect(out.filter((t) => /^riksrevisjonen/i.test(t))).toEqual(['Riksrevisjonen'])
  })

  it('does not read a capitalised German noun as a name', () => {
    const out = terms(
      'Wir suchen für unser Team in der Stadt eine Person mit Erfahrung in der Architektur und mit '
      + 'Kenntnissen in Kubernetes. Die Aufgaben sind die Beratung und die Planung der Systeme mit AWS.')
    expect(out).not.toContain('Stadt')
    expect(out).not.toContain('Beratung')
    expect(out).toContain('AWS')
  })
})

describe('the registries', () => {
  it('matches a registry name in whichever language the posting uses', () => {
    // The posting is Norwegian while the editor is in English: the entry has to
    // be found by its Norwegian name, and reported as the posting wrote it.
    const store = emptyStore()
    store.skills = [makeSkill({ name: { en: 'Product management', no: 'Produktledelse' } })]
    store.roles = [makeRole({ name: { en: 'Technology lead', no: 'Teknologileder' } })]
    const found = findPostingTerms('Vi søker en teknologileder med produktledelse i ryggen.', store, 'en')
    expect(found).toEqual([
      { term: 'Produktledelse', source: 'registry' },
      { term: 'Teknologileder', source: 'registry' },
    ])
  })

  it('reads the industry registry too', () => {
    const store = emptyStore()
    store.industries = [makeIndustry({ name: { no: 'Offentlig sektor' } })]
    expect(findPostingTerms('Erfaring fra offentlig sektor er et krav.', store, 'no'))
      .toContainEqual({ term: 'Offentlig sektor', source: 'registry' })
  })

  it('does not offer a registry entry that is only a generic posting word', () => {
    const store = emptyStore()
    store.roles = [makeRole({ name: { no: 'Konsulent' } }), makeRole({ name: { no: 'Arkitekt' } })]
    const out = extractPostingTerms('Konsulenten skal være arkitekt. En konsulent leies inn.', store, 'no')
    expect(out).toContain('Arkitekt')
    expect(out).not.toContain('Konsulent')
  })
})

describe('the skill library', () => {
  const LIBRARY = ['kubernetes', 'Terraform', 'Design', 'rest', 'c#', 'Infrastructure as code',
    'Enterprise architecture (EA)', 'Communication']

  it('finds a technology the posting writes in lower case, in the posting\'s spelling', () => {
    const found = findPostingTerms('erfaring med kubernetes og terraform', emptyStore(), 'no', LIBRARY)
    expect(found).toEqual([
      { term: 'kubernetes', source: 'library' },
      { term: 'terraform', source: 'library' },
    ])
  })

  it('finds a multi-word name and one with a parenthetical acronym', () => {
    const out = terms('You know infrastructure as code and enterprise architecture well.', LIBRARY)
    expect(out).toContain('infrastructure as code')
    expect(out).toContain('enterprise architecture')
  })

  it('does not match a name that is also an everyday word', () => {
    // "Design" and "rest" are in the library; neither sentence asks for them.
    const out = terms('You will design the rest of the platform.', LIBRARY)
    expect(out).toEqual([])
  })

  it('still takes such a name when the posting writes it as one', () => {
    expect(terms('We build services with REST and C#.', LIBRARY)).toEqual(['REST', 'C#'])
  })

  it('works without the library', () => {
    expect(terms('erfaring med kubernetes og terraform')).toEqual([])
  })
})

describe('the frequency tier', () => {
  it('counts inflections as one word and reports the commonest spelling', () => {
    const out = terms(
      'Vi trenger hjelp med arkitekturen. Det er arkitektur som er faget, og arkitektur vi mangler.')
    expect(out).toEqual(['arkitektur'])
  })

  it('needs both words of a phrase to carry meaning', () => {
    const out = terms(
      'Relevant erfaring er viktig. Vi vektlegger relevant erfaring fra offentlig sektor, '
      + 'og offentlig sektor er der vi er.')
    expect(out).toContain('offentlig sektor')
    expect(out).not.toContain('relevant erfaring')
    // "sektor" only ever appears inside the phrase.
    expect(out).not.toContain('sektor')
  })

  it('offers a long compound once is enough for, but not tender paperwork', () => {
    const out = terms(
      'Vi ber om en oppdragsbeskrivelse fra dere. Det kreves virksomhetsarkitektur hos oss her.')
    expect(out).toContain('virksomhetsarkitektur')
    expect(out).not.toContain('oppdragsbeskrivelse')
  })

  it('stays out of a language it has no function words for', () => {
    // Finnish: with no list every repeated word would look like a term, so the
    // tier does not run and only the names are offered.
    const out = terms(
      'Etsimme kokenutta arkkitehtia. Arkkitehti vastaa ratkaisuista ja arkkitehti toimii '
      + 'tiimissä, jossa käytetään Kubernetes-alustaa ja AWS-palveluita.')
    expect(out.some((t) => /arkkitehti/i.test(t))).toBe(false)
    expect(out.some((t) => /^AWS/.test(t))).toBe(true)
  })

  it('never offers more than the cap', () => {
    const many = Array.from({ length: 90 }, (_, i) => `ordnummer${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}xyz`)
    const posting = `Vi og dere er her. ${many.map((w) => `${w} og ${w}`).join(' med ')}`
    expect(terms(posting).length).toBeLessThanOrEqual(60)
  })
})

describe('postingWords', () => {
  it('folds the inflections that make one word look like several', () => {
    expect(lightStem('Kunden')).toBe(lightStem('kunde'))
    expect(lightStem('kundens')).toBe(lightStem('kunde'))
    expect(lightStem('leverandørene')).toBe('leverandør')
    expect(lightStem('requirements')).toBe('requirement')
    // Short words are left alone rather than stemmed into each other.
    expect(lightStem('team')).toBe('team')
    expect(lightStem('sky')).toBe('sky')
    expect(lightStem('process')).toBe('process')
  })

  it('reads the language off the posting, not off the editor', () => {
    expect(vocabularyFor('vi søker en konsulent som kan bistå med dette'.split(' ')).language).toBe('no')
    expect(vocabularyFor('we are looking for a person who can help with this'.split(' ')).language).toBe('en')
    expect(vocabularyFor('etsimme kokenutta arkkitehtia tiimiin'.split(' ')).language).toBeNull()
    expect(vocabularyFor([]).language).toBeNull()
  })

  it('keeps English beside the detected language, and no third one', () => {
    const no = vocabularyFor('vi søker en konsulent som kan bistå med dette'.split(' '))
    expect(no.isFunction('with')).toBe(true)
    expect(no.isFunction('med')).toBe(true)
    // "sur" is French grammar and nothing in a Norwegian posting.
    expect(no.isFunction('sur')).toBe(false)
  })

  it('applies every list when it cannot tell the language', () => {
    expect(vocabularyFor([]).isFunction('sur')).toBe(true)
  })

  it('matches a posting word through its inflections', () => {
    const no = vocabularyFor('vi søker en konsulent som kan bistå med dette'.split(' '))
    for (const w of ['kunden', 'kundens', 'leverandørene', 'erfaringer', 'avropets']) {
      expect(no.isPosting(w), w).toBe(true)
    }
    expect(no.isPosting('arkitektur')).toBe(false)
    // A function word is exact: "manage" is filler, "manager" is a role.
    expect(no.isFunction('manage')).toBe(true)
    expect(no.isFunction('manager')).toBe(false)
    expect(no.isPosting('manager')).toBe(false)
  })
})

describe('the second pass', () => {
  const coverage: AtsCoverage = {
    documentChars: 100,
    terms: [
      { term: 'Rust', status: 'elsewhere', known: false },
      { term: 'Kundens', status: 'absent', known: false },
      { term: 'COBOL', status: 'absent', known: false },
      { term: 'Kubernetes', status: 'present', known: true },
    ],
  }
  const asked = ['Rust', 'Kundens', 'COBOL']

  it('accepts "noise" as a verdict and keeps no quote for it', () => {
    // A quote that merely contains the word is not evidence of anything, which
    // is what "Kundens — said differently" was.
    const { equivalences } = validateAtsResponse({ equivalences: [
      { term: 'Kundens', verdict: 'noise', quote: 'statusrapportering til kunde', suggestion: 'x' },
    ] }, asked, 'Statusrapportering til kunde. Skrev tjenester i Rust.')
    expect(equivalences).toEqual([
      { key: 'ats:Kundens', term: 'Kundens', verdict: 'noise', quote: '', suggestion: '' },
    ])
  })

  it('asks the model to call an ordinary word what it is', () => {
    const prompt = buildAtsPrompt(coverage, 'the cv', 'the posting', 'no')
    expect(prompt).toMatch(/"noise"/)
    expect(prompt).toMatch(/covered\|phrasing\|missing\|noise/)
    expect(prompt).toMatch(/EVERY term/)
  })

  it('counts what came back, including what did not', () => {
    const result = validateAtsResponse({ equivalences: [
      { term: 'Rust', verdict: 'covered', quote: 'skrev tjenester i Rust' },
      { term: 'Kundens', verdict: 'noise' },
    ] }, asked, 'Statusrapportering til kunde. Skrev tjenester i Rust.')
    const tally = modelTally(result, asked)
    expect(tally).toEqual({ covered: 1, phrasing: 0, missing: 0, noise: 1, unanswered: 1 })
    expect(describeModelTally(tally)).toBe('1 said differently, 1 not a requirement, 1 left unanswered')
  })

  it('pluralises, and says nothing when nothing came back', () => {
    expect(describeModelTally({ covered: 0, phrasing: 2, missing: 3, noise: 0, unanswered: 0 }))
      .toBe('2 wording gaps, 3 with no equivalent in the document')
    expect(describeModelTally({ covered: 0, phrasing: 1, missing: 0, noise: 0, unanswered: 0 }))
      .toBe('1 wording gap')
    expect(describeModelTally({ covered: 0, phrasing: 0, missing: 0, noise: 0, unanswered: 0 })).toBe('')
  })

  it('sinks what the model called noise below everything still worth a look', () => {
    const result = validateAtsResponse({ equivalences: [
      { term: 'Kundens', verdict: 'noise' },
      { term: 'COBOL', verdict: 'missing' },
    ] }, asked, 'Statusrapportering til kunde. Skrev tjenester i Rust.')
    const rows = reportRows(coverage, result)
    expect(rows.map((r) => r.term)).toEqual(['Rust', 'COBOL', 'Kubernetes', 'Kundens'])
    expect(rows[1].equivalence?.verdict).toBe('missing')
    expect(rows[0].equivalence).toBeUndefined()
  })

  it('leaves the order alone before the second pass has run', () => {
    expect(reportRows(coverage, null).map((r) => r.term)).toEqual(coverage.terms.map((t) => t.term))
  })
})

describe('excludedCarriers — what an Include button re-includes', () => {
  it('finds the excluded items that say the term, and nothing the view already shows', () => {
    const store = emptyStore()
    store.projects = [
      makeProject({ id: 'p1', customer: { en: 'Acme' }, long_description: { en: '<p>Ran <strong>Kubernetes</strong>.</p>' } }),
      makeProject({ id: 'p2', customer: { en: 'Beta' }, long_description: { en: 'Kubernetes again.' } }),
      makeProject({ id: 'p3', customer: { en: 'Gamma' }, long_description: { en: 'Fortran.' } }),
    ]
    const view = makeView({ excluded_item_ids: ['p1', 'p3'] }) as ResumeView
    const out = excludedCarriers(store, view, 'en', 'Kubernetes')
    expect(out.map((c) => [c.id, c.section])).toEqual([['p1', 'projects']])
    expect(out[0].label).toContain('Acme')
  })

  it('matches a term held in a linked skill name, and skips a disabled item', () => {
    const store = emptyStore()
    store.projects = [
      makeProject({ id: 'p1', skills: [makeProjectSkill({ name: { en: 'Terraform' } })] }),
      makeProject({ id: 'p2', disabled: true, long_description: { en: 'Terraform.' } }),
    ]
    const view = makeView({ excluded_item_ids: ['p1', 'p2'] }) as ResumeView
    expect(excludedCarriers(store, view, 'en', 'Terraform').map((c) => c.id)).toEqual(['p1'])
  })
})
