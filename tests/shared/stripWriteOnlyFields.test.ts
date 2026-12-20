import { describe, it, expect } from 'vitest'
import { stripWriteOnlyFields, migrateStore, CURRENT_SHAPE_VERSION } from '../../shared/migrate'
import { emptyStore, makeProject, makeProjectSkill, makeSkill, makeView } from '../fixtures'
import type { ResumeStore } from '../../shared/types'

/** A v15 document: every item stamped with resume_id, the link durations, include_photo. */
function v15(): ResumeStore {
  const s = emptyStore()
  s.shape_version = 15
  s.skills = [{ ...makeSkill({ id: 'sk1', total_duration_in_years: 4 }), resume_id: 'r' } as never]
  s.projects = [{
    ...makeProject({ id: 'p1', skills: [{ ...makeProjectSkill({ id: 'ps1' }), duration_in_years: 2, offset_in_years: 1, total_duration_in_years: 3 } as never] }),
    resume_id: 'r',
  } as never]
  s.views = [{ ...makeView({ id: 'v1' }), include_photo: true } as never]
  return s
}

describe('shape v16 — write-only fields stripped', () => {
  it('drops resume_id, the link durations and include_photo', () => {
    const out = stripWriteOnlyFields(v15())
    expect('resume_id' in out.skills[0]).toBe(false)
    expect('resume_id' in out.projects[0]).toBe(false)
    expect(Object.keys(out.projects[0].skills[0]).sort()).toEqual(['id', 'name', 'skill_id', 'sort_order'])
    expect('include_photo' in out.views[0]).toBe(false)
  })

  it('keeps the registry skill\'s own total_duration_in_years — a live field', () => {
    expect(stripWriteOnlyFields(v15()).skills[0].total_duration_in_years).toBe(4)
  })

  it('returns the same reference when there is nothing to strip', () => {
    const clean = stripWriteOnlyFields(v15())
    expect(stripWriteOnlyFields(clean)).toBe(clean)
  })

  it('runs as part of the chain and stamps the current version', () => {
    expect(CURRENT_SHAPE_VERSION).toBe(16)
    const out = migrateStore(v15())
    expect(out.shape_version).toBe(16)
    expect('resume_id' in out.projects[0]).toBe(false)
  })
})
