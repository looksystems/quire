import { describe, expect, test } from 'vitest'
import { contextDocument, estimateTokens } from '../context'

describe('copy as context', () => {
  test('an introduction, then each note in document tags with its path', () => {
    const doc = contextDocument(
      [
        { source: 'metrics/churn.md', text: '# Churn\n\n' },
        { source: 'tables/customers.md', text: '# Customers' },
      ],
      'the OKF bundle “kb”',
      '“Churn” and the note it links to',
    )
    expect(doc).toBe(
      'Here are 2 notes from the OKF bundle “kb”: “Churn” and the note it links to. Each note’s source is its path in the folder; links starting with / lead from the folder’s top.\n\n' +
        '<documents>\n<document index="1">\n<source>metrics/churn.md</source>\n<document_content>\n# Churn\n</document_content>\n</document>\n' +
        '<document index="2">\n<source>tables/customers.md</source>\n<document_content>\n# Customers\n</document_content>\n</document>\n</documents>\n',
    )
  })

  test('one note', () => {
    expect(contextDocument([{ source: 'a.md', text: 'x' }], 'the folder “v”')).toMatch(/^Here is 1 note from the folder “v”\./)
  })

  test('a rough token count', () => {
    expect(estimateTokens('abcd'.repeat(10))).toBe(10)
  })
})
