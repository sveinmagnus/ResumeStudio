/**
 * Replaces names wherever prose writes them, for text that goes to a model on
 * behalf of a document that hides them. One matcher, so every prompt agrees on
 * what "names the client" means.
 */
export interface MaskedName {
  name: string
  alias: string
}

export function nameMask(names: readonly MaskedName[]): (text: string) => string {
  const patterns = [...names]
    .sort((a, b) => b.name.length - a.name.length)
    .map(({ name, alias }) => {
      const literal = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')
      // The trailing s is the Scandinavian genitive ("Statnetts").
      return { alias, re: new RegExp(`(?<![\\p{L}\\p{N}])${literal}s?(?![\\p{L}\\p{N}])`, 'giu') }
    })
  return (text) => patterns.reduce((t, { re, alias }) => t.replace(re, () => alias), text)
}
