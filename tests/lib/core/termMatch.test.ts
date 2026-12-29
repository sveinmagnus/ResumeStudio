import { describe, expect, it } from 'vitest'
import { findTerm, opensSentence, snippetAt } from '../../../src/lib/core/termMatch'

/** The matched words, as they stand in the text. */
const found = (text: string, term: string, exact?: boolean) => findTerm(text, term, exact).map((h) => text.slice(h.start, h.end))

describe('findTerm', () => {
  it('gives the position of every occurrence, left to right', () => {
    expect(findTerm('Java, then Java.', 'Java')).toEqual([{ start: 0, end: 4 }, { start: 11, end: 15 }])
  })

  it('finds nothing for an empty name, an empty text or an absent name', () => {
    expect(findTerm('Java', '')).toEqual([])
    expect(findTerm('a  b', '  ')).toEqual([])
    expect(findTerm('', 'Java')).toEqual([])
    expect(findTerm('Python', 'Java')).toEqual([])
  })

  it('ignores space around the name', () => {
    expect(findTerm('In Java.', ' Java ')).toEqual([{ start: 3, end: 7 }])
  })

  it('ignores case unless asked not to, in any alphabet', () => {
    expect(found('java, JAVA, Java', 'Java')).toEqual(['java', 'JAVA', 'Java'])
    expect(found('java, JAVA, Java', 'Java', true)).toEqual(['Java'])
    expect(found('java', 'Java', true)).toEqual([])
    expect(found('ØKONOMI og Økonomi', 'økonomi')).toEqual(['ØKONOMI', 'Økonomi'])
  })

  it.each([
    ['JavaScript', 'Java'], ['OpenJava', 'Java'], ['Java8', 'Java'], ['2Java', 'Java'],
    ['Skydriftsmiljø', 'Skydriftsmilj'], ['ønode', 'node'], ['blåbær', 'bær'], ['C#', 'C'], ['C++', 'C'], ['C++17', 'C++'], ['ASP.NET', '.NET'],
  ])('does not find part of a word: %s has no %s', (text, term) => {
    expect(findTerm(text, term)).toEqual([])
    expect(findTerm(text, term, true)).toEqual([])
  })

  it.each([
    ['(Java)', 'Java'], ['Java/Kotlin', 'Java'], ['Java-based', 'Java'], ['pre-Java', 'Java'], ['“Java”', 'Java'], ['my_Java_x', 'Java'],
    ['In C++.', 'C++'], ['F#, C#', 'C#'], ['On .NET.', '.NET'], ['et miljø.', 'miljø'], ['Ærlig talt', 'Ærlig'],
    ['Azure DevOps.', 'Azure DevOps'],
  ])('takes punctuation, a space or the end as an edge: %s has %s', (text, term) => {
    expect(found(text, term, true)).toEqual([term])
  })

  it('reads the name literally, whatever symbols it holds', () => {
    expect(found('NodeXjs and Node.js', 'Node.js')).toEqual(['Node.js'])
    for (const name of ['a*b', 'a?b', 'a^b', 'a$b', 'a{2}b', 'a(b)', 'a|b', 'a[b]', 'a\\b']) expect(found(`x ${name} y aab ab`, name), name).toEqual([name])
  })

  it('finds each of two names where one holds the other, for the caller to choose', () => {
    expect(found('Spring Boot', 'Spring')).toEqual(['Spring'])
    expect(found('Spring Boot', 'Spring Boot')).toEqual(['Spring Boot'])
  })
})

describe('snippetAt', () => {
  const text = 'one two three four five'
  const hit = findTerm(text, 'three')[0]

  it('marks each side it cuts, and only those', () => {
    expect(snippetAt(text, hit, 4)).toBe('…two three fou…')
    expect(snippetAt(text, hit)).toBe(text)
    expect(snippetAt(text, { start: 0, end: 3 }, 4)).toBe('one two…')
    expect(snippetAt(text, { start: 19, end: 23 }, 5)).toBe('…four five')
  })

  it('leaves no space between the mark and a word when it cuts between two', () => {
    expect(snippetAt(text, hit, 5)).toBe('…two three four…')
  })

  it('marks nothing where the reach ends exactly at the text’s edge', () => {
    expect(snippetAt(text, hit, 8)).toBe('one two three four fi…')
    expect(snippetAt(text, hit, 10)).toBe(text)
  })

  it('keeps 40 characters a side', () => {
    const long = `${'a'.repeat(50)} X ${'b'.repeat(50)}`
    expect(snippetAt(long, { start: 51, end: 52 })).toBe(`…${'a'.repeat(39)} X ${'b'.repeat(39)}…`)
  })

  it('puts a snippet across paragraphs on one line', () => {
    expect(snippetAt('one\n\n  two\tthree', { start: 7, end: 10 })).toBe('one two three')
  })
})

describe('opensSentence', () => {
  const at = (text: string) => opensSentence(text, text.indexOf('X'))

  it.each([
    'X', '  X', '                X', 'Done. X', 'Done! X', 'Done? X', 'Stack: X', 'Done\nX', '• X', '1. X', 'Done. “X', 'Done. (X', '– X', '- X', '«X', '"X', "'X",
  ])('opens one: %j', (text) => {
    expect(at(text)).toBe(true)
  })

  it('reads only what stands before the position, however much follows', () => {
    expect(at('in X, and then a good deal more text after it')).toBe(false)
    expect(at('Done. X, and then a good deal more text after it')).toBe(true)
  })

  it.each([
    'in X', 'in “X', 'in (X', 'in – X', 'Python, X', 'Python; X', 'A long first sentence. And then X', 'Done. A X',
    'a rather long line before X',
  ])('does not open one: %j', (text) => {
    expect(at(text)).toBe(false)
  })
})
