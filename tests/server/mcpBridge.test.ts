/**
 * The stdio bridge (`scripts/mcp-bridge.mjs`) against a real listening server:
 * lines in, JSON-RPC answers out, notifications silent, and a refused token
 * turned into an error the client can show — on stdout only as protocol.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { spawn } from 'node:child_process'
import path from 'node:path'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { ResumeDb } from '../../server/persistence/db'

let server: Server
let url: string
let db: ResumeDb
let token: string

beforeAll(async () => {
  process.env.RESUME_DB_PATH = ':memory:'
  process.env.RESUME_MCP_ENABLED = '1'
  process.env.RESUME_RATE_LIMIT_MAX = '1000000'
  delete process.env.RESUME_API_TOKEN
  const { createApp } = await import('../../server/app')
  const { getDefaultDb } = await import('../../server/persistence/db')
  db = getDefaultDb()
  const app = createApp()
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', () => resolve()) })
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`
  db.createResume({ userId: null, role: 'owner', name: null }, { name: 'Desk CV', data: {} })
  token = db.agentTokens.mint({ userId: null, name: 'Bridge', tier: 'read', resumeIds: 'own' }).raw
})

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
  for (const k of ['RESUME_DB_PATH', 'RESUME_MCP_ENABLED', 'RESUME_RATE_LIMIT_MAX']) delete process.env[k]
})

function runBridge(env: Record<string, string>, lines: string[]): Promise<{ out: unknown[]; err: string; code: number | null }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join('scripts', 'mcp-bridge.mjs')], {
      env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d: Buffer) => { stdout += d.toString() })
    child.stderr.on('data', (d: Buffer) => { stderr += d.toString() })
    child.on('close', (code) => {
      resolve({ out: stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l) as unknown), err: stderr, code })
    })
    for (const l of lines) child.stdin.write(`${l}\n`)
    child.stdin.end()
  })
}

describe('mcp-bridge', () => {
  it('forwards requests in order and stays silent for notifications', async () => {
    const r = await runBridge({ RESUME_MCP_URL: url, RESUME_MCP_TOKEN: token }, [
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }),
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_resumes', arguments: {} } }),
    ])
    expect(r.code).toBe(0)
    expect(r.out).toHaveLength(2)
    expect((r.out[0] as { id: number; result: { protocolVersion: string } }).result.protocolVersion).toBe('2025-06-18')
    const listed = (r.out[1] as { id: number; result: { structuredContent: { resumes: Array<{ name: string }> } } })
    expect(listed.id).toBe(2)
    expect(listed.result.structuredContent.resumes.map((x) => x.name)).toEqual(['Desk CV'])
  })

  it('turns a refused token into a protocol error, with the detail on stderr', async () => {
    const r = await runBridge({ RESUME_MCP_URL: url, RESUME_MCP_TOKEN: 'rsa_wrong' }, [
      JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'ping' }),
    ])
    expect(r.out).toEqual([{ jsonrpc: '2.0', id: 7, error: { code: -32001, message: expect.stringMatching(/refused/) } }])
    expect(r.err).toMatch(/HTTP 401/)
  })

  it('refuses to start without its configuration', async () => {
    const r = await runBridge({ RESUME_MCP_URL: '', RESUME_MCP_TOKEN: '' }, [])
    expect(r.code).toBe(2)
    expect(r.out).toEqual([])
  })
})
