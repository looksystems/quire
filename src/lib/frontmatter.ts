/**
 * Small, line-level edits to a note's YAML front matter — set a field, add a
 * verification — that leave every other line exactly as it was (OKF asks
 * consumers to preserve keys they don't know; re-serialising would also lose
 * comments, quoting and order).
 */

/** The front matter's line range: `start` is the opening `---`, `end` the closing one. */
function block(lines: string[]): { start: number; end: number } | null {
  if (lines[0]?.trim() !== '---') return null
  const end = lines.findIndex((l, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(l))
  return end > 0 ? { start: 0, end } : null
}

/** A YAML scalar, quoted only when it would otherwise be read as something else. */
export function yamlScalar(v: string): string {
  if (v === '') return '""'
  // Dates and date-times read back as the same text (OKF writes them unquoted).
  if (/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/.test(v)) return v
  const plain =
    /^[A-Za-z0-9_./@(]/.test(v) && // no leading indicator (- ? : , [ ] { } # & * ! | > ' " % `)
    !/: |:$| #|[,[\]{}]|\s$|\n/.test(v) && // nothing that ends a plain scalar (in block or flow style)
    !/^(true|false|null|yes|no|on|off|y|n|~)$/i.test(v) &&
    !/^[-+]?(\d[\d_]*(\.\d*)?([eE][-+]?\d+)?|\.inf|\.nan|0x[\da-f]+|0o[0-7]+)$/i.test(v)
  return plain ? v : JSON.stringify(v)
}

/** Where a top-level key's value ends (its own line plus any indented continuation lines). */
function valueEnd(lines: string[], at: number, end: number): number {
  let j = at + 1
  while (j < end && (/^\s+\S/.test(lines[j]) || /^\s*-\s/.test(lines[j]) || !lines[j].trim())) {
    if (!lines[j].trim() && !(j + 1 < end && /^\s/.test(lines[j + 1]))) break
    j++
  }
  return j
}

function topKey(lines: string[], key: string, b: { end: number }): number {
  const re = new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:`)
  for (let i = 1; i < b.end; i++) if (re.test(lines[i])) return i
  return -1
}

/** Set a top-level key to a scalar (replacing its old value, or added at the end), creating front matter if needed. */
export function setField(text: string, key: string, value: string): string {
  const lines = text.split('\n')
  const b = block(lines)
  const line = `${key}: ${yamlScalar(value)}`
  if (!b) return `---\n${line}\n---\n${text}`
  const at = topKey(lines, key, b)
  if (at < 0) {
    lines.splice(b.end, 0, line)
    return lines.join('\n')
  }
  lines.splice(at, valueEnd(lines, at, b.end) - at, line)
  return lines.join('\n')
}

/** The current value of a top-level scalar key (as written, unquoted), if any. */
export function getField(text: string, key: string): string | null {
  const lines = text.split('\n')
  const b = block(lines)
  if (!b) return null
  const at = topKey(lines, key, b)
  if (at < 0) return null
  const v = lines[at].slice(lines[at].indexOf(':') + 1).trim()
  return v.replace(/^(["'])(.*)\1$/, '$2')
}

/**
 * Add `{ by, at }` to `verified` (OKF §5.2): to its block list, after a flow list's
 * last item, or turning a single mapping into a list. Added if there's none.
 */
export function addVerified(text: string, by: string, at: string): string {
  const entry = `{ by: ${yamlScalar(by)}, at: ${at} }`
  const lines = text.split('\n')
  const b = block(lines)
  if (!b) return `---\nverified:\n  - ${entry}\n---\n${text}`
  const i = topKey(lines, 'verified', b)
  if (i < 0) {
    lines.splice(b.end, 0, 'verified:', `  - ${entry}`)
    return lines.join('\n')
  }
  const rest = lines[i].slice(lines[i].indexOf(':') + 1).trim()
  const end = valueEnd(lines, i, b.end)
  if (!rest) {
    // Block list: match the existing items' indentation.
    const items = lines.slice(i + 1, end).filter((l) => /^\s*-\s/.test(l))
    const indent = items[0]?.match(/^(\s*)-/)?.[1] ?? '  '
    let last = i
    for (let j = i + 1; j < end; j++) if (lines[j].trim()) last = j
    lines.splice(last + 1, 0, `${indent}- ${entry}`)
  } else if (rest.startsWith('[') && rest.endsWith(']')) {
    const inner = rest.slice(1, -1).trim()
    lines[i] = `verified: [${inner ? inner + ', ' : ''}${entry}]`
  } else {
    // A single `{ by, at }` mapping: make it a list of two.
    lines.splice(i, end - i, 'verified:', `  - ${rest}`, `  - ${entry}`)
  }
  return lines.join('\n')
}

/** Now as an ISO 8601 date-time in UTC, to the second (`2026-11-08T14:03:00Z`). */
export const nowIso = (d = new Date()) => d.toISOString().replace(/\.\d{3}Z$/, 'Z')

/** Today as `YYYY-MM-DD`, in local time (log headings). */
export function today(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** A new OKF concept: front matter (draft, written by `actor`) and a starting heading. */
export function conceptTemplate(o: { type: string; title: string; description?: string; tags?: string[]; actor?: string; now?: string }): string {
  const lines = ['---', `type: ${yamlScalar(o.type)}`, `title: ${yamlScalar(o.title)}`]
  if (o.description) lines.push(`description: ${yamlScalar(o.description)}`)
  if (o.tags?.length) lines.push(`tags: [${o.tags.map(yamlScalar).join(', ')}]`)
  if (o.actor) lines.push(`generated: { by: ${yamlScalar(o.actor)}, at: ${o.now ?? nowIso()} }`)
  lines.push('status: draft', '---', '', '# Definition', '', '')
  return lines.join('\n')
}

/**
 * Add a bullet under today's `## YYYY-MM-DD` heading in a log.md (OKF §9), adding the
 * heading newest-first if needed. Returns the text and the (1-based) line of the bullet.
 */
export function addLogEntry(text: string, bullet: string, date = today()): { text: string; line: number } {
  const lines = text ? text.split('\n') : ['# Update Log', '']
  const heading = `## ${date}`
  const at = lines.findIndex((l) => l.trim() === heading)
  if (at >= 0) {
    // First bullet under today's heading: newest first.
    let j = at + 1
    while (j < lines.length && !lines[j].trim()) j++
    lines.splice(j, 0, bullet)
    return { text: lines.join('\n'), line: lines.indexOf(bullet, at) + 1 }
  }
  // Before the first date heading, else after the title (and any intro), else at the end.
  let pos = lines.findIndex((l) => /^##\s+\d{4}-\d{2}-\d{2}/.test(l))
  if (pos < 0) {
    pos = lines.length
    while (pos > 0 && !lines[pos - 1].trim()) pos--
    lines.splice(pos, lines.length - pos, '')
    pos = lines.length
  }
  lines.splice(pos, 0, heading, bullet, '')
  if (pos > 0 && lines[pos - 1].trim()) lines.splice(pos, 0, '')
  return { text: lines.join('\n'), line: lines.indexOf(bullet) + 1 }
}
