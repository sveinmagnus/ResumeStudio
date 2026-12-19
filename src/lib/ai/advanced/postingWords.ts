/**
 * The vocabulary the ATS audit's model-free pass needs in order to tell a
 * posting's TERMS from the prose around them.
 *
 * Capitalisation alone cannot do it. A bullet list opens every line with a
 * capital, so the first version of the audit reported "Bistå", "God", "Minst"
 * and "Vi" as keywords, and Norwegian writes its real requirements in lower
 * case ("sikkerhetsarkitektur", "offentlig sektor") where a capital-letter rule
 * never looks. Telling the two apart without a model takes three word classes:
 *
 *  - FUNCTION words: grammar, plus the evaluative filler every posting is made
 *    of ("god", "bred", "strong", "relevant"). Never a term, never part of one.
 *  - POSTING words: the generic nouns and verbs of adverts and tenders
 *    ("erfaring", "kunde", "leverandør", "requirements"). Never a term alone,
 *    but allowed INSIDE a phrase: "Team Topologies" and "customer success" are
 *    terms although "team" and "customer" are not.
 *  - COMPOUND noise: fragments that mark a long Scandinavian compound as tender
 *    boilerplate ("oppdragsbeskrivelse", "tilbudsfrist") rather than a
 *    competence ("sikkerhetsarkitektur").
 *
 * Eight languages have lists. A posting in any other language still gets the
 * registry, the skill library and the case-based name rules; it only loses the
 * repeated-word tier, which cannot work without knowing the function words.
 */

const words = (s: string): string[] => s.split(/\s+/).filter(Boolean)

/** Languages with lists, by the app's locale codes. */
export type PostingLanguage = 'en' | 'no' | 'se' | 'dk' | 'de' | 'nl' | 'fr' | 'es'

