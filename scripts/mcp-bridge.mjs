#!/usr/bin/env node
/**
 * stdio ↔ HTTP bridge for MCP clients that only launch local commands.
 *
 * Resume Studio's MCP endpoint is Streamable HTTP (`/mcp`). Some clients can
 * only start a process and talk JSON-RPC over its stdin/stdout. This forwards
 * each line from stdin to the endpoint with the agent token and writes the
 * answer back as one line. It holds no logic of its own — every rule lives on
 * the server — so there is still exactly one implementation of the tools.
 *
 *   RESUME_MCP_URL    the endpoint, e.g. http://resumestudio.localhost:1923/mcp
 *   RESUME_MCP_TOKEN  an agent token from Settings → AI agents (rsa_…)
 *
 * Client config (desktop build — the bundled node runs it):
 *   { "command": "<install>/node", "args": ["<install>/mcp-bridge.mjs"],
 *     "env": { "RESUME_MCP_URL": "…", "RESUME_MCP_TOKEN": "rsa_…" } }
 *
 * Errors go to stderr, never stdout: stdout is the protocol channel, and a
 * stray line there is a malformed message to the client.
 */

import readline from 'node:readline'

const url = process.env.RESUME_MCP_URL?.trim()
const token = process.env.RESUME_MCP_TOKEN?.trim()
if (!url || !token) {
  process.stderr.write('mcp-bridge: set RESUME_MCP_URL and RESUME_MCP_TOKEN\n')
  process.exit(2)
}

let protocolVersion = null

function errorFor(msg, code, message) {
  if (!msg || typeof msg !== 'object' || !('id' in msg)) return null
  return { jsonrpc: '2.0', id: msg.id, error: { code, message } }
}

async function forward(line) {
  let msg
  try {
    msg = JSON.parse(line)
  } catch {
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`)
    return
  }
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${token}` }
  if (protocolVersion) headers['MCP-Protocol-Version'] = protocolVersion
  let res
  try {
    res = await fetch(url, { method: 'POST', headers, body: line })
  } catch (err) {
    process.stderr.write(`mcp-bridge: cannot reach ${url}: ${err.message}\n`)
    const e = errorFor(msg, -32000, 'Resume Studio is not reachable — is the app running?')
    if (e) process.stdout.write(`${JSON.stringify(e)}\n`)
    return
  }
  if (res.status === 202) return
  const text = await res.text()
  if (!res.ok) {
    process.stderr.write(`mcp-bridge: HTTP ${res.status}: ${text.slice(0, 200)}\n`)
    const hint = res.status === 401 ? 'The agent token was refused (revoked, expired, or MCP is off).'
      : res.status === 404 ? 'AI agents are turned off in Resume Studio (Settings → AI agents).'
      : `Resume Studio answered HTTP ${res.status}.`
    const e = errorFor(msg, -32001, hint)
    if (e) process.stdout.write(`${JSON.stringify(e)}\n`)
    return
  }
  try {
    const body = JSON.parse(text)
    const result = Array.isArray(body) ? null : body?.result
    if (result?.protocolVersion) protocolVersion = result.protocolVersion
    process.stdout.write(`${JSON.stringify(body)}\n`)
  } catch {
    process.stderr.write('mcp-bridge: the server answered something that is not JSON\n')
  }
}

// Requests are forwarded in order: a client may rely on `initialize` landing
// before anything else.
let queue = Promise.resolve()
const rl = readline.createInterface({ input: process.stdin })
rl.on('line', (line) => {
  if (!line.trim()) return
  queue = queue.then(() => forward(line))
})
// Let the process end on its own once the last answer is written. Calling
// process.exit() here, with fetch's keep-alive sockets still closing, crashes
// Node on Windows (0xC0000409) instead of exiting 0.
rl.on('close', () => { void queue.then(() => { process.exitCode = 0 }) })
