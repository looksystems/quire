<script lang="ts">
  import { titles } from '../titles.svelte'
  import type { Entry } from '../api'
  import type { TreeState } from '../workspace.svelte'
  import { displayName } from '../paths'
  import TreeNode from './TreeNode.svelte'

  interface Props {
    entry: Entry
    depth: number
    tree: TreeState
    mdDirs: Set<string> | null
    active: string | null
    onopen: (path: string, e: MouseEvent) => void
    oncontext: (entry: Entry, e: MouseEvent) => void
    ondragfile: (path: string, e: PointerEvent, isDir: boolean) => void
    /** Inline rename finished: the new name, or null if cancelled. */
    onrename: (entry: Entry, name: string | null) => void
  }

  let { entry, depth, tree, mdDirs, active, onopen, oncontext, ondragfile, onrename }: Props = $props()

  const label = $derived(entry.is_dir ? entry.name : titles.own(entry.path))
  /** The rename field edits the file name, not the title. */
  const fileLabel = $derived(entry.is_dir ? entry.name : displayName(entry.name))
  let done = false

  /** Focus the field with the name (without extension) selected. */
  function field(el: HTMLInputElement) {
    done = false
    el.focus()
    el.setSelectionRange(0, el.value.length)
  }
  function finish(value: string | null) {
    if (done) return
    done = true
    onrename(entry, value === null || value.trim() === fileLabel ? null : value)
  }

  const open = $derived(tree.expanded.has(entry.path))
  const kids = $derived((tree.children.get(entry.path) ?? []).filter((e) => !e.is_dir || !mdDirs || mdDirs.has(e.path) || tree.made.has(e.path)))
</script>

{#if tree.renaming === entry.path}
  <div class="tree-row renaming" class:dir={entry.is_dir} style:padding-left="{10 + depth * 14}px">
    <span class="chev-space"></span>
    <input
      class="rename-input"
      value={fileLabel}
      use:field
      spellcheck="false"
      autocomplete="off"
      aria-label="Name"
      onkeydown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          finish(e.currentTarget.value)
        } else if (e.key === 'Escape') {
          e.preventDefault()
          finish(null)
        }
      }}
      onblur={(e) => finish(e.currentTarget.value)}
    />
  </div>
{:else}
  <button
    class="tree-row"
    class:active={active === entry.path}
    class:dir={entry.is_dir}
    class:drop-target={tree.dropTarget === entry.path}
    style:padding-left="{10 + depth * 14}px"
    role="treeitem"
    aria-expanded={entry.is_dir ? open : undefined}
    aria-selected={active === entry.path}
    title={entry.path}
    data-path={entry.path}
    data-preview={entry.is_dir ? undefined : entry.path}
    onclick={(e) => (entry.is_dir ? tree.toggle(entry.path) : onopen(entry.path, e))}
    onpointerdown={(e) => ondragfile(entry.path, e, entry.is_dir)}
    oncontextmenu={(e) => {
      e.preventDefault()
      oncontext(entry, e)
    }}
  >
    {#if entry.is_dir}
      <svg class="chev" class:open viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
        <path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
      <svg class="ficon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <path
          d="M1.75 3.5c0-.69.56-1.25 1.25-1.25h3.2l1.5 1.5H13c.69 0 1.25.56 1.25 1.25v6.75c0 .69-.56 1.25-1.25 1.25H3c-.69 0-1.25-.56-1.25-1.25z"
          fill="currentColor"
          opacity=".85"
        />
      </svg>
    {:else}
      <span class="chev-space"></span>
      <svg class="ficon doc" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <path d="M4 1.75h5.2L12.25 4.8v9.45H4z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" />
        <path d="M6 8h4.5M6 10.5h4.5" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" />
      </svg>
    {/if}
    <span class="name">{label}</span>
  </button>
{/if}

{#if entry.is_dir && open}
  {#each kids as child (child.path)}
    <TreeNode entry={child} depth={depth + 1} {tree} {mdDirs} {active} {onopen} {oncontext} {ondragfile} {onrename} />
  {:else}
    <div class="tree-empty" style:padding-left="{34 + depth * 14}px">Empty</div>
  {/each}
{/if}
