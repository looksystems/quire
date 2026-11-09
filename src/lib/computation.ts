/**
 * OKF Attested Computations (spec §10): a sanctioned way to compute a value — a query
 * with typed parameters, how to run it (`executor`, and the `receipt` a run returns),
 * and code that checks a receipt (`attester`). Here: reading one, filling in its
 * parameters, and checking a receipt the way the reference `sql_equality` attester
 * does (the SQL that ran is the sanctioned SQL; the value shown is the receipt's).
 */
import type { NoteInfo } from './okf'

export interface Parameter {
  name: string
  type: string
  required: boolean
}

export interface ComputationSpec {
  runtime?: string
  parameters: Parameter[]
  executor: { resource?: string; receipt: string[] }
  attester: { resource?: string }
  /** `computation:` — a file holding the computation, instead of the body's fence. */
  computationPath?: string
  /** The body's `# Computation` fence. */
  code?: string
  lang?: string
}

export const isComputation = (info: Pick<NoteInfo, 'type'> | null | undefined) => info?.type?.trim().toLowerCase() === 'attested computation'

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : undefined)
const rec = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

/** The first code fence under a `# Computation` heading (any level), if there is one. */
export function computationFence(body: string): { code: string; lang?: string } | null {
  const lines = body.split('\n')
  const at = lines.findIndex((l) => /^ {0,3}#{1,6}\s+computation\s*#*\s*$/i.test(l))
  if (at < 0) return null
  for (let i = at + 1; i < lines.length; i++) {
    if (/^ {0,3}#{1,6}\s/.test(lines[i])) return null // the next section, no fence
    const open = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/.exec(lines[i])
    if (!open) continue
    const fence = open[1]
    const code: string[] = []
    for (let j = i + 1; j < lines.length; j++) {
      if (lines[j].trim().startsWith(fence[0].repeat(fence.length)) && !lines[j].trim().slice(fence.length).trim())
        return { code: code.join('\n'), lang: open[2] || undefined }
      code.push(lines[j])
    }
    return { code: code.join('\n'), lang: open[2] || undefined }
  }
  return null
}

export function computationSpec(data: Record<string, unknown>, body: string): ComputationSpec {
  const params = (Array.isArray(data.parameters) ? data.parameters : [])
    .map(rec)
    .map((p) => ({ name: str(p.name) ?? '', type: str(p.type) ?? 'string', required: p.required === true || p.required === 'true' }))
    .filter((p) => p.name)
  const executor = rec(data.executor)
  const receipt = Array.isArray(executor.receipt)
    ? executor.receipt.map(str).filter((s): s is string => !!s)
    : str(executor.receipt)
      ? str(executor.receipt)!
          .split(/[,\s]+/)
          .filter(Boolean)
      : []
  const fence = computationFence(body)
  return {
    runtime: str(data.runtime),
    parameters: params,
    executor: { resource: str(executor.resource), receipt },
    attester: { resource: str(rec(data.attester).resource) },
    computationPath: str(data.computation),
    code: fence?.code,
    lang: fence?.lang,
  }
}

/**
 * Where parameters appear in the computation, outside quotes and comments: `@name`
 * (BigQuery), `:name` (psql and most drivers; not `::casts`), and `{{ name }}` or
 * `{{ var('name') }}` (dbt and other Jinja templates).
 */
function parameterSites(code: string): { at: number; length: number; name: string }[] {
  const blanked = stripStringsAndComments(code)
  const sites: { at: number; length: number; name: string }[] = []
  for (const m of blanked.matchAll(/(^|[^@\w])@([A-Za-z_]\w*)/g)) sites.push({ at: m.index! + m[1].length, length: m[2].length + 1, name: m[2] })
  for (const m of blanked.matchAll(/(^|[^:\w]):([A-Za-z_]\w*)/g)) sites.push({ at: m.index! + m[1].length, length: m[2].length + 1, name: m[2] })
  // Templates are found in the original text: their quotes (var('name')) aren't SQL strings.
  for (const m of code.matchAll(/\{\{\s*(?:var\(\s*["']([A-Za-z_]\w*)["']\s*\)|([A-Za-z_]\w*))\s*\}\}/g))
    sites.push({ at: m.index!, length: m[0].length, name: m[1] ?? m[2] })
  return sites.sort((a, b) => a.at - b.at)
}

/** The parameters the computation uses, in the order they first appear. */
export function usedParameters(code: string): string[] {
  return [...new Set(parameterSites(code).map((s) => s.name))]
}

/** The code with string literals, quoted identifiers and comments blanked (same length). */
function stripStringsAndComments(code: string): string {
  return code.replace(/--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^'\\]|\\.|'')*'|"(?:[^"\\]|\\.)*"|`[^`]*`/g, (m) => ' '.repeat(m.length))
}

const RUNTIME_NAMES: Record<string, string> = {
  bigquery: 'BigQuery',
  postgres: 'PostgreSQL',
  postgresql: 'PostgreSQL',
  dbt: 'dbt',
  python: 'Python',
  looker: 'Looker',
  snowflake: 'Snowflake',
  duckdb: 'DuckDB',
  mysql: 'MySQL',
  sqlite: 'SQLite',
}
export const runtimeName = (r: string) => RUNTIME_NAMES[r.toLowerCase()] ?? r

/**
 * How databases write literals. `typed`: `DATE '…'` / `TIMESTAMP '…'` (standard SQL);
 * `backslash`: strings escape quotes with `\'` (otherwise by doubling them);
 * `bool`: how true and false are written.
 */
const DIALECTS: Record<string, { typed: boolean; backslash: boolean; bool: [string, string] }> = {
  bigquery: { typed: true, backslash: true, bool: ['TRUE', 'FALSE'] },
  postgres: { typed: true, backslash: false, bool: ['TRUE', 'FALSE'] },
  postgresql: { typed: true, backslash: false, bool: ['TRUE', 'FALSE'] },
  redshift: { typed: true, backslash: false, bool: ['TRUE', 'FALSE'] },
  snowflake: { typed: true, backslash: false, bool: ['TRUE', 'FALSE'] },
  duckdb: { typed: true, backslash: false, bool: ['TRUE', 'FALSE'] },
  trino: { typed: true, backslash: false, bool: ['TRUE', 'FALSE'] },
  presto: { typed: true, backslash: false, bool: ['TRUE', 'FALSE'] },
  athena: { typed: true, backslash: false, bool: ['TRUE', 'FALSE'] },
  databricks: { typed: true, backslash: false, bool: ['TRUE', 'FALSE'] },
  spark: { typed: true, backslash: false, bool: ['TRUE', 'FALSE'] },
  clickhouse: { typed: false, backslash: true, bool: ['true', 'false'] },
  mysql: { typed: true, backslash: false, bool: ['TRUE', 'FALSE'] },
  mariadb: { typed: true, backslash: false, bool: ['TRUE', 'FALSE'] },
  sqlserver: { typed: false, backslash: false, bool: ['1', '0'] },
  mssql: { typed: false, backslash: false, bool: ['1', '0'] },
  oracle: { typed: true, backslash: false, bool: ['1', '0'] },
  sqlite: { typed: false, backslash: false, bool: ['1', '0'] },
}
/** Anything else (dbt, Looker, an unknown runtime): plain standard literals. */
const PLAIN = { typed: false, backslash: false, bool: ['TRUE', 'FALSE'] as [string, string] }
export const dialectOf = (runtime = '') => DIALECTS[runtime.trim().toLowerCase()] ?? PLAIN

/** A parameter's value as a SQL literal, for its type and the runtime's database. */
export function sqlLiteral(value: string, type: string, runtime = ''): string {
  const t = type.toLowerCase()
  const v = value.trim()
  const d = dialectOf(runtime)
  if (/^(int|integer|int64|bigint|smallint|number|numeric|float|float64|double|decimal)$/.test(t) && /^[-+]?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(v)) return v
  if (/^(bool|boolean)$/.test(t)) return /^(true|1|yes)$/i.test(v) ? d.bool[0] : d.bool[1]
  const quoted = d.backslash ? `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'` : `'${v.replace(/'/g, "''")}'`
  if (d.typed && t === 'date') return `DATE ${quoted}`
  // As typed (ISO 8601 with T is read by all of them); BigQuery has a DATETIME type of its own.
  if (d.typed && (t === 'timestamp' || t === 'datetime'))
    return `${t === 'datetime' && runtime.trim().toLowerCase() === 'bigquery' ? 'DATETIME' : 'TIMESTAMP'} ${quoted}`
  return quoted
}

/** The computation with each parameter replaced by its value (to paste into a console). */
export function bindParameters(code: string, params: Parameter[], values: Record<string, string>, runtime = ''): string {
  const types = new Map(params.map((p) => [p.name, p.type]))
  let out = ''
  let last = 0
  for (const s of parameterSites(code)) {
    const value = values[s.name]
    if (value === undefined || value === '' || s.at < last) continue
    out += code.slice(last, s.at) + sqlLiteral(value, types.get(s.name) ?? 'string', runtime)
    last = s.at + s.length
  }
  return out + code.slice(last)
}

/** SQL compared the way the reference attester does: no comments, one space, keywords in any case. */
export function canonicalSql(sql: string): string {
  const parts: string[] = []
  let rest = sql.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ')
  // Lower-case outside string literals and quoted identifiers (their case matters).
  const re = /'(?:[^'\\]|\\.|'')*'|"(?:[^"\\]|\\.)*"|`[^`]*`/g
  let last = 0
  for (const m of rest.matchAll(re)) {
    parts.push(rest.slice(last, m.index).toLowerCase(), m[0])
    last = m.index! + m[0].length
  }
  parts.push(rest.slice(last).toLowerCase())
  rest = parts.join('')
  return rest
    .replace(/\s+/g, ' ')
    .replace(/\s*([(),=<>+*/-])\s*/g, '$1')
    .replace(/;\s*$/, '')
    .trim()
}

export interface Check {
  ok: boolean
  label: string
  detail?: string
}

/** The run's result value: `result[0]`, a lone value in a row, or `result` itself. */
function resultValue(result: unknown): unknown {
  let v = result
  if (Array.isArray(v)) v = v[0]
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const vals = Object.values(v as Record<string, unknown>)
    if (vals.length === 1) v = vals[0]
  }
  return v
}

/**
 * Check a receipt (JSON) against the computation: every declared field is there; the
 * SQL that ran (`executed_sql` / `compiled_sql`) is the sanctioned computation; and,
 * given the value you were shown, it's the receipt's result. Parameter values aren't
 * checked — the runner binds them (as in the reference attester).
 */
export function checkReceipt(
  spec: ComputationSpec,
  code: string | undefined,
  receiptText: string,
  claimed = '',
  values: Record<string, string> = {},
): { ok: boolean; checks: Check[] } {
  let receipt: Record<string, unknown>
  try {
    const parsed = JSON.parse(receiptText)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object')
    receipt = parsed as Record<string, unknown>
  } catch (e) {
    return { ok: false, checks: [{ ok: false, label: 'The receipt isn’t a JSON object', detail: String(e instanceof Error ? e.message : e) }] }
  }
  const checks: Check[] = []
  const missing = spec.executor.receipt.filter((f) => !(f in receipt))
  if (spec.executor.receipt.length)
    checks.push(
      missing.length
        ? { ok: false, label: `Missing ${missing.join(', ')}`, detail: `The executor returns ${spec.executor.receipt.join(', ')}.` }
        : { ok: true, label: `Has ${spec.executor.receipt.join(', ')}` },
    )
  const ranKey = ['executed_sql', 'compiled_sql'].find((k) => typeof receipt[k] === 'string')
  const given = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim()))
  if (ranKey && code !== undefined) {
    const ran = canonicalSql(receipt[ranKey] as string)
    // As written (parameters bound by the runner), or with the values you entered filled in (re-derived, OKF §10.3).
    const same = ran === canonicalSql(code)
    const bound = Object.keys(given).length > 0 && ran === canonicalSql(bindParameters(code, spec.parameters, given, spec.runtime))
    checks.push(
      same
        ? { ok: true, label: 'The SQL that ran is this computation' }
        : bound
          ? { ok: true, label: 'The SQL that ran is this computation, with your values' }
          : {
              ok: false,
              label: 'The SQL that ran isn’t this computation',
              detail: `${ranKey} differs from the sanctioned SQL${Object.keys(given).length ? ', with or without your values' : ''} (ignoring comments, spacing and keyword case).`,
            },
    )
  } else if (!ranKey)
    checks.push({
      ok: false,
      label: 'No executed_sql or compiled_sql to compare',
      detail: 'Without the SQL that ran, it can’t be checked against the computation.',
    })
  // Parameter values the receipt reports (`parameters` / `params`), against the ones you entered.
  const reported = [receipt.parameters, receipt.params].find((v) => v && typeof v === 'object' && !Array.isArray(v)) as Record<string, unknown> | undefined
  if (reported && Object.keys(given).length) {
    const differ = Object.entries(given).filter(([k, v]) => k in reported && String(reported[k]).trim() !== v.trim())
    const absent = Object.keys(given).filter((k) => !(k in reported))
    checks.push(
      differ.length
        ? {
            ok: false,
            label: `The run used other values for ${differ.map(([k]) => k).join(', ')}`,
            detail: differ.map(([k]) => `${k}: ${JSON.stringify(reported[k])}`).join('; '),
          }
        : absent.length
          ? { ok: false, label: `The receipt doesn’t say what ${absent.join(', ')} was` }
          : { ok: true, label: 'The run used your values' },
    )
  }
  if (claimed.trim()) {
    if (!('result' in receipt)) checks.push({ ok: false, label: 'No result to compare the value with' })
    else {
      const v = resultValue(receipt.result)
      const num = (x: unknown) =>
        typeof x === 'number' ? x : typeof x === 'string' && x.trim() !== '' && !Number.isNaN(Number(x.replace(/,/g, ''))) ? Number(x.replace(/,/g, '')) : null
      const a = num(claimed)
      const b = num(v)
      const same = a !== null && b !== null ? a === b : String(v) === claimed.trim()
      checks.push(
        same
          ? { ok: true, label: 'The value matches the receipt’s result' }
          : { ok: false, label: 'The value doesn’t match the receipt’s result', detail: `The receipt says ${JSON.stringify(v)}.` },
      )
    }
  }
  return { ok: checks.every((c) => c.ok), checks }
}

/** What's wrong with a computation's definition (for the Problems list). */
export function computationIssues(spec: ComputationSpec, code: string | undefined): string[] {
  const out: string[] = []
  if (!spec.runtime) out.push('No runtime (required for an Attested Computation)')
  if (code === undefined && !spec.computationPath) out.push('No computation: add a code block under “# Computation”, or a computation: path')
  if (code !== undefined) {
    const used = usedParameters(code)
    const declared = new Set(spec.parameters.map((p) => p.name))
    for (const u of used) if (!declared.has(u)) out.push(`${u} is used but not declared in parameters`)
    for (const p of spec.parameters) if (!used.includes(p.name)) out.push(`Parameter “${p.name}” isn’t used by the computation`)
  }
  if (!spec.executor.resource) out.push('No executor: how to run it isn’t said')
  if (!spec.attester.resource) out.push('No attester: nothing checks a run')
  return out
}
