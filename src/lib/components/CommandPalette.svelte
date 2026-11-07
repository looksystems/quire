<script lang="ts" module>
  export interface PaletteCommand {
    id: string
    label: string
    group: string
    shortcut?: string
    /** Shown as a check (✓) for toggles that are on. */
    checked?: boolean
    run: () => unknown
  }
</script>

<script lang="ts">
  import { fuzzyScore } from '../fuzzy'

  interface Props {
    commands: PaletteCommand[]
    onclose: () => void
  }
  let { commands, onclose }: Props = $props()

  let query = $state('')
  let selected = $state(0)
  let input: HTMLInputElement
  let list: HTMLDivElement

  const RECENT_KEY = 'quire:recentCommands'
  function recentIds(): string[] {
    try {
      return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
    } catch {
      return []
    }
  }

  const results = $derived.by(() => {
    const q = query.trim().toLowerCase()
    if (!q) {
      // Recently used first, then everything in menu order.
      const recent = recentIds()
      const byId = new Map(commands.map((c) => [c.id, c]))
      const head = recent.map((id) => byId.get(id)).filter((c): c is PaletteCommand => !!c)
      return [...head, ...commands.filter((c) => !recent.includes(c.id))]
    }
    return commands
      .map((c) => {
        const label = fuzzyScore(q, c.label.toLowerCase())
        // Matching the label alone ranks above matching only with the group name.
        return { c, s: label >= 0 ? label + 10 : fuzzyScore(q, `${c.group}: ${c.label}`.toLowerCase()) }
      })
      .filter((r) => r.s >= 0)
      .sort((a, b) => b.s - a.s)
      .map((r) => r.c)
  })

  $effect(() => {
    void query
    selected = 0
  })

  $effect(() => {
    input?.focus()
  })

  $effect(() => {
    list?.querySelector(`[data-i="${selected}"]`)?.scrollIntoView({ block: 'nearest' })
  })

  function run(c: PaletteCommand) {
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify([c.id, ...recentIds().filter((id) => id !== c.id)].slice(0, 8)))
    } catch {
      /* ignore */
    }
    onclose()
    void c.run()
  }

  function keydown(e: KeyboardEvent) {
    if (e.key === 'Escape') onclose()
    else if (e.key === 'ArrowDown') {
      selected = Math.min(selected + 1, results.length - 1)
      e.preventDefault()
    } else if (e.key === 'ArrowUp') {
      selected = Math.max(selected - 1, 0)
      e.preventDefault()
    } else if (e.key === 'Enter' && results[selected]) run(results[selected])
  }
</script>

<div class="overlay" role="presentation" onclick={onclose}>
  <div class="palette" role="dialog" aria-label="Command palette" tabindex="-1" onclick={(e) => e.stopPropagation()} onkeydown={keydown}>
    <input bind:this={input} bind:value={query} placeholder="Type a command" spellcheck="false" autocomplete="off" aria-label="Command" />
    <div class="palette-list" bind:this={list} role="listbox">
      {#each results as c, i (c.id)}
        <button class="palette-item command" class:sel={i === selected} data-i={i} role="option" aria-selected={i === selected} onmouseenter={() => (selected = i)} onclick={() => run(c)}>
          <span class="group">{c.group}</span>
          <span class="name">{c.label}</span>
          {#if c.checked}<span class="check" aria-label="on">✓</span>{/if}
          <span class="grow"></span>
          {#if c.shortcut}<kbd>{c.shortcut}</kbd>{/if}
        </button>
      {:else}
        <div class="tree-empty">No matching commands</div>
      {/each}
    </div>
  </div>
</div>
