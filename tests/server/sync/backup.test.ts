import { describe, it, expect } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  BACKUP_FILENAME, isStoreBackup, parseStoreBackup, parseStoreRegistry,
  backupSignature, UnreadableBackupError,
} from '../../../server/sync/backup'
import { writeJsonAtomic, scanBackupDir } from '../../../server/sync/backupFiles'
import { buildStoreBackup } from '../../helpers/legacyBackup'
import type { ResumeBackupEntry } from '../../../server/persistence/db'
import type { RegistryEntry } from '../../../server/persistence/registryDb'

const entry = (over: Partial<ResumeBackupEntry> = {}): ResumeBackupEntry => ({
  id: 'r1',
  name: 'CV',
  primary_locale: 'en',
  secondary_locale: null,
  saved_at: '2026-01-01T00:00:00.000Z',
  created_at: '2026-01-01T00:00:00.000Z',
  data: { resume: { full_name: 'Ada' } },
  ...over,
})

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rs-bk-'))
const rmQuiet = (d: string) => { try { fs.rmSync(d, { recursive: true, force: true }) } catch { /* ignore */ } }

const regEntry = (over: Partial<RegistryEntry> = {}): RegistryEntry => ({
  id: 'c1', kind: 'skill', name: { en: 'React' }, key: 'react', extra: {}, version: 1,
  updated_at: '2026-01-01T00:00:00.000Z', ...over,
})

describe('buildStoreBackup', () => {
  it('wraps entries in the versioned envelope', () => {
    const b = buildStoreBackup([entry()])
    expect(b.$schema).toBe('resumestudio-store/v1')
    expect(b.format_version).toBe(1)
    expect(b.generator).toBe('resume-studio')
    expect(typeof b.exported_at).toBe('string')
    expect(b.resumes).toHaveLength(1)
  })

  it('embeds the registry when passed, omits it otherwise', () => {
    expect(buildStoreBackup([entry()]).registry).toBeUndefined()
    // Empty → omitted
    expect(buildStoreBackup([entry()], []).registry).toBeUndefined()
    expect(buildStoreBackup([entry()], [regEntry()]).registry).toHaveLength(1)
  })
})

describe('parseStoreRegistry (lenient)', () => {
  it('extracts the registry array', () => {
    expect(parseStoreRegistry(buildStoreBackup([entry()], [regEntry()]))).toHaveLength(1)
  })
  it('returns [] for an absent, non-array, or older backup', () => {
    expect(parseStoreRegistry(buildStoreBackup([entry()]))).toEqual([])
    expect(parseStoreRegistry({ registry: 'nope' })).toEqual([])
    expect(parseStoreRegistry(null)).toEqual([])
  })
  it('drops malformed entries but keeps good ones', () => {
    const mixed = { registry: [regEntry(), { id: 'x' }, null, { key: 'k' }] }
    expect(parseStoreRegistry(mixed)).toHaveLength(1)
  })
})

describe('a combined backup file round-trips through the folder scan (resumes + registry)', () => {
  it('writes and reads back both resumes and the registry', () => {
    const dir = tmp()
    try {
      writeJsonAtomic(dir, BACKUP_FILENAME, buildStoreBackup([entry(), entry({ id: 'r2' })], [regEntry(), regEntry({ id: 'c2', key: 'go', name: { en: 'Go' } })]))
      const back = scanBackupDir(dir)
      expect(back.resumes).toHaveLength(2)
      expect(back.registry).toHaveLength(2)
      expect(back.registry.map((e) => e.key).sort()).toEqual(['go', 'react'])
    } finally { rmQuiet(dir) }
  })
})

describe('isStoreBackup', () => {
  it('accepts a well-formed envelope', () => {
    expect(isStoreBackup(buildStoreBackup([entry()]))).toBe(true)
  })
  it('rejects non-objects and the per-resume client backup format', () => {
    expect(isStoreBackup(null)).toBe(false)
    expect(isStoreBackup({})).toBe(false)
    // The single-resume client backup uses the `resumestudio/` schema prefix.
    expect(isStoreBackup({ $schema: 'resumestudio/v1', format_version: 1, profile: null, sections: {} })).toBe(false)
    // No resumes[]
    expect(isStoreBackup({ $schema: 'resumestudio-store/v1', format_version: 1 })).toBe(false)
  })
})

