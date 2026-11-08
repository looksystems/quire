<script lang="ts">
  /**
   * A Quire window: draws what `QuireWindow` (src/lib/app) knows and does. What's
   * here is layout, and the pointer work that needs the DOM: dragging notes onto panes
   * and folders, and resizing.
   */
  import { onMount } from 'svelte'
  import { clearRecent, openSettings, removeRecent } from './lib/api'
  import { createWindow } from './lib/app/window.svelte'
  import { ENCLOSING } from './lib/app/roots.svelte'
  import { entryFor } from './lib/app/files.svelte'
  import ChangesPreview from './lib/components/ChangesPreview.svelte'
  import CommandPalette from './lib/components/CommandPalette.svelte'
  import NewConcept from './lib/components/NewConcept.svelte'
  import Pane from './lib/components/Pane.svelte'
  import QuickOpen from './lib/components/QuickOpen.svelte'
  import Sidebar from './lib/components/Sidebar.svelte'
  import ThemeButton from './lib/components/ThemeButton.svelte'
  import Welcome from './lib/components/Welcome.svelte'
  import { setRatio, type Divider } from './lib/layout'
  import { basename, dirname, isMarkdown, isUnder, relative } from './lib/paths'
  import { settings } from './lib/settings.svelte'
  import { titles } from './lib/titles.svelte'

  const w = createWindow()
  const { ui, panes, workspace, opener, roots, files, tags, okf, problems, toasts } = w
  const { tree, index, notes, search } = workspace

  // Development builds: tests drive the window directly (its right-click menus are native).
  if (import.meta.env.DEV) window.__quire = w

  onMount(() => {
    const stop = w.listen()
    void w.start()
    return stop
  })

  // ---------- where the window's controls go ----------

  /** The theme button lives in the sidebar's status bar; without the sidebar, in the bottom-right pane's (or the top-right header). */
  const themeInSidebar = $derived(ui.sidebarVisible && !w.isEmpty)
  const themeInStatus = $derived.by(() => {
    if (themeInSidebar) return null
    const owner = panes.order.find((id) => panes.cornerOf(id).bottomRight)
    const p = owner ? panes.states.get(owner) : undefined
    return owner && settings.current.statusBar && p?.file && !p.graph ? owner : null
  })

  // ---------- resizing ----------

  /** Drag `e`'s pointer until release, calling `move` (with a body class for the cursor). */
  function trackPointer(cursor: string, move: (ev: PointerEvent) => void) {
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.classList.remove(cursor)
    }
    document.body.classList.add(cursor)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  function startResize(e: PointerEvent) {
    const [startX, startW] = [e.clientX, ui.sidebarWidth]
    trackPointer('resizing', (ev) => (ui.sidebarWidth = Math.max(180, Math.min(520, startW + ev.clientX - startX))))
  }

  function startSplitDrag(e: PointerEvent, d: Divider) {
    const box = (e.currentTarget as HTMLElement).parentElement!.getBoundingClientRect()
    trackPointer(d.dir === 'row' ? 'resizing' : 'resizing-v', (ev) => {
      const ratio =
        d.dir === 'row' ? (ev.clientX - box.left - d.rect.x * box.width) / (d.rect.w * box.width) : (ev.clientY - box.top - d.rect.y * box.height) / (d.rect.h * box.height)
      panes.layout = setRatio(panes.layout, d.id, Math.max(0.12, Math.min(0.88, ratio)))
    })
  }

  // ---------- dragging a note from the sidebar onto a pane or a folder ----------

  type Side = 'left' | 'right' | 'top' | 'bottom' | 'center'
  type DropZone = { pane: string; side: Side; rect: { left: number; top: number; width: number; height: number } }
  const SIDE_LABEL: Record<Side, string> = {
    center: 'Open here',
    left: 'Open to the left',
    right: 'Open to the right',
    top: 'Open above',
    bottom: 'Open below',
  }
  let panesEl: HTMLDivElement
  let fileDrag = $state<{ path: string; x: number; y: number; zone: DropZone | null; folder: string | null; link: string | null } | null>(null)

  /** The pane (and which part of it) under (x, y). */
  function zoneAt(x: number, y: number): DropZone | null {
    if (!panesEl || w.isEmpty) return null
    const box = panesEl.getBoundingClientRect()
    for (const [id, r] of panes.computed.panes) {
      const rect = { left: r.x * box.width, top: r.y * box.height, width: r.w * box.width, height: r.h * box.height }
      const lx = x - box.left - rect.left
      const ly = y - box.top - rect.top
      if (lx < 0 || ly < 0 || lx > rect.width || ly > rect.height) continue
      const d: Record<Exclude<Side, 'center'>, number> = { left: lx / rect.width, right: 1 - lx / rect.width, top: ly / rect.height, bottom: 1 - ly / rect.height }
      const [nearest, dist] = (Object.entries(d) as [Exclude<Side, 'center'>, number][]).sort((a, b) => a[1] - b[1])[0]
      const side: Side = dist < 0.25 ? nearest : 'center'
      const half = { ...rect }
      if (side === 'left' || side === 'right') half.width = rect.width / 2
      if (side === 'right') half.left = rect.left + rect.width / 2
      if (side === 'top' || side === 'bottom') half.height = rect.height / 2
      if (side === 'bottom') half.top = rect.top + rect.height / 2
      return { pane: id, side, rect: half }
    }
    return null
  }

  /** The folder a sidebar item dragged to (x, y) would move into, if it can go there. */
  function folderAt(x: number, y: number, path: string): string | null {
    const { opened } = workspace
    if (!opened || !(opened === path || isUnder(path, opened))) return null
    const el = document.elementFromPoint(x, y)
    if (!el?.closest('.sidebar .tree')) return null
    const row = el.closest<HTMLElement>('.tree-row')
    let dir: string | null = null
    if (!row) dir = opened
    else if (row.dataset.path) dir = row.classList.contains('dir') ? row.dataset.path : dirname(row.dataset.path)
    if (!dir || dir === dirname(path) || dir === path || isUnder(dir, path)) return null
    return dir
  }

  /**
   * Drag a sidebar item: a note onto a pane opens it there; a note or folder onto a
   * folder in the tree moves it (hovering a closed folder opens it).
   */
  function startFileDrag(path: string, e: PointerEvent, isDir = false) {
    if (e.button !== 0 || (w.isEmpty && !workspace.root)) return
    const [sx, sy] = [e.clientX, e.clientY]
    let started = false
    let spring = 0
    let springDir: string | null = null
    const move = (ev: PointerEvent) => {
      if (!started) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return
        started = true
        document.body.classList.add('file-dragging')
      }
      const folder = folderAt(ev.clientX, ev.clientY, path)
      tree.dropTarget = folder
      if (folder !== springDir) {
        clearTimeout(spring)
        springDir = folder
        if (folder && folder !== workspace.opened && !tree.expanded.has(folder)) spring = window.setTimeout(() => tree.expanded.has(folder) || tree.toggle(folder), 700)
      }
      let zone = folder || isDir ? null : zoneAt(ev.clientX, ev.clientY)
      // The middle of a note being edited: drop inserts a link there (edges still split).
      const link = zone?.side === 'center' && !!panes.views[zone.pane]?.dragOver(ev.clientX, ev.clientY) ? zone.pane : null
      if (link) zone = null
      fileDrag = { path, x: ev.clientX, y: ev.clientY, zone, folder, link }
    }
    const end = (drop: boolean) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('keydown', key, true)
      document.body.classList.remove('file-dragging')
      clearTimeout(spring)
      tree.dropTarget = null
      if (!started) return
      // Swallow the click that may follow the drag (released over the same row, say).
      const stop = (ev: Event) => {
        ev.stopPropagation()
        ev.preventDefault()
      }
      window.addEventListener('click', stop, { capture: true, once: true })
      setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 0)
      const drag = fileDrag
      fileDrag = null
      if (!drop || !drag) return
      if (drag.folder) void files.move(entryFor(path, isDir), drag.folder)
      else if (drag.link) panes.views[drag.link]?.dropNoteLink(path, drag.x, drag.y)
      else if (drag.zone) void dropFile(path, drag.zone)
    }
    const up = () => end(true)
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return
      ev.preventDefault()
      end(false)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('keydown', key, true)
  }

  async function dropFile(path: string, z: DropZone) {
    panes.activeId = z.pane
    if (z.side === 'center') return void (await panes.views[z.pane]?.load(path))
    await panes.split(z.side === 'left' || z.side === 'right' ? 'right' : 'down', path, undefined, z.side === 'left' || z.side === 'top')
  }

  const COPY = { markdown: 'copy_markdown', rich: 'copy_rich', context: 'copy_context_note', related: 'copy_context_related' } as const
