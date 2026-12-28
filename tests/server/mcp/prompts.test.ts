/** The prompt templates: what the user pasted goes in, up to a limit. */
import { describe, it, expect } from 'vitest'
import { PROMPTS } from '../../../server/mcp/prompts'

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
