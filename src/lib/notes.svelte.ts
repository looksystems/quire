import { scanNotes, type FileMatches, type Mention, type SearchResult } from './api'
import { dirname, extname, isUnder, join } from './paths'
import { isIndex, isStale, noteInfo, parseFront, titleOf, type NoteInfo } from './okf'
import type { FileIndexState } from './workspace.svelte'

export interface Backlink {
  /** The note that links here. */
  from: string
  mention: Mention
}

export interface GraphData {
  notes: string[]
  /** Note → note links (deduplicated, no self-links). */
  links: [string, string][]
  /** Note → tag (lower-case tag key). */
  tagged: [string, string][]
  /** Display names for tag keys. */
  tagNames: Map<string, string>
}

export interface TagCount {
  tag: string
  count: number
}

/** Who links to whom, and which notes carry which tags, across the open folder. */
export class NoteIndexState {
  /** Bumped after every rebuild (for reactivity). */
  version = $state(0)
  ready = $state(false)
  #backlinks = new Map<string, Backlink[]>()
  #tags = new Map<string, { path: string; mention: Mention }[]>()
  #notes: string[] = []
  /** Front matter (OKF fields) per note. */
  #info = new Map<string, NoteInfo>()
  /** Folders with an index.md, and those whose index.md declares `okf_version`. */
  #indexDirs = new Set<string>()
  #declared = new Set<string>()
  /** isOkf answers per bundle (cleared on rebuild). */
  #okfCache = new Map<string, boolean>()
  #timer = 0
  #run = 0

  clear() {
    this.#info = new Map()
    this.#indexDirs = new Set()
    this.#declared = new Set()
    this.#backlinks = new Map()
    this.#tags = new Map()
    this.#notes = []
    this.ready = false
    this.version++
  }