</script>

<div class="app" class:dragging={ui.dragging} style:--sidebar-width="{ui.sidebarWidth}px">
  {#if ui.sidebarVisible && !w.isEmpty}
    <Sidebar
      {tree}
      {index}
      mode={ui.sidebarMode}
      outline={panes.active.outline}
      activeHeading={panes.active.activeHeading}
      activeFile={panes.active.file}
      onmode={(m) => (ui.sidebarMode = m)}
      onopen={opener.fromSidebar}
      oncontext={files.entryMenu}
      onrename={files.rename}
      onnewnote={() => files.newNote(workspace.opened)}
      onrootcontext={files.rootMenu}
      onheading={(id) => panes.view().scrollToAnchor(id)}
      onopenfolder={() => opener.chooseFolder()}
      {search}
      tags={notes.tagCounts()}
      types={notes.typeCounts()}
      lifecycle={notes.lifecycle()}
      onsearchopen={w.openSearchMatch}
      ontagmenu={(tag) => void tags.menu(tag)}
      onrenametag={(from, to) => void tags.rename(from, to)}
      ondragfile={startFileDrag}
      appearance={ui.appearance}
      ontheme={ui.cycleAppearance}
      onsettings={() => void openSettings()}
      problems={problems.list}
      checkingProblems={problems.checking}
      onproblem={(p, e) => void problems.open(p, e)}
      onfixproblem={(p) => void problems.fix(p)}
      onfixindexes={() => void okf.updateIndexes()}
      renderPreview={(path) => panes.view()?.previewHtml(path) ?? Promise.resolve(null)}
      onquicklook={(path) => panes.view()?.quickLookNote(path)}
    />
    <div class="resizer" role="separator" aria-orientation="vertical" onpointerdown={startResize}></div>
  {/if}

  <main class="main">
    {#snippet sidebarToggle()}
      <button class="icon-btn" title="Toggle sidebar (⌘\)" aria-label="Toggle sidebar" onclick={() => (ui.sidebarVisible = !ui.sidebarVisible)}>
        <svg viewBox="0 0 16 16" width="15" height="15"><rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2" fill="none" stroke="currentColor" stroke-width="1.3" /><path d="M6 3v10" stroke="currentColor" stroke-width="1.3" /></svg>
      </button>
    {/snippet}
    {#snippet themeButton()}
      <ThemeButton mode={ui.appearance} onclick={ui.cycleAppearance} />
    {/snippet}

    <div class="panes" class:hidden={w.isEmpty} bind:this={panesEl}>
      {#each panes.order as id (id)}
        {@const r = panes.computed.panes.get(id)!}
        {@const corner = panes.cornerOf(id)}
        {@const pane = panes.states.get(id)!}
        <div class="pane-slot" style:left="{r.x * 100}%" style:top="{r.y * 100}%" style:width="{r.w * 100}%" style:height="{r.h * 100}%">
          <Pane
            bind:this={() => panes.views[id], (view) => (panes.views[id] = view)}
            {pane}
            root={workspace.root}
            {index}
            zoom={ui.zoom}
            readable={ui.readable}
            active={id === panes.activeId}
            multiple={panes.order.length > 1}
            leading={corner.topLeft ? sidebarToggle : undefined}
            trailing={corner.topRight && !themeInStatus && !themeInSidebar ? themeButton : undefined}
            status={themeInStatus === id ? themeButton : undefined}
            backlinks={notes.backlinksFor(pane.file)}
            {notes}
            onbacklink={w.openBacklink}
            onedit={(path, text) => {
              for (const p of panes.showing(path)) if (p.id !== id) panes.views[p.id]?.liveUpdate(text)
            }}
            onheadingrename={files.headingRenamed}
            ontag={tags.show}
            onfocus={() => (panes.activeId = id)}
            onopen={(path, where, anchor) => panes.open(path, where, anchor)}
            onloaded={(path) => opener.loaded(id, path)}
            onsplit={(dir) => {
              panes.activeId = id
              void panes.split(dir)
            }}
            onclose={() => void panes.close(id)}
            oncopy={(what) => {
              panes.activeId = id
              void w.handlers[COPY[what]]()
            }}
          />
        </div>
      {/each}
      {#each panes.computed.dividers as d (d.id)}
        <div
          class="pane-divider {d.dir}"
          role="separator"
          aria-orientation={d.dir === 'row' ? 'vertical' : 'horizontal'}
          style:left="{(d.dir === 'row' ? d.rect.x + d.rect.w * d.ratio : d.rect.x) * 100}%"
          style:top="{(d.dir === 'row' ? d.rect.y : d.rect.y + d.rect.h * d.ratio) * 100}%"
          style:width={d.dir === 'row' ? undefined : `${d.rect.w * 100}%`}
          style:height={d.dir === 'row' ? `${d.rect.h * 100}%` : undefined}
          onpointerdown={(e) => startSplitDrag(e, d)}
        ></div>
      {/each}
      {#if fileDrag?.zone}
        {@const z = fileDrag.zone}
        <div class="drop-zone" style:left="{z.rect.left}px" style:top="{z.rect.top}px" style:width="{z.rect.width}px" style:height="{z.rect.height}px">
          <span class="drop-zone-label">{SIDE_LABEL[z.side]}</span>
        </div>
      {/if}
    </div>

    {#if w.isEmpty}
      <div class="welcome-theme">{@render themeButton()}</div>
      <Welcome
        recent={opener.recent}
        onopenfile={() => opener.chooseFile()}
        onopenfolder={() => opener.chooseFolder()}
        onrecent={(r, e) => opener.openRecent(r, e.metaKey)}
        onremoverecent={(r) => removeRecent(r.path)}
        onclearrecent={clearRecent}
        onsettings={() => void openSettings()}
      />
    {/if}
  </main>

  {#if okf.newConceptDir}
    {@const dir = okf.newConceptDir}
    <NewConcept
      types={notes.typeCounts().map((t) => t.type)}
      folder={workspace.root ? relative(workspace.root, dir) || basename(workspace.root) : basename(dir)}
      actor={okf.actor()}
      oncreate={(c) => okf.createConcept(c)}
      onclose={() => (okf.newConceptDir = null)}
    />
  {/if}
  {#if okf.preview}
    <ChangesPreview {...okf.preview} onapply={() => void okf.preview?.apply()} onclose={() => (okf.preview = null)} />
  {/if}

  {#if ui.quickOpen}
    <QuickOpen
      files={workspace.sidebarFiles}
      root={workspace.root}
      onclose={() => (ui.quickOpen = false)}
      onpick={(p, where) => {
        ui.quickOpen = false
        void panes.open(p, where)
      }}
    />
  {/if}

  {#if ui.palette}
    <CommandPalette commands={w.paletteEntries()} onclose={() => (ui.palette = false)} />
  {/if}

  {#if roots.shown}
    {@const o = roots.shown}
    {@const many = o.options.length > 1}
    <div class="root-offer" role="region" aria-label="Open a larger folder">
      <p>
        <strong title={o.base}>{basename(o.base)}</strong> is inside {#each o.options as opt, i (opt.path)}{i ? ', in ' : ''}{ENCLOSING[opt.kind].the} <strong title={opt.path}>{basename(opt.path)}</strong>{/each}.
      </p>
      <div class="root-offer-actions">
        {#each o.options as opt, i (opt.path)}
          <button class="btn" class:primary={i === 0} onclick={() => void roots.accept(opt.path)}>Open {many ? ENCLOSING[opt.kind].name + ' ' : ''}“{basename(opt.path)}”</button>
        {/each}
        <button class="btn" title="Always open the whole {ENCLOSING[o.options[0].kind].noun}" onclick={() => roots.dismiss('always')}>Always</button>
        <button class="btn" title="Don’t offer this again" onclick={() => roots.dismiss('never')}>Never</button>
      </div>
      <button class="root-offer-close" aria-label="Not now" title="Not now" onclick={() => roots.dismiss('later')}>×</button>
    </div>
  {/if}
  {#if toasts.current}
    <div class="toast" role="status">
      {toasts.current.msg}
      {#if toasts.current.undo}<button class="toast-action" onclick={() => void w.undo()}>Undo</button>{/if}
    </div>
  {/if}

  {#if fileDrag}
    <div class="drag-ghost" style:left="{fileDrag.x}px" style:top="{fileDrag.y}px">
      {isMarkdown(fileDrag.path) ? titles.of(fileDrag.path) : basename(fileDrag.path)}{#if fileDrag.folder}<span class="drag-dest">→ {basename(fileDrag.folder)}</span>{:else if fileDrag.link}<span class="drag-dest">Insert link</span>{/if}
    </div>
  {/if}

  {#if ui.dragging}
    <div class="drop-overlay"><div>Drop to open</div></div>
  {/if}
</div>
