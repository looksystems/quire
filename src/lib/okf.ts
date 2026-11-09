/**
 * Open Knowledge Format (OKF v0.2): reading what a concept's front matter says —
 * its title, type, status, trust and freshness — for display. Never rejects
 * anything: missing or odd fields just mean less to show.
 * Spec: https://github.com/GoogleCloudPlatform/open-knowledge-format/blob/main/SPEC.md
 */
import { load, CORE_SCHEMA } from 'js-yaml'
import { basename, dirname, stem } from './paths'

export type Trust = 'unverified' | 'machine-confirmed' | 'human-reviewed'

export interface Actor {
  by: string
  at?: string
}

export interface Source {
  id?: string
  resource?: string
  title?: string
  author?: string
  last_modified?: string
}

export interface NoteInfo {
  title?: string
  type?: string
  description?: string
  resource?: string
  /** `draft`, `stable` (the default) or `deprecated`; other values are shown as they are. */
  status?: string
  staleAfter?: string
  generated?: Actor
  verified: Actor[]
  sources: Source[]
  /** On a bundle-root index.md. */
  okfVersion?: string
  /** The parsed front matter, for anything else. */
  data: Record<string, unknown>
}

/** Front matter YAML as plain data (dates stay strings), or null if it doesn't parse. */
export function parseFront(yaml: string): Record<string, unknown> | null {
  try {
    const data = load(yaml, { schema: CORE_SCHEMA })
    return data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : null
  } catch {
    return null
  }
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : undefined)

function actor(v: unknown): Actor | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const by = str(o.by)
  return by ? { by, at: str(o.at) } : null
}

export function noteInfo(data: Record<string, unknown>): NoteInfo {
  // A single verifier may be written as one mapping (spec §5.2).
  const verified = (Array.isArray(data.verified) ? data.verified : data.verified ? [data.verified] : []).map(actor).filter((a): a is Actor => !!a)
  const sources = (Array.isArray(data.sources) ? data.sources : [])
    .filter((s): s is Record<string, unknown> => !!s && typeof s === 'object')
    .map((s) => ({ id: str(s.id), resource: str(s.resource), title: str(s.title), author: str(s.author), last_modified: str(s.last_modified) }))
  return {
    title: str(data.title),
    type: str(data.type),
    description: str(data.description),
    resource: str(data.resource),
    status: str(data.status)?.toLowerCase(),
    staleAfter: str(data.stale_after),
    generated: actor(data.generated) ?? undefined,
    verified,
    sources,
    okfVersion: str(data.okf_version),
    data,
  }
}

/** Trust tier from who verified it (spec §5.3). */
export function trustTier(info: Pick<NoteInfo, 'verified'>): Trust {
  if (!info.verified.length) return 'unverified'
  return info.verified.some((v) => v.by.startsWith('human:')) ? 'human-reviewed' : 'machine-confirmed'
}

/** The most recent verification. */
export function lastVerified(info: Pick<NoteInfo, 'verified'>): Actor | null {
  return [...info.verified].sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''))[0] ?? null
}

/** Stale once now ≥ stale_after (spec §5.5). */
export function isStale(info: Pick<NoteInfo, 'staleAfter'>, now = Date.now()): boolean {
  if (!info.staleAfter) return false
  const t = Date.parse(info.staleAfter)
  return !Number.isNaN(t) && now >= t
}

/** Reserved OKF file names (spec §3.1). */
export const isIndex = (path: string) => basename(path).toLowerCase() === 'index.md'
export const isLog = (path: string) => basename(path).toLowerCase() === 'log.md'

/** What to call a note: its `title`, an index.md by its folder's name, else the file name. */
export function titleOf(path: string, info?: Pick<NoteInfo, 'title'> | null): string {
  if (info?.title) return info.title
  if (isIndex(path)) return basename(dirname(path)) || stem(path)
  return stem(path)
}

/** "human:jsmith@acme" → "jsmith@acme"; "reference_agent/gemini-2.5-pro" stays as it is. */
export function actorName(by: string): string {
  return by.replace(/^(human|process):/, '')
}

/** "3 days ago", "in 2 months", for an ISO date/time. */
export function relativeDate(iso: string, now = Date.now()): string {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return iso
  const days = Math.round((t - now) / 86_400_000)
  const fmt = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
  const abs = Math.abs(days)
  if (abs < 1) return fmt.format(Math.round((t - now) / 3_600_000), 'hour')
  if (abs < 45) return fmt.format(days, 'day')
  if (abs < 365) return fmt.format(Math.round(days / 30), 'month')
  return fmt.format(Math.round(days / 365), 'year')
}