describe('parseStoreBackup', () => {
  it('returns the entries for a valid backup', () => {
    const entries = parseStoreBackup(buildStoreBackup([entry(), entry({ id: 'r2' })]))
    expect(entries.map((e) => e.id)).toEqual(['r1', 'r2'])
  })
  it('throws UnreadableBackupError for a non-backup', () => {
    expect(() => parseStoreBackup({ hello: 'world' })).toThrow(UnreadableBackupError)
  })
  it('throws for an unsupported future format_version', () => {
    const future = { ...buildStoreBackup([entry()]), format_version: 2 }
    expect(() => parseStoreBackup(future)).toThrow(/format_version 2/)
  })
  it('throws for a malformed resume entry', () => {
    // Missing saved_at/data
    const bad = { ...buildStoreBackup([]), resumes: [{ id: 'x' }] }
    expect(() => parseStoreBackup(bad)).toThrow(UnreadableBackupError)
  })
  it('throws for a resume id that is not filename-safe', () => {
    // This legacy format merges through the same `restoreResumes` as the
    // per-resume files, so an id carrying path separators would reach
    // `resumeFileName` on the next write pass and escape the sync folder. The
    // entry is otherwise perfectly well-formed — the id alone must reject it.
    for (const id of ['x/../../../../tmp/pwn', '../../evil', 'a/b', 'a\\b']) {
      const bad = buildStoreBackup([entry({ id })])
      expect(() => parseStoreBackup(bad)).toThrow(UnreadableBackupError)
    }
  })
})

describe('backupSignature', () => {
  it('is order-independent and keys on id + saved_at', () => {
    const a = backupSignature([entry({ id: 'a' }), entry({ id: 'b', saved_at: '2026-02-02T00:00:00.000Z' })])
    const b = backupSignature([entry({ id: 'b', saved_at: '2026-02-02T00:00:00.000Z' }), entry({ id: 'a' })])
    expect(a).toBe(b)
  })
  it('changes when a saved_at advances', () => {
    const before = backupSignature([entry()])
    const after = backupSignature([entry({ saved_at: '2026-03-03T00:00:00.000Z' })])
    expect(before).not.toBe(after)
  })
})

describe('the combined backup file on disk', () => {
  it('round-trips through a real file and creates the dir', () => {
    const root = tmp()
    // Does not exist yet
    const dir = path.join(root, 'nested', 'sync')
    const res = writeJsonAtomic(dir, BACKUP_FILENAME, buildStoreBackup([entry(), entry({ id: 'r2' })]))
    expect(res.file).toBe(path.join(dir, BACKUP_FILENAME))
    expect(res.bytes).toBeGreaterThan(0)
    expect(fs.existsSync(res.file)).toBe(true)

    expect(scanBackupDir(dir).resumes.map((e) => e.id)).toEqual(['r1', 'r2'])
    rmQuiet(root)
  })

  it('leaves no temp files behind', () => {
    const dir = tmp()
    writeJsonAtomic(dir, BACKUP_FILENAME, buildStoreBackup([entry()]))
    const leftovers = fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'))
    expect(leftovers).toEqual([])
    rmQuiet(dir)
  })

  it('overwrites in place on a second write (stable filename)', () => {
    const dir = tmp()
    writeJsonAtomic(dir, BACKUP_FILENAME, buildStoreBackup([entry()]))
    writeJsonAtomic(dir, BACKUP_FILENAME, buildStoreBackup([entry({ id: 'r1' }), entry({ id: 'r2' })]))
    expect(fs.readdirSync(dir).filter((f) => f === BACKUP_FILENAME)).toHaveLength(1)
    expect(scanBackupDir(dir).resumes).toHaveLength(2)
    rmQuiet(dir)
  })

  it('a folder with no file scans to no resumes', () => {
    const dir = tmp()
    expect(scanBackupDir(dir).resumes).toEqual([])
    rmQuiet(dir)
  })

  it('records invalid JSON as unreadable instead of throwing', () => {
    const dir = tmp()
    fs.writeFileSync(path.join(dir, BACKUP_FILENAME), '{ not json')
    expect(scanBackupDir(dir).unreadable).toEqual([BACKUP_FILENAME])
    rmQuiet(dir)
  })
})
