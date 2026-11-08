<script lang="ts" module>
  export interface FileChange {
    path: string
    /** Shown instead of the path. */
    label: string
    /** null: a new file. */
    before: string | null
    after: string
  }

  type DiffLine = { kind: ' ' | '+' | '-'; text: string }

  /** Line diff (LCS), with unchanged runs trimmed to a little context. */
  export function diffLines(a: string, b: string, context = 2): (DiffLine | { kind: '…'; text: string })[] {
    const x = a.split('\n')
    const y = b.split('\n')
    const n = x.length
    const m = y.length
    const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    const out: DiffLine[] = []
    let i = 0
    let j = 0
    while (i < n || j < m) {
      if (i < n && j < m && x[i] === y[j]) (out.push({ kind: ' ', text: x[i] }), i++, j++)
      else if (j < m && (i >= n || dp[i][j + 1] >= dp[i + 1][j])) out.push({ kind: '+', text: y[j++] })
      else out.push({ kind: '-', text: x[i++] })
    }
    const keep = out.map((l, k) => l.kind !== ' ' || out.slice(Math.max(0, k - context), k + context + 1).some((o) => o.kind !== ' '))
    const shown: (DiffLine | { kind: '…'; text: string })[] = []
    out.forEach((l, k) => {
      if (keep[k]) shown.push(l)
      else if (shown.at(-1)?.kind !== '…') shown.push({ kind: '…', text: '' })
    })
    return shown
  }
</script>

<script lang="ts">
  import { onMount, untrack } from 'svelte'

  /** What a multi-file change will write, file by file, before it's applied. */
  interface Props {
    title: string
    message?: string
    files: FileChange[]
    applyLabel?: string
    onapply: () => void
    onclose: () => void
  }
  let { title, message, files, applyLabel = 'Apply', onapply, onclose }: Props = $props()

  // The first file starts expanded.
  let open = $state<string | null>(untrack(() => files[0]?.path ?? null))
  let applyBtn: HTMLButtonElement

  const stats = (f: FileChange) => {
    if (f.before === null) return { add: f.after.split('\n').length, del: 0 }
    const d = diffLines(f.before, f.after, 0)
    return { add: d.filter((l) => l.kind === '+').length, del: d.filter((l) => l.kind === '-').length }
  }

  onMount(() => applyBtn?.focus())
</script>

<div
  class="cp-backdrop"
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
  <div class="cp" role="dialog" aria-modal="true" aria-label={title}>
    <h2>{title}</h2>
    {#if message}<p class="cp-msg">{message}</p>{/if}
    <div class="cp-files">
      {#each files as f (f.path)}
        {@const s = stats(f)}
        <button class="cp-file" class:open={open === f.path} onclick={() => (open = open === f.path ? null : f.path)} title={f.path}>
          <span class="cp-name">{f.label}</span>
          {#if f.before === null}<span class="cp-new">New</span>{/if}
          <span class="cp-stat"><span class="add">+{s.add}</span> <span class="del">−{s.del}</span></span>
        </button>
        {#if open === f.path}
          <pre class="cp-diff">{#each f.before === null ? f.after.split('\n').map((text) => ({ kind: '+', text })) : diffLines(f.before, f.after) as l, k (k)}<span class="l" data-kind={l.kind}>{l.kind === '…' ? '  ⋯' : `${l.kind} ${l.text}`}
</span>{/each}</pre>
        {/if}
      {/each}
    </div>
    <div class="cp-actions">
      <button class="btn" onclick={onclose}>Cancel</button>
      <button class="btn primary" bind:this={applyBtn} onclick={onapply}>{applyLabel}</button>
    </div>
  </div>
</div>

<style>
  .cp-backdrop {
    position: fixed;
    inset: 0;
    z-index: 140;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 8vh;
    background: rgba(0, 0, 0, 0.18);
  }
  .cp {
    display: flex;
    flex-direction: column;
    width: min(720px, calc(100vw - 32px));
    max-height: 80vh;
    padding: 16px 18px 14px;
    border-radius: 12px;
    background: var(--bg-elev);
    box-shadow: var(--shadow);
    border: 1px solid var(--border);
  }
  h2 {
    margin: 0 0 4px;
    font-size: 15px;
  }
  .cp-msg {
    margin: 0 0 10px;
    font-size: 12.5px;
    color: var(--fg-muted);
  }
  .cp-files {
    overflow: auto;
    border: 1px solid var(--border);
    border-radius: 8px;
  }
  .cp-file {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 6px 10px;
    border: 0;
    border-bottom: 1px solid var(--border);
    background: none;
    color: var(--fg);
    font: inherit;
    font-size: 13px;
    text-align: left;
    cursor: pointer;
  }
  .cp-file:hover,
  .cp-file.open {
    background: var(--hover);
  }
  .cp-name {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .cp-new {
    font-size: 11px;
    padding: 0 6px;
    border-radius: 999px;
    background: color-mix(in srgb, #1a7f37 14%, transparent);
    color: #1a7f37;
  }
  .cp-stat {
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }
  .add {
    color: #1a7f37;
  }
  .del {
    color: #cf222e;
  }
  .cp-diff {
    margin: 0;
    padding: 6px 0;
    max-height: 320px;
    overflow: auto;
    border-bottom: 1px solid var(--border);
    font-size: 12px;
    line-height: 1.45;
    background: var(--bg);
  }
  .l {
    display: block;
    padding: 0 10px;
    white-space: pre-wrap;
  }
  .l[data-kind='+'] {
    background: color-mix(in srgb, #1a7f37 12%, transparent);
  }
  .l[data-kind='-'] {
    background: color-mix(in srgb, #cf222e 11%, transparent);
  }
  .l[data-kind='…'] {
    color: var(--fg-faint);
  }
  .cp-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 12px;
  }
</style>