const FUNCTION_WORDS: Record<PostingLanguage, string[]> = {
  en: words(`
    a about above across after again against all along also although always am among an and any are
    around as at be because been before being below between both but by can cannot could did do does
    doing down during each either etc even every few for from further had has have having he her here
    hers herself him himself his how i if in into is it its itself just let may me might more most
    much must my myself no nor not now of off often on once one only or other others ought our ours
    ourselves out over own per same shall she should since so some such than that the their theirs
    them themselves then there these they this those through to too toward towards under until up
    upon us very via was we well were what when where whether which while who whom whose why will
    with within without would yet you your yours yourself yourselves
    two three four five six seven eight nine ten first second third
    able good great strong strongly excellent solid proven demonstrated relevant related similar
    preferred preferably ideal ideally minimum least plus nice bonus various different several
    multiple many highly broad extensive hands-on including include includes using used use like
    e.g i.e eg ie
    build develop deliver create maintain improve collaborate contribute participate define ensure
    grow learn share operate write bring keep manage`),
  no: words(`
    og i jeg det at en et ei den til er som på de med han av ikke ikkje der så var meg seg men ett har
    om vi min mitt mine ha hadde hun nå over da ved fra du ut sin sitt sine dem oss opp man kan hans
    hvor eller hva skal selv her alle vil bli ble blitt blir kunne inn når være vært kom noen noe
    ville dere deres kun ja nei etter ned skulle denne dette disse for deg si mot å meget hvorfor uten
    hvordan ingen din ditt hvilken hvilke hvilket mellom vår vårt våre hver hvert hvem hvis både bare
    enn fordi før mange også slik slike begge siden henne hennes ein eit eg dei ho me kva kven korleis
    samt innen innenfor gjennom under blant hos dermed derfor dessuten enten ellers enda ennå stadig
    alltid aldri ofte gjerne helst svært veldig mye mer mest minst mindre flere flest få hele helt
    annet andre annen bør må måtte får fått gjør gjøre gjort går gå ta tar tatt gi gir gitt se ser
    sett finnes står ligger herunder inkludert inkl osv mv dvs bl.a f.eks evt ca mht ift iht jf jfr
    pga vha vedr per via allerede fortsatt videre tidligere senere egen eget egne særlig spesielt
    eventuelt eventuell eventuelle følgende ovennevnte nedenfor ovenfor dersom mens ettersom samtidig
    deretter heller lenger
    to tre fire fem seks sju syv åtte ni ti én første andre tredje
    god gode godt bred brede bredt solid solide sterk sterke sterkt relevant relevante dokumentert
    dokumenterte lang lange langt omfattende stor store stort større viktig
    viktige ønskelig nødvendig nødvendige aktuell aktuelle aktuelt tilsvarende ulike forskjellige
    personlig personlige generell generelle generelt minimum`),
  se: words(`
    och det att i en jag hon som han på den med var sig för så till är men ett om hade de av icke mig
    du henne då sin nu har inte hans honom skulle hennes där min man ej vid kunde något från ut när
    efter upp vi dem vara vad över än dig kan sina här ha mot alla under någon eller allt mycket sedan
    ju denna själv detta åt utan varit hur ingen mitt ni bli blev oss din dessa några deras blir mina
    samma vilken er sådan vår blivit dess inom mellan sådant varför varje vilka ditt vem vilket sådana
    dina vars vårt våra ert era samt även både genom bland hos också eftersom dessutom antingen annars
    alltid aldrig ofta gärna helst mer mest minst mindre flera många få hela helt annat andra annan
    bör måste ska skall får gör göra går ta ger ge se finns enligt inklusive osv dvs bl.a t.ex ca per
    via redan fortfarande vidare tidigare senare egen eget egna särskilt eventuellt följande ovan
    nedan medan samtidigt därefter
    två tre fyra fem sex sju åtta nio tio första
    god goda gott bred breda brett gedigen stark starka starkt relevant relevanta dokumenterad
    dokumenterade lång långa omfattande hög höga högt stor stora stort viktig viktiga önskvärt
    meriterande nödvändig motsvarande olika personlig personliga ny nya nytt`),
  dk: words(`
    og i jeg det at en den til er som på de med han af for ikke der var mig sig men et har om vi min
    havde ham hun nu over da fra du ud sin dem os op man hans hvor eller hvad skal selv her alle vil
    blev kunne ind når være dog noget ville jo deres efter ned skulle denne end dette mit også under
    have dig anden hende mine alt meget sit sine vor mod disse hvis din nogle hos blive mange ad
    bliver hendes været jer sådan samt både gennem blandt inden indenfor mellem fordi før desuden
    enten ellers altid aldrig ofte gerne helst mere mest mindst mindre flere få hele helt andet andre
    bør må får gør gøre går tage tager give giver se findes ifølge inklusive osv dvs bl.a f.eks ca per
    via allerede fortsat videre tidligere senere egen eget egne særligt eventuelt følgende ovenfor
    nedenfor mens samtidig derefter uden hvordan hvorfor hvilken hvilke ingen vores jeres hver hvem
    to tre fire fem seks syv otte ni ti første
    god gode godt bred brede bredt solid solide stærk stærke stærkt relevant relevante dokumenteret
    lang lange omfattende høj høje højt stor store stort vigtig vigtige ønskelig nødvendig
    tilsvarende forskellige personlig personlige ny nye nyt`),
  de: words(`
    der die das den dem des ein eine einer eines einem einen und oder aber nicht ist sind war waren
    wird werden wurde wurden hat haben hatte hatten kann können konnte muss müssen soll sollen sollte
    will wollen ich du er sie es wir ihr mich dich sich uns euch mein dein sein unser euer ihre ihren
    ihrem ihrer seine seinen seinem seiner in im an am auf aus bei beim mit nach von vom vor zu zum
    zur über unter durch für gegen ohne um bis seit während wegen zwischen als wie wenn weil dass ob
    auch noch nur schon sehr mehr viel viele alle allen aller alles andere anderen dieser diese dieses
    diesem diesen jeder jede jedes man so dann da dort hier was wer wo wann warum welche welcher
    welches sowie bzw z.b etc usw ca inkl sowohl entweder ins eigene
    gut gute guten sehr fundiert fundierte stark starke relevante mehrjährige langjährige
    umfassende hohe hoher großes große wichtig idealerweise mindestens neue neuen`),
  nl: words(`
    de het een en van ik te dat die in is niet zijn op aan met als voor had er maar om hem dan zou of
    wat mijn men dit zo door over ze zich bij ook tot je mij uit der daar haar naar heb hoe heeft
    hebben deze u want nog zal me zij nu geen omdat iets worden toch al waren veel meer doen toen moet
    ben zonder kan hun dus alles onder ja eens hier wie werd altijd wordt kunnen ons zelf tegen na
    reeds wil kon niets uw iemand geweest andere jij jouw wij onze tussen binnen tijdens zowel evenals
    etc o.a bijv ca
    goed goede sterk sterke relevant relevante ruime brede aantoonbare uitstekende minimaal
    belangrijk nieuwe`),
  fr: words(`
    le la les un une des du de et ou mais donc ni car que qui quoi dont où ce cet cette ces mon ton son
    ma ta sa mes tes ses notre votre leur nos vos leurs je tu il elle on nous vous ils elles me te se
    lui y en au aux à dans par pour sur sous avec sans chez entre vers est sont était été être a ont
    avait avoir sera seront peut peuvent doit doivent fait faire ne pas plus moins très bien aussi
    comme si tout tous toute toutes autre autres même ainsi afin lors selon dès depuis pendant avant
    après etc cela ceci celui celle ceux
    bon bonne bonnes solide solides forte fortes excellente excellentes pertinente minimum idéalement
    nouveau nouvelle`),
  es: words(`
    el la los las un una unos unas de del al y o pero ni que quien cual cuyo donde como cuando este
    esta estos estas ese esa esos esas mi tu su mis tus sus nuestro nuestra nuestros nuestras yo él
    ella nosotros ellos ellas me te se le lo les nos en a con sin por para sobre entre hacia desde
    hasta es son era fue ser estar está están ha han había haber será puede pueden debe deben hacer no
    sí más menos muy bien también así todo todos toda todas otro otra otros otras mismo según durante
    antes después etc
    buen buena buenas sólida sólidos fuerte fuertes excelente excelentes relevante mínimo
    idealmente nuevo nueva`),
}

