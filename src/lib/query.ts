/**
 * Front-matter filters in Find in Files (OKF concepts, or any note with front matter):
 *
 *   type:Metric  type:"BigQuery Table"   status:draft|stable|deprecated|none
 *   trust:human-reviewed|machine-confirmed|unverified
 *   is:stale  is:fresh  is:concept      by:maya (wrote or verified it)
 *   has:description  no:title           #tag
 *
 * Several are combined with AND; `-` in front negates one (`-status:deprecated`).
 */

export type FilterKey = 'type' | 'status' | 'trust' | 'is' | 'by' | 'has' | 'no' | 'tag'

export interface Filter {
  key: FilterKey
  value: string
  not: boolean
}

const KEYS = new Set<FilterKey>(['type', 'status', 'trust', 'is', 'by', 'has', 'no'])
const TOKEN = /(-?)(?:([a-z]+):(?:"([^"]*)"|(\S+))|#([\p{L}\p{N}_\-/]+))/uy

/** The filters in a query, or null if it's (also) ordinary text to search for. */
export function parseFilters(query: string): Filter[] | null {
  const q = query.trim()
  if (!q) return null
  const out: Filter[] = []
  let i = 0
  while (i < q.length) {
    while (q[i] === ' ') i++
    if (i >= q.length) break
    TOKEN.lastIndex = i
    const m = TOKEN.exec(q)
    if (!m || (m[2] && !KEYS.has(m[2] as FilterKey))) return null
    const end = TOKEN.lastIndex
    if (end < q.length && q[end] !== ' ') return null
    out.push(m[5] ? { key: 'tag', value: m[5], not: !!m[1] } : { key: m[2] as FilterKey, value: (m[3] ?? m[4]).trim(), not: !!m[1] })
    i = end
  }
  return out.length ? out : null
}

/** A query for one filter (quoting values with spaces). */
export function filterQuery(key: Exclude<FilterKey, 'tag'>, value: string): string {
  return `${key}:${/\s/.test(value) ? `"${value}"` : value}`
}

/** "type Metric and status draft", for the results summary. */
export function describeFilters(filters: Filter[]): string {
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
    .join(', ')
}
