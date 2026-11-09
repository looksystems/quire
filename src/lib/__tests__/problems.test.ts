import { describe, expect, test } from 'vitest'
import { findProblems, headingMatches, linkFragment, nextStaleAfter, type ProblemContext } from '../problems'
import { noteInfo, type NoteInfo } from '../okf'
import { headingList } from '../headings'
import type { Mention } from '../api'

const mention = (text: string, value: string, line = 1): Mention => ({ value, line, text, start: 0, end: text.length })

/** A small bundle: /kb with an index, a metric folder and a note of links. */
function bundle(over: Partial<ProblemContext> = {}, files: Record<string, string> = {}): ProblemContext {
  const texts: Record<string, string> = {
    '/kb/index.md': '---\nokf_version: "0.2"\n---\n# KB\n\n* [Revenue](metrics/revenue.md)\n',
    '/kb/links.md': '---\ntype: Note\n---\n\nSee [rev](/metrics/revenue.md#revenue-definition).\n',
    '/kb/metrics/revenue.md': '---\ntype: Metric\nsources:\n  - id: report\n  - id: unused\n---\n\n# Definition\n\nMoney in.[^report] And [^ghost].\n',
    '/kb/metrics/churn.md': '---\ntitle: Churn\n---\n\n# Definition\n',
    '/kb/metrics/old.md': '---\ntype: Metric\nverified:\n  - { by: human:sam, at: 2020-01-01T00:00:00Z }\nstale_after: 2020-04-01\n---\n',
    ...files,
  }
  const front = (p: string) => /^---\n([\s\S]*?)\n---/.exec(texts[p] ?? '')?.[1] ?? null
  const info = (p: string): NoteInfo | null => {
    const f = front(p)
    if (f === null) return null
    const data: Record<string, unknown> = {}
    // Enough YAML for these fixtures: top-level scalars, plus the lists the checks read.
    for (const l of f.split('\n')) {
      const m = /^(\w+):\s*(.*)$/.exec(l)
      if (m && m[2]) data[m[1]] = m[2].replace(/^"|"$/g, '')
    }
    if (f.includes('id: report')) data.sources = [{ id: 'report' }, { id: 'unused' }]
    if (f.includes('human:sam')) data.verified = [{ by: 'human:sam', at: '2020-01-01T00:00:00Z' }]
    return noteInfo(data)
  }
  return {
    root: '/kb',
    notes: Object.keys(texts),
    info,
    frontLines: (p) => front(p)?.split('\n') ?? null,
    isOkf: (p) => p.startsWith('/kb/'),
    bundleRoot: () => '/kb',
    broken: [],
    read: async (p) => {
      if (!(p in texts)) throw new Error('missing')
      return texts[p]
    },
    links: [
      { from: '/kb/index.md', to: '/kb/metrics/revenue.md', mention: mention('[Revenue](metrics/revenue.md)', 'metrics/revenue.md', 6) },
      { from: '/kb/links.md', to: '/kb/metrics/revenue.md', mention: mention('[rev](/metrics/revenue.md#revenue-definition)', '/metrics/revenue.md', 5) },
    ],
    headings: (t) => headingList(t),
    now: Date.parse('2026-11-08T12:00:00Z'),
    ...over,
  }
}

describe('link fragments', () => {
  test('from wikilinks and Markdown links', () => {
    expect(linkFragment('[[Guide#Getting Started|go]]')).toBe('Getting Started')
    expect(linkFragment('[x](guide.md#getting-started)')).toBe('getting-started')
    expect(linkFragment('[x](guide.md#caf%C3%A9)')).toBe('café')
    expect(linkFragment('[x](guide.md)')).toBeNull()
  })

  test('a fragment names a heading by text, id or slug', () => {
    const h = { text: 'Getting Started', anchor: 'getting-started' }
    expect(headingMatches('Getting Started', h)).toBe(true)
    expect(headingMatches('getting-started', h)).toBe(true)
    expect(headingMatches('getting started', h)).toBe(true)
    expect(headingMatches('install', h)).toBe(false)
  })
})

