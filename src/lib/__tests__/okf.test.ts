import { describe, expect, test } from 'vitest'
import { indexMarkdown, isIndex, isLog, isStale, lastVerified, mergeIndex, noteInfo, parseFront, titleOf, trustTier } from '../okf'
import { bundleFolders, folderIndex } from '../bundle'

describe('reading OKF front matter', () => {
  const info = noteInfo(
    parseFront(
      'type: Metric\nstatus: Draft\nverified: { by: human:maya, at: 2026-09-02T10:00:00Z }\nsources:\n  - { id: report, title: Annual }\nstale_after: 2026-12-31\n',
    )!,
  )

  test('fields', () => {
    expect(info.type).toBe('Metric')
    expect(info.status).toBe('draft')
    expect(info.verified).toEqual([{ by: 'human:maya', at: '2026-09-02T10:00:00Z' }])
    expect(info.sources[0]).toMatchObject({ id: 'report', title: 'Annual' })
  })

  test('bad YAML is no front matter, not an error', () => {
    expect(parseFront('type: [unclosed')).toBeNull()
  })

  test('trust tiers', () => {
    expect(trustTier({ verified: [] })).toBe('unverified')
    expect(trustTier({ verified: [{ by: 'process:ci' }] })).toBe('machine-confirmed')
    expect(trustTier({ verified: [{ by: 'process:ci' }, { by: 'human:a' }] })).toBe('human-reviewed')
    expect(
      lastVerified({
        verified: [
          { by: 'a', at: '2026-01-01' },
          { by: 'b', at: '2026-05-01' },
        ],
      })?.by,
    ).toBe('b')
  })

  test('stale once stale_after has passed', () => {
    expect(isStale({ staleAfter: '2026-12-31' }, Date.parse('2026-12-30'))).toBe(false)
    expect(isStale({ staleAfter: '2026-12-31' }, Date.parse('2027-01-01'))).toBe(true)
    expect(isStale({ staleAfter: undefined })).toBe(false)
  })

  test('titles and reserved names', () => {
    expect(titleOf('/kb/metrics/churn.md', { title: 'Churn Rate' })).toBe('Churn Rate')
    expect(titleOf('/kb/metrics/index.md')).toBe('metrics')
    expect(isIndex('/kb/INDEX.md')).toBe(true)
    expect(isLog('/kb/log.md')).toBe(true)
  })
})

describe('index files', () => {
  const files = ['/kb/index.md', '/kb/metrics/churn.md', '/kb/metrics/revenue.md', '/kb/metrics/index.md', '/kb/notes.md', '/kb/tables/orders.md']
  const info = (p: string) =>
    ({
      '/kb/metrics/churn.md': noteInfo({ type: 'Metric', title: 'Churn', description: 'Who leaves.' }),
      '/kb/metrics/revenue.md': noteInfo({ type: 'Metric', title: 'Revenue' }),
    })[p] ?? null

  test('bundle folders', () => {
    expect(bundleFolders(files, '/kb')).toEqual(['/kb', '/kb/metrics', '/kb/tables'])
  })

  test('a folder listing: concepts by type, then subfolders', () => {
    expect(folderIndex(files, info, '/kb/metrics')).toBe('# Metric\n\n* [Churn](churn.md) - Who leaves.\n* [Revenue](revenue.md)\n')
    expect(folderIndex(files, info, '/kb')).toBe('# Notes\n\n* [notes](notes.md)\n\n# Subdirectories\n\n* [metrics](metrics/index.md)\n* [tables](tables/)\n')
  })

  test('indexMarkdown escapes brackets and encodes spaces', () => {
    expect(indexMarkdown([{ href: 'a b.md', title: 'A [draft]' }], [])).toBe('# Notes\n\n* [A \\[draft\\]](a%20b.md)\n')
  })

  test('merging keeps front matter, the introduction, folder titles, your descriptions and log sections', () => {
    const before =
      '---\nokf_version: "0.2"\n---\n# KB\n\nWelcome.\n\n# Metric\n\n* [Churn](churn.md) - My own words.\n* [Metrics](metrics/index.md) - Folder\n\n# Log\n\n* [Update log](log.md) - What changed\n'
    const generated = '# Metric\n\n* [Churn](churn.md)\n* [Revenue](revenue.md) - Money in.\n\n# Subdirectories\n\n* [metrics](metrics/index.md)\n'
    const out = mergeIndex(before, generated)
    expect(out).toContain('okf_version')
    expect(out).toContain('# KB\n\nWelcome.')
    expect(out).toContain('* [Churn](churn.md) - My own words.')
    expect(out).toContain('* [Revenue](revenue.md) - Money in.')
    expect(out).toContain('* [Metrics](metrics/index.md) - Folder')
    expect(out).toContain('* [Update log](log.md) - What changed')
    expect(mergeIndex(null, generated)).toBe(generated)
  })
})