const POSTING_WORDS: Record<PostingLanguage, string[]> = {
  en: words(`
    role job jobs work working team teams company position candidate applicant apply application
    experience experienced year years month months skill skills requirement required require requires
    responsibility responsibilities qualification offer offers benefit benefits salary package
    description summary overview profile ability knowledge understanding familiarity familiar
    background record opportunity opportunities environment culture join looking seeking hiring
    employer employee employment full-time part-time permanent remote hybrid onsite office location
    based travel start date duration deadline please send contact email phone website cover letter
    resume cv interview process diversity equal successful day daily week weekly hour hours time task
    tasks duty duties need needs needed want wants help support provide provides providing ensure
    level people person member members colleague client customer business solution service thing
    way lot range variety type kind area field example result part degree equivalent
    assignment tender bid supplier vendor consultant contractor contract agreement proposal scope
    key main primary new high`),
  no: words(`
    erfaring kompetanse kunnskap kjennskap forståelse evne evner egenskap krav kvalifikasjon oppgave
    arbeidsoppgave ansvar ansvarsområde rolle stilling søker søknad søknadsfrist kandidat konsulent
    ressurs oppdrag oppdragsgiver oppdragsbeskrivelse kunde leverandør tilbyder tilbud tilbudsfrist
    avrop minikonkurranse konkurranse rammeavtale avtale kontrakt bistand behov bakgrunn beskrivelse
    omfang varighet oppstart periode opsjon time timer timepris pris årsverk stillingsprosent
    arbeidssted sted lokasjon kontor virksomhet selskap bedrift organisasjon avdeling seksjon enhet
    team medarbeider kollega ansatt ansatte arbeid jobb arbeidsgiver arbeidsmiljø lønn betingelse
    kontakt kontaktperson spørsmål informasjon vedlegg bilag punkt kapittel utdanning grad år års
    måned måneder uke uker dag dager dato frist tid snarest løpende heltid deltid fast midlertidig
    vurdering evaluering tildelingskriterie kriterie kriterium besvarelse referanse cv løsning
    tjeneste område del måte formål mål ny nye nytt høy høye høyt høyere
    bistå bistår hjelpe hjelper støtte støtter bidra bidrar delta deltar sikre sikrer følge følger
    utføre utfører gjennomføre levere leverer ivareta jobbe jobber arbeide ønsker ønsket forventes
    forventet kreves krever tilby tilbyr søke beskrive beskrives oppgi oppgis vise viser legges
    vektlegges vektlagt tillegges omfatter innebærer inngår gjelder`),
  se: words(`
    erfarenhet kompetens kunskap förståelse förmåga egenskap krav kvalifikation uppgift
    arbetsuppgift ansvar roll tjänst sökande ansökan kandidat konsult resurs uppdrag uppdragsgivare
    kund leverantör anbud avrop ramavtal avtal kontrakt behov bakgrund beskrivning omfattning start
    period option timme timmar pris plats kontor verksamhet företag organisation avdelning enhet
    team medarbetare kollega anställd arbete jobb arbetsgivare lön villkor kontakt kontaktperson
    fråga information bilaga utbildning examen år månad månader vecka dag datum tid heltid deltid
    utvärdering kriterium referens cv lösning område del mål
    bistå hjälpa stödja bidra delta säkerställa följa utföra genomföra leverera arbeta jobba söker
    önskar förväntas krävs erbjuder`),
  dk: words(`
    erfaring kompetence viden kendskab forståelse evne evner egenskab krav kvalifikation opgave
    arbejdsopgave ansvar rolle stilling ansøger ansøgning kandidat konsulent ressource opdrag
    opdragsgiver kunde leverandør tilbud tilbudsgiver rammeaftale aftale kontrakt bistand behov
    baggrund beskrivelse omfang varighed opstart periode option time timer pris arbejdssted sted
    kontor virksomhed selskab organisation afdeling enhed team medarbejder kollega ansat arbejde job
    arbejdsgiver løn vilkår kontakt kontaktperson spørgsmål information bilag uddannelse grad år
    måned måneder uge dag dato frist tid fuldtid deltid evaluering kriterie reference cv løsning
    område del mål
    bistå hjælpe støtte bidrage deltage sikre følge udføre gennemføre levere arbejde søger ønsker
    forventes kræves tilbyder`),
  de: words(`
    Erfahrung Erfahrungen Kenntnisse Kenntnis Fähigkeit Fähigkeiten Anforderung Anforderungen
    Aufgabe Aufgaben Verantwortung Rolle Stelle Position Bewerbung Bewerber Kandidat Unternehmen
    Firma Team Kunde Kunden Auftrag Auftraggeber Angebot Vertrag Profil Beschreibung Standort Büro
    Arbeit Gehalt Kontakt Jahr Jahre Monate Zeit Vollzeit Teilzeit Bereich Lösung Lösungen Abschluss
    Studium Ausbildung`).map((w) => w.toLowerCase()),
  nl: words(`
    ervaring kennis vaardigheden vaardigheid eisen functie rol taken verantwoordelijkheden
    sollicitatie kandidaat bedrijf organisatie team klant opdracht opdrachtgever aanbod contract
    profiel beschrijving locatie kantoor werk salaris contact jaar jaren maanden tijd fulltime
    parttime oplossing opleiding`),
  fr: words(`
    expérience compétence compétences connaissance connaissances exigences poste rôle mission missions
    responsabilités candidature candidat entreprise société équipe client clients offre contrat
    profil description lieu bureau travail salaire contact an ans années mois temps solution
    formation diplôme`),
  es: words(`
    experiencia competencia competencias conocimiento conocimientos requisitos puesto rol funciones
    responsabilidades candidatura candidato empresa equipo cliente clientes oferta contrato perfil
    descripción lugar oficina trabajo salario contacto año años meses tiempo solución formación
    titulación`),
}

