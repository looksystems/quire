import { describe, expect, test } from 'vitest'
import { encodeDest, mover, planEdits, relPath, retarget } from '../relink'

const root = '/v'

describe('retarget', () => {
  test('wikilinks keep their heading and alias, and stay names while unique', () => {
    expect(retarget('[[Guide#Usage|how]]', '/v/Index.md', '/v/Handbook.md', root)).toBe('[[Handbook#Usage|how]]')
    expect(retarget('[[Guide]]', '/v/Index.md', '/v/sub/Guide.md', root)).toBeNull()
  })

  test('a wikilink by path follows the path', () => {
    expect(retarget('[[sub/Guide]]', '/v/Index.md', '/v/other/Guide.md', root)).toBe('[[other/Guide]]')
  })

  test('a name another note also has becomes a path', () => {
    const resolve = () => '/v/elsewhere/Handbook.md'
    expect(retarget('[[Guide]]', '/v/Index.md', '/v/sub/Handbook.md', root, resolve)).toBe('[[sub/Handbook]]')
  })

  test('Markdown links stay relative, keep anchors and encode spaces', () => {
    expect(retarget('[g](Guide.md#usage)', '/v/Index.md', '/v/sub/My Guide.md', root)).toBe('[g](sub/My%20Guide.md#usage)')
    expect(retarget('[g](../Guide.md)', '/v/sub/A.md', '/v/Guide2.md', root)).toBe('[g](../Guide2.md)')
  })

  test('Markdown links from the top stay from the top (of the bundle, when given)', () => {
    expect(retarget('[t](/tables/orders.md)', '/v/kb/a.md', '/v/kb/data/orders.md', root, undefined, '/v/kb')).toBe('[t](/data/orders.md)')
  })

  test('a link without an extension keeps going without one', () => {
    expect(retarget('[g](Guide)', '/v/Index.md', '/v/Handbook.md', root)).toBe('[g](Handbook)')
  })
})

describe('moving', () => {
  test('mover maps a file or folder and everything in it', () => {
    const m = mover('/v/sub', '/v/moved')
    expect(m('/v/sub')).toBe('/v/moved')
    expect(m('/v/sub/a.md')).toBe('/v/moved/a.md')
    expect(m('/v/subway.md')).toBe('/v/subway.md')
  })

  test('planEdits: links in, and relative links out of, a moved note', () => {
    const mention = (text: string, line = 1) => ({ value: '', line, text, start: 0, end: text.length })
    const links = [
      { from: '/v/Index.md', to: '/v/Guide.md', mention: mention('[g](Guide.md)') },
      { from: '/v/Guide.md', to: '/v/Other.md', mention: mention('[o](Other.md)', 3) },
    ]
    expect(planEdits(links, '/v/Guide.md', '/v/sub/Guide.md', root)).toEqual([
      { path: '/v/Index.md', line: 1, old: '[g](Guide.md)', new: '[g](sub/Guide.md)' },
      { path: '/v/sub/Guide.md', line: 3, old: '[o](Other.md)', new: '[o](../Other.md)' },
    ])
  })

  test('relPath and encodeDest', () => {
    expect(relPath('/v/a/b', '/v/c/d.md')).toBe('../../c/d.md')
    expect(encodeDest('a b(c).md')).toBe('a%20b%28c%29.md')
  })
})
