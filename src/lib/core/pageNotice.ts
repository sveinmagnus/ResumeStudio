/**
 * A one-line message carried across a client-side redirect, so the page you
 * land on can say why you are there. An unknown resume address used to drop
 * you on the picker in silence, which reads as the app losing your CV.
 *
 * Module memory on purpose: it must survive exactly one in-app navigation and
 * never a reload, and a full reload is the one thing that clears it.
 */

let pending: string | null = null

export function setPageNotice(message: string): void {
  pending = message
}

/**
 * Read without clearing. React may run a state initializer twice in
 * development, and a destructive read there hands the second run nothing.
 */
export function peekPageNotice(): string | null {
  return pending
}

export function clearPageNotice(): void {
  pending = null
}

/** The message for an address that names no resume this viewer can open. */
export function unknownResumeNotice(segment: string): string {
  return `No resume found at “${segment}”. It may have been deleted, renamed or never shared with you. Pick one below.`
}
