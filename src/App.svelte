<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { SvelteMap } from 'svelte/reactivity'
  import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
  import { getCurrentWebview } from '@tauri-apps/api/webview'
  import { Menu } from '@tauri-apps/api/menu'
  import { message, open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog'
  import { exportHtml, preparePrint, richTextBlobs } from './lib/export'
  import { revealItemInDir } from '@tauri-apps/plugin-opener'

  import Sidebar, { type SidebarMode } from './lib/components/Sidebar.svelte'
  import CommandPalette, { type PaletteCommand } from './lib/components/CommandPalette.svelte'
  import { SearchState } from './lib/search.svelte'
  import { NoteIndexState, linkLabel } from './lib/notes.svelte'
  import { settings } from './lib/settings.svelte'
  import Pane from './lib/components/Pane.svelte'
  import QuickOpen from './lib/components/QuickOpen.svelte'
  import Welcome from './lib/components/Welcome.svelte'
  import { listen } from '@tauri-apps/api/event'
  import ThemeButton from './lib/components/ThemeButton.svelte'
  import {
    addRecent as storeRecent,
    applyAppearance,
    clearRecent,
    getAppearance,
    getRecent,
    exportPdf,
    makeDefaultApp,
    getLinkPreviewsAuto,
    printWindow,
    readText,
    writeTextFile,
    menuAction,
    openLocal,
    openSettings,
    saveSession,
    setLinkPreviewsAuto,
    removeRecent,
    openWindow,
    pathKind,
    resolvePath,
    setAppearance,
    setWindowEmpty,
    watchPaths,
    type Appearance,
    type Entry,
    type LineMatch,
    type Mention,
    type Recent,
    type SessionState,
    setUnsaved,
    createNote,
    createFolder,
    renamePath,
    movePath,
    folderStats,
    trashPath,
    replaceInLines,
  } from './lib/api'
  import { mover, planEdits } from './lib/relink'
  import { PaneState, lastScroll, type OpenWhere } from './lib/pane.svelte'
  import {
    computeLayout,
    isLayout,
    newId,
    paneOrder,
    remapIds,
    removePane,
    setRatio,
    single,
    splitPane,
    type Divider,
    type LayoutNode,
  } from './lib/layout'
  import { FileIndexState, TreeState } from './lib/workspace.svelte'
  import { MD_EXTS, basename, dirname, displayName, isMarkdown, isUnder, join } from './lib/paths'

  const win = getCurrentWebviewWindow()

  // ---------- persisted preferences ----------
  function pref<T>(key: string, fallback: T): T {
    try {
      const v = localStorage.getItem('quire:' + key)
      return v === null ? fallback : (JSON.parse(v) as T)
    } catch {
      return fallback
    }
  }
  function save(key: string, v: unknown) {
    try {
      localStorage.setItem('quire:' + key, JSON.stringify(v))
    } catch {
      /* ignore */
    }
  }

  // A single file opened from Finder / the command line starts without the sidebar,
  // without changing the saved preference (until the user shows it again).
  let sidebarAutoHidden = !!window.__QUIRE_INIT__?.hideSidebar
  let sidebarVisible = $state(sidebarAutoHidden ? false : pref('sidebarVisible', true))
  let sidebarWidth = $state(pref('sidebarWidth', 260))
  const MODES: SidebarMode[] = ['files', 'outline', 'search']
  const validMode = (m: unknown): SidebarMode => (MODES.includes(m as SidebarMode) ? (m as SidebarMode) : 'files')
  let sidebarMode = $state<SidebarMode>(validMode(pref('sidebarMode', 'files')))
  let zoom = $state(pref('zoom', 1))
  let readable = $state(pref('readable', true))
  /** Shared across windows; lives in the Rust side so File ▸ Open Recent can show it. */
  let recent = $state<Recent[]>([])
  let appearance = $state<Appearance>(window.__QUIRE_INIT__?.appearance ?? 'system')

  function cycleAppearance() {
    const order: Appearance[] = ['system', 'light', 'dark']
    void setAppearance(order[(order.indexOf(appearance) + 1) % order.length])
  }

  $effect(() => {
    const visible = sidebarVisible
    if (sidebarAutoHidden) {
      if (!visible) return
      sidebarAutoHidden = false
    }
    save('sidebarVisible', visible)
  })
  $effect(() => save('sidebarWidth', sidebarWidth))
  $effect(() => save('sidebarMode', sidebarMode))
  $effect(() => save('zoom', zoom))
  $effect(() => save('readable', readable))

  // ---------- workspace + panes ----------
  const tree = new TreeState()
  const index = new FileIndexState()
  let root = $state<string | null>(null)
  let quickOpen = $state(false)
  let palette = $state(false)
  let paletteLinkPreviews = $state(false)
  let dragging = $state(false)
  const notes = new NoteIndexState()
  const search = new SearchState(() => index.markdownFiles, notes)

  // ---------- toast ----------
  let toast = $state<string | null>(null)
  let toastTimer = 0
  function notify(msg: string) {
    toast = msg
    clearTimeout(toastTimer)
    toastTimer = window.setTimeout(() => (toast = null), 2600)
  }

  // ---------- print / export ----------

  function activeArticle(): HTMLElement | null {
    return active.file ? (view()?.article() ?? null) : null
  }

  const stemOf = (p: string) => basename(p).replace(/\.[^.]+$/, '')

  async function printNote() {
    const article = activeArticle()
    if (!article || !active.file) return
    preparePrint(article, stemOf(active.file))
    await tick()
    await printWindow()
  }

  async function exportNotePdf() {
    const article = activeArticle()
    if (!article || !active.file) return
    const path = await saveDialog({
      defaultPath: join(dirname(active.file), stemOf(active.file) + '.pdf'),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    })
    if (!path) return
    preparePrint(article, stemOf(active.file))
    await tick()
    await exportPdf(path)
    notify(`Exported ${basename(path)}`)
  }

  async function exportNoteHtml() {
    const article = activeArticle()
    if (!article || !active.file) return
    const path = await saveDialog({
      defaultPath: join(dirname(active.file), stemOf(active.file) + '.html'),
      filters: [{ name: 'HTML', extensions: ['html', 'htm'] }],
    })
    if (!path) return
    await writeTextFile(path, await exportHtml(article, stemOf(active.file)))
    notify(`Exported ${basename(path)}`)
  }

  async function copyRich() {
    const article = activeArticle()
    if (!article) return
    const { html, text } = await richTextBlobs(article)
    await navigator.clipboard.write([
      new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) }),
    ])
    notify('Copied note as rich text')
  }

  async function copyMarkdown() {
    if (!active.file) return
    await navigator.clipboard.writeText(await readText(active.file))
    notify('Copied note as Markdown')
  }

  const firstId = newId('pane')
  const panes = new SvelteMap<string, PaneState>([[firstId, new PaneState(firstId)]])
  const views: Record<string, Pane> = {}
  let layout = $state<LayoutNode>(single(firstId))
  let activeId = $state(firstId)

  const computed = $derived(computeLayout(layout))
  const order = $derived(paneOrder(layout))
  const active = $derived(panes.get(activeId)!)
  const openFiles = $derived([...new Set([...panes.values()].map((p) => p.file).filter((f): f is string => !!f))])
  const isEmpty = $derived(!root && openFiles.length === 0)

  /** The focused pane's component API. */
  const view = () => views[activeId]

  $effect(() => {
    const file = active?.file
    void win.setTitle(file ? basename(file) : root ? basename(root) : 'Quire')
  })

  $effect(() => {
    void setWindowEmpty(isEmpty)
  })

  $effect(() => {
    void watchPaths(root, openFiles)
  })

  function cornerOf(id: string) {
    const r = computed.panes.get(id)
    const top = !!r && r.y < 0.001
    const right = !!r && r.x + r.w > 0.999
    return { topLeft: top && r!.x < 0.001, topRight: top && right, bottomRight: right && !!r && r.y + r.h > 0.999 }
  }

  /** The theme button lives in the bottom-right pane's status bar; if that isn't showing, in the top-right header. */
  const themeInStatus = $derived.by(() => {
    const owner = order.find((id) => cornerOf(id).bottomRight)
    const p = owner ? panes.get(owner) : undefined
    return owner && settings.current.statusBar && p?.file && !p.graph ? owner : null
  })

  // ---------- pane operations ----------

  async function split(dir: 'right' | 'down', path?: string, anchor?: string, before = false) {
    const source = active
    const id = newId('pane')
    panes.set(id, new PaneState(id))
    layout = splitPane(layout, activeId, dir === 'right' ? 'row' : 'column', id, before)
    activeId = id
    await tick()
    const file = path ?? source?.file
    if (file) {
      const scrollTop = path ? undefined : views[source.id]?.getScroll()
      await views[id].load(file, { anchor, scrollTop })
    }
  }

  /**
   * Close a pane. With several, it goes away; the last one closes its note and,
   * per Settings, stays blank or returns the window to the start screen.
   * Returns false when there was nothing to close (so ⌘W closes the window).
   */
  /** Close a pane (or empty the last one). False if there was nothing to do here (close the window). */
  async function closePane(id: string): Promise<boolean> {
    if (order.length <= 1) {
      const toWelcome = settings.current.closeLastPane === 'welcome'
      if (!panes.get(id)?.file && !(toWelcome && root)) return false
      if (!(await views[id]?.confirmLeave())) return true
      views[id]?.clear()
      if (toWelcome) {
        void setRoot(null)
        search.query = ''
        search.result = null
      }
      return true
    }
    const i = order.indexOf(id)
    if (!layout || !removePane(layout, id)) return false
    if (!(await views[id]?.confirmLeave())) return true
    const next = layout ? removePane(layout, id) : null
    if (!next) return false
    layout = next
    panes.delete(id)
    delete views[id]
    if (activeId === id) {
      const remaining = paneOrder(next)
      activeId = remaining[Math.max(0, Math.min(i - 1, remaining.length - 1))]
    }
    return true
  }

  function focusPane(delta: number) {
    const i = order.indexOf(activeId)
    activeId = order[(i + delta + order.length) % order.length]
  }

  async function openIn(path: string, where: OpenWhere, anchor?: string) {
    if (where === 'tab') await openWindow({ folder: root, file: path, anchor, tab: true })
    else if (where === 'window') await openWindow({ folder: root, file: path, anchor, tab: false })
    else if (where === 'right' || where === 'down') await split(where, path, anchor)
    else await view().load(path, { anchor })
  }

  function startSplitDrag(e: PointerEvent, d: Divider) {
    const container = (e.currentTarget as HTMLElement).parentElement!.getBoundingClientRect()
    const move = (ev: PointerEvent) => {
      const ratio =
        d.dir === 'row'
          ? (ev.clientX - container.left - d.rect.x * container.width) / (d.rect.w * container.width)
          : (ev.clientY - container.top - d.rect.y * container.height) / (d.rect.h * container.height)
      layout = setRatio(layout, d.id, Math.max(0.12, Math.min(0.88, ratio)))
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.classList.remove('resizing', 'resizing-v')
    }
    document.body.classList.add(d.dir === 'row' ? 'resizing' : 'resizing-v')
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  function addRecent(path: string, kind: Recent['kind']) {
    if (recent[0]?.path === path && recent[0]?.kind === kind) return
    void storeRecent(path, kind)
  }

  // ---------- opening things ----------

  async function setRoot(path: string | null) {
    root = path
    tree.setRoot(path)
    index.clear()
    if (path) {
      addRecent(path, 'folder')
      await index.load(path, tree.showHidden).catch(() => {})
      notes.schedule(index, path, 0)
    } else notes.clear()
  }

  function onPaneLoaded(id: string, path: string) {
    addRecent(path, 'file')
    if (id === activeId) void tree.reveal(path)
  }

  async function autoOpenIndex() {
    if (!root || active.file) return
    const candidates = ['README.md', 'readme.md', 'Readme.md', 'index.md', 'INDEX.md']
    for (const c of candidates) {
      const p = join(root, c)
      if (index.files.includes(p)) {
        await view().load(p)
        return
      }
    }
  }

  async function loadRecent() {
    recent = await getRecent()
    // One-time move of recents kept in localStorage by earlier versions.
    const legacy = pref<Recent[] | null>('recent', null)
    if (legacy?.length) {
      for (const r of [...legacy].reverse()) await storeRecent(r.path, r.kind)
      try {
        localStorage.removeItem('quire:recent')
      } catch {
        /* ignore */
      }
    }
  }

  async function openRecent(r: Recent, newTab: boolean) {
    if ((await pathKind(r.path)) === 'missing') {
      await removeRecent(r.path)
      return
    }
    await (r.kind === 'folder' ? openFolderSmart(r.path, newTab) : openFileSmart(r.path, newTab))
  }

  /** Open a file from a dialog / drop / recents: reuse this window when it makes sense. */
  async function openFileSmart(path: string, newTab = false) {
    if (newTab) {
      await openWindow({ folder: root && isUnder(path, root) ? root : dirname(path), file: path, tab: true })
    } else if (root && isUnder(path, root)) {
      await view().load(path)
    } else if (isEmpty) {
      await setRoot(dirname(path))
      await view().load(path)
    } else {
      await openWindow({ folder: dirname(path), file: path, tab: true })
    }
  }

  async function openFolderSmart(path: string, newTab = false) {
    if (isEmpty && !newTab) {
      await setRoot(path)
      sidebarVisible = true
      sidebarMode = 'files'
      await autoOpenIndex()
    } else {
      await openWindow({ folder: path, tab: true })
    }
  }

  async function chooseFile() {
    const picked = await openDialog({
      multiple: false,
      directory: false,
      defaultPath: root ?? undefined,
      filters: [{ name: 'Markdown', extensions: [...MD_EXTS] }],
    })
    if (typeof picked === 'string') await openFileSmart(await resolvePath(picked))
  }

  async function chooseFolder() {
    const picked = await openDialog({ multiple: false, directory: true, defaultPath: root ?? undefined })
    if (typeof picked === 'string') await openFolderSmart(await resolvePath(picked))
  }

  function openFromSidebar(path: string, e: MouseEvent) {
    if (e.metaKey) void openIn(path, 'tab')
    else if (e.altKey) void openIn(path, 'right')
    else if (path !== active.file) void view().load(path)
  }

  // ---------- new / rename / trash ----------

  /** Where a new note goes: the active note's folder (inside the open folder), else the folder. */
  function newNoteDir(): string | null {
    const f = active?.file
    if (f && (!root || isUnder(f, root))) return dirname(f)
    return root
  }

  async function refreshFiles() {
    await tree.refresh()
    if (root) {
      await index.load(root, tree.showHidden)
      notes.schedule(index, root, 0)
    }
  }

  /** Make "Untitled.md", open it for editing, and let you name it in the sidebar. */
  async function newNote(dir = newNoteDir()) {
    if (!dir) return
    let path: string
    try {
      path = await createNote(dir)
    } catch (e) {
      return notify(`Couldn’t create a note: ${e}`)
    }
    if (root && isUnder(path, root)) {
      await tree.reveal(path)
      await refreshFiles()
      sidebarVisible = true
      sidebarMode = 'files'
    }
    active.source = true
    await view().load(path)
    if (root && isUnder(path, root)) tree.renaming = path
    else view().focusEditor()
  }

  async function newFolder(dir: string | null = root) {
    if (!dir) return
    try {
      const path = await createFolder(dir)
      tree.made.add(path)
      await tree.reveal(path)
      await refreshFiles()
      tree.renaming = path
    } catch (e) {
      notify(`Couldn’t create a folder: ${e}`)
    }
  }

  /** Point panes (and their history) at a file or folder's new location. */
  function moved(from: string, to: string) {
    const map = (p: string) => (p === from ? to : isUnder(p, from) ? to + p.slice(from.length) : p)
    for (const p of panes.values()) {
      if (p.file) p.file = map(p.file)
      for (const h of p.history) h.path = map(h.path)
    }
    for (const [k, v] of [...lastScroll]) {
      const m = map(k)
      if (m !== k) {
        lastScroll.delete(k)
        lastScroll.set(m, v)
      }
    }
    if (tree.expanded.has(from)) {
      tree.expanded.delete(from)
      tree.expanded.add(to)
    }
    if (tree.made.delete(from)) tree.made.add(to)
  }

  async function renameEntry(entry: Entry, name: string | null) {
    const wasNew = tree.renaming === entry.path && !entry.is_dir && active?.file === entry.path && active.source
    tree.renaming = null
    if (name !== null) {
      try {
        const to = await renamePath(entry.path, name, true)
        if (to !== entry.path) await relocate(entry, to, 'Rename', () => renamePath(entry.path, name))
      } catch (e) {
        notify(String(e))
      }
    }
    if (wasNew) view().focusEditor()
  }

  /** Move a note or folder into another folder (from the sidebar, or File › Move To…). */
  async function moveEntry(entry: Entry, dir: string) {
    const to = join(dir, entry.name)
    if (to === entry.path || dirname(entry.path) === dir) return
    if (dir === entry.path || isUnder(dir, entry.path)) return notify('A folder can’t be moved into itself.')
    try {
      await relocate(entry, to, 'Move', () => movePath(entry.path, dir))
    } catch (e) {
      notify(String(e))
    }
  }

  async function chooseMoveTarget(entry: Entry) {
    const dir = await openDialog({ directory: true, defaultPath: root ?? dirname(entry.path), title: `Move “${entryName(entry)}” To`, canCreateDirectories: true })
    if (typeof dir === 'string') await moveEntry(entry, dir)
  }

  const entryName = (e: Entry) => (e.is_dir ? e.name : displayName(e.name))
  const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`
  /** "12 files, including 3 hidden ones" / "2 hidden files". */
  const folderContents = ({ files, hidden }: { files: number; hidden: number }) =>
    hidden === files ? plural(files, 'hidden file') : hidden ? `${plural(files, 'file')}, including ${hidden} hidden` : plural(files, 'file')

  /**
   * Rename or move `entry` to `to` (by `run`), keeping links to it — and relative links
   * inside it — working, per Settings › Editing › Update links. Asks first whenever more
   * than one file would change.
   */
  async function relocate(entry: Entry, to: string, verb: 'Rename' | 'Move', run: () => Promise<string>) {
    const from = entry.path
    const inside = (p: string) => p === from || isUnder(p, from)
    const mode = settings.current.updateLinks
    const stats = entry.is_dir ? await folderStats(from) : { files: 1, hidden: 0 }
    const links = notes.linksTouching(inside)
    const resolve = (t: string, f: string) => index.resolve(t, f, root)
    const dirtyOld = [...panes.values()].filter((p) => p.dirty && p.file).map((p) => p.file!)

    const plan = (dest: string) => {
      const map = mover(from, dest)
      const dirty = new Set(dirtyOld.map(map))
      const all = planEdits(links, from, dest, root, resolve)
      const edits = all.filter((e) => !dirty.has(e.path))
      return { edits, skipped: all.length - edits.length, others: new Set(edits.map((e) => e.path).filter((p) => !(p === dest || isUnder(p, dest)))) }
    }
    let { edits, skipped, others } = plan(to)
    let update = mode !== 'never' && edits.length > 0

    // More than one file affected: moving several, or links in other notes changing (or breaking).
    if (stats.files > 1 || others.size > 0) {
      const target = verb === 'Rename' ? `“${entry.is_dir ? basename(to) : displayName(basename(to))}”` : `“${basename(dirname(to)) || dirname(to)}”`
      const title = verb === 'Rename' ? `Rename “${entryName(entry)}” to ${target}?` : `Move “${entryName(entry)}” to ${target}?`
      const files = new Set(edits.map((e) => e.path)).size
      const lines = [
        entry.is_dir && stats.files ? `The folder contains ${folderContents(stats)}.` : '',
        edits.length
          ? mode === 'never'
            ? `${plural(edits.length, 'link')} in ${plural(files, 'note')} will stop working (Settings › Editing › Update links is off).`
            : mode === 'always'
              ? `${plural(edits.length, 'link')} in ${plural(files, 'note')} will be updated to match.`
              : `${plural(edits.length, 'link')} in ${plural(files, 'note')} need updating to keep working.`
          : '',
        skipped ? `${plural(skipped, 'link')} in notes with unsaved changes can’t be updated.` : '',
      ].filter(Boolean)
      const choose = mode === 'ask' && edits.length > 0
      const answer = await message(lines.join('\n\n') || 'This affects more than one file.', {
        title,
        kind: 'info',
        buttons: choose ? { yes: `${verb} and Update Links`, no: `${verb} Only`, cancel: 'Cancel' } : { ok: verb, cancel: 'Cancel' },
      })
      if (answer === `${verb} Only`) update = false
      else if (answer !== verb && answer !== `${verb} and Update Links` && answer !== 'Ok' && answer !== 'Yes') return
    }

    const real = await run()
    if (real === from) return
    if (real !== to) ({ edits, skipped, others } = plan(real))
    moved(from, real)
    if (root && isUnder(real, root)) await tree.reveal(real)
    await refreshFiles()
    if (!update || !edits.length) {
      if (skipped && mode !== 'never') notify('Links in notes with unsaved changes weren’t updated')
      return
    }
    try {
      await replaceInLines(edits)
      await refreshFiles()
      const files = new Set(edits.map((e) => e.path)).size
      notify(`Updated ${plural(edits.length, 'link')} in ${plural(files, 'note')}${skipped ? ` (${skipped} skipped: unsaved changes)` : ''}`)
    } catch (e) {
      notify(`Couldn’t update links: ${e}`)
    }
  }

  function startRename(path: string) {
    if (!root || !isUnder(path, root)) return
    sidebarVisible = true
    sidebarMode = 'files'
    void tree.reveal(path).then(() => (tree.renaming = path))
  }

  async function trashEntry(entry: Entry) {
    const hit = (p: string | null) => !!p && (p === entry.path || isUnder(p, entry.path))
    // Counted on disk: a folder that looks empty in the sidebar may still hold hidden or non-note files.
    const stats = entry.is_dir ? await folderStats(entry.path) : null
    const linking = new Set(notes.linksTouching(hit).filter((l) => hit(l.to) && !hit(l.from)).map((l) => l.from))
    const unsaved = [...new Set([...panes.values()].filter((p) => p.dirty && hit(p.file)).map((p) => p.file!))]
    if ((stats && stats.files > 0) || linking.size || unsaved.length) {
      const lines = [
        stats?.files ? `The folder contains ${folderContents(stats)}.` : '',
        linking.size ? `${plural(linking.size, 'other note')} ${linking.size === 1 ? 'links' : 'link'} to ${entry.is_dir ? 'notes in it' : 'it'}; those links will show as missing.` : '',
        unsaved.length ? `Unsaved changes to ${unsaved.length === 1 ? `“${displayName(basename(unsaved[0]))}”` : plural(unsaved.length, 'note')} will be lost.` : '',
      ].filter(Boolean)
      const answer = await message(lines.join('\n\n'), {
        title: `Move “${entryName(entry)}” to the Trash?`,
        kind: 'warning',
        buttons: { ok: 'Move to Trash', cancel: 'Cancel' },
      })
      if (answer !== 'Move to Trash' && answer !== 'Ok') return
    }
    try {
      await trashPath(entry.path)
    } catch (e) {
      return notify(`Couldn’t move to the Trash: ${e}`)
    }
    for (const id of order) if (hit(panes.get(id)?.file ?? null)) views[id]?.clear()
    tree.made.delete(entry.path)
    await refreshFiles()
    notify(`Moved “${entryName(entry)}” to the Trash`)
  }

  async function rootContext() {
    if (!root) return
    const menu = await Menu.new({
      items: [
        { id: 'new', text: 'New Note', action: () => newNote(root) },
        { id: 'folder', text: 'New Folder', action: () => newFolder(root) },
        { item: 'Separator' as const },
        { id: 'reveal', text: 'Reveal in Finder', action: () => revealItemInDir(root!) },
      ],
    })
    await menu.popup()
  }

  async function sidebarContext(entry: Entry) {
    const sep = { item: 'Separator' as const }
    const edit = [
      sep,
      ...(entry.is_dir
        ? [
            { id: 'new', text: 'New Note in Folder', action: () => newNote(entry.path) },
            { id: 'folder', text: 'New Folder', action: () => newFolder(entry.path) },
          ]
        : [{ id: 'new', text: 'New Note', action: () => newNote(dirname(entry.path)) }]),
      sep,
      { id: 'rename', text: 'Rename…', action: () => startRename(entry.path) },
      { id: 'move', text: 'Move To…', action: () => chooseMoveTarget(entry) },
      { id: 'trash', text: 'Move to Trash', action: () => trashEntry(entry) },
    ]
    const items = entry.is_dir
      ? [
          { id: 'tab', text: 'Open Folder in New Tab', action: () => openWindow({ folder: entry.path, tab: true }) },
          { id: 'win', text: 'Open Folder in New Window', action: () => openWindow({ folder: entry.path, tab: false }) },
        ]
      : [
          { id: 'open', text: 'Open', action: () => view().load(entry.path) },
          { id: 'right', text: 'Open to the Right', action: () => openIn(entry.path, 'right') },
          { id: 'down', text: 'Open Below', action: () => openIn(entry.path, 'down') },
          { id: 'tab', text: 'Open in New Tab', action: () => openWindow({ folder: root, file: entry.path, tab: true }) },
          { id: 'win', text: 'Open in New Window', action: () => openWindow({ folder: root, file: entry.path, tab: false }) },
          { id: 'ext', text: 'Open in Default App', action: () => openLocal(entry.path) },
        ]
    const menu = await Menu.new({
      items: [
        ...items,
        { item: 'Separator' as const },
        { id: 'reveal', text: 'Reveal in Finder', action: () => revealItemInDir(entry.path) },
        { id: 'copy', text: 'Copy Path', action: () => navigator.clipboard.writeText(entry.path) },
        ...edit,
      ],
    })
    await menu.popup()
  }

  // ---------- menu commands ----------

  async function command(id: string) {
    switch (id) {
      case 'new_tab':
        return openWindow({ folder: root, tab: true })
      case 'open_file':
        return chooseFile()
      case 'open_folder':
        return chooseFolder()
      case 'quick_open':
        // No folder to search: ⌘O opens a file, as in other apps.
        if (root) quickOpen = true
        else await chooseFile()
        return
      case 'reveal':
        if (active.file || root) await revealItemInDir((active.file ?? root)!)
        return
      case 'open_external':
        if (active.file) await openLocal(active.file)
        return
      case 'find':
        return view().openFind()
      case 'find_next':
        return view().findNext(1)
      case 'find_prev':
        return view().findNext(-1)
      case 'find_in_files': {
        if (!root) return
        const sel = window.getSelection()?.toString().trim()
        if (sel && !sel.includes('\n') && sel.length < 200) {
          search.query = sel
          void search.run()
        }
        sidebarVisible = true
        sidebarMode = 'search'
        search.focusRequest++
        return
      }
      case 'toggle_source':
        return view()?.toggleSource()
      case 'save':
        return view()?.flushSave()
      case 'new_note':
        return newNote()
      case 'new_folder':
        return newFolder()
      case 'rename_note':
        if (active.file) startRename(active.file)
        return
      case 'move_note':
        if (active.file) await chooseMoveTarget({ name: basename(active.file), path: active.file, is_dir: false })
        return
      case 'trash_note':
        if (active.file) await trashEntry({ name: basename(active.file), path: active.file, is_dir: false })
        return
      case 'toggle_graph':
        if (root) view()?.toggleGraph()
        return
      case 'print':
        return printNote()
      case 'export_pdf':
        return exportNotePdf().catch((e) => notify(`Export failed: ${e}`))
      case 'export_html':
        return exportNoteHtml().catch((e) => notify(`Export failed: ${e}`))
      case 'copy_rich':
        return copyRich().catch((e) => notify(`Copy failed: ${e}`))
      case 'copy_markdown':
        return copyMarkdown().catch((e) => notify(`Copy failed: ${e}`))
      case 'command_palette':
        paletteLinkPreviews = await getLinkPreviewsAuto()
        quickOpen = false
        palette = true
        return
      case 'split_right':
        return split('right')
      case 'split_down':
        return split('down')
      case 'focus_next_pane':
        return focusPane(1)
      case 'focus_prev_pane':
        return focusPane(-1)
      case 'close':
        if (!(await closePane(activeId))) await win.close()
        return
      case 'toggle_sidebar':
        sidebarVisible = !sidebarVisible
        return
      case 'show_files':
        sidebarVisible = true
        sidebarMode = 'files'
        return
      case 'show_outline':
        sidebarVisible = true
        sidebarMode = 'outline'
        return
      case 'zoom_in':
        zoom = Math.min(2.4, +(zoom + 0.1).toFixed(2))
        return
      case 'zoom_out':
        zoom = Math.max(0.6, +(zoom - 0.1).toFixed(2))
        return
      case 'zoom_reset':
        zoom = 1
        return
      case 'toggle_width':
        readable = !readable
        return
      case 'toggle_hidden':
        tree.showHidden = !tree.showHidden
        await tree.refresh()
        if (root) await index.load(root, tree.showHidden)
        return
      case 'reload':
        if (root) {
          await tree.refresh()
          await index.load(root, tree.showHidden)
          notes.schedule(index, root, 0)
        }
        await Promise.all(order.map((id) => views[id]?.rerender(true)))
        return
      case 'back':
        return view().go(-1)
      case 'forward':
        return view().go(1)
    }
  }

  // ---------- find in files ----------

  async function openSearchMatch(path: string, m: LineMatch, nth: number, e: MouseEvent) {
    const [a, b] = m.ranges[0] ?? [0, 0]
    const text = m.text.slice(a, b)
    if (e.metaKey) return openIn(path, 'tab')
    if (e.altKey) await openIn(path, 'right')
    else if (path !== active.file) await view().load(path)
    if (text) await view().revealText(text, m.text, nth, m.line)
  }

  // ---------- backlinks & tags ----------

  /** Open the note a backlink comes from, and highlight the link in it. */
  async function openBacklink(from: string, m: Mention, e: MouseEvent) {
    if (e.metaKey) return openIn(from, 'tab')
    if (e.altKey) await openIn(from, 'right')
    else if (from !== active.file) await view().load(from)
    const label = linkLabel(m.text.slice(m.start, m.end))
    if (label) await view().revealText(label, m.text, 0, m.line)
  }

  function showTag(tag: string) {
    if (!root) return
    sidebarVisible = true
    sidebarMode = 'search'
    search.searchTag(tag)
  }

  // ---------- command palette ----------

  /** Commands handled in this window; anything else goes to the native menu handler. */
  const LOCAL = new Set([
    'new_tab', 'open_file', 'open_folder', 'quick_open', 'reveal', 'open_external', 'find', 'find_next', 'find_prev',
    'find_in_files', 'split_right', 'split_down', 'focus_next_pane', 'focus_prev_pane', 'close', 'toggle_sidebar',
    'show_files', 'show_outline', 'zoom_in', 'zoom_out', 'zoom_reset', 'toggle_width', 'toggle_hidden', 'reload',
    'back', 'forward', 'toggle_source', 'save', 'new_note', 'new_folder', 'rename_note', 'move_note', 'trash_note', 'toggle_graph', 'print', 'export_pdf', 'export_html', 'copy_rich', 'copy_markdown',
  ])

  function paletteCommands(): PaletteCommand[] {
    const c = (group: string, id: string, label: string, shortcut?: string, extra: Partial<PaletteCommand> = {}): PaletteCommand => ({
      id,
      group,
      label,
      shortcut,
      run: () => (LOCAL.has(id) ? command(id) : menuAction(id)),
      ...extra,
    })
    const s = settings.current
    const toggle = (id: string, label: string, on: boolean, flip: () => unknown): PaletteCommand => ({ id, group: 'Settings', label, checked: on, run: flip })
    return [
      c('File', 'quick_open', 'Quick Open…', '⌘O'),
      c('File', 'open_file', 'Open File…', '⇧⌘O'),
      c('File', 'open_folder', 'Open Folder…', '⌥⌘O'),
      c('File', 'new_tab', 'New Tab', '⌘T'),
      c('File', 'new_window', 'New Window', '⌘N'),
      c('File', 'new_note', 'New Note', '⌥⌘N'),
      c('File', 'new_folder', 'New Folder'),
      c('File', 'rename_note', 'Rename Note…'),
      c('File', 'move_note', 'Move Note To…'),
      c('File', 'trash_note', 'Move Note to Trash'),
      c('File', 'print', 'Print…', '⌘P'),
      c('File', 'export_pdf', 'Export as PDF…'),
      c('File', 'export_html', 'Export as HTML…'),
      c('Edit', 'copy_rich', 'Copy Note as Rich Text', '⌥⇧⌘C'),
      c('Edit', 'copy_markdown', 'Copy Note as Markdown'),
      c('File', 'reveal', 'Reveal in Finder', '⌥⌘R'),
      c('File', 'open_external', 'Open in Default Editor', '⌘E'),
      c('File', 'close', 'Close Pane or Tab', '⌘W'),
      c('File', 'close_window', 'Close Window', '⇧⌘W'),
      c('File', 'recent_clear', 'Clear Recent Files'),
      c('Edit', 'find', 'Find in Note', '⌘F'),
      c('Edit', 'find_in_files', 'Find in Files', '⇧⌘F'),
      c('Edit', 'find_next', 'Find Next', '⌘G'),
      c('Edit', 'find_prev', 'Find Previous', '⇧⌘G'),
      c('View', 'toggle_sidebar', 'Toggle Sidebar', '⌘\\'),
      c('View', 'show_files', 'Show Files', '⇧⌘E'),
      c('View', 'show_outline', 'Show Outline', '⇧⌘L'),
      c('View', 'split_right', 'Split Right', '⌘D'),
      c('View', 'split_down', 'Split Down', '⌥⌘D'),
      c('View', 'zoom_in', 'Zoom In', '⌘+'),
      c('View', 'zoom_out', 'Zoom Out', '⌘−'),
      c('View', 'zoom_reset', 'Actual Size', '⌘0'),
      c('View', 'toggle_source', 'Edit Markdown', '⌥⌘U', { checked: active?.source }),
      c('View', 'toggle_graph', 'Graph View', '⌥⌘G', { checked: active?.graph }),
      c('View', 'toggle_width', 'Toggle Readable Width', '⌥⌘W', { checked: readable }),
      c('View', 'toggle_hidden', 'Show Hidden Files', '⇧⌘.', { checked: tree.showHidden }),
      c('View', 'reload', 'Reload', '⌘R'),
      c('Appearance', 'appearance_system', 'Use System Setting', undefined, { checked: appearance === 'system' }),
      c('Appearance', 'appearance_light', 'Light', undefined, { checked: appearance === 'light' }),
      c('Appearance', 'appearance_dark', 'Dark', undefined, { checked: appearance === 'dark' }),
      c('Appearance', 'appearance_toggle', 'Toggle Light/Dark', '⇧⌘D'),
      c('Settings', 'settings', 'Open Settings…', '⌘,', { run: () => openSettings() }),
      c('Settings', 'check_updates', 'Check for Updates…'),
      c('Settings', 'make_default', 'Make Quire the Default Markdown App', undefined, {
        run: () => makeDefaultApp().then(() => notify('Quire now opens Markdown files')).catch((e) => notify(String(e))),
      }),
      toggle('set_status', 'Status Bar', s.statusBar, () => settings.set('statusBar', !s.statusBar)),
      toggle('set_lp_hover', 'Link Previews: On Hover', s.linkPreview === 'hover', () => settings.set('linkPreview', 'hover')),
      toggle('set_lp_ql', 'Link Previews: Quick Look (Space)', s.linkPreview === 'quicklook', () => settings.set('linkPreview', 'quicklook')),
      toggle('set_lp_off', 'Link Previews: Off', s.linkPreview === 'off', () => settings.set('linkPreview', 'off')),
      toggle('set_wrap', 'Wrap Code', s.codeWrap, () => settings.set('codeWrap', !s.codeWrap)),
      toggle('set_autosave', 'Auto-save Edits', s.autoSave, () => settings.set('autoSave', !s.autoSave)),
      toggle('set_lines', 'Code Line Numbers', s.codeLineNumbers, () => settings.set('codeLineNumbers', !s.codeLineNumbers)),
      toggle('set_previews', 'Load Website Previews Automatically', paletteLinkPreviews, () => setLinkPreviewsAuto(!paletteLinkPreviews)),
      toggle('set_restore', 'Reopen Windows on Launch', s.restoreSession, () => settings.set('restoreSession', !s.restoreSession)),
      toggle('set_close_blank', 'Closing Last Pane: Keep Folder Open', s.closeLastPane === 'blank', () => settings.set('closeLastPane', 'blank')),
      toggle('set_close_welcome', 'Closing Last Pane: Show Start Screen', s.closeLastPane === 'welcome', () => settings.set('closeLastPane', 'welcome')),
      c('Go', 'back', 'Back', '⌘['),
      c('Go', 'forward', 'Forward', '⌘]'),
      c('Window', 'focus_next_pane', 'Focus Next Pane', '⌥⌘]'),
      c('Window', 'focus_prev_pane', 'Focus Previous Pane', '⌥⌘['),
      c('Window', 'tab_next', 'Show Next Tab', '⇧⌘]'),
      c('Window', 'tab_prev', 'Show Previous Tab', '⇧⌘['),
      c('Window', 'tab_detach', 'Move Tab to New Window'),
      c('Window', 'tab_merge', 'Merge All Windows'),
      c('Window', 'tab_bar', 'Show Tab Bar', '⇧⌘T'),
      c('Window', 'tab_overview', 'Show All Tabs', '⇧⌘\\'),
    ]
  }

  // ---------- drag a file from the sidebar onto a pane ----------

  type Side = 'left' | 'right' | 'top' | 'bottom' | 'center'
  type DropZone = { pane: string; side: Side; rect: { left: number; top: number; width: number; height: number } }
  let panesEl: HTMLDivElement
  let fileDrag = $state<{ path: string; x: number; y: number; zone: DropZone | null; folder: string | null } | null>(null)

  const SIDE_LABEL: Record<Side, string> = {
    center: 'Open here',
    left: 'Open to the left',
    right: 'Open to the right',
    top: 'Open above',
    bottom: 'Open below',
  }

  function zoneAt(x: number, y: number): DropZone | null {
    if (!panesEl || isEmpty) return null
    const box = panesEl.getBoundingClientRect()
    for (const [id, r] of computed.panes) {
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
    if (!root || !(root === path || isUnder(path, root))) return null
    const el = document.elementFromPoint(x, y)
    if (!el?.closest('.sidebar .tree')) return null
    const row = el.closest<HTMLElement>('.tree-row')
    let dir: string | null = null
    if (!row) dir = root
    else if (row.dataset.path) dir = row.classList.contains('dir') ? row.dataset.path : dirname(row.dataset.path)
    if (!dir || dir === dirname(path) || dir === path || isUnder(dir, path)) return null
    return dir
  }

  /**
   * Drag a sidebar item: a note onto a pane opens it there; a note or folder onto
   * a folder in the tree moves it (hovering a closed folder opens it).
   */
  function startFileDrag(path: string, e: PointerEvent, isDir = false) {
    if (e.button !== 0 || (isEmpty && !root)) return
    const sx = e.clientX
    const sy = e.clientY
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
        if (folder && folder !== root && !tree.expanded.has(folder)) spring = window.setTimeout(() => tree.expanded.has(folder) || tree.toggle(folder), 700)
      }
      const zone = folder || isDir ? null : zoneAt(ev.clientX, ev.clientY)
      fileDrag = { path, x: ev.clientX, y: ev.clientY, zone, folder }
    }
    const end = (drop: boolean) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('keydown', key, true)
      document.body.classList.remove('file-dragging')
      clearTimeout(spring)
      tree.dropTarget = null
      if (!started) return
      // Swallow the click that may follow the drag (e.g. released over the same row).
      const stop = (ev: Event) => {
        ev.stopPropagation()
        ev.preventDefault()
      }
      window.addEventListener('click', stop, { capture: true, once: true })
      setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 0)
      const zone = fileDrag?.zone
      const folder = fileDrag?.folder
      fileDrag = null
      if (!drop) return
      if (folder) void moveEntry({ name: basename(path), path, is_dir: isDir }, folder)
      else if (zone) void dropFile(path, zone)
    }
    const up = () => end(true)
    const key = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault()
        end(false)
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('keydown', key, true)
  }

  async function dropFile(path: string, z: DropZone) {
    activeId = z.pane
    if (z.side === 'center') {
      await views[z.pane]?.load(path)
      return
    }
    await split(z.side === 'left' || z.side === 'right' ? 'right' : 'down', path, undefined, z.side === 'left' || z.side === 'top')
  }

  // ---------- unsaved edits ----------

  // Tell the backend which notes have unsaved edits (window's edited dot; asks on close/quit).
  let lastUnsaved = ''
  $effect(() => {
    const files = [...new Set([...panes.values()].filter((p) => p.dirty && p.file).map((p) => p.file!))]
    const key = files.join('\n')
    if (key === lastUnsaved) return
    lastUnsaved = key
    void setUnsaved(files).catch(() => {})
  })

  // ---------- session (restore windows, tabs, panes on launch) ----------

  let restoring = true
  let saveTimer = 0

  function snapshot(): SessionState {
    return {
      root,
      sidebar: { visible: sidebarVisible, mode: sidebarMode },
      layout: $state.snapshot(layout) as LayoutNode,
      panes: Object.fromEntries(
        order.map((id) => [
          id,
          {
            file: panes.get(id)?.file ?? null,
            scroll: Math.round(views[id]?.getScroll() ?? 0),
            source: panes.get(id)?.source || undefined,
            graph: panes.get(id)?.graph || undefined,
          },
        ]),
      ),
      active: activeId,
    }
  }

  function scheduleSave() {
    if (restoring) return
    clearTimeout(saveTimer)
    saveTimer = window.setTimeout(() => void saveSession(snapshot()).catch(() => {}), 400)
  }

  $effect(() => {
    void layout
    void activeId
    void root
    void sidebarVisible
    void sidebarMode
    for (const p of panes.values()) void (p.file, p.source, p.graph)
    scheduleSave()
  })

  function isSession(v: unknown): v is SessionState {
    const s = v as SessionState
    return !!s && typeof s === 'object' && isLayout(s.layout) && typeof s.panes === 'object' && !!s.sidebar
  }

  async function restoreSession(s: SessionState) {
    sidebarVisible = !!s.sidebar.visible
    sidebarMode = validMode(s.sidebar.mode)
    if (s.root && (await pathKind(s.root)) === 'dir') await setRoot(s.root)
    const ids = new Map<string, string>()
    const next = remapIds(s.layout, ids)
    for (const id of paneOrder(next)) panes.set(id, new PaneState(id))
    activeId = ids.get(s.active) ?? paneOrder(next)[0]
    layout = next
    panes.delete(firstId)
    await tick()
    for (const [old, id] of ids) {
      const p = s.panes[old]
      if (p?.source) panes.get(id)!.source = true
      if (p?.graph) panes.get(id)!.graph = true
      if (p?.file && (await pathKind(p.file)) === 'file') await views[id]?.load(p.file, { scrollTop: p.scroll })
    }
  }

  // ---------- drag & drop ----------

  async function handleDrop(paths: string[]) {
    for (const [i, raw] of paths.entries()) {
      const p = await resolvePath(raw)
      const kind = await pathKind(p)
      const newTab = i > 0
      if (kind === 'dir') await openFolderSmart(p, newTab)
      else if (kind === 'file' && isMarkdown(p)) await openFileSmart(p, newTab)
    }
  }

  // ---------- sidebar resizing ----------

  function startResize(e: PointerEvent) {
    const startX = e.clientX
    const startW = sidebarWidth
    const move = (ev: PointerEvent) => (sidebarWidth = Math.max(180, Math.min(520, startW + ev.clientX - startX)))
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.classList.remove('resizing')
    }
    document.body.classList.add('resizing')
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  // ---------- lifecycle ----------

  // Dev only: drive sidebar file operations from tests (their context menu is native).
  if (import.meta.env.DEV) (window as unknown as { __files: object }).__files = { trashEntry, moveEntry, renameEntry }

  onMount(() => {
    const unlisten: Array<Promise<() => void>> = [
      win.listen<string>('menu', (e) => void command(e.payload)),
      win.listen('app:save-all', () => {
        for (const id of order) void views[id]?.flushSave()
      }),
      win.listen<{ folder: string | null; file: string | null; hideSidebar?: boolean }>('open-path', async (e) => {
        if (e.payload.hideSidebar) {
          sidebarAutoHidden = true
          sidebarVisible = false
        }
        if (e.payload.folder) await setRoot(e.payload.folder)
        if (e.payload.file) await view().load(e.payload.file)
        else await autoOpenIndex()
      }),
      win.listen<string>('fs:file-changed', (e) => {
        for (const p of panes.values()) if (p.file === e.payload) void views[p.id]?.rerender()
      }),
      listen<Recent[]>('recent-changed', (e) => (recent = e.payload)),
      // Turning automatic previews on loads any cards still showing "Show preview".
      listen<boolean>('link-previews-changed', () => {
        for (const p of panes.values()) views[p.id]?.refreshPreviews()
      }),
      listen<Appearance>('appearance-changed', (e) => {
        appearance = e.payload
        applyAppearance(e.payload)
      }),
      win.listen('fs:tree-changed', async () => {
        await tree.refresh()
        if (root) {
          await index.load(root, tree.showHidden)
          notes.schedule(index, root)
        }
      }),
      getCurrentWebview().onDragDropEvent((e) => {
        const p = e.payload
        if (p.type === 'leave') dragging = false
        else {
          // Over a note being edited, files are linked into it instead of opened.
          const r = window.devicePixelRatio || 1
          const x = p.position.x / r
          const y = p.position.y / r
          const pane = [...panes.values()].find((q) => views[q.id]?.dragOver(x, y))
          if (p.type === 'drop') {
            dragging = false
            if (pane) void views[pane.id].dropPaths(p.paths, x, y)
            else void handleDrop(p.paths)
          } else dragging = !pane
        }
      }),
    ]

    void loadRecent()

    void getAppearance().then((a) => {
      appearance = a
      applyAppearance(a)
    })

    const init = window.__QUIRE_INIT__
    void (async () => {
      try {
        if (isSession(init?.session)) {
          await restoreSession(init.session)
        } else {
          if (init?.folder) await setRoot(init.folder)
          await tick()
          if (init?.file) await view().load(init.file, { anchor: init.anchor })
          else await autoOpenIndex()
        }
      } finally {
        restoring = false
        scheduleSave()
      }
    })()

    // Scroll positions are part of the session too.
    document.addEventListener('scroll', scheduleSave, true)

    return () => {
      document.removeEventListener('scroll', scheduleSave, true)
      unlisten.forEach((p) => p.then((fn) => fn()))
    }
  })
</script>

<div class="app" class:dragging style:--sidebar-width="{sidebarWidth}px">
  {#if sidebarVisible && !isEmpty}
    <Sidebar
      {tree}
      {index}
      mode={sidebarMode}
      outline={active.outline}
      activeHeading={active.activeHeading}
      activeFile={active.file}
      onmode={(m) => (sidebarMode = m)}
      onopen={openFromSidebar}
      oncontext={sidebarContext}
      onrename={renameEntry}
      onnewnote={() => newNote(root)}
      onrootcontext={rootContext}
      onheading={(id) => view().scrollToAnchor(id)}
      onopenfolder={chooseFolder}
      {search}
      tags={notes.tagCounts()}
      onsearchopen={openSearchMatch}
      ondragfile={startFileDrag}
    />
    <div class="resizer" role="separator" aria-orientation="vertical" onpointerdown={startResize}></div>
  {/if}

  <main class="main">
    {#snippet sidebarToggle()}
      <button class="icon-btn" title="Toggle sidebar (⌘\)" aria-label="Toggle sidebar" onclick={() => (sidebarVisible = !sidebarVisible)}>
        <svg viewBox="0 0 16 16" width="15" height="15"><rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2" fill="none" stroke="currentColor" stroke-width="1.3" /><path d="M6 3v10" stroke="currentColor" stroke-width="1.3" /></svg>
      </button>
    {/snippet}
    {#snippet themeButton()}
      <ThemeButton mode={appearance} onclick={cycleAppearance} />
    {/snippet}

    <div class="panes" class:hidden={isEmpty} bind:this={panesEl}>
      {#each order as id (id)}
        {@const r = computed.panes.get(id)!}
        {@const corner = cornerOf(id)}
        <div class="pane-slot" style:left="{r.x * 100}%" style:top="{r.y * 100}%" style:width="{r.w * 100}%" style:height="{r.h * 100}%">
          <Pane
            bind:this={views[id]}
            pane={panes.get(id)!}
            {root}
            {index}
            {zoom}
            {readable}
            active={id === activeId}
            multiple={order.length > 1}
            leading={corner.topLeft ? sidebarToggle : undefined}
            trailing={corner.topRight && !themeInStatus ? themeButton : undefined}
            status={themeInStatus === id ? themeButton : undefined}
            backlinks={notes.backlinksFor(panes.get(id)?.file ?? null)}
            {notes}
            onbacklink={openBacklink}
            onedit={(path, text) => {
              for (const p of panes.values()) if (p.id !== id && p.file === path) views[p.id]?.liveUpdate(text)
            }}
            ontag={showTag}
            onfocus={() => (activeId = id)}
            onopen={(path, where, anchor) => openIn(path, where, anchor)}
            onloaded={(path) => onPaneLoaded(id, path)}
            onsplit={(dir) => {
              activeId = id
              void split(dir)
            }}
            onclose={() => void closePane(id)}
          />
        </div>
      {/each}
      {#each computed.dividers as d (d.id)}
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

    {#if isEmpty}
      <div class="welcome-theme">{@render themeButton()}</div>
      <Welcome
        {recent}
        onopenfile={chooseFile}
        onopenfolder={chooseFolder}
        onrecent={(r, e) => openRecent(r, e.metaKey)}
        onremoverecent={(r) => removeRecent(r.path)}
        onclearrecent={clearRecent}
      />
    {/if}
  </main>

  {#if quickOpen}
    <QuickOpen
      files={index.markdownFiles}
      {root}
      onclose={() => (quickOpen = false)}
      onpick={(p, where) => {
        quickOpen = false
        void openIn(p, where)
      }}
    />
  {/if}

  {#if palette}
    <CommandPalette commands={paletteCommands()} onclose={() => (palette = false)} />
  {/if}

  {#if toast}
    <div class="toast" role="status">{toast}</div>
  {/if}

  {#if fileDrag}
    <div class="drag-ghost" style:left="{fileDrag.x}px" style:top="{fileDrag.y}px">
      {isMarkdown(fileDrag.path) ? displayName(fileDrag.path) : basename(fileDrag.path)}{#if fileDrag.folder}<span class="drag-dest">→ {fileDrag.folder === root ? basename(root) : basename(fileDrag.folder)}</span>{/if}
    </div>
  {/if}

  {#if dragging}
    <div class="drop-overlay"><div>Drop to open</div></div>
  {/if}
</div>
