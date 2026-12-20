import { describe, it, expect } from 'vitest'
import { documentShapeIssues, normaliseCollections, DOCUMENT_COLLECTIONS } from '../../shared/documentShape'
import { migrateStore, CURRENT_SHAPE_VERSION } from '../../shared/migrate'
import { emptyStore } from '../fixtures'
import type { ResumeStore } from '../../shared/types'

describe('documentShapeIssues', () => {
  it('accepts a current empty store and an old one missing whole sections', () => {
    expect(documentShapeIssues(emptyStore())).toEqual([])
    expect(documentShapeIssues({ resume: null, projects: [] })).toEqual([])
    expect(documentShapeIssues({})).toEqual([])
  })

  it('refuses what is not an object', () => {
    for (const v of [null, [], 'x', 3]) expect(documentShapeIssues(v)).toEqual(['the document must be a JSON object'])
  })

  it('names a collection that is not an array, and an item that is not an object', () => {
    expect(documentShapeIssues({ projects: {}, courses: [{}, null], resume: 'me' })).toEqual([
      'resume must be an object or null', 'projects must be an array', 'courses[1] must be an object',
    ])
  })

  it('lets pre-v6 skill category names through', () => {
    expect(documentShapeIssues({ skill_categories: ['Cloud'] })).toEqual([])
  })

  it('bounds what it reports', () => {
    const hostile = Object.fromEntries(DOCUMENT_COLLECTIONS.map((k) => [k, 'x']))
    expect(documentShapeIssues(hostile).length).toBeLessThanOrEqual(20)
  })
})

describe('normaliseCollections', () => {
  it('returns the same reference when nothing needs repair', () => {
    const s = emptyStore()
    expect(normaliseCollections(s)).toBe(s)
  })

  it('seeds missing collections, replaces non-arrays and drops non-object rows', () => {
    const out = normaliseCollections({ resume: 7, projects: 'x', courses: [null, { id: 'c1' }] } as unknown as ResumeStore)
    expect(out.resume).toBeNull()
    expect(out.projects).toEqual([])
    expect(out.courses).toEqual([{ id: 'c1' }])
    expect(out.views).toEqual([])
    // Optional on the type: left absent rather than invented.
    expect('skill_categories' in out).toBe(false)
  })
})

describe('migrateStore is total', () => {
  it('loads a document missing every array', () => {
    const out = migrateStore({ resume: null } as unknown as ResumeStore)
    expect(out.shape_version).toBe(CURRENT_SHAPE_VERSION)
    expect(out.projects).toEqual([])
  })

  it('loads something that is not a document at all', () => {
    expect(migrateStore(null as unknown as ResumeStore).projects).toEqual([])
  })

  it('repairs a CURRENT-stamped document too', () => {
    const out = migrateStore({ shape_version: CURRENT_SHAPE_VERSION, resume: null } as unknown as ResumeStore)
    expect(out.views).toEqual([])
  })

  it('skips a step that throws on a malformed item and reports it', () => {
    // A project without a roles array: the role-description fold walks p.roles.
    const broken = { ...emptyStore(), shape_version: 1, projects: [{ id: 'p1' }] } as unknown as ResumeStore
    const skipped: string[] = []
    const out = migrateStore(broken, (step) => skipped.push(step))
    expect(out.shape_version).toBe(CURRENT_SHAPE_VERSION)
    expect(out.projects[0].id).toBe('p1')
    expect(skipped).toContain('foldRoleDescriptions')
  })
})
