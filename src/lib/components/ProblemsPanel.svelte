<script lang="ts">
  import { KIND_LABEL, type Problem, type ProblemKind } from '../problems'
  import { titles } from '../titles.svelte'
  import { dirname, relative } from '../paths'

  /** View › Problems: what's wrong in the open folder, grouped by kind, each with its fix. */
  interface Props {
    problems: Problem[]
    /** Still checking (first run). */
    checking: boolean
    root: string
    onopen: (p: Problem, e: MouseEvent) => void
    onfix: (p: Problem) => void
    /** Update every index.md in the bundles (with a preview). */
    onfixindexes: () => void
  }
  let { problems, checking, root, onopen, onfix, onfixindexes }: Props = $props()

  const ORDER: ProblemKind[] = [
    'broken-link',
    'broken-heading',
    'computation',
    'missing-type',
    'stale',
    'uncited-source',
    'unknown-citation',
    'index-outdated',
    'index-missing',
    'orphan',
  ]
  const groups = $derived(ORDER.map((kind) => ({ kind, items: problems.filter((p) => p.kind === kind) })).filter((g) => g.items.length))
  const where = (p: Problem) => {
    const dir = relative(root, dirname(p.path))
    return dir && dir !== '.' ? dir : ''
  }
  const isIndexKind = (k: ProblemKind) => k === 'index-missing' || k === 'index-outdated'
</script>

<div class="problems">
  <div class="problems-head">
    <span>Problems</span>
    <span class="problems-count">{checking && !problems.length ? 'Checking…' : problems.length ? problems.length : 'None'}</span>
  </div>
  <div class="problems-list">
    {#each groups as g (g.kind)}
      <section class="problem-group" data-kind={g.kind}>
        <h3>
          <span class="label">{KIND_LABEL[g.kind]}</span>
          <span class="n">{g.items.length}</span>
          {#if isIndexKind(g.kind) && g.kind === groups.find((x) => isIndexKind(x.kind))?.kind}
            <button class="link-btn" title="Update every index.md in the bundle (shows the changes first)" onclick={onfixindexes}>Update All…</button>
          {/if}
        </h3>
        {#each g.items as p, i (p.path + ':' + (p.line ?? 0) + ':' + i)}
          <div
            class="problem"
            role="button"
            tabindex="0"
            title={p.path + (p.line ? `:${p.line}` : '')}
            data-preview={p.path}
            onclick={(e) => onopen(p, e)}
            onkeydown={(e) => e.key === 'Enter' && onopen(p, e as unknown as MouseEvent)}
          >
            <div class="problem-msg">{p.message}</div>
            <div class="problem-where">
              {#if !isIndexKind(p.kind)}<span class="note">{titles.own(p.path)}</span>{/if}{#if where(p)}<span class="dir">{where(p)}</span
                >{/if}{#if p.line}<span class="line">line {p.line}</span>{/if}
            </div>
            {#if p.fix}
              <button
                class="problem-fix"
                title={p.fix.detail ?? ''}
                onclick={(e) => {
                  e.stopPropagation()
                  onfix(p)
                }}>{p.fix.label}</button
              >
            {/if}
          </div>
        {/each}
      </section>
    {:else}
      {#if !checking}
        <div class="problems-empty">
          <p>No problems found</p>
          <span>Checks links everywhere, and in OKF bundles: types, freshness, cited sources and index.md files.</span>
        </div>
      {/if}
    {/each}
  </div>
</div>

<style>
  .problems {
    display: flex;
    flex-direction: column;
    min-height: 0;
    flex: 1;
  }
  .problems-head {
    display: flex;
    justify-content: space-between;
    padding: 4px 14px 6px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--fg-faint);
  }
  .problems-count {
    font-weight: 500;
    letter-spacing: 0;
    text-transform: none;
    font-variant-numeric: tabular-nums;
  }
  .problems-list {
    overflow: auto;
    flex: 1;
    padding: 0 6px 12px;
  }
  h3 {
    display: flex;
    align-items: baseline;
    gap: 6px;
    margin: 10px 8px 4px;
    font-size: 12px;
    font-weight: 600;
    color: var(--fg-muted);
  }
  h3 .label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  h3 .n {
    color: var(--fg-faint);
    font-weight: 500;
    font-variant-numeric: tabular-nums;
  }
  h3 .link-btn {
    margin-left: auto;
    flex: none;
    white-space: nowrap;
  }
  .problem {
    position: relative;
    padding: 5px 8px;
    border-radius: 6px;
    cursor: pointer;
    font-size: 12.5px;
    line-height: 1.35;
  }
  .problem:hover,
  .problem:focus-visible {
    background: var(--hover);
    outline: none;
  }
  .problem-msg {
    color: var(--fg);
    overflow-wrap: anywhere;
  }
  .problem-where {
    display: flex;
    flex-wrap: wrap;
    gap: 0 6px;
    margin-top: 1px;
    font-size: 11.5px;
    color: var(--fg-faint);
  }
  .problem-where .note {
    color: var(--fg-muted);
  }
  .problem-fix {
    display: block;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    margin-top: 4px;
    padding: 2px 8px;
    border: 1px solid var(--border);
    border-radius: 5px;
    background: var(--bg-elev);
    color: var(--accent);
    font: inherit;
    font-size: 11.5px;
    cursor: pointer;
  }
  .problem-fix:hover {
    border-color: var(--accent);
  }
  .problems-empty {
    padding: 24px 14px;
    text-align: center;
    color: var(--fg-faint);
    font-size: 12px;
  }
  .problems-empty p {
    margin: 0 0 6px;
    font-size: 13px;
    color: var(--fg-muted);
  }
</style>
