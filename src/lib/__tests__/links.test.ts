import { describe, expect, it } from 'vitest'
import { resolveLink, type LinkAction, type LinkContext } from '../links'
import { fileLink, linkFor, markdownNoteLink, type LinkingContext } from '../linking'
import { attachmentName, base64 } from '../attachments'
import { groupBacklinks, segments } from '../backlinks'
import { ago } from '../time'

const files = ['/kb/index.md', '/kb/metrics/churn.md', '/kb/metrics/revenue.md', '/kb/policies/refunds.md', '/kb/img/chart.png', '/kb/notes/Guide.md']
const ctx: LinkContext = {
  root: '/kb',
  has: (p) => files.includes(p),
  resolve: (t) => files.find((f) => f.toLowerCase().endsWith('/' + t.toLowerCase() + '.md')) ?? null,
  bundleRoot: () => '/kb',
}
const local = (target: string, anchor?: string): LinkAction => ({ kind: 'local', target, anchor, newTab: false, split: false })

describe('resolveLink', () => {
  it('follows relative paths from the note', () => {
    expect(resolveLink(local('revenue.md'), '/kb/metrics/churn.md', ctx)).toEqual({ kind: 'doc', path: '/kb/metrics/revenue.md', anchor: undefined })
  })

  it('reads /-paths from the top of the bundle', () => {
    expect(resolveLink(local('/policies/refunds.md', 'scope'), '/kb/metrics/churn.md', ctx)).toEqual({
      kind: 'doc',
      path: '/kb/policies/refunds.md',
      anchor: 'scope',
    })
  })

  it('reads front-matter style paths from the bundle top when they aren’t next to the note', () => {
    expect(resolveLink(local('policies/refunds.md'), '/kb/metrics/churn.md', ctx)).toMatchObject({ path: '/kb/policies/refunds.md' })
  })

  it('finds a bare name like a wikilink', () => {
    expect(resolveLink(local('Guide'), '/kb/metrics/churn.md', ctx)).toMatchObject({ kind: 'doc', path: '/kb/notes/Guide.md' })
  })

  it('treats other files as files, and anchors as this note', () => {
    expect(resolveLink(local('../img/chart.png'), '/kb/metrics/churn.md', ctx)).toEqual({ kind: 'file', path: '/kb/img/chart.png' })
    expect(resolveLink({ kind: 'anchor', anchor: 'top' }, '/kb/index.md', ctx)).toEqual({ kind: 'doc', path: '/kb/index.md', anchor: 'top' })
  })
})

describe('writing links', () => {
  const base: LinkingContext = {
    from: '/kb/metrics/churn.md',
    root: '/kb',
    markdown: false,
    bundle: null,
    title: (p) => (p.endsWith('revenue.md') ? 'Monthly Revenue [MRR]' : 'Guide'),
    resolve: (name) => files.find((f) => f.endsWith('/' + name + '.md')) ?? null,
  }

  it('writes wikilinks by name, or by path when the name is taken', () => {
    expect(linkFor(base, '/kb/notes/Guide.md')).toBe('[[Guide]]')
    expect(linkFor({ ...base, resolve: () => null }, '/kb/notes/Guide.md')).toBe('[[notes/Guide]]')
  })

  it('writes Markdown links from the bundle top in OKF bundles, escaping titles', () => {
    const okf = { ...base, markdown: true, bundle: '/kb' }
    expect(markdownNoteLink(okf, '/kb/metrics/revenue.md', 'definition')).toBe('[Monthly Revenue \\[MRR\\]](/metrics/revenue.md#definition)')
    expect(markdownNoteLink(base, '/kb/metrics/revenue.md')).toBeNull()
  })

  it('embeds images and links other files relatively', () => {
    expect(fileLink('/kb/metrics/churn.md', '/kb/img/chart.png', '')).toBe('![](../img/chart.png)')
    expect(fileLink('/kb/metrics/churn.md', '/kb/metrics/My Data.csv')).toBe('[My Data](My%20Data.csv)')
  })
})

describe('attachments', () => {
  it('names pasted screenshots, and keeps real names', () => {
    const at = new Date(2026, 10, 8, 14, 25, 30)
    expect(attachmentName({ name: 'image.png', type: 'image/png' }, at)).toBe('Pasted image 20261108-142530.png')
    expect(attachmentName({ name: '', type: 'image/jpeg' }, at)).toBe('Pasted image 20261108-142530.jpg')
    expect(attachmentName({ name: 'diagram.svg', type: 'image/svg+xml' }, at)).toBe('diagram.svg')
  })

  it('encodes bytes as base64', () => {
    expect(base64(new TextEncoder().encode('Quire').buffer as ArrayBuffer)).toBe('UXVpcmU=')
  })
})

describe('backlinks', () => {
  const m = (line: number, text = 'see [[Guide]] here') => ({ value: 'Guide', line, text, start: 4, end: 13 })

  it('groups by note, one entry per line, sorted by title', () => {
    const groups = groupBacklinks(
      [
        { from: '/b.md', mention: m(3) },
        { from: '/a.md', mention: m(9) },
        { from: '/a.md', mention: m(2) },
        { from: '/a.md', mention: m(2) },
      ],
      (p) => p,
    )
    expect(groups.map(([from, ms]) => [from, ms.map((x) => x.line)])).toEqual([
      ['/a.md', [2, 9]],
      ['/b.md', [3]],
    ])
  })

  it('splits a line around its link', () => {
    expect(segments(m(1))).toEqual([
      { text: 'see ', hit: false },
      { text: '[[Guide]]', hit: true },
      { text: ' here', hit: false },
    ])
  })
})

describe('ago', () => {
  const now = Date.UTC(2026, 10, 8, 12)
  it('says how long ago, then the date', () => {
    expect(ago(now - 20_000, now)).toBe('just now')
    expect(ago(now - 5 * 60_000, now)).toMatch(/5 minutes ago/)
    expect(ago(now - 3 * 86_400_000, now)).toMatch(/3 days ago/)
    expect(ago(now - 90 * 86_400_000, now)).toMatch(/2026/)
  })
})
