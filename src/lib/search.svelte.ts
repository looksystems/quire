import { SvelteSet } from 'svelte/reactivity'
import { searchFiles, type SearchOpts, type SearchResult } from './api'
import type { NoteIndexState } from './notes.svelte'

/** `#tag` (alone) searches by tag instead of text. */
export const TAG_QUERY = /^#([\p{L}\p{N}_\-/]+)$/u

/** `type:Metric`, `type:"BigQuery Table"`, `status:draft`, `is:stale`: OKF front-matter filters. */
export const FIELD_QUERY = /^(type|status|is):\s*(?:"([^"]+)"|(.+))$/i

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

  /** A front-matter filter (`type:…`, `status:…`, `is:stale`), if the query is one. */
  get field(): { key: 'type' | 'status' | 'is'; value: string } | null {
    const m = FIELD_QUERY.exec(this.query.trim())
    return m ? { key: m[1].toLowerCase() as 'type' | 'status' | 'is', value: (m[2] ?? m[3]).trim() } : null
  }

  /** Show notes with a front-matter value (quoting values with spaces). */
  searchField(key: 'type' | 'status' | 'is', value: string) {
    this.query = `${key}:${/\s/.test(value) ? `"${value}"` : value}`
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
    const field = this.field
    if (field && this.#notes) {
      this.result =
        field.key === 'type'
          ? this.#notes.typeResult(field.value)
          : field.key === 'status'
            ? this.#notes.statusResult(field.value)
            : this.#notes.staleResult()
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
