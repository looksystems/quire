/**
 * Front-matter filters in Find in Files (OKF concepts, or any note with front matter):
 *
 *   type:Metric  type:"BigQuery Table"   status:draft|stable|deprecated|none
 *   trust:human-reviewed|machine-confirmed|unverified
 *   is:stale  is:fresh  is:concept      by:maya (wrote or verified it)
 *   has:description  no:title           #tag
 *
 * Terms side by side must all match (AND); `OR` joins alternatives and binds
 * tighter, as in web search: `type:Metric OR type:Playbook #finance` is
 * (Metric or Playbook) and #finance. `-` in front excludes (`-status:deprecated`).
 */

export type FilterKey = 'type' | 'status' | 'trust' | 'is' | 'by' | 'has' | 'no' | 'tag'

export interface Filter {
  key: FilterKey
  value: string
  not: boolean
}

const KEYS = new Set<FilterKey>(['type', 'status', 'trust', 'is', 'by', 'has', 'no'])
const TOKEN = /(-?)(?:([a-z]+):(?:"([^"]*)"|(\S+))|#([\p{L}\p{N}_\-/]+))/uy

/** Clauses that must all match, each a list of alternatives (any one will do). */
export type FilterQuery = Filter[][]

/** The filters in a query (ANDed clauses of ORed alternatives), or null if it's (also) ordinary text. */
export function parseFilters(query: string): FilterQuery | null {
  const q = query.trim()
  if (!q) return null
  const clauses: Filter[][] = []
  let joinNext = false
  let i = 0
  while (i < q.length) {
    while (q[i] === ' ') i++
    if (i >= q.length) break
    // OR (or |) joins the next term to the previous one's clause.
    const or = /^(?:OR|\|)(?= |$)/.exec(q.slice(i))
    if (or) {
      if (!clauses.length || joinNext) return null
      joinNext = true
      i += or[0].length
      continue
    }
    TOKEN.lastIndex = i
    const m = TOKEN.exec(q)
    if (!m || (m[2] && !KEYS.has(m[2] as FilterKey))) return null
    const end = TOKEN.lastIndex
    if (end < q.length && q[end] !== ' ') return null
    const f: Filter = m[5] ? { key: 'tag', value: m[5], not: !!m[1] } : { key: m[2] as FilterKey, value: (m[3] ?? m[4]).trim(), not: !!m[1] }
    if (joinNext) clauses[clauses.length - 1].push(f)
    else clauses.push([f])
    joinNext = false
    i = end
  }
  return clauses.length && !joinNext ? clauses : null
}

/** The query's terms as written (for toggling chips), with whether each is excluded. */
export function queryTerms(query: string): { positive: Set<string>; negative: Set<string> } {
  const positive = new Set<string>()
  const negative = new Set<string>()
  const groups = parseFilters(query)
  for (const f of groups?.flat() ?? []) (f.not ? negative : positive).add(termOf(f).toLowerCase())
  return { positive, negative }
}

/** A filter as a query term (without its `-`). */
export function termOf(f: Filter): string {
  return f.key === 'tag' ? `#${f.value}` : filterQuery(f.key, f.value)
}

export type CombineMode = 'replace' | 'and' | 'or' | 'not'

/** How a click combines with the query: ⌘ and, ⇧ or, ⌥ exclude, plain replaces. */
export function modeFor(e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }): CombineMode {
  return e.altKey ? 'not' : e.shiftKey ? 'or' : e.metaKey || e.ctrlKey ? 'and' : 'replace'
}

/**
 * Add a term (`type:Metric`, `#finance`) to a query: replacing it, ANDed, ORed or
 * excluded. A term already there is taken out again (or, excluding, flipped to `-`).
 */
export function combine(query: string, term: string, mode: CombineMode): string {
  const clauses = parseFilters(query)
  if (mode === 'replace' || !clauses) return term
  const key = term.toLowerCase()
  let found = false
  const next = clauses
    .map((c) =>
      c.flatMap((f) => {
        if (termOf(f).toLowerCase() !== key) return [f]
        found = true
        // Excluding something included flips it; anything else toggles it off.
        return mode === 'not' && !f.not ? [{ ...f, not: true }] : []
      }),
    )
    .filter((c) => c.length)
  const text = (cs: Filter[][]) => cs.map((c) => c.map((f) => (f.not ? '-' : '') + termOf(f)).join(' OR ')).join(' ')
  if (found) return text(next)
  const added = parseFilters(term)![0][0]
  // OR joins the last clause (Metric → Metric OR Playbook); AND and exclude add a clause.
  if (mode === 'or' && next.length) next[next.length - 1] = [...next[next.length - 1], added]
  else next.push([{ ...added, not: mode === 'not' }])
  return text(next)
}

/** A query for one filter (quoting values with spaces). */
export function filterQuery(key: Exclude<FilterKey, 'tag'>, value: string): string {
  return `${key}:${/\s/.test(value) ? `"${value}"` : value}`
}

/** "of type Metric or of type Playbook, tagged #finance", for the results summary. */
export function describeFilters(clauses: FilterQuery): string {
  return clauses.map((c) => describeAlternatives(c)).join(', ')
}

function describeAlternatives(filters: Filter[]): string {
  return filters
    .map((f) => {
      const not = f.not ? 'not ' : ''
      switch (f.key) {
        case 'tag':
          return `${not}tagged #${f.value}`
        case 'type':
          return `${not}of type ${f.value}`
        case 'status':
          return f.value === 'none' ? `${f.not ? 'with' : 'without'} a status` : `${not}${f.value}`
        case 'trust':
          return `${not}${f.value.replace('-', ' ')}`
        case 'is':
          return `${not}${f.value === 'concept' ? 'concepts' : f.value}`
        case 'by':
          return `${not}by ${f.value}`
        case 'has':
          return `${f.not ? 'without' : 'with'} ${f.value}`
        case 'no':
          return `${f.not ? 'with' : 'without'} ${f.value}`
      }
    })
    .join(' or ')
}
