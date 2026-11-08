import { describe, expect, test } from 'vitest'
import { renameTagInText, validTag } from '../tags'
import { combine, describeFilters, modeFor, parseFilters, queryTerms } from '../query'

describe('tags', () => {
  test('valid names', () => {
    expect(validTag('area/work')).toBe(true)
    expect(validTag('2026')).toBe(false)
    expect(validTag('a b')).toBe(false)
    expect(validTag('/x')).toBe(false)
  })

  test('renames inline, nested and front-matter tags, not code or links', () => {
    const text = '---\ntags: [sales, other]\n---\n\n#sales and #sales/eu, not #salesforce.\n\n`#sales` in code, [link](page#sales).\n\n```\n#sales\n```\n'
    const { text: out, count } = renameTagInText(text, 'sales', 'commerce')
    expect(out).toContain('tags: [commerce, other]')
    expect(out).toContain('#commerce and #commerce/eu, not #salesforce.')
    expect(out).toContain('`#sales` in code, [link](page#sales).')
    expect(out).toContain('```\n#sales\n```')
    expect(count).toBe(3)
  })
})

describe('search filters', () => {
  test('AND by space, OR binding tighter, - excludes', () => {
    expect(parseFilters('type:Metric OR type:Playbook #finance -status:draft')).toEqual([
      [
        { key: 'type', value: 'Metric', not: false },
        { key: 'type', value: 'Playbook', not: false },
      ],
      [{ key: 'tag', value: 'finance', not: false }],
      [{ key: 'status', value: 'draft', not: true }],
    ])
  })

  test('quoted values, and plain text is not a filter', () => {
    expect(parseFilters('type:"BigQuery Table"')).toEqual([[{ key: 'type', value: 'BigQuery Table', not: false }]])
    expect(parseFilters('revenue type:Metric')).toBeNull()
    expect(parseFilters('foo:bar')).toBeNull()
    expect(parseFilters('OR type:Metric')).toBeNull()
  })

  test('combining chips with modifier keys', () => {
    expect(combine('', 'type:Metric', 'replace')).toBe('type:Metric')
    expect(combine('type:Metric', 'type:Playbook', 'or')).toBe('type:Metric OR type:Playbook')
    expect(combine('type:Metric', '#finance', 'and')).toBe('type:Metric #finance')
    expect(combine('type:Metric', 'status:draft', 'not')).toBe('type:Metric -status:draft')
    // Applying it again takes it out; excluding an included one flips it.
    expect(combine('type:Metric #finance', '#finance', 'and')).toBe('type:Metric')
    expect(combine('type:Metric #finance', '#finance', 'not')).toBe('type:Metric -#finance')
  })

  test('which modifier means what', () => {
    expect(modeFor({ metaKey: true, ctrlKey: false, shiftKey: false, altKey: false })).toBe('and')
    expect(modeFor({ metaKey: false, ctrlKey: false, shiftKey: true, altKey: false })).toBe('or')
    expect(modeFor({ metaKey: false, ctrlKey: false, shiftKey: false, altKey: true })).toBe('not')
    expect(modeFor({ metaKey: false, ctrlKey: false, shiftKey: false, altKey: false })).toBe('replace')
  })

  test('terms as written, and a description', () => {
    const t = queryTerms('type:Metric -#draft')
    expect([...t.positive]).toEqual(['type:metric'])
    expect([...t.negative]).toEqual(['#draft'])
    expect(describeFilters(parseFilters('type:Metric -status:draft')!)).toMatch(/Metric/)
  })
})
