import { describe, it, expect } from 'vitest'
import { documentShapeIssues, normaliseCollections, DOCUMENT_COLLECTIONS } from '../../shared/documentShape'
import { migrateStore, CURRENT_SHAPE_VERSION } from '../../shared/migrate'
import { emptyStore, makeCourse } from '../fixtures'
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

  it('reads a collection present but undefined as absent', () => {
    expect(documentShapeIssues({ projects: undefined })).toEqual([])
  })

  it('names a bad item in first position, and goes on to the collections after it', () => {
    expect(documentShapeIssues({ skills: [null], projects: [], courses: 'x' })).toEqual([
      'skills[0] must be an object', 'courses must be an array',
    ])
  })

  it('reports twenty problems at most, however many there are', () => {
    const hostile = Object.fromEntries(DOCUMENT_COLLECTIONS.map((k) => [k, 'x']))
    expect(documentShapeIssues({ ...hostile, resume: 'x' })).toHaveLength(20)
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

describe('normaliseCollections — what a repair leaves alone', () => {
  it('returns the same reference for a sound document with content, and for one with no resume record', () => {
    const s: ResumeStore = { ...emptyStore(), resume: null, courses: [makeCourse()] }
    expect(normaliseCollections(s)).toBe(s)
  })

  it('keeps everything else in the document it repairs', () => {
    const s = { ...emptyStore(), projects: 'x', courses: [makeCourse({ id: 'c1' })], from_a_newer_build: 7 }
    const out = normaliseCollections(s as unknown as ResumeStore)
    expect(out).toEqual({ ...s, projects: [] })
  })

  it('empties a collection that holds nothing but junk', () => {
    const s = { ...emptyStore(), courses: [null, 'x', []] } as unknown as ResumeStore
    expect(normaliseCollections(s).courses).toEqual([])
  })

  it('keeps category names from before they were entities, but not a list that is no list', () => {
    const named = { ...emptyStore(), skill_categories: ['Cloud'] } as unknown as ResumeStore
    expect(normaliseCollections(named).skill_categories).toEqual(['Cloud'])
    const broken = { ...emptyStore(), skill_categories: 'Cloud' } as unknown as ResumeStore
    expect(normaliseCollections(broken).skill_categories).toEqual([])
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
