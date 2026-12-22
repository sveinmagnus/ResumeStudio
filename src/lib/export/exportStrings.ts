/**
 * PURE: the localized chrome that an EXPORTED VIEW renders around the user's
 * own content — words the app supplies rather than the consultant typing them
 * (skill-matrix column headers, the "Skills:" tag label, an ongoing marker).
 *
 * Scope, deliberately: this is the EXPORT boundary only. The editor UI stays
 * English — CLAUDE.md §12 still defers app-wide UI-chrome localization behind a
 * dictionary-based `t()`, and this file is not that. The distinction that keeps
 * it from becoming that: a string belongs here only if it lands in a `.pdf` /
 * `.docx` / `.txt` a consultant sends to a client. If it only ever appears in
 * the editor, it stays a hardcoded English literal where it is. Do not import
 * this from `components/`.
 *
 * Vocabulary that already has a home keeps it — months and "Present" live in
 * lib/core/locales.ts, section headings in lib/core/sections.ts, the CEFR words in
 * lib/editor/cefr.ts, and the type/relationship label sets in lib/editor/positionTypes.ts,
 * lib/editor/publicationTypes.ts and lib/editor/recommendationRelationships.ts. This file is
 * for export chrome with no other natural owner.
 *
 * Every LOCALE_LABELS code is translated for every key — tests pin it.
 */

import type { LocalizedString } from '../../../shared/types'
import { resolve, bcp47, presentLabel } from '../core/locales'
import { lookup } from '../../../shared/lookup'

export type ExportStringKey =
  | 'matrix_skill'
  | 'matrix_category'
  | 'matrix_experience'
  | 'matrix_proficiency'
  | 'matrix_last_used'
  | 'ongoing'
  | 'skills'
  | 'grade'
  | 'expires'
  | 'study_abroad'
  | 'company_size'
  | 'contact_person'
  | 'size_local'
  | 'size_national'
  | 'size_global'
  | 'team_of'
  | 'team_size'
  | 'team_people'
  | 'present_today'
  | 'allocation'
  | 'list_and'
  | 'multinational'
  | 'untitled'
  | 'link_read_more'
  | 'link_more_info'
  | 'lead_highlights'
  | 'lead_results'

/**
 * Exported for the locale-coverage test only — a missing locale degrades to
 * English through `resolve`, so completeness is invisible via `xs` and has to
 * be asserted against the table. Render code calls `xs` / `xt`.
 */
