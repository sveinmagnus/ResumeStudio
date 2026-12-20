/**
 * What the smoke scripts share for starting a built server and waiting for it:
 * a port nothing else holds, requests that cannot hang, and a wait that says
 * what it saw when it gives up.
 */

import net from 'net'

/**
 * A port nothing else holds, on any interface. A random pick could land on a
 * port another service already held on 0.0.0.0; Windows still lets a server
 * bind 127.0.0.1 there, and requests to it can then reach the other service.
 * Asking the OS for one on the wildcard address rules that out.
 */
export function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer()
    probe.unref()
    probe.on('error', reject)
    probe.listen(0, '0.0.0.0', () => {
      const { port } = probe.address()
      probe.close(() => resolve(port))
    })
  })
}

/** GET `base + path`, giving up after `timeoutMs` so one stuck request cannot eat the whole wait. */
export async function getText(base, path, timeoutMs = 5_000) {
  const res = await fetch(base + path, { signal: AbortSignal.timeout(timeoutMs) })
  return { status: res.status, text: await res.text() }
}

/** The app's own health answer, not merely something on the port answering 200. */
export const isOurHealth = (r) => r.status === 200 && /^\{"ok":true\b/.test(r.text)

/**
 * Poll `/api/health` until the app answers, the process exits, or `deadlineMs`
 * passes, measured in time rather than attempts. Returns what the last attempt
 * saw, so a failure reports an answer, a status or an error code instead of
 * only "never answered".
 */
export async function waitForHealth(base, { exited, deadlineMs = 60_000 }) {
  const started = Date.now()
  let attempts = 0
  let last = 'no attempt finished'
  while (Date.now() - started < deadlineMs) {
    if (exited()) return { up: false, attempts, last: 'the process exited', seconds: elapsed(started) }
    attempts++
    try {
      const r = await getText(base, '/api/health')
      if (isOurHealth(r)) return { up: true, attempts, last: 'ok', seconds: elapsed(started) }
      last = `HTTP ${r.status}: ${r.text.slice(0, 200)}`
    } catch (err) {
      const cause = err instanceof Error && err.cause instanceof Error ? ` (${err.cause.message})` : ''
      last = `${err instanceof Error ? `${err.name}: ${err.message}` : String(err)}${cause}`
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  return { up: false, attempts, last, seconds: elapsed(started) }
}

const elapsed = (started) => Math.round((Date.now() - started) / 1000)
