/**
 * What an agent may read and write, per section — and, through `prose`, what
 * it may fill on its own. ops.ts classes filling an empty slot as an ADDITION
 * only when the field is prose; anything else waits for a person. So a field
 * that turned prose by mistake is an agent writing a customer's name, a link
 * text or a spoken language into a CV unseen. These pin that boundary, and
 * that the date and star tables name only fields the items really have.
 */
import { describe, it, expect } from 'vitest'
import {
  AGENT_FIELDS, AGENT_SECTIONS, DATE_FIELDS, agentFieldOf, agentFieldsOf, dateFieldsOf, hasStarred, isAgentSection,
} from '../../../server/mcp/fields'
import { CV_FIELDS } from '../../../shared/cvFields'
import { TEMPLATE_SECTIONS, itemTemplate, type TemplateSection } from '../../../shared/itemTemplates'

describe('isAgentSection', () => {
  it('knows every section with agent fields, and nothing inherited from Object', () => {
    for (const s of AGENT_SECTIONS) expect(isAgentSection(s), s).toBe(true)
    for (const s of ['views', 'settings', 'constructor', 'toString', '__proto__', '', 5, null]) {
      expect(isAgentSection(s), String(s)).toBe(false)
    }
  })
})

describe('agentFieldsOf / agentFieldOf', () => {
  it('extends the shared text table, never narrows it', () => {
    for (const [section, fields] of Object.entries(CV_FIELDS)) {
      expect(agentFieldsOf(section).slice(0, fields.length), section).toEqual(fields)
    }
  })

  it('adds the agent-only fields, each a person\'s call', () => {
    for (const key of ['customer_anonymized', 'external_url_label']) {
      expect(agentFieldOf('projects', key)).toMatchObject({ key, prose: false })
    }
    expect(agentFieldOf('spoken_languages', 'name')).toMatchObject({ prose: false })
    expect(agentFieldOf('spoken_languages', 'level')).toMatchObject({ prose: false })
    // The shared table's own project fields are still there after the extension.
    expect(agentFieldOf('projects', 'long_description')).toMatchObject({ prose: true })
  })

  it('an identity field is never prose', () => {
    expect(agentFieldOf('projects', 'customer')?.prose).toBe(false)
    expect(agentFieldOf('work_experiences', 'employer')?.prose).toBe(false)
    expect(agentFieldOf('key_qualifications', 'tag_line')?.prose).toBe(false)
  })

  it('answers nothing for an unknown section or key, or a key that is not text', () => {
    expect(agentFieldsOf('views')).toEqual([])
    expect(agentFieldsOf('constructor')).toEqual([])
    expect(agentFieldOf('projects', 'no_such_field')).toBeNull()
    expect(agentFieldOf('projects', 7)).toBeNull()
    expect(agentFieldOf('projects', undefined)).toBeNull()
    // A reference's name is a plain field (set_field), not text.
    expect(agentFieldOf('references', 'name')).toBeNull()
  })

  it('every agent field is one the item really has', () => {
    // Additive optional fields the templates leave out (absent reads as empty).
    const optional = new Set(['projects.external_url_label'])
    for (const section of AGENT_SECTIONS) {
      if (!TEMPLATE_SECTIONS.includes(section as TemplateSection)) continue
      const item = itemTemplate(section as TemplateSection) as Record<string, unknown>
      for (const f of AGENT_FIELDS[section]) {
        const name = `${section}.${f.key}`
        expect(f.key in item || optional.has(name), name).toBe(true)
      }
    }
  })
})

describe('dateFieldsOf', () => {
  it('names the date keys per section', () => {
    expect(dateFieldsOf('projects')).toEqual(['start', 'end'])
    expect(dateFieldsOf('certifications')).toEqual(['issued', 'expires'])
    expect(dateFieldsOf('publications')).toEqual(['date'])
    expect(dateFieldsOf('honor_awards')).toEqual(['date'])
    expect(dateFieldsOf('recommendations')).toEqual(['date'])
  })

  it('has none for a section without dates, or a prototype key', () => {
    expect(dateFieldsOf('key_qualifications')).toEqual([])
    expect(dateFieldsOf('spoken_languages')).toEqual([])
    expect(dateFieldsOf('constructor')).toEqual([])
  })

  it('every date key is one the item really has', () => {
    for (const [section, keys] of Object.entries(DATE_FIELDS)) {
      expect(TEMPLATE_SECTIONS, section).toContain(section)
      const item = itemTemplate(section as TemplateSection) as Record<string, unknown>
      for (const k of keys) expect(k in item, `${section}.${k}`).toBe(true)
    }
  })
})

describe('hasStarred', () => {
  it('is true exactly where the item carries a starred flag', () => {
    for (const section of AGENT_SECTIONS) {
      if (!TEMPLATE_SECTIONS.includes(section as TemplateSection)) continue
      const item = itemTemplate(section as TemplateSection) as Record<string, unknown>
      // An award's star is optional in its type, and the editor offers it.
      expect(hasStarred(section), section).toBe('starred' in item || section === 'honor_awards')
    }
    expect(hasStarred('honor_awards')).toBe(true)
    expect(hasStarred('roles')).toBe(true)
    expect(hasStarred('skills')).toBe(false)
    expect(hasStarred('spoken_languages')).toBe(false)
    expect(hasStarred('projects')).toBe(true)
  })

  it('is false outside the agent sections', () => {
    expect(hasStarred('references')).toBe(false)
    expect(hasStarred('constructor')).toBe(false)
  })
})
