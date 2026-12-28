/**
 * PURE: the employment-type vocabulary — the SINGLE source for the Employment
 * editor's dropdown, the card subtitle, the view-editor's "Employment type"
 * facet and the word an export prints, so they can't drift.
 *
 * Each entry carries a full localized label set, like positionTypes: the type
 * is a PICK, never typed text, and a view may print it (the optional
 * "Employment type" part), so an export in any locale has to supply the word.
 * It printed the stored code ("part time") in every language while this table
 * was English-only. `label` is the English twin for the editor, which stays
 * English (see lib/export/exportStrings.ts).
 */
import type { LocalizedString } from '../../../shared/types'
import { resolve } from '../core/locales'

const ENTRIES: ReadonlyArray<{ value: string; labels: LocalizedString }> = [
  {
    value: 'permanent',
    labels: {
      en: 'Permanent', no: 'Fast stilling', se: 'Tillsvidareanställning', dk: 'Fastansættelse',
      de: 'Festanstellung', fr: 'Poste permanent', es: 'Indefinido', it: 'Tempo indeterminato',
      nl: 'Vast dienstverband', pt: 'Efetivo', pl: 'Stałe zatrudnienie',
      fi: 'Vakituinen', is: 'Fastráðning', ru: 'Постоянная работа', uk: 'Постійна робота',
    },
  },
  {
    value: 'contract',
    labels: {
      en: 'Contract', no: 'Kontrakt', se: 'Kontrakt', dk: 'Kontrakt',
      de: 'Auf Vertragsbasis', fr: 'Contrat', es: 'Contrato', it: 'Contratto',
      nl: 'Contract', pt: 'Contrato', pl: 'Kontrakt',
      fi: 'Sopimus', is: 'Samningur', ru: 'Контракт', uk: 'Контракт',
    },
  },
  {
    value: 'freelance',
    labels: {
      en: 'Freelance', no: 'Frilans', se: 'Frilans', dk: 'Freelance',
      de: 'Freiberuflich', fr: 'Indépendant', es: 'Autónomo', it: 'Freelance',
      nl: 'Freelance', pt: 'Freelance', pl: 'Freelance',
      fi: 'Freelance', is: 'Sjálfstætt starfandi', ru: 'Фриланс', uk: 'Фриланс',
    },
  },
  {
    value: 'part_time',
    labels: {
      en: 'Part-time', no: 'Deltid', se: 'Deltid', dk: 'Deltid',
      de: 'Teilzeit', fr: 'Temps partiel', es: 'Tiempo parcial', it: 'Part-time',
      nl: 'Deeltijd', pt: 'Tempo parcial', pl: 'Niepełny etat',
      fi: 'Osa-aikainen', is: 'Hlutastarf', ru: 'Неполная занятость', uk: 'Неповна зайнятість',
    },
  },
  {
    value: 'internship',
    labels: {
      en: 'Internship', no: 'Praktikantstilling', se: 'Praktik', dk: 'Praktik',
      de: 'Praktikum', fr: 'Stage', es: 'Prácticas', it: 'Tirocinio',
      nl: 'Stage', pt: 'Estágio', pl: 'Staż',
      fi: 'Harjoittelu', is: 'Starfsnám', ru: 'Стажировка', uk: 'Стажування',
    },
  },
]

export const EMPLOYMENT_TYPES: ReadonlyArray<{ value: string; label: string; labels: LocalizedString }> =
  ENTRIES.map((e) => ({ value: e.value, label: e.labels.en ?? e.value, labels: e.labels }))

const BY_VALUE = new Map(EMPLOYMENT_TYPES.map((t) => [t.value, t]))

/** Human label for a stored employment_type in `locale`; '' for none/unknown. A Map: the value is stored data (CLAUDE.md §2). */
export function employmentTypeLabel(type: string | null | undefined, locale = 'en'): string {
  if (type == null) return ''
  const entry = BY_VALUE.get(type)
  return entry ? resolve(entry.labels, locale) : ''
}
