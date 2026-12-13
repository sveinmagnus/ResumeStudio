// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { UpdateStalledNotice } from '../../src/components/UpdateStalledNotice'

describe('UpdateStalledNotice', () => {
  it('says nothing while there is no stalled update', () => {
    render(<UpdateStalledNotice releaseUrl={null} />)
    expect(screen.getByRole('alert')).not.toHaveTextContent(/\w/)
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('links to the release page in a new tab once the app has not come back', () => {
    render(<UpdateStalledNotice releaseUrl="https://github.com/o/r/releases/latest" />)
    expect(screen.getByRole('alert')).toHaveTextContent('has not come back after the update')
    const link = screen.getByRole('link', { name: /open download page/i })
    expect(link).toHaveAttribute('href', 'https://github.com/o/r/releases/latest')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })
})
