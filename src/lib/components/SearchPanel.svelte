<script lang="ts">
  import { tick } from 'svelte'
  import type { LineMatch } from '../api'
  import type { SearchState } from '../search.svelte'
  import type { TagCount } from '../notes.svelte'
  import { displayName, relative } from '../paths'

  interface Props {
    search: SearchState
    root: string | null
    /** `nth` = index of this match among the file's matches (for jumping to the right one). */
    onopen: (path: string, match: LineMatch, nth: number, e: MouseEvent) => void
    /** All tags in the folder (shown while the search box is empty). */
    tags?: TagCount[]
  }
  let { search, root, onopen, tags = [] }: Props = $props()

  let input: HTMLInputElement | undefined = $state()

  $effect(() => {
    void search.focusRequest
    void tick().then(() => {
      input?.focus()
      input?.select()
    })
  })

  /** Split a line into plain / highlighted segments (no innerHTML). */
  function segments(m: LineMatch): { text: string; hit: boolean }[] {
    const out: { text: string; hit: boolean }[] = []
    let at = 0
    for (const [a, b] of m.ranges) {
      if (a > at) out.push({ text: m.text.slice(at, a), hit: false })
      out.push({ text: m.text.slice(a, b), hit: true })
      at = b
    }
    if (at < m.text.length) out.push({ text: m.text.slice(at), hit: false })
    return out
  }

  const summary = $derived.by(() => {
    const r = search.result
    if (!r) return ''
    if (search.tag) {
      const n = r.files.length
      return n ? `${n} ${n === 1 ? 'note' : 'notes'} tagged #${search.tag}` : `No notes tagged #${search.tag}`
    }
    if (!r.total) return `No results in ${r.searched.toLocaleString()} files`
    const files = r.files.length
    return `${r.total.toLocaleString()} ${r.total === 1 ? 'result' : 'results'} in ${files} ${files === 1 ? 'file' : 'files'}${r.truncated ? ' (showing the first)' : ''}`
  })

  function keydown(e: KeyboardEvent) {
    if (e.key === 'Enter') void search.run()
    else if (e.key === 'Escape') {
      search.query = ''
      void search.run()
    }
  }

  /** Running index of each match within its file (lines can hold several). */
  function offsets(matches: LineMatch[]): number[] {
    let n = 0
    return matches.map((m) => {
      const at = n
      n += Math.max(1, m.ranges.length)
      return at
    })
  }
</script>

<div class="search-panel">
  <div class="search-box">
    <input
      bind:this={input}
      type="search"
      placeholder="Search in files, or #tag"
      bind:value={search.query}
      oninput={() => search.schedule()}
      onkeydown={keydown}
      spellcheck="false"
      autocomplete="off"
      aria-label="Search in files"
    />
    <div class="search-opts" role="group" aria-label="Search options">
      <button class:on={search.opts.caseSensitive} aria-pressed={search.opts.caseSensitive} title="Match case" onclick={() => search.toggle('caseSensitive')}>Aa</button>
      <button class:on={search.opts.wholeWord} aria-pressed={search.opts.wholeWord} title="Whole words" onclick={() => search.toggle('wholeWord')}><u>ab</u></button>
      <button class:on={search.opts.regex} aria-pressed={search.opts.regex} title="Regular expression" onclick={() => search.toggle('regex')}>.*</button>
    </div>
  </div>

  {#if search.error}
    <div class="search-status error">{search.error}</div>
  {:else if search.loading && !search.result}
    <div class="search-status">Searching…</div>
  {:else if summary}
    <div class="search-status" class:dim={search.loading}>{summary}</div>
  {/if}

  {#if !search.query.trim() && tags.length}
    <div class="tag-browser">
      <div class="tag-browser-head">Tags</div>
      <div class="tag-chips">
        {#each tags as t (t.tag)}
          <button class="tag-chip" title="Notes tagged #{t.tag}" onclick={() => search.searchTag(t.tag)}>#{t.tag}<span>{t.count}</span></button>
        {/each}
      </div>
    </div>
  {/if}

  <div class="search-results" role="tree">
    {#each search.result?.files ?? [] as f (f.path)}
      {@const open = !search.collapsed.has(f.path)}
      {@const at = offsets(f.matches)}
      <button
        class="search-file"
        aria-expanded={open}
        title={f.path}
        onclick={() => (open ? search.collapsed.add(f.path) : search.collapsed.delete(f.path))}
      >
        <svg class="chev" class:open viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
        <span class="name">{displayName(f.path)}</span>
        <span class="hint">{relative(root, f.path).split('/').slice(0, -1).join('/')}</span>
        <span class="count">{f.total}</span>
      </button>
      {#if open}
        {#each f.matches as m, i (m.line + ':' + i)}
          <button class="search-line" title="Line {m.line}" onclick={(e) => onopen(f.path, m, at[i], e)}>
            {#each segments(m) as seg, j (j)}{#if seg.hit}<mark>{seg.text}</mark>{:else}{seg.text}{/if}{/each}
          </button>
        {/each}
        {#if f.total > f.matches.length}
          <div class="search-more">+{f.total - f.matches.length} more in this file</div>
        {/if}
      {/if}
    {/each}
  </div>
</div>