export const EXPORT_STRINGS: Record<ExportStringKey, LocalizedString> = {
  // ─── Skill-matrix column headers ──────────────────────────────────────────
  matrix_skill: {
    en: 'Skill', no: 'Ferdighet', se: 'Färdighet', dk: 'Kompetence',
    de: 'Fähigkeit', fr: 'Compétence', es: 'Habilidad', it: 'Competenza',
    nl: 'Vaardigheid', pt: 'Competência', pl: 'Umiejętność',
    fi: 'Osaaminen', is: 'Hæfni', ru: 'Навык', uk: 'Навичка',
  },
  matrix_category: {
    en: 'Category', no: 'Kategori', se: 'Kategori', dk: 'Kategori',
    de: 'Kategorie', fr: 'Catégorie', es: 'Categoría', it: 'Categoria',
    nl: 'Categorie', pt: 'Categoria', pl: 'Kategoria',
    fi: 'Kategoria', is: 'Flokkur', ru: 'Категория', uk: 'Категорія',
  },
  matrix_experience: {
    en: 'Experience', no: 'Erfaring', se: 'Erfarenhet', dk: 'Erfaring',
    de: 'Erfahrung', fr: 'Expérience', es: 'Experiencia', it: 'Esperienza',
    nl: 'Ervaring', pt: 'Experiência', pl: 'Doświadczenie',
    fi: 'Kokemus', is: 'Reynsla', ru: 'Опыт', uk: 'Досвід',
  },
  matrix_proficiency: {
    en: 'Proficiency', no: 'Nivå', se: 'Nivå', dk: 'Niveau',
    de: 'Niveau', fr: 'Niveau', es: 'Nivel', it: 'Livello',
    nl: 'Niveau', pt: 'Nível', pl: 'Poziom',
    fi: 'Taso', is: 'Færni', ru: 'Уровень', uk: 'Рівень',
  },
  matrix_last_used: {
    en: 'Last used', no: 'Sist brukt', se: 'Senast använd', dk: 'Sidst brugt',
    de: 'Zuletzt genutzt', fr: 'Dernière utilisation', es: 'Último uso', it: 'Ultimo utilizzo',
    nl: 'Laatst gebruikt', pt: 'Última utilização', pl: 'Ostatnio używane',
    fi: 'Viimeksi käytetty', is: 'Síðast notað', ru: 'Последнее использование', uk: 'Останнє використання',
  },

  // ─── Shared ───────────────────────────────────────────────────────────────
  /** Skill-matrix "Last used" value for a skill still in use. */
  ongoing: {
    en: 'Ongoing', no: 'Pågående', se: 'Pågående', dk: 'Igangværende',
    de: 'Laufend', fr: 'En cours', es: 'En curso', it: 'In corso',
    nl: 'Lopend', pt: 'Em curso', pl: 'W trakcie',
    fi: 'Käynnissä', is: 'Í gangi', ru: 'Сейчас', uk: 'Зараз',
  },
  /** Bare noun — callers compose the separator (e.g. `${xs('skills', l)}: `). */
  skills: {
    en: 'Skills', no: 'Ferdigheter', se: 'Färdigheter', dk: 'Kompetencer',
    de: 'Fähigkeiten', fr: 'Compétences', es: 'Habilidades', it: 'Competenze',
    nl: 'Vaardigheden', pt: 'Competências', pl: 'Umiejętności',
    fi: 'Osaaminen', is: 'Hæfni', ru: 'Навыки', uk: 'Навички',
  },
  /** Bare noun — education's grade line composes `${xs('grade', l)}: A`. */
  grade: {
    en: 'Grade', no: 'Karakter', se: 'Betyg', dk: 'Karakter',
    de: 'Note', fr: 'Mention', es: 'Calificación', it: 'Voto',
    nl: 'Cijfer', pt: 'Classificação', pl: 'Ocena',
    fi: 'Arvosana', is: 'Einkunn', ru: 'Оценка', uk: 'Оцінка',
  },

  /** Certification expiry — composed as `${xs('expires', l)}: Jan 2027`. */
  expires: {
    en: 'Expires', no: 'Utløper', se: 'Upphör', dk: 'Udløber',
    de: 'Läuft ab', fr: 'Expire', es: 'Caduca', it: 'Scade',
    nl: 'Verloopt', pt: 'Expira', pl: 'Wygasa',
    fi: 'Voimassa asti', is: 'Rennur út', ru: 'Истекает', uk: 'Спливає',
  },
  /** Education's exchange / study-abroad marker — rendered on its own. */
  study_abroad: {
    en: 'Study abroad', no: 'Utveksling', se: 'Utbytesstudier', dk: 'Udveksling',
    de: 'Auslandsstudium', fr: 'Études à l’étranger', es: 'Estudios en el extranjero', it: 'Studio all’estero',
    nl: 'Studie in het buitenland', pt: 'Estudos no estrangeiro', pl: 'Studia za granicą',
    fi: 'Vaihto-opinnot', is: 'Skiptinám', ru: 'Обучение за рубежом', uk: 'Навчання за кордоном',
  },
  /** Employment headcount line label — `${xs('company_size', l)}: ~50 (local)`. */
  company_size: {
    en: 'Company size', no: 'Selskapsstørrelse', se: 'Företagsstorlek', dk: 'Virksomhedsstørrelse',
    de: 'Unternehmensgröße', fr: 'Taille de l’entreprise', es: 'Tamaño de la empresa', it: 'Dimensione aziendale',
    nl: 'Bedrijfsgrootte', pt: 'Dimensão da empresa', pl: 'Wielkość firmy',
    fi: 'Yrityksen koko', is: 'Stærð fyrirtækis', ru: 'Размер компании', uk: 'Розмір компанії',
  },
  /** Project contact-person line label — `${xs('contact_person', l)}: Kari Nordmann, …`. */
  contact_person: {
    en: 'Contact', no: 'Kontaktperson', se: 'Kontaktperson', dk: 'Kontaktperson',
    de: 'Ansprechpartner', fr: 'Contact', es: 'Contacto', it: 'Referente',
    nl: 'Contactpersoon', pt: 'Contacto', pl: 'Osoba kontaktowa',
    fi: 'Yhteyshenkilö', is: 'Tengiliður', ru: 'Контактное лицо', uk: 'Контактна особа',
  },
  /** Headcount qualifiers — bare adjectives, parenthesised by the caller. */
  size_local: {
    en: 'local', no: 'lokalt', se: 'lokalt', dk: 'lokalt',
    de: 'lokal', fr: 'local', es: 'local', it: 'locale',
    nl: 'lokaal', pt: 'local', pl: 'lokalnie',
    fi: 'paikallisesti', is: 'staðbundið', ru: 'локально', uk: 'локально',
  },
  size_national: {
    en: 'national', no: 'nasjonalt', se: 'nationellt', dk: 'nationalt',
    de: 'national', fr: 'national', es: 'nacional', it: 'nazionale',
    nl: 'nationaal', pt: 'nacional', pl: 'krajowo',
    fi: 'kansallisesti', is: 'á landsvísu', ru: 'по стране', uk: 'по країні',
  },
  size_global: {
    en: 'global', no: 'globalt', se: 'globalt', dk: 'globalt',
    de: 'global', fr: 'mondial', es: 'global', it: 'globale',
    nl: 'wereldwijd', pt: 'global', pl: 'globalnie',
    fi: 'maailmanlaajuisesti', is: 'á heimsvísu', ru: 'глобально', uk: 'глобально',
  },

  // ─── Templates (interpolate with `xt`) ────────────────────────────────────
  // `{n}` is positioned per language, not appended: Finnish and Icelandic put
  // the count first ("5 hengen tiimi"), Slavic languages lead with the noun
  // ("Загрузка 50%"). A concatenating helper could not express either.
  /** A project's team size — `{n}` is the head count. */
  team_of: {
    en: 'Team of {n}', no: 'Team på {n}', se: 'Team på {n}', dk: 'Team på {n}',
    de: 'Team von {n}', fr: 'Équipe de {n}', es: 'Equipo de {n}', it: 'Team di {n}',
    nl: 'Team van {n}', pt: 'Equipa de {n}', pl: 'Zespół {n} osób',
    fi: '{n} hengen tiimi', is: '{n} manna teymi', ru: 'Команда из {n}', uk: 'Команда з {n}',
  },
  /** Team size, the label first — a view's "Team size: 5" choice. */
  team_size: {
    en: 'Team size: {n}', no: 'Teamstørrelse: {n}', se: 'Teamstorlek: {n}', dk: 'Teamstørrelse: {n}',
    de: 'Teamgröße: {n}', fr: "Taille de l'équipe : {n}", es: 'Tamaño del equipo: {n}', it: 'Dimensione del team: {n}',
    nl: 'Teamgrootte: {n}', pt: 'Dimensão da equipa: {n}', pl: 'Wielkość zespołu: {n}',
    fi: 'Tiimin koko: {n}', is: 'Stærð teymis: {n}', ru: 'Размер команды: {n}', uk: 'Розмір команди: {n}',
  },
  /**
   * Team size, the count first — "5 people". Where a plural would change with
   * the number (Polish, Finnish, Russian, Ukrainian) the usual CV abbreviation
   * stands in, which reads right for any count.
   */
  team_people: {
    en: '{n} people', no: '{n} personer', se: '{n} personer', dk: '{n} personer',
    de: '{n} Personen', fr: '{n} personnes', es: '{n} personas', it: '{n} persone',
    nl: '{n} personen', pt: '{n} pessoas', pl: '{n} os.',
    fi: '{n} hlö', is: '{n} manns', ru: '{n} чел.', uk: '{n} ос.',
  },
  /** An ongoing end date as "to this day" — "d.d." in Scandinavian CVs. */
  present_today: {
    en: 'Today', no: 'd.d.', se: 'd.d.', dk: 'd.d.',
    de: 'heute', fr: "aujourd'hui", es: 'hoy', it: 'oggi',
    nl: 'nu', pt: 'hoje', pl: 'dziś',
    fi: 'tähän päivään', is: 'til dagsins í dag', ru: 'по сей день', uk: 'донині',
  },
  /** The word before the last item of a list ("A, B and C") — a view's role separator. */
  list_and: {
    en: 'and', no: 'og', se: 'och', dk: 'og',
    de: 'und', fr: 'et', es: 'y', it: 'e',
    nl: 'en', pt: 'e', pl: 'i',
    fi: 'ja', is: 'og', ru: 'и', uk: 'і',
  },
  /** A project, job or school that spanned several countries. */
  multinational: {
    en: 'Multinational', no: 'Multinasjonal', se: 'Multinationell', dk: 'Multinational',
    de: 'Multinational', fr: 'Multinational', es: 'Multinacional', it: 'Multinazionale',
    nl: 'Multinationaal', pt: 'Multinacional', pl: 'Międzynarodowy',
    fi: 'Monikansallinen', is: 'Fjölþjóðlegt', ru: 'Международный', uk: 'Міжнародний',
  },
  /** The heading of an item with nothing to name it by (lib/views/itemParts → Anchor). */
  untitled: {
    en: 'Untitled', no: 'Uten tittel', se: 'Utan titel', dk: 'Uden titel',
    de: 'Ohne Titel', fr: 'Sans titre', es: 'Sin título', it: 'Senza titolo',
    nl: 'Zonder titel', pt: 'Sem título', pl: 'Bez tytułu',
    fi: 'Nimetön', is: 'Án titils', ru: 'Без названия', uk: 'Без назви',
  },
  /** The lead-in a view may print before an item's link line. */
  link_read_more: {
    en: 'Read more:', no: 'Les mer:', se: 'Läs mer:', dk: 'Læs mere:',
    de: 'Mehr dazu:', fr: 'En savoir plus :', es: 'Más información:', it: 'Per saperne di più:',
    nl: 'Lees meer:', pt: 'Saber mais:', pl: 'Więcej:',
    fi: 'Lue lisää:', is: 'Nánar:', ru: 'Подробнее:', uk: 'Детальніше:',
  },
  link_more_info: {
    en: 'More information:', no: 'Mer informasjon:', se: 'Mer information:', dk: 'Mere information:',
    de: 'Weitere Informationen:', fr: "Plus d'informations :", es: 'Más detalles:', it: 'Ulteriori informazioni:',
    nl: 'Meer informatie:', pt: 'Mais informações:', pl: 'Więcej informacji:',
    fi: 'Lisätietoja:', is: 'Frekari upplýsingar:', ru: 'Дополнительная информация:', uk: 'Додаткова інформація:',
  },
  lead_highlights: {
    en: 'Highlights:', no: 'Høydepunkter:', se: 'Höjdpunkter:', dk: 'Højdepunkter:',
    de: 'Highlights:', fr: 'Points forts :', es: 'Aspectos destacados:', it: 'Punti salienti:',
    nl: 'Hoogtepunten:', pt: 'Destaques:', pl: 'Najważniejsze punkty:',
    fi: 'Kohokohdat:', is: 'Helstu atriði:', ru: 'Основные моменты:', uk: 'Основні моменти:',
  },
  lead_results: {
    en: 'Results:', no: 'Resultater:', se: 'Resultat:', dk: 'Resultater:',
    de: 'Ergebnisse:', fr: 'Résultats :', es: 'Resultados:', it: 'Risultati:',
    nl: 'Resultaten:', pt: 'Resultados:', pl: 'Rezultaty:',
    fi: 'Tulokset:', is: 'Árangur:', ru: 'Результаты:', uk: 'Результати:',
  },
  /** A project's time allocation — `{n}` is the percentage, without its sign. */
  allocation: {
    en: '{n}% allocation', no: '{n} % allokering', se: '{n} % allokering', dk: '{n} % allokering',
    de: '{n} % Auslastung', fr: '{n} % d’allocation', es: '{n} % de dedicación', it: '{n}% di allocazione',
    nl: '{n}% inzet', pt: '{n}% de alocação', pl: 'Zaangażowanie {n}%',
    fi: '{n} %:n työpanos', is: '{n}% starfshlutfall', ru: 'Загрузка {n}%', uk: 'Завантаження {n}%',
  },
}