  /** Rebuild soon (coalesces bursts of file changes). */
  schedule(index: FileIndexState, root: string | null, delay = 600) {
    clearTimeout(this.#timer)
    this.#timer = window.setTimeout(() => void this.build(index, root), delay)
  }

  async build(index: FileIndexState, root: string | null) {
    clearTimeout(this.#timer)
    const run = ++this.#run
    if (!root) return this.clear()
    const metas = await scanNotes(index.markdownFiles).catch(() => [])
    if (run !== this.#run) return
    const info = new Map<string, NoteInfo>()
    const indexDirs = new Set<string>()
    const declared = new Set<string>()
    for (const note of metas) {
      const data = note.front ? parseFront(note.front) : null
      if (data) info.set(note.path, noteInfo(data))
      if (isIndex(note.path)) {
        indexDirs.add(dirname(note.path))
        if (info.get(note.path)?.okfVersion) declared.add(dirname(note.path))
      }
    }
    this.#info = info
    this.#okfCache = new Map()
    this.#notes = metas.map((m) => m.path)
    this.#indexDirs = indexDirs
    this.#declared = declared
    const backlinks = new Map<string, Backlink[]>()
    const tags = new Map<string, { path: string; mention: Mention }[]>()
    for (const note of metas) {
      for (const m of note.links) {
        const to = resolveTarget(index, root, note.path, m.value, this.bundleRoot(note.path, root))
        if (!to || to === note.path) continue
        const list = backlinks.get(to) ?? []
        list.push({ from: note.path, mention: m })
        backlinks.set(to, list)
      }
      for (const m of note.tags) {
        const key = m.value.toLowerCase()
        const list = tags.get(key) ?? []
        list.push({ path: note.path, mention: m })
        tags.set(key, list)
      }
    }
    this.#backlinks = backlinks
    this.#tags = tags
    this.#notes = metas.map((m) => m.path)
    this.ready = true
    this.version++
  }

  /** A note's front matter fields (OKF title, type, status…), if it has any. */
  info(path: string | null): NoteInfo | null {
    void this.version
    return path ? (this.#info.get(path) ?? null) : null
  }

  /** What to call a note: its `title`, an index.md by its folder, else the file name. */
  title(path: string): string {
    void this.version
    return titleOf(path, this.#info.get(path))
  }

  /**
   * The OKF bundle a note belongs to, for `/`-links: the nearest folder whose index.md
   * declares `okf_version`, else the top of the run of folders with an index.md above
   * it (Google's sample bundles declare nothing), else the open folder.
   */
  bundleRoot(path: string, root: string | null): string | null {
    void this.version
    if (!root || !isUnder(path, root)) return root
    let first: string | null = null
    for (let d = dirname(path); ; d = dirname(d)) {
      if (this.#declared.has(d)) return d
      if (!first && this.#indexDirs.has(d)) first = d
      if (d === root || d === dirname(d)) break
    }
    if (!first) return root
    let top = first
    while (top !== root && this.#indexDirs.has(dirname(top)) && isUnder(dirname(top), root)) top = dirname(top)
    return top
  }

  /** Whether a note is part of an OKF bundle: the bundle declares a version, or most notes in it have a `type`. */
  isOkf(path: string, root: string | null): boolean {
    void this.version
    const bundle = this.bundleRoot(path, root)
    if (!bundle) return false
    if (this.#declared.has(bundle)) return true
    const cached = this.#okfCache.get(bundle)
    if (cached !== undefined) return cached
    const notes = this.#notes.filter((n) => isUnder(n, bundle) && !isIndex(n) && !/\/log\.md$/i.test(n))
    const okf = notes.length > 0 && notes.filter((n) => this.#info.get(n)?.type).length / notes.length >= 0.8
    this.#okfCache.set(bundle, okf)
    return okf
  }

  /** Every concept type with how many notes have it, most used first. */
  typeCounts(): { type: string; count: number }[] {
    void this.version
    const counts = new Map<string, number>()
    for (const i of this.#info.values()) if (i.type) counts.set(i.type, (counts.get(i.type) ?? 0) + 1)
    return [...counts].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count || a.type.localeCompare(b.type))
  }

  /** How many concepts are drafts, deprecated, or past their stale_after. */
  lifecycle(): { draft: number; deprecated: number; stale: number } {
    void this.version
    const now = Date.now()
    let draft = 0
    let deprecated = 0
    let stale = 0
    for (const i of this.#info.values()) {
      if (i.status === 'draft') draft++
      else if (i.status === 'deprecated') deprecated++
      if (isStale(i, now)) stale++
    }
    return { draft, deprecated, stale }
  }

  /** Notes whose front matter matches, shaped like Find in Files results (the matching line shown). */
  fieldResult(match: (info: NoteInfo) => boolean, key: string): SearchResult {
    void this.version
    const files: FileMatches[] = []
    for (const [path, info] of this.#info) {
      if (!match(info)) continue
      const value = info.data[key]
      const text = `${key}: ${value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value)}`
      files.push({ path, matches: [{ line: 1, text, ranges: [[key.length + 2, text.length]] }], total: 1 })
    }
    files.sort((a, b) => a.path.localeCompare(b.path))
    return { files, total: files.length, truncated: false, searched: this.#notes.length }
  }

  /** Notes of an OKF type (case-insensitive). */
  typeResult(type: string): SearchResult {
    const t = type.toLowerCase()
    return this.fieldResult((i) => i.type?.toLowerCase() === t, 'type')
  }

  /** Notes with a status (an absent status means stable, spec §5.4). */
  statusResult(status: string): SearchResult {
    const s = status.toLowerCase()
    return this.fieldResult((i) => (i.status ?? (i.type ? 'stable' : '')) === s, 'status')
  }

  /** Notes past their `stale_after`. */
  staleResult(): SearchResult {
    const now = Date.now()
    return this.fieldResult((i) => isStale(i, now), 'stale_after')
  }

  backlinksFor(path: string | null): Backlink[] {
    void this.version
    return path ? (this.#backlinks.get(path) ?? []) : []
  }

  /** Every resolved link into or out of the files `inside` matches (for moving them). */
  linksTouching(inside: (path: string) => boolean): (Backlink & { to: string })[] {
    void this.version
    const out: (Backlink & { to: string })[] = []
    for (const [to, list] of this.#backlinks) {
      const into = inside(to)
      for (const b of list) if (into || inside(b.from)) out.push({ ...b, to })
    }
    return out
  }

  /** Everything the graph view draws. */
  graph(): GraphData {
    void this.version
    const links = new Set<string>()
    const out: [string, string][] = []
    for (const [to, list] of this.#backlinks) {
      for (const { from } of list) {
        const key = from + '\n' + to
        if (!links.has(key)) {
          links.add(key)
          out.push([from, to])
        }
      }
    }
    const tagged = new Set<string>()
    const tagEdges: [string, string][] = []
    const tagNames = new Map<string, string>()
    for (const [key, list] of this.#tags) {
      tagNames.set(key, list[0]?.mention.value ?? key)
      for (const { path } of list) {
        const k = path + '\n' + key
        if (!tagged.has(k)) {
          tagged.add(k)
          tagEdges.push([path, key])
        }
      }
    }
    return { notes: this.#notes, links: out, tagged: tagEdges, tagNames }
  }

  /** Every tag with the number of notes carrying it, most used first. */
  tagCounts(): TagCount[] {
    void this.version
    return [...this.#tags.entries()]
      .map(([tag, list]) => ({ tag: list[0]?.mention.value ?? tag, count: new Set(list.map((l) => l.path)).size }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
  }

  /** Notes tagged `tag` (or a nested tag under it), shaped like Find in Files results. */
  tagResult(tag: string): SearchResult {
    void this.version
    const t = tag.replace(/^#/, '').toLowerCase()
    const byFile = new Map<string, FileMatches>()
    let total = 0
    for (const [key, list] of this.#tags) {
      if (key !== t && !key.startsWith(t + '/')) continue
      for (const { path, mention } of list) {
        const f = byFile.get(path) ?? { path, matches: [], total: 0 }
        f.matches.push({ line: mention.line, text: mention.text, ranges: [[mention.start, mention.end]] })
        f.total++
        total++
        byFile.set(path, f)
      }
    }
    for (const f of byFile.values()) f.matches.sort((a, b) => a.line - b.line)
    const files = [...byFile.values()].sort((a, b) => a.path.localeCompare(b.path))
    return { files, total, truncated: false, searched: files.length }
  }
}

/** Same resolution as clicking the link: relative path first, then Obsidian-style by name. */
function resolveTarget(index: FileIndexState, root: string, from: string, value: string, bundle: string | null = null): string | null {
  const v = value.trim()
  if (!v) return null
  if (v.startsWith('/') || v.startsWith('.') || extname(v)) {
    const candidates = v.startsWith('/') ? [join(bundle ?? root, v), join(root, v), v] : [join(dirname(from), v)]
    for (const c of candidates) {
      if (index.has(c)) return c
      if (!extname(c) && index.has(c + '.md')) return c + '.md'
    }
  }
  return index.resolve(v, from, root)
}

/** What the link shows on the page (for highlighting it after opening the note). */
export function linkLabel(raw: string): string {
  const wiki = /^!?\[\[([^\]|#]*)(?:#([^\]|]*))?(?:\|([^\]]*))?\]\]$/.exec(raw)
  if (wiki) return (wiki[3] ?? (wiki[1] ? wiki[1].split('/').pop()! : wiki[2]) ?? '').trim()
  const md = /^!?\[([^\]]*)\]/.exec(raw)
  return md ? md[1] : raw
}