/**
 * Fragments that mark a long compound as tender or advert boilerplate. Matched
 * as substrings, so one entry covers "oppdragsbeskrivelse", "oppdragsperiode"
 * and "oppdragsgivers".
 */
const COMPOUND_NOISE = words(`
  oppdrag tilbud avrop avtale kriteri frist periode opsjon konkurranse erklæring beskrivelse
  kvalifikasjon arbeidsoppgave ansvarsområde stilling søknad arbeidsgiver arbeidssted kontaktperson
  uppdrag anbud avtal ansökan beskrivning arbetsuppgift
  opdrag aftale ansøgning arbejdsopgave
  ausschreibung bewerbung anforderung`)

/**
 * Upper-case tokens that are abbreviations of the posting's own furniture, not
 * of a technology: company forms, currencies, "NB!", "CV". An acronym is exempt
 * from the function-word test (or "IT" would be dropped as "it"), so these few
 * need naming.
 */
const ACRONYM_NOISE = new Set(words(`
  AS A/S ASA AB ApS GmbH LLC LTD INC NB OBS PS CV FAQ OK NOK SEK DKK EUR USD GBP MVA VAT TBD TBA ETA
  ASAP AM PM CET CEST FTE PDF WWW`).map((w) => w.toLowerCase()))

/** Languages that write a competence as ONE long word. */
const COMPOUNDING: ReadonlySet<PostingLanguage> = new Set<PostingLanguage>(['no', 'se', 'dk', 'de', 'nl'])