/** Localized export-chrome string; unknown locales fall back to English. */
export function xs(key: ExportStringKey, locale: string): string {
  return resolve(EXPORT_STRINGS[key], locale)
}

/**
 * Localized export-chrome string with `{placeholder}` substitution — for the
 * entries above whose word order puts a value mid-string. An unknown
 * placeholder renders empty rather than leaving `{n}` visible in a client's PDF.
 */
export function xt(key: ExportStringKey, locale: string, vars: Record<string, string | number>): string {
  return xs(key, locale).replace(/\{(\w+)\}/g, (_, name: string) =>
    name in vars ? String(vars[name]) : '')
}

/**
 * The unit noun for a count of years, per Intl plural category.
 *
 * Why per-category rather than one string: Slavic languages inflect the noun by
 * count (Polish 1 rok / 2 lata / 5 lat; Russian 1 год / 2 года / 5 лет), so a
 * single "lat"/"лет" renders "1 lat" — visibly wrong in the one place a reader
 * checks carefully. `Intl.PluralRules` already knows every rule here, so we
 * only supply the words. Categories a language doesn't use are simply absent;
 * `other` is the required fallback for all of them.
 */
const YEAR_UNIT: Record<string, Partial<Record<Intl.LDMLPluralRule, string>>> = {
  en: { one: 'yr', other: 'yrs' },
  no: { other: 'år' },
  se: { other: 'år' },
  dk: { other: 'år' },
  de: { one: 'Jahr', other: 'Jahre' },
  fr: { one: 'an', other: 'ans' },
  es: { one: 'año', other: 'años' },
  it: { one: 'anno', other: 'anni' },
  nl: { other: 'jaar' },
  pt: { one: 'ano', other: 'anos' },
  pl: { one: 'rok', few: 'lata', many: 'lat', other: 'lat' },
  fi: { other: 'v.' },
  is: { other: 'ár' },
  ru: { one: 'год', few: 'года', many: 'лет', other: 'лет' },
  uk: { one: 'рік', few: 'роки', many: 'років', other: 'років' },
}

