import { useEffect, useState } from 'react'
import { useStore } from './useStore'
import { api } from '../lib/sync/api'
import { followsPerson, nameFromPerson } from '../lib/core/resumeName'

/** How long the name must stay unchanged before the record is renamed — it is typed a letter at a time. */
const SETTLE_MS = 1500

interface RecordName { stored: string; follow: boolean }

/**
 * Keeps the open resume's record name on the person's name while the record
 * name is still the automatic one (`lib/core/resumeName`). A rename is a
 * metadata write: it bumps neither `version` nor `saved_at`, so it can never
 * turn the editor's next save into a conflict.
 */
export function useNameAfterPerson(resumeId: string): void {
  const hasData = useStore((s) => s.hasData)
  const readOnly = useStore((s) => s.readOnly)
  const person = useStore((s) => (s.hasData ? s.data.resume?.full_name ?? '' : null))
  const [record, setRecord] = useState<RecordName | null>(null)

  // Learn the record's current name once the document is in memory, so the
  // person's name at open can be compared against it.
  useEffect(() => {
    setRecord(null)
    if (!hasData) return
    let cancelled = false
    api.listResumes()
      .then((rows) => {
        const row = rows.find((r) => r.id === resumeId)
        if (cancelled || !row) return
        const atOpen = useStore.getState().data.resume?.full_name ?? ''
        setRecord({ stored: row.name, follow: followsPerson(row.name, atOpen) })
      })
      .catch(() => { /* offline: the name catches up on a later visit */ })
    return () => { cancelled = true }
  }, [resumeId, hasData])

  useEffect(() => {
    if (!record?.follow || readOnly || person == null) return
    const next = nameFromPerson(person)
    if (!next || next === record.stored) return
    let cancelled = false
    const timer = setTimeout(() => {
      api.patchResume(resumeId, { name: next })
        .then(() => { if (!cancelled) setRecord({ stored: next, follow: true }) })
        .catch(() => { /* retried on the next change to the name */ })
    }, SETTLE_MS)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [record, person, readOnly, resumeId])
}
