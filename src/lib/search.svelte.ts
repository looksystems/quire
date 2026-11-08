import { SvelteSet } from 'svelte/reactivity'
import { searchFiles, type SearchOpts, type SearchResult } from './api'
import type { NoteIndexState } from './notes.svelte'
import { combine, parseFilters, type CombineMode, type FilterQuery } from './query'

/** `#tag` (alone) searches by tag instead of text. */
export const TAG_QUERY = /^#([\p{L}\p{N}_\-/]+)$/u


/** Find-in-Files state for one window (kept while the sidebar switches tabs). */
export class SearchState {
  query = $state('')
  opts = $state<SearchOpts>({ caseSensitive: false, wholeWord: false, regex: false })
  result = $state<SearchResult | null>(null)
  loading = $state(false)
  error = $state<string | null>(null)
  collapsed = new SvelteSet<string>()
  /** Bumped to ask the panel to focus its input. */
  focusRequest = $state(0)

  #timer = 0
  #files: () => string[]
  #notes: NoteIndexState | null

  constructor(files: () => string[], notes: NoteIndexState | null = null) {
    this.#files = files
    this.#notes = notes
  }

  /** The tag being searched for (query like `#idea`), if any. */
  get tag(): string | null {
    return TAG_QUERY.exec(this.query.trim())?.[1] ?? null
  }

  /** A tag being renamed in place (its chip, or the tag results' heading, shows a field). */
  renamingTag = $state<string | null>(null)

  /** Front-matter filters (`type:… status:… trust:… is:… by:… has:… no:…`, `#tag`) when the query is only those. */
  get filters(): FilterQuery | null {
    const f = parseFilters(this.query)
    // A lone #tag keeps its own view (every place it's used).
    return f && !(f.length === 1 && f[0].length === 1 && f[0][0].key === 'tag' && !f[0][0].not) ? f : null
  }

  /** A chip or pill clicked: show just it, or (⌘ ⇧ ⌥) AND / OR / exclude it with the current filters. */
  addTerm(term: string, mode: CombineMode = 'replace') {
    this.query = combine(this.query, term, mode)
    void this.run()
  }

  /** Run a filter query (from a chip, or a pill on a concept's card). */
  searchQuery(query: string) {
    this.query = query
    void this.run()
  }

  /** Show notes with this tag. */
  searchTag(tag: string) {
    this.query = '#' + tag
    void this.run()
  }

  schedule(delay = 180) {
    clearTimeout(this.#timer)
    this.#timer = window.setTimeout(() => void this.run(), delay)
  }

  async run() {
    clearTimeout(this.#timer)
    const q = this.query
    if (!q.trim()) {
      this.result = null
      this.error = null
      this.loading = false
      return
    }
    const tag = this.tag
    const filters = this.filters
    if (filters && this.#notes) {
      this.result = this.#notes.filterResult(filters)
      this.error = null
      this.loading = false
      this.collapsed.clear()
      return
    }
    if (tag && this.#notes) {
      this.result = this.#notes.tagResult(tag)
      this.error = null
      this.loading = false
      this.collapsed.clear()
      return
    }
    this.loading = true
    try {
      const r = await searchFiles(this.#files(), q, $state.snapshot(this.opts))
      if (r === null || q !== this.query) return // superseded
      this.result = r
      this.error = null
      this.collapsed.clear()
    } catch (e) {
      if (q === this.query) {
        this.error = String(e)
        this.result = null
      }
    } finally {
      if (q === this.query) this.loading = false
    }
  }

  toggle(key: keyof SearchOpts) {
    this.opts = { ...this.opts, [key]: !this.opts[key] }
    void this.run()
  }
}