/**
 * Format a count of years for the skill matrix's Experience column — "5 yrs",
 * "5 år", "5 lat". Returns '' for a non-positive count so the cell stays blank.
 */
export function fmtYears(years: number, locale = 'en'): string {
  if (!(years > 0)) return ''
  const unit = lookup(YEAR_UNIT, locale, YEAR_UNIT.en)
  let category: Intl.LDMLPluralRule = 'other'
  try {
    category = new Intl.PluralRules(bcp47(locale)).select(years)
  } catch {
    // An engine without data for this locale — `other` is always populated.
  }
  return `${years} ${unit[category] ?? unit.other}`
}

// ─── Per-view wording: team size and an ongoing end date ─────────────────────
//
// Both are chosen per view (on the part's row in the view editor): a PRESET
// token, localized here for every export locale, or the user's own text. The
// stored value is untrusted and normalised at the render boundary
// (viewStyle.normalizeTeamFormat / normalizeOngoingLabel).

/** Team-size presets. Anything else stored is the user's own text with `{n}`. */
export const TEAM_FORMAT_PRESETS = ['{team_of}', '{team_size}', '{people}'] as const

/** A project's team size, worded the way the view asked. */
export function teamText(format: string | undefined, n: number, locale: string): string {
  switch (format) {
    case undefined: case '': case '{team_of}': return xt('team_of', locale, { n })
    case '{team_size}': return xt('team_size', locale, { n })
    case '{people}': return xt('team_people', locale, { n })
    default:
      // The user's own text: `{n}` marks the number; without it, the number follows.
      return format.includes('{n}') ? format.split('{n}').join(String(n)) : `${format} ${n}`.trim()
  }
}

