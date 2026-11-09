import { describe, expect, test } from 'vitest'
import { bindParameters, canonicalSql, checkReceipt, computationFence, computationIssues, computationSpec, sqlLiteral, usedParameters } from '../computation'

const body =
  "# Definition\n\nText.\n\n# Computation\n\n```sql\nSELECT SUM(total) AS revenue\nFROM `p.sales.orders`\nWHERE month = @month -- a comment\n  AND note <> '@not_a_param'\n```\n"
const data = {
  runtime: 'bigquery',
  parameters: [{ name: 'month', type: 'date', required: true }],
  executor: { resource: '/references/run.md', receipt: ['job_id', 'executed_sql', 'result'] },
  attester: { resource: 'attesters/sql_equality.py' },
}
const spec = computationSpec(data, body)
const code = spec.code!

describe('reading a computation', () => {
  test('the fence under # Computation, and the contract', () => {
    expect(computationFence(body)?.lang).toBe('sql')
    expect(code.split('\n')[0]).toBe('SELECT SUM(total) AS revenue')
    expect(spec.parameters).toEqual([{ name: 'month', type: 'date', required: true }])
    expect(spec.executor.receipt).toEqual(['job_id', 'executed_sql', 'result'])
    expect(computationFence('# Computation\n\nNo code here.\n\n# Next\n\n```sql\nSELECT 1\n```')).toBeNull()
  })

  test('parameters used, outside strings and comments, in each style', () => {
    expect(usedParameters(code)).toEqual(['month'])
    expect(usedParameters('WHERE a = :region AND b::text = x')).toEqual(['region'])
    expect(usedParameters("WHERE y = {{ var('year') }} AND s = {{ segment }}")).toEqual(['year', 'segment'])
  })

  test('issues', () => {
    expect(computationIssues(spec, code)).toEqual([])
    const bad = computationSpec({ parameters: [{ name: 'year', type: 'integer' }] }, '# Computation\n\n```sql\nSELECT 1 WHERE r = @region\n```')
    expect(computationIssues(bad, bad.code)).toEqual([
      'No runtime (required for an Attested Computation)',
      'region is used but not declared in parameters',
      'Parameter “year” isn’t used by the computation',
      'No executor: how to run it isn’t said',
      'No attester: nothing checks a run',
    ])
  })
})

describe('filling in parameters', () => {
  test('literals by type and runtime', () => {
    expect(sqlLiteral('2026-03-01', 'date', 'bigquery')).toBe("DATE '2026-03-01'")
    expect(sqlLiteral('42', 'integer')).toBe('42')
    expect(sqlLiteral('yes', 'boolean')).toBe('TRUE')
    expect(sqlLiteral("O'Brien", 'string', 'bigquery')).toBe("'O\\'Brien'")
    expect(sqlLiteral("O'Brien", 'string', 'postgres')).toBe("'O''Brien'")
  })

  test('each database its own way', () => {
    expect(sqlLiteral('2026-03-01', 'date', 'snowflake')).toBe("DATE '2026-03-01'")
    expect(sqlLiteral('2026-03-01', 'date', 'sqlite')).toBe("'2026-03-01'")
    expect(sqlLiteral('2026-03-01', 'date', 'dbt')).toBe("'2026-03-01'")
    expect(sqlLiteral('2026-03-01T10:00:00', 'datetime', 'bigquery')).toBe("DATETIME '2026-03-01T10:00:00'")
    expect(sqlLiteral('2026-03-01T10:00:00Z', 'timestamp', 'duckdb')).toBe("TIMESTAMP '2026-03-01T10:00:00Z'")
    expect(sqlLiteral('true', 'boolean', 'sqlserver')).toBe('1')
    expect(sqlLiteral('no', 'boolean', 'clickhouse')).toBe('false')
    expect(sqlLiteral("it's", 'string', 'clickhouse')).toBe("'it\\'s'")
    expect(sqlLiteral("it's", 'string', 'mysql')).toBe("'it''s'")
  })

  test('only the parameters are replaced', () => {
    const out = bindParameters(code, spec.parameters, { month: '2026-03-01' }, 'bigquery')
    expect(out).toContain("WHERE month = DATE '2026-03-01' -- a comment")
    expect(out).toContain("'@not_a_param'")
    expect(bindParameters('x = {{ var("n") }} AND y = :n', [{ name: 'n', type: 'integer', required: true }], { n: '7' })).toBe('x = 7 AND y = 7')
  })
})

describe('checking a receipt', () => {
  test('SQL compared without comments, spacing or keyword case', () => {
    expect(canonicalSql('select  sum(total)\n from x -- hi\n;')).toBe(canonicalSql('SELECT SUM(total) FROM x'))
    expect(canonicalSql("WHERE a = 'Case Matters'")).not.toBe(canonicalSql("WHERE a = 'case matters'"))
  })

  const ran = (sql: string, more: object = {}) => JSON.stringify({ job_id: 'j', executed_sql: sql, result: [{ revenue: 10 }], ...more })

  test('a run of this computation checks out, with the value shown', () => {
    const v = checkReceipt(spec, code, ran(code.toLowerCase()), '10')
    expect(v.ok).toBe(true)
    expect(v.checks.map((c) => c.label)).toEqual([
      'Has job_id, executed_sql, result',
      'The SQL that ran is this computation',
      'The value matches the receipt’s result',
    ])
  })

  test('…or with your values written into the SQL', () => {
    const bound = bindParameters(code, spec.parameters, { month: '2026-03-01' }, 'bigquery')
    const v = checkReceipt(spec, code, ran(bound, { parameters: { month: '2026-03-01' } }), '', { month: '2026-03-01' })
    expect(v.ok).toBe(true)
    expect(v.checks.map((c) => c.label)).toContain('The SQL that ran is this computation, with your values')
    expect(v.checks.map((c) => c.label)).toContain('The run used your values')
  })

  test('other SQL, another value, other parameters, missing fields or not JSON', () => {
    expect(checkReceipt(spec, code, ran('SELECT 1'), '').checks.some((c) => c.label === 'The SQL that ran isn’t this computation')).toBe(true)
    expect(checkReceipt(spec, code, ran(code), '11').ok).toBe(false)
    expect(checkReceipt(spec, code, ran(code, { parameters: { month: '2025-01-01' } }), '', { month: '2026-03-01' }).checks.at(-1)?.label).toBe(
      'The run used other values for month',
    )
    expect(checkReceipt(spec, code, JSON.stringify({ executed_sql: code }), '').checks[0].label).toBe('Missing job_id, result')
    expect(checkReceipt(spec, code, 'not json', '').checks[0].label).toBe('The receipt isn’t a JSON object')
  })
})
