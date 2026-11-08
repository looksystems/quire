import { describe, expect, test } from 'vitest'
import { headingChanges, headingList, renameSelfLinks, retargetHeading } from '../headings'

const heads = (text: string) => headingList(text)

describe('headings', () => {
  test('ATX, setext, custom ids, repeats and headings inside quotes and lists', () => {
    const list = heads('# Intro\n\nSetext\n======\n\n## Install {#setup}\n\n# Intro\n\n> ## Quoted\n\n- ## In a list\n')
    expect(list.map((h) => [h.text, h.anchor])).toEqual([
      ['Intro', 'intro'],
      ['Setext', 'setext'],
      ['Install', 'setup'],
      ['Intro', 'intro-1'],
      ['Quoted', 'quoted'],
      ['In a list', 'in-a-list'],
    ])
  })

  test('a rename is found among added and removed headings', () => {
    const c = headingChanges(heads('# A\n\n## Getting started\n\n## Usage\n'), heads('# A\n\n## New one\n\n## Getting started quickly\n\n## Usage\n'))
    expect(c.renames).toEqual([{ old: 'Getting started', new: 'Getting started quickly' }])
    expect(c.anchors).toContainEqual({ old: 'getting-started', new: 'getting-started-quickly' })
  })

  test('a heading in the same place with different words is a rename', () => {
    const c = headingChanges(heads('# A\n\n## Setup\n\n## Usage\n'), heads('# A\n\n## Installation\n\n## Usage\n'))
    expect(c.renames).toEqual([{ old: 'Setup', new: 'Installation' }])
  })

  test('renaming the first of two repeats shifts the -1', () => {
    const c = headingChanges(heads('# Intro\n\n# Intro\n'), heads('# Overview\n\n# Intro\n'))
    expect(c.anchors).toContainEqual({ old: 'intro-1', new: 'intro' })
  })

  test('links follow a rename', () => {
    const c = { renames: [{ old: 'Setup', new: 'Installation' }], anchors: [{ old: 'setup', new: 'installation' }] }
    expect(retargetHeading('[[Guide#Setup|how]]', c)).toBe('[[Guide#Installation|how]]')
    expect(retargetHeading('[x](guide.md#setup)', c)).toBe('[x](guide.md#installation)')
    expect(retargetHeading('[[Guide#Usage]]', c)).toBeNull()
    expect(renameSelfLinks('See [[#Setup]] and [x](#setup).', c, '/v/Guide.md')).toEqual({ text: 'See [[#Installation]] and [x](#installation).', count: 2 })
  })
})
