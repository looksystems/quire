import { describe, expect, test } from 'vitest'
import { basename, dirname, displayName, extname, isMarkdown, isUnder, join, relative, safeDecode, stem } from '../paths'
import { slugify } from '../markdown/slug'

describe('paths', () => {
  test('pieces of a path', () => {
    expect(dirname('/a/b/c.md')).toBe('/a/b')
    expect(basename('/a/b/c.md')).toBe('c.md')
    expect(extname('/a/b/C.MD')).toBe('md')
    expect(extname('/a/.hidden')).toBe('')
    expect(stem('/a/b/notes.v2.md')).toBe('notes.v2')
  })

  test('joining resolves . and ..', () => {
    expect(join('/a/b', '../c.md')).toBe('/a/c.md')
    expect(join('/a/b', './c/d.md')).toBe('/a/b/c/d.md')
  })

  test('isUnder: the folder itself and what is inside, not a folder with a longer name', () => {
    expect(isUnder('/a/b', '/a/b')).toBe(true)
    expect(isUnder('/a/b/c.md', '/a/b')).toBe(true)
    expect(isUnder('/a/bc/d.md', '/a/b')).toBe(false)
  })

  test('relative to a root', () => {
    expect(relative('/a', '/a/b/c.md')).toBe('b/c.md')
    expect(relative('/x', '/a/b.md')).toBe('/a/b.md')
  })

  test('names', () => {
    expect(isMarkdown('/a/b.markdown')).toBe(true)
    expect(isMarkdown('/a/b.png')).toBe(false)
    expect(displayName('/a/My Note.md')).toBe('My Note')
    expect(safeDecode('a%20b')).toBe('a b')
    expect(safeDecode('100%')).toBe('100%')
  })

  test('slugs, as GitHub makes them', () => {
    expect(slugify('Getting Started')).toBe('getting-started')
    expect(slugify('What’s new?')).toBe('whats-new')
  })
})
