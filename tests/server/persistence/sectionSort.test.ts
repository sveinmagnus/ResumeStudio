/**
 * The editor's sort modes, stored with the resume on the server.
 *
 * Browser storage alone lost them whenever the app opened at another address
 * (port 80 vs 1923, the configured name vs 127.0.0.1) and never reached another
 * machine. What these pin: one section is written at a time, a sort change is
 * NOT a content save, only a writer may store one, and the sync file carries it
 * on its own clock.
 */
import { describe, it, expect } from 'vitest'
import { createResumeDb, cleanSortModes, SYSTEM_VIEWER } from '../../../server/persistence/db'
import { backupSignature } from '../../../server/sync/backup'
import type { Viewer } from '../../../server/auth/accounts'

const V = SYSTEM_VIEWER
const fresh = () => {
  const db = createResumeDb(':memory:')
  const { id } = db.createResume(V, { name: 'CV', data: { resume: { id: 'r' } } })
  return { db, id }
}

describe('setSectionSort', () => {
  it('starts with no record at all, which the client reads as "adopt the browser copy"', () => {
    const { db, id } = fresh()
    expect(db.getResume(V, id)!.section_sort).toBeNull()
  })

  it('merges one section into what is stored rather than replacing the record', () => {
    const { db, id } = fresh()
    db.setSectionSort(V, id, 'courses', 'end')
    db.setSectionSort(V, id, 'projects', 'start')
    expect(db.getResume(V, id)!.section_sort!.modes).toEqual({ courses: 'end', projects: 'start' })
  })

  it('clears a section switched back to Custom, keeping an EMPTY record', () => {
    // Empty, not null: "everything is Custom" must not read as "never saved",
    // or a browser's stale copy would be uploaded over it on the next load.
    const { db, id } = fresh()
    db.setSectionSort(V, id, 'courses', 'end')
    db.setSectionSort(V, id, 'courses', 'custom')
    expect(db.getResume(V, id)!.section_sort!.modes).toEqual({})
  })

  it('is not a content save: no version bump, no saved_at move, no snapshot', () => {
    // A sort change that bumped version would 409 the next auto-save.
    const { db, id } = fresh()
    const before = db.getResume(V, id)!.meta
    const snaps = db.listSnapshots(V, id).length
    db.setSectionSort(V, id, 'courses', 'end')
    const after = db.getResume(V, id)!.meta
    expect(after.version).toBe(before.version)
    expect(after.saved_at).toBe(before.saved_at)
    expect(db.listSnapshots(V, id)).toHaveLength(snaps)
  })

  it('refuses a viewer who may not write the resume, exactly like a missing one', () => {
    const db = createResumeDb(':memory:')
    const owner: Viewer = { userId: 'u-owner', role: 'member', name: 'Owner' }
    const other: Viewer = { userId: 'u-other', role: 'member', name: 'Other' }
    const { id } = db.createResume(owner, { name: 'CV' })
    db.setVisibility(owner, id, 'instance')
    expect(db.setSectionSort(other, id, 'courses', 'end')).toBeNull()
    expect(db.setSectionSort(V, 'no-such-id', 'courses', 'end')).toBeNull()
    expect(db.getResume(owner, id)!.section_sort).toBeNull()
  })
})

describe('cleanSortModes', () => {
  it('keeps token → token pairs and drops everything else', () => {
    expect(cleanSortModes({
      courses: 'end', __proto__: 'alpha', constructor: 'alpha', 'a b': 'end', projects: 7, views: 'custom',
    })).toEqual({ courses: 'end' })
  })

  it.each([null, 'end', ['end'], 42])('reads %j as no modes', (value) => {
    expect(cleanSortModes(value)).toEqual({})
  })
})

describe('the sync file carries the sort on its own clock', () => {
  it('dumps the record with each resume', () => {
    const { db, id } = fresh()
    db.setSectionSort(V, id, 'courses', 'end')
    const [entry] = db.dumpResumes(V)
    expect(entry.section_sort?.modes).toEqual({ courses: 'end' })
  })

  it('a sort-only change moves the backup signature, so it is written out at all', () => {
    const { db, id } = fresh()
    const before = backupSignature(db.dumpResumes(V))
    db.setSectionSort(V, id, 'courses', 'end')
    expect(backupSignature(db.dumpResumes(V))).not.toBe(before)
  })

  it('merges a newer sort even when the content beside it is older', () => {
    const { db, id } = fresh()
    const [entry] = db.dumpResumes(V)
    db.restoreResumes(V, [{
      ...entry,
      saved_at: '2000-01-01T00:00:00.000Z',
      section_sort: { modes: { courses: 'end' }, at: '2999-01-01T00:00:00.000Z' },
    }])
    expect(db.getResume(V, id)!.section_sort!.modes).toEqual({ courses: 'end' })
  })

  it('keeps the local sort when the incoming one is older', () => {
    const { db, id } = fresh()
    db.setSectionSort(V, id, 'courses', 'end')
    const [entry] = db.dumpResumes(V)
    db.restoreResumes(V, [{
      ...entry, section_sort: { modes: { courses: 'alpha' }, at: '2000-01-01T00:00:00.000Z' },
    }])
    expect(db.getResume(V, id)!.section_sort!.modes).toEqual({ courses: 'end' })
  })

  it('leaves the local sort alone for a file written before the field existed', () => {
    const { db, id } = fresh()
    db.setSectionSort(V, id, 'courses', 'end')
    const [entry] = db.dumpResumes(V)
    const { section_sort: _dropped, ...legacy } = entry
    db.restoreResumes(V, [{ ...legacy, saved_at: '2999-01-01T00:00:00.000Z', data: { resume: { id: 'r', x: 1 } } }])
    expect(db.getResume(V, id)!.section_sort!.modes).toEqual({ courses: 'end' })
  })

  it('cleans a crafted record from a file rather than storing it', () => {
    const db = createResumeDb(':memory:')
    db.restoreResumes(V, [{
      id: 'r1', name: 'CV', primary_locale: 'en', secondary_locale: null,
      saved_at: '2026-01-01T00:00:00.000Z', created_at: '2026-01-01T00:00:00.000Z', data: {},
      section_sort: { modes: { courses: 'end', '<script>': 'x', projects: { a: 1 } } as never, at: '2026-01-02T00:00:00.000Z' },
    }])
    expect(db.getResume(V, 'r1')!.section_sort!.modes).toEqual({ courses: 'end' })
  })
})