/** Ongoing-end presets. `{open}` leaves the range open ("2021 –"). */
export const ONGOING_PRESETS = ['{present}', '{today}', '{ongoing}', '{open}'] as const

/** The word an ongoing date range ends with, worded the way the view asked. */
export function ongoingText(setting: string | undefined, locale: string): string {
  switch (setting) {
    case undefined: case '': case '{present}': return presentLabel(locale)
    case '{today}': return xs('present_today', locale)
    case '{ongoing}': return xs('ongoing', locale)
    case '{open}': return ''
    default: return setting
  }
}

/** Link lead-in presets. Anything else stored is the user's own text. */
export const LINK_LEAD_PRESETS = ['{read_more}', '{more_info}'] as const

/** The words before an item's link line, worded the way the view asked ('' = none). */
export function linkLeadText(setting: string | undefined, locale: string): string {
  switch (setting) {
    case undefined: case '': return ''
    case '{read_more}': return xs('link_read_more', locale)
    case '{more_info}': return xs('link_more_info', locale)
    default: return setting
  }
}

/** Presets for the line above an item's highlights. Anything else stored is the user's own text. */
export const HIGHLIGHTS_LEAD_PRESETS = ['{highlights}', '{results}'] as const

/** The line above an item's highlights, worded the way the view asked ('' = none). */
export function highlightsLeadText(setting: string | undefined, locale: string): string {
  switch (setting) {
    case undefined: case '': return ''
    case '{highlights}': return xs('lead_highlights', locale)
    case '{results}': return xs('lead_results', locale)
    default: return setting
  }
}
