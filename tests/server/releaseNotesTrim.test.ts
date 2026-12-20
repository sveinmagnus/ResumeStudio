import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { NOTES_LIMIT, trimNotes } from '../../server/update/releases'

/**
 * The in-app update notice quotes the release notes. A plain 2,000-character
 * cut ended 1.3.3's 3,300-character section mid-sentence.
 */

const changelog = fs.readFileSync(path.join(__dirname, '..', '..', 'CHANGELOG.md'), 'utf8')
function section(version: string): string {
  const lines = changelog.split(/\r?\n/)
  const start = lines.findIndex((l) => l.startsWith(`## ${version} `))
  const body: string[] = []
  for (let i = start + 1; i < lines.length && !lines[i].startsWith('## '); i++) body.push(lines[i])
  return body.join('\n').trim()
}

describe('trimNotes', () => {
  it('leaves notes that fit untouched', () => {
    expect(trimNotes('### Fixed\n- one thing')).toBe('### Fixed\n- one thing')
  })

  it('cuts the real 1.3.3 notes at a line boundary, within the limit, and says where the rest is', () => {
    const full = section('1.3.3')
    expect(full.length).toBeGreaterThan(NOTES_LIMIT)
    const out = trimNotes(full)
    expect(out.length).toBeLessThanOrEqual(NOTES_LIMIT)
    expect(out).toMatch(/the full notes are on the release page\.$/)
    const kept = out.slice(0, out.indexOf('\n\n… the full notes'))
    expect(full.startsWith(kept)).toBe(true)
    // The next character of the original is a line break: nothing cut mid-line.
    expect(full[kept.length]).toBe('\n')
  })

  it('prefers a heading in the second half of the room', () => {
    const body = `${'a '.repeat(700)}\n\n### Second\n${'b '.repeat(700)}`
    const out = trimNotes(body, 2000)
    expect(out).not.toContain('### Second')
    expect(out.startsWith('a a')).toBe(true)
  })

  it('never keeps only a sliver because a heading sat at the start', () => {
    const body = `### First\n${Array.from({ length: 200 }, (_, i) => `- item ${i} with some words`).join('\n')}`
    const out = trimNotes(body, 2000)
    expect(out.length).toBeGreaterThan(1500)
  })
})
