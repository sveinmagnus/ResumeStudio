import type { StoreBackupV1 } from '../../server/sync/backup'
import type { ResumeBackupEntry } from '../../server/persistence/db'
import type { RegistryEntry } from '../../server/persistence/registryDb'

/** The single combined backup file an older build wrote, for tests of reading one. */
export function buildStoreBackup(entries: ResumeBackupEntry[], registry?: RegistryEntry[]): StoreBackupV1 {
  return {
    $schema: 'resumestudio-store/v1',
    format_version: 1,
    exported_at: new Date().toISOString(),
    generator: 'resume-studio',
    resumes: entries,
    ...(registry?.length ? { registry } : {}),
  }
}
