<script lang="ts">
  /** "Linked from N notes" under a note: each note, and the lines that link here. */
  import type { Mention } from '../api'
  import { segments } from '../backlinks'
  import { titles } from '../titles.svelte'

  interface Props {
    /** From `groupBacklinks`. */
    groups: [string, Mention[]][]
    onbacklink?: (from: string, mention: Mention, e: MouseEvent) => void
  }
  let { groups, onbacklink }: Props = $props()

  /** Lines shown per note until "N more". */
  const LINES = 3
  let expanded = $state(new Set<string>())
  let el: HTMLElement | undefined = $state()

  export const scrollIntoView = () => el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
</script>

{#if groups.length}
  <section class="backlinks" bind:this={el} aria-label="Backlinks">
    <h3>Linked from {groups.length} {groups.length === 1 ? 'note' : 'notes'}</h3>
    {#each groups as [from, mentions] (from)}
      <div class="bl-note">
        <button class="bl-title" title={from} onclick={(e) => onbacklink?.(from, mentions[0], e)}>{titles.of(from)}</button>
        {#each expanded.has(from) ? mentions : mentions.slice(0, LINES) as m (m.line)}
          <button class="bl-line" title="Line {m.line}" onclick={(e) => onbacklink?.(from, m, e)}>
            {#each segments(m) as seg, j (j)}{#if seg.hit}<mark>{seg.text}</mark>{:else}{seg.text}{/if}{/each}
          </button>
        {/each}
        {#if mentions.length > LINES && !expanded.has(from)}
          <button class="bl-more" onclick={() => (expanded = new Set([...expanded, from]))}>{mentions.length - LINES} more</button>
        {/if}
      </div>
    {/each}
  </section>
{/if}
