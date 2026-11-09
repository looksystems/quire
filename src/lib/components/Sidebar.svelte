<script lang="ts">
  import { titles } from '../titles.svelte'
  import type { Entry } from '../api'
  import SearchPanel from './SearchPanel.svelte'
  import ProblemsPanel from './ProblemsPanel.svelte'
  import type { Problem } from '../problems'
  import { basename, isUnder, relative } from '../paths'
  import TreeNode from './TreeNode.svelte'
  import ThemeButton from './ThemeButton.svelte'
  import { settings } from '../settings.svelte'
  import type { SidebarMode } from '../app/ui.svelte'
  import { useWindow } from '../app/window.svelte'
  import { openSettings } from '../api'

  interface Props {
    /** Pointer down on a row: may become a drag onto a pane or a folder (App does the dragging). */
    ondragfile: (path: string, e: PointerEvent, isDir: boolean) => void
  }
  let { ondragfile }: Props = $props()

  // Everything else is the window's (src/lib/app).
  const w = useWindow()
  const { ui, panes, workspace, opener, files, okf } = w
  const { tree, index, search, notes } = workspace
  const mode = $derived(ui.sidebarMode)
  const outline = $derived(panes.active.outline)
  const activeHeading = $derived(panes.active.activeHeading)
  const activeFile = $derived(panes.active.file)
  const tags = $derived(notes.tagCounts())
  const types = $derived(notes.typeCounts())
  const lifecycle = $derived(notes.lifecycle())
  const problems = $derived(w.problems.list)
  const checkingProblems = $derived(w.problems.checking)
  const appearance = $derived(ui.appearance)

  const onmode = (m: SidebarMode) => (ui.sidebarMode = m)
  const onopen = opener.fromSidebar
  const oncontext = (entry: Entry) => void files.entryMenu(entry)
  const onheading = (id: string) => panes.view().scrollToAnchor(id)
  const onopenfolder = () => void opener.chooseFolder()
  const onsearchopen = w.openSearchMatch
  const ontagmenu = (tag: string) => void w.tags.menu(tag)
  const onrenametag = (from: string, to: string) => void w.tags.rename(from, to)
  const onrename = files.rename
  const onnewnote = () => void files.newNote(workspace.opened)
  const onrootcontext = () => void files.rootMenu()
  const ontheme = ui.cycleAppearance
  const onsettings = () => void openSettings()
  const onproblem = (p: Problem, e: MouseEvent) => void w.problems.open(p, e)
  const onfixproblem = (p: Problem) => void w.problems.fix(p)
  const onfixindexes = () => void okf.updateIndexes()
  const renderPreview = (path: string) => panes.view()?.previewHtml(path) ?? Promise.resolve(null)
  const onquicklook = (path: string) => panes.view()?.quickLookNote(path)

  // ---------- previews: rows naming a note (data-preview) behave like links in a note ----------

  let hoverRow: HTMLElement | null = null
  let pointerRow: HTMLElement | null = null
  let hoverTimer = 0
  let hideTimer = 0
  let preview = $state<{ html: string; path: string; x: number; y: number; above: boolean; width: number } | null>(null)

  const rowOf = (t: EventTarget | null) => ((t as Element | null)?.closest?.('[data-preview]') as HTMLElement | null) ?? null

  function hidePreview(now = false) {
    clearTimeout(hoverTimer)
    clearTimeout(hideTimer)
    if (now) {
      preview = null
      hoverRow = null
    } else hideTimer = window.setTimeout(() => ((preview = null), (hoverRow = null)), 220)
  }

  function schedulePreview(row: HTMLElement, delay: number) {
    if (settings.current.linkPreview !== 'hover' || !renderPreview || row === hoverRow) return
    clearTimeout(hideTimer)
    clearTimeout(hoverTimer)
    hoverRow = row
    hoverTimer = window.setTimeout(() => void showPreview(row), delay)
  }

  async function showPreview(row: HTMLElement) {
    const path = row.dataset.preview!
    const html = await renderPreview?.(path)
    if (!html || hoverRow !== row || !row.isConnected) return
    const tmp = document.createElement('div')
    tmp.innerHTML = html
    tmp
      .querySelectorAll('.diagram')
      .forEach((d) => d.replaceWith(Object.assign(document.createElement('p'), { className: 'preview-note', textContent: 'Diagram — open the note to view' })))
    const rect = row.getBoundingClientRect()
    const width = Math.min(460, window.innerWidth - rect.right - 20)
    if (width < 240) return
    const above = rect.top + 320 > window.innerHeight && rect.top > window.innerHeight / 2
    preview = {
      html: tmp.innerHTML,
      path,
      width,
      x: rect.right + 8,
      y: above ? window.innerHeight - rect.bottom : rect.top,
      above,
    }
  }

  function onmouseover(e: MouseEvent) {
    const row = rowOf(e.target)
    if (row) pointerRow = row
    if (row) schedulePreview(row, 420)
  }

  function onmouseout(e: MouseEvent) {
    const row = rowOf(e.target)
    if (row && row === pointerRow && !row.contains(e.relatedTarget as Node)) pointerRow = null
    if (row && row === hoverRow && !row.contains(e.relatedTarget as Node)) {
      clearTimeout(hoverTimer)
      if (preview) hidePreview()
      else hoverRow = null
    }
  }

  // Keyboard: focusing a row previews it too.
  function onfocusin(e: FocusEvent) {
    const row = rowOf(e.target)
    if (row) schedulePreview(row, 300)
  }

  function onfocusout() {
    if (hoverRow) hidePreview()
  }

  // Space over a row (or on a focused one) opens it in Quick Look, as over a link in a note.
  function onwindowkeydown(e: KeyboardEvent) {
    if (e.key !== ' ' || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
    if (settings.current.linkPreview === 'off' || !onquicklook) return
    const target = e.target as Element | null
    if (target?.closest?.('input, textarea, select, [contenteditable="true"], .quicklook, .palette, .lightbox')) return
    const focused = rowOf(document.activeElement)
    const hovered = pointerRow?.isConnected && pointerRow.matches(':hover') ? pointerRow : null
    const row = focused ?? hovered
    if (!row) return
    e.preventDefault()
    e.stopPropagation()
    hidePreview(true)
    onquicklook(row.dataset.preview!)
  }

  // The sidebar's folder only (the index can cover the whole bundle around it).
  const shownFiles = $derived(tree.root ? index.markdownFiles.filter((f) => isUnder(f, tree.root!)) : index.markdownFiles)
  const noteCount = $derived(shownFiles.length)

  let filter = $state('')

  const rootEntries = $derived(
    tree.root ? (tree.children.get(tree.root) ?? []).filter((e) => !e.is_dir || !index.mdDirs || index.mdDirs.has(e.path) || tree.made.has(e.path)) : [],
  )

  const filtered = $derived.by(() => {
    const q = filter.trim().toLowerCase()
    if (!q) return []
    return shownFiles.filter((f) => relative(tree.root, f).toLowerCase().includes(q) || titles.own(f).toLowerCase().includes(q)).slice(0, 300)
  })

  let outlineEl: HTMLElement | undefined = $state()

  // Keep the active heading visible in the outline as the document scrolls.
  $effect(() => {
    if (!activeHeading || !outlineEl) return
    const el = outlineEl.querySelector<HTMLElement>(`[data-id="${CSS.escape(activeHeading)}"]`)
    el?.scrollIntoView({ block: 'nearest' })
  })

  const minLevel = $derived(outline.length ? Math.min(...outline.map((o) => o.level)) : 1)
</script>

<svelte:window onkeydowncapture={onwindowkeydown} />

<!-- svelte-ignore a11y_mouse_events_have_key_events -->
<aside class="sidebar" {onmouseover} {onmouseout} {onfocusin} {onfocusout} onpointerdown={() => hidePreview(true)}>
  <div class="sidebar-head">
    <div class="segmented" role="tablist">
      <button role="tab" aria-selected={mode === 'files'} class:on={mode === 'files'} onclick={() => onmode('files')} title="Files (⇧⌘E)">
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"
          ><path
            d="M1.75 3.5c0-.69.56-1.25 1.25-1.25h3.2l1.5 1.5H13c.69 0 1.25.56 1.25 1.25v6.75c0 .69-.56 1.25-1.25 1.25H3c-.69 0-1.25-.56-1.25-1.25z"
            fill="none"
            stroke="currentColor"
            stroke-width="1.3"
          /></svg
        >
        Files
      </button>
      <button role="tab" aria-selected={mode === 'search'} class:on={mode === 'search'} onclick={() => onmode('search')} title="Find in Files (⇧⌘F)">
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"
          ><circle cx="7" cy="7" r="4.25" fill="none" stroke="currentColor" stroke-width="1.3" /><path
            d="M10.2 10.2l3.3 3.3"
            stroke="currentColor"
            stroke-width="1.3"
            stroke-linecap="round"
          /></svg
        >
        Search
      </button>
      <button role="tab" aria-selected={mode === 'outline'} class:on={mode === 'outline'} onclick={() => onmode('outline')} title="Outline (⇧⌘L)">
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"
          ><path d="M2.5 4h11M5 8h8.5M7.5 12h6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" /></svg
        >
        Outline
      </button>
    </div>
  </div>

  {#if mode === 'files'}
    {#if tree.root}
      <div class="folder-row">
        <div class="folder-name" title={tree.root}>{basename(tree.root)}</div>
        <button class="icon-btn new-note" title="New note (⌥⌘N)" aria-label="New note" onclick={onnewnote}>
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"
            ><path d="M9 1.75H4v12.5h8.25V5z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" /><path
              d="M8.1 7.2v4.6M5.8 9.5h4.6"
              stroke="currentColor"
              stroke-width="1.2"
              stroke-linecap="round"
            /></svg
          >
        </button>
      </div>
      <div class="filter">
        <input type="search" placeholder="Filter" bind:value={filter} spellcheck="false" autocomplete="off" />
      </div>
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="tree"
        class:drop-root={!!tree.root && tree.dropTarget === tree.root}
        role="tree"
        tabindex="-1"
        oncontextmenu={(e) => {
          if ((e.target as Element).closest('.tree-row')) return
          e.preventDefault()
          onrootcontext()
        }}
      >
        {#if filter.trim()}
          {#each filtered as f (f)}
            <button
              class="tree-row flat"
              class:active={activeFile === f}
              onclick={(e) => onopen(f, e)}
              title={f}
              data-preview={f}
              onpointerdown={(e) => ondragfile(f, e, false)}
              oncontextmenu={(e) => {
                e.preventDefault()
                oncontext({ name: basename(f), path: f, is_dir: false })
              }}
            >
              <span class="name">{titles.own(f)}</span>
              <span class="hint">{relative(tree.root, f).split('/').slice(0, -1).join('/')}</span>
            </button>
          {:else}
            <div class="tree-empty">No matches</div>
          {/each}
        {:else}
          {#each rootEntries as entry (entry.path)}
            <TreeNode {entry} depth={0} {tree} mdDirs={index.mdDirs} active={activeFile} {onopen} {oncontext} {ondragfile} {onrename} />
          {:else}
            <div class="tree-empty">No markdown files</div>
          {/each}
        {/if}
      </div>
    {:else}
      <div class="sidebar-empty">
        <p>No folder open</p>
        <button class="btn" onclick={onopenfolder}>Open Folder…</button>
      </div>
    {/if}
  {:else if mode === 'search'}
    {#if tree.root}
      <SearchPanel {search} {tags} {types} {lifecycle} root={tree.root} onopen={onsearchopen} {ontagmenu} {onrenametag} />
    {:else}
      <div class="sidebar-empty">
        <p>Open a folder to search its notes</p>
        <button class="btn" onclick={onopenfolder}>Open Folder…</button>
      </div>
    {/if}
  {:else if mode === 'problems'}
    {#if tree.root}
      <ProblemsPanel {problems} checking={checkingProblems} root={tree.root} onopen={onproblem} onfix={onfixproblem} {onfixindexes} />
    {:else}
      <div class="sidebar-empty">
        <p>Open a folder to check its notes</p>
        <button class="btn" onclick={onopenfolder}>Open Folder…</button>
      </div>
    {/if}
  {:else}
    <nav class="outline" bind:this={outlineEl}>
      {#each outline as item (item.id)}
        <button
          class="outline-item"
          class:active={activeHeading === item.id}
          data-id={item.id}
          style:padding-left="{12 + (item.level - minLevel) * 14}px"
          onclick={() => onheading(item.id)}
          title={item.text}>{item.text}</button
        >
      {:else}
        <div class="tree-empty">No headings</div>
      {/each}
    </nav>
  {/if}

  <footer class="sidebar-status">
    <span class="sidebar-count" title={tree.root ?? ''}>{noteCount.toLocaleString()} {noteCount === 1 ? 'note' : 'notes'}</span>
    {#if tree.root && problems.length}
      <button class="sidebar-problems" class:on={mode === 'problems'} title="Problems (⇧⌘M)" onclick={() => onmode(mode === 'problems' ? 'files' : 'problems')}>
        <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"
          ><path d="M8 1.8 15 14.2H1Z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" /><path
            d="M8 6.2v3.6M8 11.6v.4"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
          /></svg
        >
        {problems.length.toLocaleString()}
      </button>
    {/if}
    <span class="grow"></span>
    <button class="icon-btn" title="Settings (⌘,)" aria-label="Settings" onclick={onsettings}>
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <path
          d="M6.24 3.43 L6.61 1.45 L9.39 1.45 L9.76 3.43 L11.08 4.19 L12.98 3.52 L14.37 5.93 L12.84 7.23 L12.84 8.77 L14.37 10.07 L12.98 12.48 L11.08 11.81 L9.76 12.57 L9.39 14.55 L6.61 14.55 L6.24 12.57 L4.92 11.81 L3.02 12.48 L1.63 10.07 L3.16 8.77 L3.16 7.23 L1.63 5.93 L3.02 3.52 L4.92 4.19Z"
          fill="none"
          stroke="currentColor"
          stroke-width="1.4"
          stroke-linejoin="round"
        />
        <circle cx="8" cy="8" r="2.2" fill="none" stroke="currentColor" stroke-width="1.4" />
      </svg>
    </button>
    <ThemeButton mode={appearance} onclick={ontheme} />
  </footer>
</aside>

{#if preview}
  {@const shown = preview}
  <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
  <div
    class="hover-preview markdown-body sidebar-preview"
    style:left="{shown.x}px"
    style:top={shown.above ? undefined : `${shown.y}px`}
    style:bottom={shown.above ? `${shown.y}px` : undefined}
    style:width="{shown.width}px"
    onmouseenter={() => clearTimeout(hideTimer)}
    onmouseleave={() => hidePreview()}
    onclick={(e) => {
      e.preventDefault()
      hidePreview(true)
      onopen(shown.path, e)
    }}
  >
    {@html shown.html}
  </div>
{/if}
