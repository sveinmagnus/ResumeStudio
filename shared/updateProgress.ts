/**
 * How an install in progress is shown and followed, in one place for the
 * tray, the update banner and the Version tab.
 *
 * The server learns the download's progress chunk by chunk, but only when the
 * release host sends the file size; until the first chunk — or for the whole
 * download, without a size — it is 0. "Downloading… 0%" then reads as a
 * download that is stuck, so no percentage is shown until there is one.
 */

/** The line for a download in progress: its percentage once known. */
export function downloadingLabel(progress: number): string {
  const percent = Math.floor(Math.min(1, Math.max(0, progress)) * 100)
  return percent > 0 ? `Downloading update… ${percent}%` : 'Starting the download…'
}

/**
 * How often a page re-reads the update status, in milliseconds. While an
 * install runs it follows the download every second — the whole download
 * usually fits inside the idle interval, so a slower poll showed only its
 * first reading, 0%, until the app restarted.
 */
export function updatePollMs(state: string | undefined): number {
  return state === 'downloading' || state === 'applying' ? 1_000 : 15_000
}
