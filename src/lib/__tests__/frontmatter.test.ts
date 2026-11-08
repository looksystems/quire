import { describe, expect, test } from 'vitest'
import { addLogEntry, addVerified, conceptTemplate, getField, setField, today, yamlScalar } from '../frontmatter'

describe('yamlScalar', () => {
  test('quotes only what YAML would read as something else', () => {
    expect(yamlScalar('Metric')).toBe('Metric')
    expect(yamlScalar('human:maya')).toBe('human:maya')
    expect(yamlScalar('2026-11-08T14:03:00Z')).toBe('2026-11-08T14:03:00Z')
    expect(yamlScalar('yes')).toBe('"yes"')
    expect(yamlScalar('42')).toBe('"42"')
    expect(yamlScalar('a: b')).toBe('"a: b"')
    expect(yamlScalar('# not a comment')).toBe('"# not a comment"')
    expect(yamlScalar('')).toBe('""')
  })
})

describe('setField and getField', () => {
  const note = '---\ntype: Metric\n# a comment\nunknown_key: keep me\nstatus: draft\n---\n\n# Body\n'

  test('replaces a value and leaves every other line alone', () => {
    const out = setField(note, 'status', 'stable')
    expect(out).toBe(note.replace('status: draft', 'status: stable'))
    expect(getField(out, 'status')).toBe('stable')
  })

  test('adds a key at the end of the front matter', () => {
    expect(setField(note, 'stale_after', '2027-01-01')).toContain('status: draft\nstale_after: 2027-01-01\n---')
  })

  test('creates front matter when there is none', () => {
    expect(setField('# Hi\n', 'type', 'Note')).toBe('---\ntype: Note\n---\n# Hi\n')
  })

  test('replaces a multi-line value whole', () => {
    expect(setField('---\ntags:\n  - a\n  - b\nx: 1\n---\n', 'tags', 'c')).toBe('---\ntags: c\nx: 1\n---\n')
  })

  test('reads values without their quotes', () => {
    expect(getField('---\ntitle: "Hello: world"\n---\n', 'title')).toBe('Hello: world')
    expect(getField('# no front matter', 'title')).toBeNull()
  })
})

describe('addVerified', () => {
  const entry = '{ by: human:me, at: 2026-11-08T10:00:00Z }'
  test('into a block list, matching its indentation', () => {
    expect(addVerified('---\nverified:\n    - { by: human:a, at: 2026-01-01T00:00:00Z }\nstatus: stable\n---\n', 'human:me', '2026-11-08T10:00:00Z')).toBe(
      `---\nverified:\n    - { by: human:a, at: 2026-01-01T00:00:00Z }\n    - ${entry}\nstatus: stable\n---\n`,
    )
  })
  test('into a flow list', () => {
    expect(addVerified('---\nverified: [{ by: a, at: 2026-01-01T00:00:00Z }]\n---\n', 'human:me', '2026-11-08T10:00:00Z')).toBe(
      `---\nverified: [{ by: a, at: 2026-01-01T00:00:00Z }, ${entry}]\n---\n`,
    )
  })
  test('a single mapping becomes a list of two', () => {
    expect(addVerified('---\nverified: { by: a, at: 2026-01-01T00:00:00Z }\n---\n', 'human:me', '2026-11-08T10:00:00Z')).toBe(
      `---\nverified:\n  - { by: a, at: 2026-01-01T00:00:00Z }\n  - ${entry}\n---\n`,
    )
  })
  test('added when there is none', () => {
    expect(addVerified('---\ntype: Metric\n---\n', 'human:me', '2026-11-08T10:00:00Z')).toBe(`---\ntype: Metric\nverified:\n  - ${entry}\n---\n`)
  })
})

describe('log entries and new concepts', () => {
  test("under today's heading, newest first", () => {
    const log = '# Update Log\n\n## 2026-11-08\n* older\n\n## 2026-11-01\n* oldest\n'
    const { text, line } = addLogEntry(log, '* newer', '2026-11-08')
    expect(text).toBe('# Update Log\n\n## 2026-11-08\n* newer\n* older\n\n## 2026-11-01\n* oldest\n')
    expect(line).toBe(4)
  })

  test('a new day goes above the older ones', () => {
    const { text } = addLogEntry('# Update Log\n\n## 2026-11-01\n* oldest\n', '* new', '2026-11-08')
    expect(text).toBe('# Update Log\n\n## 2026-11-08\n* new\n\n## 2026-11-01\n* oldest\n')
  })

  test('a log is started when there is none', () => {
    expect(addLogEntry('', '* first', '2026-11-08').text).toBe('# Update Log\n\n## 2026-11-08\n* first\n')
  })

  test('today is local YYYY-MM-DD', () => {
    expect(today(new Date(2026, 0, 5))).toBe('2026-01-05')
  })

  test('concept template', () => {
    expect(conceptTemplate({ type: 'Metric', title: 'Churn', tags: ['finance'], actor: 'human:me', now: '2026-11-08T10:00:00Z' })).toBe(
      '---\ntype: Metric\ntitle: Churn\ntags: [finance]\ngenerated: { by: human:me, at: 2026-11-08T10:00:00Z }\nstatus: draft\n---\n\n# Definition\n\n',
    )
  })
})
