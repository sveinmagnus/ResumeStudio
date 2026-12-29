/** The prompt templates: what the user pasted goes in, up to a limit. */
import { describe, it, expect } from 'vitest'
import { PROMPTS, SERVER_INSTRUCTIONS } from '../../../server/mcp/prompts'

const build = (name: string, args: Record<string, unknown>) => PROMPTS.find((p) => p.name === name)!.build(args)

describe('prompt arguments', () => {
  it('carries a pasted posting up to 20,000 characters and drops the rest', () => {
    const text = build('tailor_for_posting', { resume_id: 'r1', posting: `${'~'.repeat(20_000)}END` })
    expect(text.split('~')).toHaveLength(20_001)
    expect(text).not.toContain('END')
  })

  it('leaves out an argument that is not text', () => {
    const text = build('add_project_from_notes', { resume_id: 'r1', notes: { toString: 'x' } })
    expect(text).toContain('"""\n\n"""')
  })
})

describe('what every prompt tells the agent', () => {
  const RULES = [/Never invent facts/, /Never change identity facts/, /never HTML or Markdown/, /expect_rev/, /Check list_changesets first/]

  it('states the rules that hold whatever the job, as the server\'s own instructions do', () => {
    for (const rule of RULES) {
      expect(SERVER_INSTRUCTIONS).toMatch(rule)
      for (const p of PROMPTS) expect(p.build({}), p.name).toMatch(rule)
    }
  })

  it('has a name a client can call each prompt by', () => {
    for (const p of PROMPTS) expect(p.name, p.title).toMatch(/^[a-z]+(_[a-z]+)+$/)
    expect(new Set(PROMPTS.map((p) => p.name)).size).toBe(PROMPTS.length)
  })

  it('asks for each argument by name, says what it is, and writes every one into the text', () => {
    for (const p of PROMPTS) {
      expect(p.arguments[0].name, p.name).toBe('resume_id')
      expect(p.title.length * p.description.length, p.name).toBeGreaterThan(0)
      const text = p.build(Object.fromEntries(p.arguments.map((a) => [a.name, `<${a.name}>`])))
      for (const a of p.arguments) {
        expect(a, p.name).toEqual({ name: a.name, description: expect.stringMatching(/\w/), required: true })
        expect(text, `${p.name}.${a.name}`).toContain(`<${a.name}>`)
      }
    }
  })
})
