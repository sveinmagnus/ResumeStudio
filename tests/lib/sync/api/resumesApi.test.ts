/**
 * @vitest-environment jsdom
 *
 * The resume client calls tests/lib/sync/api.test.ts leaves alone: the version
 * poll an open editor runs, the per-section sort, ownership and sharing, the
 * "keep the current state" a restore asks for first, and which registry facts
 * survive the trip. A 404 here must stay NotFoundError — the editor reads it
 * as "this resume is gone", not as a server fault.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { api, NotFoundError, ServerError, UnauthorizedError } from '../../../../src/lib/sync/api'
import type { ResumeStore } from '../../../../shared/types'

function res(status: number, body: unknown = {}): Response {
  return {
    ok: status >= 200 && status < 300, status, statusText: `HTTP ${status}`,
    json: async () => body,
    headers: new Headers(),
  } as unknown as Response
}

function noJson(status: number): Response {
  return {
    ok: false, status, statusText: `HTTP ${status}`,
    json: async () => { throw new SyntaxError('Unexpected end of JSON input') },
    headers: new Headers(),
  } as unknown as Response
}

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { vi.unstubAllGlobals() })

const sent = (n = 0) => {
  const [url, init] = fetchMock.mock.calls[n] as [string, RequestInit]
  return { url, method: init.method, body: init.body === undefined ? undefined : JSON.parse(String(init.body)) as unknown }
}

describe('the version poll', () => {
  it('returns the server\'s version, null when the resume is gone, and throws otherwise', async () => {
    fetchMock.mockResolvedValueOnce(res(200, { version: 7 }))
    expect(await api.getResumeVersion('a/b')).toBe(7)
    expect(sent()).toEqual({ url: '/api/resumes/a%2Fb/version', method: 'GET', body: undefined })
    fetchMock.mockResolvedValueOnce(res(404))
    expect(await api.getResumeVersion('r')).toBeNull()
    fetchMock.mockResolvedValueOnce(res(500))
    await expect(api.getResumeVersion('r')).rejects.toThrow('Version check failed: HTTP 500')
    fetchMock.mockResolvedValueOnce(res(401))
    await expect(api.getResumeVersion('r')).rejects.toBeInstanceOf(UnauthorizedError)
  })
})

describe('the section sort', () => {
  it('sends one section\'s mode and returns the stored record', async () => {
    fetchMock.mockResolvedValueOnce(res(200, { section_sort: { projects: 'date_desc' } }))
    expect(await api.saveSectionSort('r', 'projects', 'date_desc')).toEqual({ projects: 'date_desc' })
    expect(sent()).toEqual({ url: '/api/resumes/r/sort', method: 'PUT', body: { section: 'projects', mode: 'date_desc' } })
  })

  it('a missing resume is NotFoundError, anything else a ServerError', async () => {
    fetchMock.mockResolvedValueOnce(res(404))
    await expect(api.saveSectionSort('r', 'projects', 'custom')).rejects.toBeInstanceOf(NotFoundError)
    fetchMock.mockResolvedValueOnce(res(500))
    const err = await api.saveSectionSort('r', 'projects', 'custom').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ServerError)
    expect(err).toMatchObject({ status: 500, message: 'Sort save failed: HTTP 500' })
  })
})

describe('saving', () => {
  const data = { header: {} } as unknown as ResumeStore

  it('sends no base version when none is given (a forced write)', async () => {
    fetchMock.mockResolvedValueOnce(res(200, { saved_at: 's', version: 2, extra: 1 }))
    expect(await api.saveResume('r', data)).toEqual({ saved_at: 's', version: 2 })
    expect(sent().body).toEqual({ data })
  })

  it('sends a base version of 0, which is a version and not an absence', async () => {
    fetchMock.mockResolvedValueOnce(res(200, { saved_at: 's', version: 1 }))
    await api.saveResume('r', data, undefined, 0)
    expect(sent().body).toEqual({ data, base_version: 0 })
  })

  it('a 413 says what to do, and is never retried as an ordinary failure', async () => {
    fetchMock.mockResolvedValueOnce(res(413))
    const err = await api.saveResume('r', data).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ServerError)
    expect(err).toMatchObject({ status: 413, message: 'This resume is too large to save. Remove or shrink an image, then edit again.' })
  })
})

describe('ownership and sharing', () => {
  it('hands a resume to an account or to nobody', async () => {
    fetchMock.mockResolvedValue(res(200))
    await api.setResumeOwner('a/b', 'u2')
    await api.setResumeOwner('r', null)
    expect(sent(0)).toEqual({ url: '/api/resumes/a%2Fb/owner', method: 'POST', body: { owner_id: 'u2' } })
    expect(sent(1).body).toEqual({ owner_id: null })
  })

  it('a hidden resume is NotFoundError; another refusal carries the server\'s words', async () => {
    fetchMock.mockResolvedValueOnce(res(404))
    await expect(api.setResumeOwner('r', 'u2')).rejects.toBeInstanceOf(NotFoundError)
    fetchMock.mockResolvedValueOnce(res(400, { error: 'No such account.' }))
    await expect(api.setResumeOwner('r', 'x')).rejects.toThrow('No such account.')
    fetchMock.mockResolvedValueOnce(noJson(500))
    await expect(api.setResumeOwner('r', 'x')).rejects.toThrow('Could not change the owner (500)')
  })

  it('sharing sends the visibility, and refuses the same two ways', async () => {
    fetchMock.mockResolvedValueOnce(res(200))
    await api.setResumeVisibility('r', 'instance')
    expect(sent()).toEqual({ url: '/api/resumes/r/visibility', method: 'POST', body: { visibility: 'instance' } })
    fetchMock.mockResolvedValueOnce(res(404))
    await expect(api.setResumeVisibility('r', 'private')).rejects.toBeInstanceOf(NotFoundError)
    fetchMock.mockResolvedValueOnce(noJson(403))
    await expect(api.setResumeVisibility('r', 'private')).rejects.toThrow('Could not change who can see this resume (403)')
  })
})

describe('keeping the current state before a restore', () => {
  it('is true when kept and false on any failure, so the restore goes ahead', async () => {
    fetchMock.mockResolvedValueOnce(res(200))
    expect(await api.keepCurrentState('a/b')).toBe(true)
    expect(sent()).toEqual({ url: '/api/resumes/a%2Fb/snapshots/keep', method: 'POST', body: undefined })
    fetchMock.mockResolvedValueOnce(res(500))
    expect(await api.keepCurrentState('r')).toBe(false)
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    expect(await api.keepCurrentState('r')).toBe(false)
    fetchMock.mockResolvedValueOnce(res(401))
    expect(await api.keepCurrentState('r')).toBe(false)
  })
})

describe('which registry facts survive the trip', () => {
  const entry = (extra: Record<string, unknown>) => ({ id: 'e', kind: 'skills', name: { en: 'Go' }, version: 1, extra })

  it('keeps a string classification and a category id, and a null category (unassigned)', async () => {
    fetchMock.mockResolvedValueOnce(res(200, { entries: [
      entry({ classification: 'tool', category_id: 'c1' }),
      entry({ category_id: null }),
    ] }))
    const [a, b] = await api.listRegistry()
    expect(a.extra).toEqual({ classification: 'tool', category_id: 'c1' })
    expect(b.extra).toEqual({ category_id: null })
    expect(Object.hasOwn(b.extra, 'classification')).toBe(false)
  })

  it('drops what is not well-typed, and anything the editor does not read', async () => {
    fetchMock.mockResolvedValueOnce(res(200, { entries: [
      entry({ classification: 3, category_id: 5, colour: 'red' }),
      entry({}),
    ] }))
    const [a, b] = await api.listRegistry()
    expect(a.extra).toEqual({})
    expect(b.extra).toEqual({})
    expect(Object.hasOwn(b.extra, 'category_id')).toBe(false)
  })
})

describe('what a failed call says', () => {
  const data = {} as ResumeStore
  const name = { en: 'Go' }

  it.each<[string, () => Promise<unknown>]>([
    ['Could not list resumes', () => api.listResumes()],
    ['Could not create resume', () => api.createResume({ name: 'X' } as never)],
    ['Load failed', () => api.loadResume('r')],
    ['Save failed', () => api.saveResume('r', data)],
    ['Rename failed', () => api.patchResume('r', { name: 'X' })],
    ['Delete failed', () => api.deleteResume('r')],
    ['Could not list snapshots', () => api.listSnapshots('r')],
    ['Could not load snapshot', () => api.getSnapshot('r', 1)],
    ['Could not list registry', () => api.listRegistry()],
    ['Could not create registry entry', () => api.createRegistryEntry({ kind: 'skill', name })],
    ['Could not update registry entry', () => api.updateRegistryEntry('e', { name })],
    ['Could not delete registry entry', () => api.deleteRegistryEntry('e')],
  ])('%s, with the status it got', async (message, call) => {
    fetchMock.mockResolvedValueOnce(res(500))
    const err = await call().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ServerError)
    expect(err).toMatchObject({ status: 500, message: `${message}: HTTP 500` })
  })

  it.each<[string, () => Promise<unknown>]>([
    ['saveSectionSort', () => api.saveSectionSort('r', 'projects', 'custom')],
    ['saveResume', () => api.saveResume('r', data)],
    ['patchResume', () => api.patchResume('r', { name: 'X' })],
    ['deleteResume', () => api.deleteResume('r')],
    ['setResumeOwner', () => api.setResumeOwner('r', null)],
    ['setResumeVisibility', () => api.setResumeVisibility('r', 'private')],
  ])('%s on a missing resume says the resume was not found', async (_name, call) => {
    fetchMock.mockResolvedValueOnce(res(404))
    const err = await call().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(NotFoundError)
    expect(err).toMatchObject({ message: 'Resume not found' })
  })

  it('loads a resume with a GET', async () => {
    fetchMock.mockResolvedValueOnce(res(200, { data, meta: {} }))
    await api.loadResume('r')
    expect(sent()).toEqual({ url: '/api/resumes/r', method: 'GET', body: undefined })
  })
})
