<script lang="ts">
  import { titles } from '../titles.svelte'
  import { displayName, relative } from '../paths'
  import type { OpenWhere } from '../pane.svelte'
  import { fuzzyScore } from '../fuzzy'

  const whereFrom = (e: KeyboardEvent | MouseEvent): OpenWhere => (e.metaKey ? 'tab' : e.altKey ? 'right' : 'here')

  interface Props {
    files: string[]
    root: string | null
    onpick: (path: string, where: OpenWhere) => void
    onclose: () => void
  }
  let { files, root, onpick, onclose }: Props = $props()

  let query = $state('')
  let selected = $state(0)
  let input: HTMLInputElement

  function score(q: string, s: string): number {
    const total = fuzzyScore(q, s)
    if (total < 0) return -1
    const base = s.slice(s.lastIndexOf('/') + 1)
    return base.includes(q) ? total + 20 : total
  }

  const results = $derived.by(() => {
    const q = query.trim().toLowerCase()
    // Match the title too (shown as the name), not just the path.
    const items = files.map((f) => ({ path: f, rel: relative(root, f), title: titles.of(f) }))
    if (!q) return items.slice(0, 60)
    return items
      .map((it) => ({ ...it, s: Math.max(score(q, it.rel.toLowerCase()), it.title === displayName(it.path) ? -1 : score(q, it.title.toLowerCase()) + 10) }))
      .filter((it) => it.s >= 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 60)
  })

  $effect(() => {
    void query
    selected = 0
  })

  $effect(() => {
    input?.focus()
  })

  function keydown(e: KeyboardEvent) {
    if (e.key === 'Escape') onclose()
    else if (e.key === 'ArrowDown') {
      selected = Math.min(selected + 1, results.length - 1)
      e.preventDefault()
    } else if (e.key === 'ArrowUp') {
      selected = Math.max(selected - 1, 0)
      e.preventDefault()
    } else if (e.key === 'Enter' && results[selected]) {
      onpick(results[selected].path, whereFrom(e))
    }
  }
</script>

<div class="overlay" role="presentation" onclick={onclose}>
  <div class="palette" role="dialog" aria-label="Quick open" tabindex="-1" onclick={(e) => e.stopPropagation()} onkeydown={keydown}>
    <input bind:this={input} bind:value={query} placeholder="Go to file…   ⌘↩ new tab · ⌥↩ split right" spellcheck="false" autocomplete="off" />
    <div class="palette-list">
      {#each results as r, i (r.path)}
        <button class="palette-item" class:sel={i === selected} onmouseenter={() => (selected = i)} onclick={(e) => onpick(r.path, whereFrom(e))}>
          <span class="name">{titles.of(r.path)}</span>
          <span class="hint">{r.rel}</span>
        </button>
      {:else}
        <div class="tree-empty">No matching files</div>
      {/each}
    </div>
  </div>
</div>