/** "31 Dec 2026", for an ISO date/time. */
export function shortDate(iso: string): string {
  const t = Date.parse(iso)
  return Number.isNaN(t) ? iso : new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

export interface IndexEntry {
  /** Link target, relative to the folder (`orders.md`, `tables/index.md`). */
  href: string
  title: string
  description?: string
  /** Concept type (groups the listing); folders go under "Subdirectories". */
  type?: string
}

/** An index.md body (OKF §8): entries grouped under a heading per type, then subfolders. */
export function indexMarkdown(notes: IndexEntry[], folders: IndexEntry[]): string {
  const line = (e: IndexEntry) =>
    `* [${e.title.replace(/([[\]])/g, '\\$1')}](${encodeHref(e.href)})${e.description ? ` - ${e.description.replace(/\s+/g, ' ').trim()}` : ''}`
  const groups = new Map<string, IndexEntry[]>()
  for (const n of notes) {
    const g = n.type ?? 'Notes'
    groups.set(g, [...(groups.get(g) ?? []), n])
  }
  const sections: string[] = []
  // Most common types first; untyped notes last.
  const order = [...groups.keys()].sort((a, b) =>
    a === 'Notes' ? 1 : b === 'Notes' ? -1 : groups.get(b)!.length - groups.get(a)!.length || a.localeCompare(b),
  )
  for (const g of order)
    sections.push(
      `# ${g}\n\n${groups
        .get(g)!
        .sort((a, b) => a.title.localeCompare(b.title))
        .map(line)
        .join('\n')}`,
    )
  if (folders.length)
    sections.push(
      `# Subdirectories\n\n${folders
        .sort((a, b) => a.title.localeCompare(b.title))
        .map(line)
        .join('\n')}`,
    )
  return sections.join('\n\n') + '\n'
}

/** A relative link target, with what an unbracketed Markdown destination can't hold escaped. */
function encodeHref(href: string): string {
  return href.replace(/[%\s()<>]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'))
}

const ENTRY = /^\s*[*-]\s+\[([^\]]*)\]\(([^)\s]+)\)\s*(?:[-–—]\s*(.*))?$/

/**
 * Update an index.md with freshly generated listings, keeping what a person wrote:
 * its front matter (`okf_version`), any introduction before the first list section,
 * and descriptions for entries whose concept has none.
 */
export function mergeIndex(before: string | null, generated: string): string {
  if (before === null) return generated
  let front = ''
  let body = before
  const fm = /^---\n[\s\S]*?\n---[ \t]*\n/.exec(before)
  if (fm) {
    front = fm[0]
    body = before.slice(fm[0].length)
  }
  const oldDesc = new Map<string, string>()
  const oldTitle = new Map<string, string>()
  for (const l of body.split('\n')) {
    const m = ENTRY.exec(l)
    if (!m) continue
    oldTitle.set(m[2], m[1])
    if (m[3]) oldDesc.set(m[2], m[3].trim())
  }
  const lines = generated.split('\n').map((l) => {
    const m = ENTRY.exec(l)
    if (!m) return l
    const [, title, href, desc] = m
    // Folders have no title of their own: keep the one a person gave them.
    const folder = href.endsWith('/') || /(^|\/)index\.md$/i.test(href)
    const t = folder && oldTitle.has(href) ? oldTitle.get(href)! : title
    const d = desc ?? oldDesc.get(href)
    return l.replace(/\[[^\]]*\]\([^)\s]+\)[\s\S]*$/, `[${t}](${href})${d ? ` - ${d}` : ''}`)
  })
  // The introduction: everything up to the first section that lists links.
  const sections = body.split(/^(?=# )/m)
  const intro: string[] = []
  for (const s of sections) {
    if (s.split('\n').some((l) => ENTRY.test(l))) break
    intro.push(s)
  }
  const pre = intro.join('').trim()
  // Sections that only point at non-concepts (log.md, web pages) aren't regenerated: keep them.
  const kept = sections.slice(intro.length).filter((sec) => {
    const hrefs = sec
      .split('\n')
      .map((l) => ENTRY.exec(l)?.[2])
      .filter((h): h is string => !!h)
    return hrefs.length > 0 && hrefs.every((h) => /(^|\/)log\.md$/i.test(h) || /^[a-z][a-z0-9+.-]*:/i.test(h))
  })
  const extra = kept.map((k) => k.trim()).join('\n\n')
  return front + (pre ? pre + '\n\n' : '') + lines.join('\n').trimEnd() + '\n' + (extra ? '\n' + extra + '\n' : '')
}
