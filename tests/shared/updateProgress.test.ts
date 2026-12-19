import { describe, it, expect } from 'vitest'
import { downloadingLabel, updatePollMs } from '../../shared/updateProgress'

describe('downloadingLabel', () => {
  it('shows no percentage until there is a reading — "0%" read as a stuck download', () => {
    expect(downloadingLabel(0)).toBe('Starting the download…')
    expect(downloadingLabel(0.004)).toBe('Starting the download…')
  })

  it('shows the whole percent once the download reports one, never past 100', () => {
    expect(downloadingLabel(0.42)).toBe('Downloading update… 42%')
    expect(downloadingLabel(0.999)).toBe('Downloading update… 99%')
    expect(downloadingLabel(1)).toBe('Downloading update… 100%')
    expect(downloadingLabel(7)).toBe('Downloading update… 100%')
    expect(downloadingLabel(-1)).toBe('Starting the download…')
  })
})

describe('updatePollMs', () => {
  it('follows an install every second, and checks back slowly otherwise', () => {
    expect(updatePollMs('downloading')).toBe(1_000)
    expect(updatePollMs('applying')).toBe(1_000)
    expect(updatePollMs('available')).toBe(15_000)
    expect(updatePollMs(undefined)).toBe(15_000)
  })
})
