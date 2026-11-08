import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import { listDir, listFiles, type Entry } from './api'
import { basename, dirname, extname, isMarkdown, isUnder, join, stem } from './paths'

/** Flat index of every file under the open folder. */
export class FileIndexState {
  files = $state<string[]>([])
  truncated = $state(false)
  /** Directories that (transitively) contain markdown; null = unknown, show everything. */
  mdDirs = $state<Set<string> | null>(null)

  #all = new Set<string>()
  #byStem = new Map<string, string[]>() // markdown, keyed by lowercase name without extension
  #byName = new Map<string, string[]>() // any file, keyed by lowercase basename

  async load(root: string, showHidden: boolean) {
    const { files, truncated } = await listFiles(root, showHidden)
    this.#all = new Set(files)
    this.#byStem.clear()
    this.#byName.clear()
    const dirs = new Set<string>()
    for (const f of files) {
      push(this.#byName, basename(f).toLowerCase(), f)
      if (isMarkdown(f)) {
        push(this.#byStem, stem(f).toLowerCase(), f)
        for (let d = dirname(f); isUnder(d, root) && !dirs.has(d); d = dirname(d)) {
          dirs.add(d)
          if (d === root) break
        }
      }
    }
    this.files = files
    this.truncated = truncated
    this.mdDirs = truncated ? null : dirs
  }

  clear() {
    this.files = []
    this.mdDirs = null
    this.#all.clear()
    this.#byStem.clear()
    this.#byName.clear()
  }

  has(path: string): boolean {
    return this.#all.has(path)
  }

  get markdownFiles(): string[] {
    return this.files.filter(isMarkdown)
  }

  /** Obsidian-style link resolution: exact path, then by name, preferring nearby files. */
  resolve(target: string, fromDoc: string, root: string | null): string | null {
    const t = target.trim().replace(/^\.\//, '')
    if (!t) return null
    const hasExt = extname(t) !== ''
    const fromDir = dirname(fromDoc)

    if (t.includes('/')) {
      const candidates = [join(fromDir, t), ...(root ? [join(root, t)] : [])]
      for (const c of candidates) {
        if (this.#all.has(c)) return c
        if (!hasExt && this.#all.has(c + '.md')) return c + '.md'
      }
    }

    const key = basename(t).toLowerCase()
    const pool = hasExt ? (this.#byName.get(key) ?? this.#byStem.get(stem(key))) : this.#byStem.get(key)
    if (pool?.length) {
      const wantDir = t.includes('/') ? dirname(t).toLowerCase() : null
      const filtered = wantDir ? pool.filter((p) => dirname(p).toLowerCase().endsWith(wantDir)) : pool
      const list = filtered.length ? filtered : pool
      return [...list].sort((a, b) => proximity(a, fromDir) - proximity(b, fromDir) || a.length - b.length)[0]
    }

    // No index (single file mode): best guess next to the document.
    if (this.#all.size === 0) return join(fromDir, hasExt ? t : t + '.md')
    return null
  }
}

function push(map: Map<string, string[]>, key: string, value: string) {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

function proximity(path: string, dir: string): number {
  if (dirname(path) === dir) return 0
  if (isUnder(path, dir)) return 1
  return 2
}

/** Lazily-loaded directory tree for the sidebar. */
export class TreeState {
  root = $state<string | null>(null)
  children = new SvelteMap<string, Entry[]>()
  expanded = new SvelteSet<string>()
  showHidden = $state(false)
  /** The row being renamed inline. */
  renaming = $state<string | null>(null)
  /** Folder a sidebar drag would move into (highlighted). */
  dropTarget = $state<string | null>(null)
  /** Folders made here (shown even before they hold any notes). */
  made = new SvelteSet<string>()

  setRoot(root: string | null) {
    this.root = root
    this.children.clear()
    this.expanded.clear()
    if (!root) return
    try {
      const saved = JSON.parse(localStorage.getItem(this.#key()) ?? '[]') as string[]
      for (const p of saved) if (isUnder(p, root)) this.expanded.add(p)
    } catch {
      /* ignore */
    }
    void this.refresh()
  }

  #key() {
    return `quire:expanded:${this.root}`
  }

  #persist() {
    try {
      localStorage.setItem(this.#key(), JSON.stringify([...this.expanded]))
    } catch {
      /* ignore */
    }
  }

  async load(dir: string) {
    try {
      this.children.set(dir, await listDir(dir, this.showHidden))
    } catch {
      this.children.set(dir, [])
    }
  }

  async toggle(dir: string) {
    if (this.expanded.has(dir)) {
      this.expanded.delete(dir)
    } else {
      if (!this.children.has(dir)) await this.load(dir)
      this.expanded.add(dir)
    }
    this.#persist()
  }

  async refresh() {
    if (!this.root) return
    const dirs = [this.root, ...this.expanded]
    await Promise.all(dirs.map((d) => this.load(d)))
  }

  /** Expand every ancestor of `path` so it is visible. */
  async reveal(path: string) {
    if (!this.root || !isUnder(path, this.root)) return
    const chain: string[] = []
    for (let d = dirname(path); d !== this.root && isUnder(d, this.root); d = dirname(d)) chain.unshift(d)
    for (const d of chain) {
      if (!this.children.has(d)) await this.load(d)
      this.expanded.add(d)
    }
    this.#persist()
  }
}
