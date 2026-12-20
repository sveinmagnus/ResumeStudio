/**
 * What someone reporting a problem can paste: the version and platform, where
 * the data lives, the last sync and update failures, and the end of the log.
 *
 * The desktop runs with no console, so a failed sync used to leave the person
 * with nothing to send — the error went to a log file they did not know about,
 * or nowhere. `recordProblem` keeps the most recent failure per area in memory
 * (never saved, never synced); `diagnosticsReport` assembles the text the
 * "Copy diagnostics" button in Settings → Version copies. Owner-only, and it
 * carries no resume content: counts, paths and log lines.
 */

import fs from 'fs'
import os from 'os'
import { resolvePaths } from './config.js'

export type ProblemArea = 'sync' | 'update' | 'server'

interface Event { at: string; message: string }

const problems = new Map<ProblemArea, Event>()
const successes = new Map<ProblemArea, Event>()

/** Remember the latest failure in `area`, replacing the previous one. */
export function recordProblem(area: ProblemArea, message: string): void {
  problems.set(area, { at: new Date().toISOString(), message })
}

/** Remember the latest success, so a report shows whether the failure is still current. */
export function recordSuccess(area: ProblemArea, message: string): void {
  successes.set(area, { at: new Date().toISOString(), message })
}

export function lastProblem(area: ProblemArea): Event | null {
  return problems.get(area) ?? null
}

let logFile: string | null = null

/** Where this process writes its log (the desktop launcher's tee). */
export function setDiagnosticsLogFile(file: string | null): void {
  logFile = file
}

/** The last `lines` lines of the log, or null when this build keeps none. */
export function logTail(lines = 80): string[] | null {
  if (!logFile) return null
  try {
    const st = fs.statSync(logFile)
    const start = Math.max(0, st.size - 64 * 1024)
    const fd = fs.openSync(logFile, 'r')
    try {
      const buf = Buffer.alloc(st.size - start)
      fs.readSync(fd, buf, 0, buf.length, start)
      return buf.toString('utf8').split(/\r?\n/).filter(Boolean).slice(-lines)
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    return null
  }
}

export interface DiagnosticsInput {
  version: string
  build: string
  /** The update runtime's own view: state and last error. */
  update: { state: string; error: string | null; lastCheckedAt: string | null }
  resumeCount: number | null
  authMode: string
}

function line(label: string, value: string): string {
  return `${label.padEnd(14)}: ${value}`
}

function event(e: Event | undefined | null): string {
  return e ? `${e.at}  ${e.message}` : '(none this session)'
}

export function diagnosticsReport(input: DiagnosticsInput, now: Date = new Date()): string {
  const paths = resolvePaths()
  const out = [
    'Resume Studio diagnostics',
    line('generated', now.toISOString()),
    line('version', `${input.version} (${input.build})`),
    line('platform', `${process.platform} ${process.arch} ${os.release()}, Node ${process.version}`),
    line('auth mode', input.authMode),
    line('data folder', paths.dataDir),
    line('database', paths.dbPath),
    line('sync folder', paths.backupDir ?? '(not configured)'),
    line('resumes', input.resumeCount === null ? '(unknown)' : String(input.resumeCount)),
    line('uptime', `${Math.round(process.uptime())} s`),
    '',
    line('sync ok', event(successes.get('sync'))),
    line('sync error', event(problems.get('sync'))),
    line('update state', `${input.update.state}${input.update.lastCheckedAt ? `, last checked ${input.update.lastCheckedAt}` : ''}`),
    line('update error', input.update.error ?? event(problems.get('update'))),
    line('server error', event(problems.get('server'))),
  ]
  const tail = logTail()
  out.push('', tail ? `--- last ${tail.length} log lines (${logFile}) ---` : '--- no log file in this build ---')
  if (tail) out.push(...tail)
  return `${out.join('\n')}\n`
}

export function __resetDiagnosticsForTests(): void {
  problems.clear()
  successes.clear()
  logFile = null
}
