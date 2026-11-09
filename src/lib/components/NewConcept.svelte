<script lang="ts">
  import { onMount, untrack } from 'svelte'

  /** File › New Concept…: an OKF concept's front matter, filled in before the note exists. */
  interface Props {
    /** Types already used in the bundle (suggested). */
    types: string[]
    /** Where it will be created (shown). */
    folder: string
    /** Who it's recorded as written by. */
    actor: string
    oncreate: (c: { type: string; title: string; description: string; tags: string[] }) => Promise<string | null>
    onclose: () => void
  }
  let { types, folder, actor, oncreate, onclose }: Props = $props()

  // Starts on the most common type; yours to change.
  let type = $state(untrack(() => types[0] ?? ''))
  let title = $state('')
  let description = $state('')
  let tags = $state('')
  let error = $state<string | null>(null)
  let busy = $state(false)
  let first: HTMLInputElement

  const ready = $derived(!!type.trim() && !!title.trim())

  async function submit(e?: Event) {
    e?.preventDefault()
    if (!ready || busy) return
    busy = true
    error = await oncreate({
      type: type.trim(),
      title: title.trim(),
      description: description.trim(),
      tags: tags
        .split(/[,\s]+/)
        .map((t) => t.replace(/^#/, ''))
        .filter(Boolean),
    })
    busy = false
  }

  onMount(() => {
    first?.focus()
    first?.select()
  })
</script>

<div
  class="nc-backdrop"
  role="presentation"
  onclick={(e) => e.target === e.currentTarget && onclose()}
  onkeydown={(e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onclose()
    }
  }}
>
  <div role="dialog" aria-modal="true" aria-label="New concept">
    <form class="nc" onsubmit={submit}>
      <h2>New Concept</h2>
      <p class="nc-where">In <strong>{folder}</strong> · recorded as written by <code>{actor}</code>, status draft</p>
      <label>
        <span>Type</span>
        <input bind:this={first} bind:value={type} list="nc-types" placeholder="Metric, BigQuery Table, Playbook…" spellcheck="false" autocomplete="off" />
        <datalist id="nc-types">
          {#each types as t (t)}<option value={t}></option>{/each}
        </datalist>
      </label>
      <label>
        <span>Title</span>
        <input bind:value={title} placeholder="Monthly Revenue" spellcheck="true" autocomplete="off" />
      </label>
      <label>
        <span>Description</span>
        <input bind:value={description} placeholder="One sentence about what it is" spellcheck="true" autocomplete="off" />
      </label>
      <label>
        <span>Tags</span>
        <input bind:value={tags} placeholder="finance, revenue" spellcheck="false" autocomplete="off" />
      </label>
      {#if error}<p class="nc-error">{error}</p>{/if}
      <div class="nc-actions">
        <button type="button" class="btn" onclick={onclose}>Cancel</button>
        <button type="submit" class="btn primary" disabled={!ready || busy}>Create</button>
      </div>
    </form>
  </div>
</div>

<style>
  .nc-backdrop {
    position: fixed;
    inset: 0;
    z-index: 140;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 12vh;
    background: rgba(0, 0, 0, 0.18);
  }
  .nc {
    width: min(460px, calc(100vw - 32px));
    padding: 16px 18px 14px;
    border-radius: 12px;
    background: var(--bg-elev);
    box-shadow: var(--shadow);
    border: 1px solid var(--border);
  }
  h2 {
    margin: 0 0 2px;
    font-size: 15px;
  }
  .nc-where {
    margin: 0 0 12px;
    font-size: 12px;
    color: var(--fg-faint);
  }
  label {
    display: grid;
    grid-template-columns: 88px 1fr;
    align-items: center;
    gap: 10px;
    margin-bottom: 8px;
    font-size: 13px;
  }
  label span {
    color: var(--fg-muted);
  }
  input {
    padding: 5px 8px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
    color: var(--fg);
    font: inherit;
  }
  input:focus {
    outline: 2px solid color-mix(in srgb, var(--accent) 45%, transparent);
    border-color: var(--accent);
  }
  .nc-error {
    margin: 4px 0 0;
    font-size: 12px;
    color: #cf222e;
  }
  .nc-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 12px;
  }
</style>
