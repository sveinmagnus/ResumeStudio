/**
 * The Docker CLI calls shared by the two managed services (LibreTranslate and
 * Ollama). All shelling out uses spawn with an explicit argv, never a shell
 * string.
 */

import { spawn } from 'child_process'
import { runtimeConfig } from '../platform/runtimeConfig.js'

/** docker-compose file location (set by the launcher shim / dev fallback). */
export function composeFile(): string | null {
  return runtimeConfig.composeFile() || null
}

export interface RunResult { code: number; stdout: string; stderr: string }

/** Run a command to completion, capturing output. Never rejects — failures
 *  come back as a non-zero `code` (or 127 when the binary is missing). */
export function run(cmd: string, args: string[], timeoutMs = 60_000): Promise<RunResult> {
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let child
    try {
      child = spawn(cmd, args, { windowsHide: true })
    } catch {
      resolve({ code: 127, stdout: '', stderr: 'spawn failed' })
      return
    }
    const timer = setTimeout(() => { try { child.kill() } catch { /* ignore */ } }, timeoutMs)
    timer.unref?.()
    child.stdout?.on('data', (d) => { stdout += String(d) })
    child.stderr?.on('data', (d) => { stderr += String(d) })
    child.on('error', () => { clearTimeout(timer); resolve({ code: 127, stdout, stderr: stderr || 'not found' }) })
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? 1, stdout, stderr }) })
  })
}

/** Is the Docker CLI present and its daemon responsive? */
export async function dockerAvailable(): Promise<boolean> {
  const r = await run('docker', ['version', '--format', '{{.Server.Version}}'], 10_000)
  return r.code === 0 && r.stdout.trim().length > 0
}

export interface DockerActionResult {
  ok: boolean
  /** Whether Docker itself is available (false → user must install it). */
  available: boolean
  message: string
}
