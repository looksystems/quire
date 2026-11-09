import { describe, expect, it, vi } from 'vitest'
import { renderMarkdown } from '../markdown/render'
import { lineAt, offsetOf, ordered } from '../scrollsync'

describe('scrolling by line', () => {
  // A heading at line 1, a tall diagram at line 3, a paragraph at line 10.
  const marks = ordered([
    { line: 1, top: 0 },
    { line: 3, top: 40 },
    { line: 10, top: 640 },
  ])

  it('reads the line at a position, spreading lines evenly between marks', () => {
    expect(lineAt(marks, 0)).toBe(1)
    expect(lineAt(marks, 20)).toBe(2)
    expect(lineAt(marks, 340)).toBe(6.5)
    expect(lineAt(marks, 900)).toBe(10)
  })

  it('finds where a line is, the other way round', () => {
    expect(offsetOf(marks, 2)).toBe(20)
    expect(offsetOf(marks, 6.5)).toBe(340)
    expect(offsetOf(marks, 12)).toBe(640)
  })

  it('ignores marks that go backwards (nested blocks, things moved by layout)', () => {
    expect(
      ordered([
        { line: 5, top: 100 },
        { line: 4, top: 120 },
        { line: 6, top: 90 },
        { line: 7, top: 200 },
      ]),
    ).toEqual([
      { line: 4, top: 120 },
      { line: 7, top: 200 },
    ])
  })
})

// Syntax highlighting (Shiki) needs more of a browser than the tests have.
vi.mock('../markdown/highlight', async (load) => ({ ...(await load<object>()), prepareLanguages: async () => {}, highlight: () => null }))

describe('rendered blocks carry their line in the note', () => {
  const env = { docPath: '/n/note.md', root: '/n', resolve: () => null }
  const lines = async (src: string) => [...(await renderMarkdown(src, env)).matchAll(/<(\w+)[^>]*data-line="(\d+)"/g)].map((m) => `${m[1]}:${m[2]}`)

  it('counts from the top of the file, front matter included', async () => {
    expect(await lines('---\ntitle: T\n---\n# Head\n\nText\n\n| a |\n| - |\n| 1 |\n\n```\nx\n```\n')).toEqual([
      'h1:4',
      'p:6',
      'div:8',
      'thead:8',
      'tr:8',
      'tbody:10',
      'tr:10',
      'div:12',
    ])
  })
})
