<script lang="ts">
  import { titles } from '../titles.svelte'
  import { tick } from 'svelte'
  import type { LineMatch } from '../api'
  import type { SearchState } from '../search.svelte'
  import type { Lifecycle, TagCount } from '../notes.svelte'
  import { describeFilters, filterQuery, modeFor, parseFilters, queryTerms } from '../query'
  import { relative } from '../paths'

  interface Props {
    search: SearchState
    root: string | null
    /** `nth` = index of this match among the file's matches (for jumping to the right one). */
    onopen: (path: string, match: LineMatch, nth: number, e: MouseEvent) => void
    /** All tags in the folder (shown while the search box is empty). */
    tags?: TagCount[]
    /** Right-click on a tag. */
    ontagmenu?: (tag: string, e: MouseEvent) => void
    /** Rename a tag in every note (from the in-place field). */
    onrenametag?: (from: string, to: string) => void
    /** OKF concept types and lifecycle counts (shown with the tags). */
    types?: { type: string; count: number }[]
    lifecycle?: Lifecycle
  }
  let { search, root, onopen, tags = [], ontagmenu, onrenametag, types = [], lifecycle }: Props = $props()

  let renameDone = false
  /** Focus the tag field with the name selected. */
  function tagField(el: HTMLInputElement) {
    renameDone = false
    el.focus()
    el.select()
  }
  function finishRename(from: string, value: string | null) {
    if (renameDone) return
    renameDone = true
    search.renamingTag = null
    const to = value?.trim().replace(/^#/, '')
    if (to && to !== from) onrenametag?.(from, to)
  }
  function renameKeys(e: KeyboardEvent & { currentTarget: HTMLInputElement }, from: string) {
    if (e.key === 'Enter') {
      e.preventDefault()
      finishRename(from, e.currentTarget.value)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      finishRename(from, null)
    }
  }

  let input: HTMLInputElement | undefined = $state()

  /** Terms in the current query, to show which chips are applied (or excluded). */
  const terms = $derived(queryTerms(search.query))
  const HOW = 'Click: show · ⌘-click: and · ⇧-click: or · ⌥-click: exclude (again to remove)'
  /** Chips stay up while the query is only filters, so more can be combined. */
  const browsing = $derived(!search.query.trim() || !!parseFilters(search.query))
  const pick = (term: string) => (e: MouseEvent) => search.addTerm(term, modeFor(e))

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
    const f = search.filters
    if (f) {
      const n = r.files.length
      const what = describeFilters(f)
      return n ? `${n} ${n === 1 ? 'note' : 'notes'}: ${what}` : `No notes: ${what}`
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
      placeholder="Search or filter"
      title="Search in files, or filter: #tag, type:…, status:…, trust:…"
      bind:value={search.query}
      oninput={() => search.schedule()}
      onkeydown={keydown}
      spellcheck="false"
      autocomplete="off"
      aria-label="Search in files"
    />
    <div class="search-opts" role="group" aria-label="Search options">
      <button class:on={search.opts.caseSensitive} aria-pressed={search.opts.caseSensitive} title="Match case" onclick={() => search.toggle('caseSensitive')}
        >Aa</button
      >
      <button class:on={search.opts.wholeWord} aria-pressed={search.opts.wholeWord} title="Whole words" onclick={() => search.toggle('wholeWord')}
        ><u>ab</u></button
      >
      <button class:on={search.opts.regex} aria-pressed={search.opts.regex} title="Regular expression" onclick={() => search.toggle('regex')}>.*</button>
    </div>
  </div>

  {#if search.error}
    <div class="search-status error">{search.error}</div>
  {:else if search.loading && !search.result}
    <div class="search-status">Searching…</div>
  {:else if search.tag && search.renamingTag?.toLowerCase() === search.tag.toLowerCase()}
    {@const from = search.renamingTag}
    <div class="search-status tag-rename">
      Rename #<input
        class="rename-input"
        value={from}
        use:tagField
        spellcheck="false"
        autocomplete="off"
        aria-label="New tag name"
        onkeydown={(e) => renameKeys(e, from)}
        onblur={(e) => finishRename(from, e.currentTarget.value)}
      />
    </div>
  {:else if summary}
    <div class="search-status" class:dim={search.loading}>
      {summary}
      {#if search.tag && search.result?.files.length && onrenametag}
        <button class="link-btn" title="Rename this tag in every note" onclick={() => (search.renamingTag = search.tag)}>Rename…</button>
      {/if}
    </div>
  {/if}

  {#if browsing}
    <!-- One scrolling area for types, status, trust and tags (capped while results show below). -->
    <div class="search-browse" class:split={!!search.result}>
      {#if lifecycle?.concepts}
        {@const c = lifecycle}
        {#snippet chip(query: string, label: string, n: number, kind: string, title = '')}
          {#if n}<button
              class="tag-chip status-chip"
              data-status={kind}
              class:on={terms.positive.has(query)}
              class:neg={terms.negative.has(query)}
              title={`${title || query}\n${HOW}`}
              onclick={pick(query)}>{label}<span>{n}</span></button
            >{/if}
        {/snippet}
        <div class="tag-browser">
          {#if types.length}
            <div class="tag-browser-head">Types</div>
            <div class="tag-chips">
              {#each types as t (t.type)}
                {@const q = filterQuery('type', t.type)}
                <button
                  class="tag-chip type-chip"
                  class:on={terms.positive.has(q.toLowerCase())}
                  class:neg={terms.negative.has(q.toLowerCase())}
                  title={`${q}\n${HOW}`}
                  onclick={pick(q)}>{t.type}<span>{t.count}</span></button
                >
              {/each}
            </div>
          {/if}
          <div class="tag-browser-head">Status</div>
          <div class="tag-chips">
            {@render chip('status:stable', 'Stable', c.stable, 'stable', 'status:stable (including concepts that don’t say)')}
            {@render chip('status:draft', 'Draft', c.draft, 'draft')}
            {@render chip('status:deprecated', 'Deprecated', c.deprecated, 'deprecated')}
            {@render chip('status:none', 'No status', c.noStatus, 'none', 'status:none — concepts without a status (they count as stable)')}
            {@render chip('is:stale', 'Stale', c.stale, 'stale', 'is:stale — past their stale_after date')}
            {@render chip('is:fresh', 'Fresh', c.fresh, 'fresh', 'is:fresh — stale_after still ahead')}
          </div>
          <div class="tag-browser-head">Trust</div>
          <div class="tag-chips">
            {@render chip('trust:human-reviewed', 'Human-reviewed', c.human, 'human', 'trust:human-reviewed — verified by a human: actor')}
            {@render chip(
              'trust:machine-confirmed',
              'Machine-confirmed',
              c.machine,
              'machine',
              'trust:machine-confirmed — verified by processes or agents only',
            )}
            {@render chip('trust:unverified', 'Unverified', c.unverified, 'unverified', 'trust:unverified — no verified entries')}
          </div>
        </div>
      {/if}

      {#if tags.length}
        <div class="tag-browser">
          <div class="tag-browser-head">Tags</div>
          <div class="tag-chips">
            {#each tags as t (t.tag)}
              {#if search.renamingTag === t.tag}
                <span class="tag-chip renaming"
                  >#<input
                    class="rename-input"
                    value={t.tag}
                    use:tagField
                    spellcheck="false"
                    autocomplete="off"
                    aria-label="New tag name"
                    onkeydown={(e) => renameKeys(e, t.tag)}
                    onblur={(e) => finishRename(t.tag, e.currentTarget.value)}
                  /></span
                >
              {:else}
                <button
                  class="tag-chip"
                  class:on={terms.positive.has('#' + t.tag.toLowerCase())}
                  class:neg={terms.negative.has('#' + t.tag.toLowerCase())}
                  title={`Notes tagged #${t.tag} — right-click to rename\n${HOW}`}
                  onclick={pick('#' + t.tag)}
                  oncontextmenu={(e) => {
                    e.preventDefault()
                    ontagmenu?.(t.tag, e)
                  }}>#{t.tag}<span>{t.count}</span></button
                >
              {/if}
            {/each}
          </div>
        </div>
      {/if}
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
        data-preview={f.path}
        onclick={() => (open ? search.collapsed.add(f.path) : search.collapsed.delete(f.path))}
      >
        <svg class="chev" class:open viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"
          ><path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg
        >
        <span class="name">{titles.of(f.path)}</span>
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
