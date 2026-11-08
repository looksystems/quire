import { scanNotes, type FileMatches, type Mention, type SearchResult } from './api'
import { dirname, extname, join } from './paths'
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
  #timer = 0
  #run = 0

  clear() {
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
    const backlinks = new Map<string, Backlink[]>()
    const tags = new Map<string, { path: string; mention: Mention }[]>()
    for (const note of metas) {
      for (const m of note.links) {
        const to = resolveTarget(index, root, note.path, m.value)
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
function resolveTarget(index: FileIndexState, root: string, from: string, value: string): string | null {
  const v = value.trim()
  if (!v) return null
  if (v.startsWith('/') || v.startsWith('.') || extname(v)) {
    const candidates = [v.startsWith('/') ? join(root, v) : join(dirname(from), v)]
    if (v.startsWith('/')) candidates.push(v)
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