describe('findProblems', () => {
  test('finds each kind in a bundle', async () => {
    const found = await findProblems(bundle())
    const kinds = found.map((p) => `${p.kind}: ${p.message}`)
    expect(kinds).toContain('broken-heading: #revenue-definition isn’t a heading in “revenue”')
    expect(kinds).toContain('missing-type: No type')
    expect(kinds).toContain('stale: Stale since 1 Apr 2020')
    expect(kinds).toContain('uncited-source: Source “unused” is never cited')
    expect(kinds).toContain('unknown-citation: [^ghost] cites no source or footnote')
    expect(kinds.some((k) => k.startsWith('index-outdated: index.md in “kb” doesn’t list'))).toBe(true)
  })

  test('fixes where one is obvious', async () => {
    const found = await findProblems(bundle())
    expect(found.find((p) => p.kind === 'broken-heading')?.fix).toMatchObject({ kind: 'reanchor', from: 'revenue-definition', to: 'definition' })
    expect(found.find((p) => p.kind === 'stale')?.fix).toMatchObject({ kind: 'verify', staleAfter: expect.stringMatching(/^2027-02-0\d$/) })
    expect(found.find((p) => p.kind === 'missing-type')?.fix).toMatchObject({ kind: 'set-type', type: 'Metric' })
  })

  test('broken links: a likely target, or a note to create', async () => {
    const broken = [
      { from: '/kb/links.md', mention: mention('[c](/churn.md)', '/churn.md', 7) },
      { from: '/kb/links.md', mention: mention('[q](/questions.md)', '/questions.md', 8) },
      { from: '/kb/links.md', mention: mention('![i](chart.png)', 'chart.png', 9) },
    ]
    const found = (await findProblems(bundle({ broken }))).filter((p) => p.kind === 'broken-link')
    expect(found.map((p) => p.fix?.kind ?? null)).toEqual(['retarget', 'create', null])
    expect(found[0].fix).toMatchObject({ to: '/kb/metrics/churn.md' })
    expect(found[1].fix).toMatchObject({ path: '/kb/questions.md' })
    expect(found[2].message).toBe('Image chart.png: not found')
  })

  test('optional checks: folders without an index.md, notes nothing links to', async () => {
    const off = await findProblems(bundle())
    expect(off.some((p) => p.kind === 'index-missing' || p.kind === 'orphan')).toBe(false)
    const on = await findProblems(bundle({ missingIndex: true, orphans: true }))
    expect(on.filter((p) => p.kind === 'index-missing').map((p) => p.path)).toEqual(['/kb/metrics/index.md'])
    expect(
      on
        .filter((p) => p.kind === 'orphan')
        .map((p) => p.path)
        .sort(),
    ).toEqual(['/kb/links.md', '/kb/metrics/churn.md', '/kb/metrics/old.md'])
  })

  test('links to a note’s own headings', async () => {
    const selfLinks = [
      { from: '/kb/metrics/revenue.md', mention: mention('[[#Definition]]', 'Definition', 9) },
      { from: '/kb/metrics/revenue.md', mention: mention('[x](#definitions)', 'definitions', 10) },
    ]
    const found = (await findProblems(bundle({ selfLinks }))).filter((p) => p.kind === 'broken-heading' && p.path === '/kb/metrics/revenue.md')
    expect(found.map((p) => p.message)).toEqual(['#definitions isn’t a heading in this note'])
    expect(found[0].fix).toMatchObject({ kind: 'reanchor', to: 'definition' })
    expect(linkFragment('[[#Definition]]')).toBe('Definition')
    expect(linkFragment('[x](#definitions)')).toBe('definitions')
  })

  test('outside OKF bundles only links are checked', async () => {
    const found = await findProblems(bundle({ isOkf: () => false }))
    expect(new Set(found.map((p) => p.kind))).toEqual(new Set(['broken-heading']))
  })

  test('each file is read once per check', async () => {
    const reads: string[] = []
    const ctx = bundle()
    const read = ctx.read
    await findProblems({ ...ctx, read: (p) => (reads.push(p), read(p)) })
    expect(reads.length).toBe(new Set(reads).size)
  })
})

describe('stale_after, moved on', () => {
  const now = Date.parse('2026-11-08T00:00:00Z')
  test('by the interval it had since the last verification, written as it was', () => {
    const info = noteInfo({ verified: [{ by: 'a', at: '2026-01-01T00:00:00Z' }], stale_after: '2026-03-02' })
    expect(nextStaleAfter(info, now)).toBe('2027-01-07') // 1 Jan → 2 Mar is 60 days
    const timed = noteInfo({ generated: { by: 'a', at: '2026-01-01T00:00:00Z' }, stale_after: '2026-01-31T00:00:00Z' })
    expect(nextStaleAfter(timed, now)).toBe('2026-12-08T00:00:00Z')
  })
  test('90 days when there is nothing to go by', () => {
    expect(nextStaleAfter(noteInfo({ stale_after: '2026-01-01' }), now)).toBe('2027-02-06')
  })
})