const LANGUAGES = Object.keys(FUNCTION_WORDS) as PostingLanguage[]

/**
 * A grouping key that folds the commonest inflections together: genitive and
 * plural "s", and the Scandinavian definite and plural endings. Deliberately
 * crude. It decides which words COUNT as the same word in one posting and
 * whether a word is on a list; it is never shown and never used to match the
 * CV, where an inflected form really is a different string to a keyword search.
 */
export function lightStem(word: string): string {
  let w = word.toLowerCase()
  if (w.length > 4 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1)
  for (const suffix of ['ene', 'ane', 'er', 'en', 'et', 'ar', 'es', 'e']) {
    if (w.endsWith(suffix) && w.length - suffix.length >= 4) return w.slice(0, -suffix.length)
  }
  return w
}

const withStems = (list: readonly string[]): Set<string> => {
  const out = new Set<string>()
  for (const w of list) { out.add(w); out.add(lightStem(w)) }
  return out
}

const FUNCTION_SETS = Object.fromEntries(
  LANGUAGES.map((l) => [l, new Set(FUNCTION_WORDS[l])]),
) as Record<PostingLanguage, Set<string>>

const POSTING_SETS = Object.fromEntries(
  LANGUAGES.map((l) => [l, withStems(POSTING_WORDS[l])]),
) as Record<PostingLanguage, Set<string>>

/** What the extractor asks about one word. */
export interface PostingVocabulary {
  /** The language the lists were chosen for, or null when none was recognised. */
  language: PostingLanguage | null
  isFunction(lower: string): boolean
  /** Generic advert or tender vocabulary: never a term alone. */
  isPosting(lower: string): boolean
  isAcronymNoise(lower: string): boolean
  isCompoundNoise(lower: string): boolean
  /** True when the language writes competences as single long words. */
  compounding: boolean
  /** True when the language capitalises every noun, so a capital names nothing. */
  capitalisesNouns: boolean
}

/** Share of a text's words that must be function words to call the language known. */
const KNOWN_LANGUAGE_SHARE = 0.15

/**
 * Pick the word lists for a posting.
 *
 * The posting's language is read off its own function words rather than taken
 * from the editing locale: a Norwegian consultant answers English postings and
 * the other way round. English is always included beside the detected language,
 * because technical postings in every language quote English terms and section
 * headings. With no language recognised every list applies at once, which is
 * the cautious reading for the name rules, and `language` is null so the caller
 * knows not to trust word frequencies.
 */
export function vocabularyFor(lowerTokens: readonly string[]): PostingVocabulary {
  let best: PostingLanguage | null = null
  let bestHits = 0
  if (lowerTokens.length > 0) {
    for (const lang of LANGUAGES) {
      const set = FUNCTION_SETS[lang]
      let hits = 0
      for (const t of lowerTokens) if (set.has(t)) hits++
      if (hits > bestHits) { best = lang; bestHits = hits }
    }
    if (bestHits / lowerTokens.length < KNOWN_LANGUAGE_SHARE) best = null
  }

  const languages: PostingLanguage[] = best ? [...new Set<PostingLanguage>([best, 'en'])] : LANGUAGES
  const functionSets = languages.map((l) => FUNCTION_SETS[l])
  const postingSets = languages.map((l) => POSTING_SETS[l])

  return {
    language: best,
    isFunction: (lower) => functionSets.some((s) => s.has(lower)),
    isPosting: (lower) => {
      const stem = lightStem(lower)
      return postingSets.some((s) => s.has(lower) || s.has(stem))
    },
    isAcronymNoise: (lower) => ACRONYM_NOISE.has(lower),
    isCompoundNoise: (lower) => COMPOUND_NOISE.some((f) => lower.includes(f)),
    compounding: best !== null && COMPOUNDING.has(best),
    capitalisesNouns: best === 'de',
  }
}
