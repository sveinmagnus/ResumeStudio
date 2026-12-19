import { describe, it, expect } from 'vitest'
import { OLLAMA_CATALOG } from '../../../src/lib/ai/ollamaCatalog'

describe('OLLAMA_CATALOG', () => {
  it('is ordered by parameter count, smallest first', () => {
    // Params, not download size: sizes aren't monotonic across families because
    // quantisation differs (llama3.2:1b is 1.3 GB, qwen2.5:1.5b only 1.0 GB).
    // Parameter count is what the user reasons about, so that's the order.
    const params = OLLAMA_CATALOG.map((c) => parseFloat(c.params))
    expect([...params].sort((a, b) => a - b)).toEqual(params)
  })

  it('every entry has a pullable-looking tag and a size', () => {
    for (const c of OLLAMA_CATALOG) {
      // Ollama tags are name:tag — the field is free-text, but the catalog
      // should only ever suggest fully-qualified tags.
      expect(c.name, c.name).toMatch(/^[a-z0-9][a-z0-9._-]*:[a-z0-9._-]+$/i)
      expect(c.params, c.name).toBeTruthy()
      expect(c.sizeGb, c.name).toBeGreaterThan(0)
    }
  })

  it('has no duplicate tags', () => {
    const names = OLLAMA_CATALOG.map((c) => c.name)
    expect(new Set(names).size).toBe(names.length)
  })
})
