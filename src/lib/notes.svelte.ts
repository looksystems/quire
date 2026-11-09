import { scanNotes, type FileMatches, type LineMatch, type Mention, type SearchResult } from './api'
import { dirname, extname, isUnder, join } from './paths'
import { actorName, isIndex, isStale, noteInfo, parseFront, titleOf, trustTier, type NoteInfo } from './okf'
import type { Filter, FilterQuery } from './query'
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

export interface Lifecycle {
  stable: number
  draft: number
  deprecated: number
  /** Other status values. */
  other: number
  /** Concepts without a `status` (they count as stable). */
  noStatus: number
  stale: number
  /** Has a stale_after that hasn't passed. */
  fresh: number
  human: number
  machine: number
  unverified: number
  concepts: number
}

/** A link whose target doesn't exist. */
export interface BrokenLink {
  from: string
  mention: Mention
  /** A Markdown link whose path is wrong, but whose note was found by its name (Quire follows it; others won't). */
  found?: string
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
  /**
   * Search, filters and their counts look only in here (the sidebar's folder) when set;
   * links and backlinks still cover everything (the bundle around it).
   */
  scope = $state<string | null>(null)
  /** Notes the Problems list has something about (for `has:problems`). */
  problemPaths = $state<Set<string>>(new Set())
  #inScope(path: string): boolean {
    return !this.scope || isUnder(path, this.scope)
  }
  #backlinks = new Map<string, Backlink[]>()
  #tags = new Map<string, { path: string; mention: Mention }[]>()
  #notes: string[] = []
  /** Front matter (OKF fields) per note. */
  #info = new Map<string, NoteInfo>()
  /** Folders with an index.md, and those whose index.md declares `okf_version`. */
  #indexDirs = new Set<string>()
  #declared = new Set<string>()
  /** Front-matter lines per note (line 2 onwards), to point search results at a key. */
  #front = new Map<string, string[]>()
  /** Lower-case tags per note. */
  #noteTags = new Map<string, Set<string>>()
  /** isOkf answers per bundle (cleared on rebuild). */
  #okfCache = new Map<string, boolean>()
  #broken: BrokenLink[] = []
  /** Links to a note's own headings. */
  #selfLinks: { from: string; mention: Mention }[] = []
  #timer = 0
  #run = 0

  clear() {
    this.#info = new Map()
    this.#indexDirs = new Set()
    this.#declared = new Set()
    this.#backlinks = new Map()
    this.#tags = new Map()
    this.#broken = []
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
    const front = new Map<string, string[]>()
    for (const note of metas) {
      if (note.front) front.set(note.path, note.front.split('\n'))
      const data = note.front ? parseFront(note.front) : null
      if (data) info.set(note.path, noteInfo(data))
      if (isIndex(note.path)) {
        indexDirs.add(dirname(note.path))
        if (info.get(note.path)?.okfVersion) declared.add(dirname(note.path))
      }
    }
    this.#info = info
    this.#front = front
    this.#okfCache = new Map()
    this.#notes = metas.map((m) => m.path)
    this.#indexDirs = indexDirs
    this.#declared = declared
    const backlinks = new Map<string, Backlink[]>()
    const tags = new Map<string, { path: string; mention: Mention }[]>()
    const broken: BrokenLink[] = []
    this.#selfLinks = metas.flatMap((note) => (note.anchors ?? []).map((mention) => ({ from: note.path, mention })))
    for (const note of metas) {
      for (const m of note.links) {
        const bundle = this.bundleRoot(note.path, root)
        const to = resolveTarget(index, root, note.path, m.value, bundle)
        if (!to) {
          if (!isFolder(index, root, note.path, m.value, bundle)) broken.push({ from: note.path, mention: m })
          continue
        }
        if (isMarkdownLink(m) && !exactTarget(index, root, note.path, m.value, bundle) && !isFolder(index, root, note.path, m.value, bundle))
          broken.push({ from: note.path, mention: m, found: to })
        if (to === note.path) continue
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
    const noteTags = new Map<string, Set<string>>()
    for (const [key, list] of tags) for (const { path } of list) (noteTags.get(path) ?? noteTags.set(path, new Set()).get(path)!).add(key)
    this.#noteTags = noteTags
    this.#backlinks = backlinks
    this.#broken = broken
    this.#tags = tags
    this.#notes = metas.map((m) => m.path)
    this.ready = true
    this.version++
  }

  /** The notes and files a note links to (that exist), in the order first linked. */
  linksFrom(path: string): string[] {
    void this.version
    const out: { to: string; line: number }[] = []
    for (const [to, list] of this.#backlinks) {
      const first = list.filter((b) => b.from === path).sort((a, b) => a.mention.line - b.mention.line)[0]
      if (first) out.push({ to, line: first.mention.line })
    }
    return out.sort((a, b) => a.line - b.line).map((o) => o.to)
  }

  /** Links to a note's own headings (`[[#Heading]]`, `[x](#id)`). */
  selfLinks(): { from: string; mention: Mention }[] {
    void this.version
    return this.#selfLinks
  }

  /** Links (in notes, to notes or files) whose target doesn't exist. */
  brokenLinks(): BrokenLink[] {
    void this.version
    return this.#broken
  }

  /** A note's front-matter lines (from the file's line 2). */
  frontLines(path: string): string[] | null {
    void this.version
    return this.#front.get(path) ?? null
  }

  /** Every note in the open folder. */
  allNotes(): string[] {
    void this.version
    return this.#notes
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
    for (const [p, i] of this.#info) if (i.type && this.#inScope(p)) counts.set(i.type, (counts.get(i.type) ?? 0) + 1)
    return [...counts].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count || a.type.localeCompare(b.type))
  }

  /** Counts for the search panel's Status and Trust chips (concepts only: notes with a `type`). */
  lifecycle(): Lifecycle {
    void this.version
    const now = Date.now()
    const c: Lifecycle = { stable: 0, draft: 0, deprecated: 0, other: 0, noStatus: 0, stale: 0, fresh: 0, human: 0, machine: 0, unverified: 0, concepts: 0 }
    for (const [p, i] of this.#info) {
      if (!i.type || !this.#inScope(p)) continue
      c.concepts++
      const st = i.status ?? 'stable'
      if (st === 'stable' || st === 'draft' || st === 'deprecated') c[st]++
      else c.other++
      if (!i.status) c.noStatus++
      if (isStale(i, now)) c.stale++
      else if (i.staleAfter) c.fresh++
      const tier = trustTier(i)
      c[tier === 'human-reviewed' ? 'human' : tier === 'machine-confirmed' ? 'machine' : 'unverified']++
    }
    return c
  }

  /** Does a note pass one filter? */
  #passes(path: string, f: Filter, now: number): boolean {
    const i = this.#info.get(path)
    const v = f.value.toLowerCase()
    let ok: boolean
    switch (f.key) {
      case 'tag': {
        const tags = this.#noteTags.get(path)
        ok = !!tags && [...tags].some((t) => t === v || t.startsWith(v + '/'))
        break
      }
      case 'type':
        ok = i?.type?.toLowerCase() === v
        break
      case 'status':
        // Absent means stable (OKF §5.4); `status:none` finds the ones that don't say.
        ok = v === 'none' ? !!i?.type && !i.status : (i?.status ?? (i?.type ? 'stable' : '')) === v
        break
      case 'trust':
        ok = !!i?.type && trustTier(i) === v
        break
      case 'is':
        ok =
          v === 'stale'
            ? !!i && isStale(i, now)
            : v === 'fresh'
              ? !!i?.staleAfter && !isStale(i, now)
              : v === 'concept'
                ? !!i?.type
                : v === 'verified'
                  ? !!i?.type && trustTier(i) !== 'unverified'
                  : v === 'unverified'
                    ? !!i?.type && trustTier(i) === 'unverified'
                    : (i?.status ?? (i?.type ? 'stable' : '')) === v
        break
      case 'by': {
        const who = [i?.generated?.by, ...(i?.verified.map((a) => a.by) ?? []), ...(i?.sources.map((s) => s.author) ?? [])].filter((x): x is string => !!x)
        ok = who.some(
          (w) =>
            w.toLowerCase() === v ||
            actorName(w)
              .toLowerCase()
              .includes(v.replace(/^(human|process):/, '')),
        )
        break
      }
      case 'has':
      case 'no': {
        if (v === 'problems' || v === 'problem') {
          const has = this.problemPaths.has(path)
          ok = f.key === 'has' ? has : !has
          break
        }
        const val = i?.data[f.value]
        const has = val !== undefined && val !== null && val !== '' && !(Array.isArray(val) && !val.length)
        // `no:` means front matter without it (notes with none at all, like index.md, aren't "missing" fields).
        ok = f.key === 'has' ? has : !!i && !has
        break
      }
    }
    return f.not ? !ok : ok
  }

  /** The front-matter line holding `key`, as a search match. */
  #keyMatch(path: string, key: string): LineMatch | null {
    const lines = this.#front.get(path)
    const n = lines?.findIndex((l) => new RegExp(`^${key}\\s*:`).test(l)) ?? -1
    if (!lines || n < 0) return null
    let text = lines[n].trim()
    // A block value (`verified:` then `  - { by… }`): show its first entry on the same line.
    if (/:\s*$/.test(text) && lines[n + 1] && /^\s/.test(lines[n + 1])) text += ' ' + lines[n + 1].trim()
    return { line: n + 2, text, ranges: [[0, Math.min(text.length, key.length)]] }
  }

  /** Notes matching every clause (any of its alternatives), shaped like Find in Files results (the lines that matched). */
  filterResult(clauses: FilterQuery): SearchResult {
    void this.version
    const now = Date.now()
    const files: FileMatches[] = []
    for (const path of this.#notes) {
      if (!this.#inScope(path)) continue
      const passing = clauses.map((c) => c.filter((f) => this.#passes(path, f, now)))
      if (passing.some((c) => !c.length)) continue
      const matches: LineMatch[] = []
      for (const f of passing.flat()) {
        if (f.not) continue
        if (f.key === 'tag') {
          const v = f.value.toLowerCase()
          for (const [key, list] of this.#tags) {
            if (key !== v && !key.startsWith(v + '/')) continue
            for (const { path: p, mention } of list)
              if (p === path) matches.push({ line: mention.line, text: mention.text, ranges: [[mention.start, mention.end]] })
          }
          continue
        }
        const key =
          f.key === 'trust' || (f.key === 'is' && /verified/.test(f.value))
            ? 'verified'
            : f.key === 'by'
              ? this.#keyMatch(path, 'verified') && this.#info.get(path)?.verified.some((a) => a.by.toLowerCase().includes(f.value.toLowerCase()))
                ? 'verified'
                : 'generated'
              : f.key === 'is' && /stale|fresh/.test(f.value)
                ? 'stale_after'
                : f.key === 'is'
                  ? 'status'
                  : f.key === 'has' || f.key === 'no'
                    ? f.value
                    : f.key
        const m = this.#keyMatch(path, key) ?? (f.key === 'trust' || f.key === 'is' || f.key === 'status' ? this.#keyMatch(path, 'type') : null)
        if (m && !matches.some((x) => x.line === m.line)) matches.push(m)
      }
      matches.sort((a, b) => a.line - b.line)
      files.push({ path, matches, total: matches.length })
    }
    files.sort((a, b) => a.path.localeCompare(b.path))
    return { files, total: files.reduce((n, f) => n + f.total, 0), truncated: false, searched: this.#notes.length }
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
      if (!this.#inScope(to)) continue
      for (const { from } of list) {
        if (!this.#inScope(from)) continue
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
        if (!this.#inScope(path)) continue
        const k = path + '\n' + key
        if (!tagged.has(k)) {
          tagged.add(k)
          tagEdges.push([path, key])
        }
      }
    }
    return { notes: this.#notes.filter((p) => this.#inScope(p)), links: out, tagged: tagEdges, tagNames }
  }

  /** Every tag with the number of notes carrying it, most used first. */
  tagCounts(): TagCount[] {
    void this.version
    return [...this.#tags.entries()]
      .map(([tag, all]) => {
        const list = all.filter((l) => this.#inScope(l.path))
        return { tag: list[0]?.mention.value ?? tag, count: new Set(list.map((l) => l.path)).size }
      })
      .filter((t) => t.count > 0)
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
        if (!this.#inScope(path)) continue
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

/** A link to a folder (`playbooks/`, as index.md files have): fine if it has files in it. */
function isFolder(index: FileIndexState, root: string, from: string, value: string, bundle: string | null): boolean {
  const v = value.trim().replace(/\/+$/, '')
  if (!v) return false
  const dirs = v.startsWith('/') ? [join(bundle ?? root, v), join(root, v)] : [join(dirname(from), v)]
  return dirs.some((d) => index.files.some((f) => isUnder(f, d) && f !== d))
}

/** A `[text](path)` link (the snippet holds its markup; without it, don't assume). */
const isMarkdownLink = (m: Mention) => {
  const markup = m.text.slice(m.start, m.end)
  return !!markup && !/^!?\[\[/.test(markup)
}

/** Where a Markdown link's path leads, as written (no looking notes up by name). */
function exactTarget(index: FileIndexState, root: string, from: string, value: string, bundle: string | null): string | null {
  const v = value.trim()
  if (!v) return null
  const candidates = v.startsWith('/') ? [join(bundle ?? root, v), join(root, v), v] : [join(dirname(from), v)]
  for (const c of candidates) {
    if (index.has(c)) return c
    if (!extname(c) && index.has(c + '.md')) return c + '.md'
  }
  return null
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
