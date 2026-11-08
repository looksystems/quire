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
  import { titles } from './lib/titles.svelte'
  import { bundleFolders as listBundleFolders, folderIndex as makeFolderIndex } from './lib/bundle'
  import { modeFor } from './lib/query'
  import { isIndex, isLog, mergeIndex } from './lib/okf'
  import { findProblems, type Problem } from './lib/problems'
  import { contextDocument, estimateTokens } from './lib/context'
  import { settings, type PageWidth } from './lib/settings.svelte'
  import Pane from './lib/components/Pane.svelte'
  import QuickOpen from './lib/components/QuickOpen.svelte'
  import NewConcept from './lib/components/NewConcept.svelte'
  import ChangesPreview, { type FileChange } from './lib/components/ChangesPreview.svelte'
  import { addLogEntry, addVerified, conceptTemplate, nowIso, setField } from './lib/frontmatter'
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
    projectRoots,
    filesModified,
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
    putBack,
    replaceInLines,
    userName,
  } from './lib/api'
  import { encodeDest, mover, planEdits, retarget, type LineEdit } from './lib/relink'
  import { headingList, retargetHeading, type HeadingChanges } from './lib/headings'
  import { renameTagInText, validTag } from './lib/tags'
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
  import { MD_EXTS, basename, dirname, displayName, isMarkdown, isUnder, join, relative } from './lib/paths'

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
  const MODES: SidebarMode[] = ['files', 'search', 'outline', 'problems']
  const validMode = (m: unknown): SidebarMode => (MODES.includes(m as SidebarMode) ? (m as SidebarMode) : 'files')
  let sidebarMode = $state<SidebarMode>(validMode(pref('sidebarMode', 'files')))
  let zoom = $state(pref('zoom', 1))
  /** The text column has a max width (Settings › Reading › Page width), unless it's Full. */
  const readable = $derived(settings.current.pageWidth !== 'full')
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

  // ---------- workspace + panes ----------
  const tree = new TreeState()
  const index = new FileIndexState()
  /**
   * The folder the window works in: links, backlinks, search, indexes. Usually the one
   * you opened (`opened`); when that's inside an OKF bundle, the bundle, so links and
   * the bundle's log and indexes work while the sidebar shows only your folder.
   */
  let root = $state<string | null>(null)
  /** The folder you opened (the sidebar's). */
  let opened = $state<string | null>(null)
  let quickOpen = $state(false)
  let palette = $state(false)
  let paletteLinkPreviews = $state(false)
  let dragging = $state(false)
  const notes = new NoteIndexState()
  // Find in Files looks in the sidebar's folder (the index may cover the bundle around it).
  const search = new SearchState(() => (opened && opened !== root ? index.markdownFiles.filter((f) => isUnder(f, opened!)) : index.markdownFiles), notes)

  // ---------- toast ----------
  let toast = $state<{ msg: string; undo: boolean } | null>(null)
  let toastTimer = 0
  /** Show a message; `undo` adds an Undo button for the step just pushed. */
  function notify(msg: string, undo = false) {
    toast = { msg, undo }
    clearTimeout(toastTimer)
    toastTimer = window.setTimeout(() => (toast = null), undo ? 6000 : 2600)
  }

  // ---------- undo for file operations ----------

  /** A rename, move, trash or link rewrite that ⌘Z can take back (outside text fields). */
  interface UndoStep {
    /** "Rename", "Move to Trash"… for messages. */
    label: string
    undo: () => Promise<void>
  }
  const undoStack: UndoStep[] = []

  function pushUndo(step: UndoStep) {
    undoStack.push(step)
    if (undoStack.length > 30) undoStack.shift()
  }

  async function undoLast() {
    const step = undoStack.pop()
    if (!step) return notify('Nothing to undo')
    toast = null
    try {
      await step.undo()
      await refreshFiles()
      notify(`Undid ${step.label}`)
    } catch (e) {
      notify(`Couldn’t undo ${step.label}: ${e}`)
    }
  }

  /** Put link edits back as they were (edits name each note's path; `map` gives where it is now). */
  async function revertEdits(edits: LineEdit[], map: (p: string) => string = (p) => p) {
    const dirty = new Set([...panes.values()].filter((p) => p.dirty && p.file).map((p) => p.file!))
    const back = edits.map((e) => ({ path: map(e.path), line: e.line, old: e.new, new: e.old })).filter((e) => !dirty.has(e.path))
    if (back.length) await replaceInLines(back)
  }

  /** Edit › Undo / Redo: typing in a field or the editor, otherwise the last file operation. */
  async function undoRedo(dir: 'undo' | 'redo') {
    const el = document.activeElement as HTMLElement | null
    if (el?.closest('.cm-editor')) {
      for (const id of order) if (views[id]?.editorHistory(dir)) return
    }
    if (el && (el.matches('input, textarea') || el.isContentEditable)) {
      document.execCommand(dir)
      return
    }
    if (dir === 'undo') await undoLast()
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

  /**
   * Edit › Copy … as Context: notes as one document for an AI chat. `note`: the note and
   * the notes it links to; `folder`: every note in a folder (`bundle`: the active note's
   * OKF bundle, else the open folder).
   */
  async function copyContext(what: { note: string; related?: boolean } | { folder: string } | 'bundle') {
    if (!root) return notify('Open a folder first')
    let files: string[]
    let base: string
    let extra = ''
    if (what === 'bundle' || 'folder' in what) {
      const file = active.file
      const dir = what === 'bundle' ? (file && isUnder(file, root) ? (notes.bundleRoot(file, root) ?? root) : root) : what.folder
      // The folder's index.md first (what's here), then the rest by path.
      files = index.markdownFiles.filter((f) => isUnder(f, dir)).sort((a, b) => Number(dirname(b) === dir && isIndex(b)) - Number(dirname(a) === dir && isIndex(a)) || a.localeCompare(b))
      base = what === 'bundle' ? dir : (notes.bundleRoot(join(dir, 'index.md'), root) ?? root)
      if (what !== 'bundle' && dir !== base) extra = `everything in “${relative(base, dir)}”`
    } else {
      const linked = notes.linksFrom(what.note).filter((p) => isMarkdown(p) && p !== what.note)
      // Related: also the notes that link to it.
      const linking = what.related ? [...new Set(notes.backlinksFor(what.note).map((b) => b.from))].filter((p) => p !== what.note && !linked.includes(p)) : []
      files = [what.note, ...linked, ...linking]
      base = notes.bundleRoot(what.note, root) ?? root
      const n = (k: number) => (k === 1 ? 'note' : `${k} notes`)
      const parts = [linked.length ? `the ${n(linked.length)} it links to` : '', linking.length ? `the ${n(linking.length)} linking to it` : ''].filter(Boolean)
      extra = `“${titles.of(what.note)}”${parts.length ? ` and ${parts.join(' and ')}` : ''}`
    }
    if (!files.length) return notify('No notes to copy')
    const dirty = new Set([...panes.values()].filter((p) => p.dirty && p.file).map((p) => p.file!))
    const docs = []
    for (const f of files) docs.push({ source: relative(base, f), text: await readText(f).catch(() => '') })
    const bundle = notes.isOkf(files[0], root) && notes.bundleRoot(files[0], root) === base
    const name = titles.of(join(base, 'index.md')) || basename(base)
    const text = contextDocument(docs, bundle ? `the OKF bundle “${name}”` : `the folder “${basename(base)}”`, extra)
    const tokens = estimateTokens(text)
    // Bigger than many chats take in one message: say so before filling the clipboard.
    if (tokens > contextWarnTokens()) {
      const answer = await message(`That’s about ${tokens.toLocaleString()} tokens — more than many AI chats accept at once. You could copy a folder, or a note and its links, instead.`, {
        title: `Copy ${plural(files.length, 'note')} as context?`,
        kind: 'warning',
        buttons: { ok: 'Copy Anyway', cancel: 'Cancel' },
      })
      if (answer !== 'Copy Anyway' && answer !== 'Ok') return
    }
    await navigator.clipboard.writeText(text)
    const unsaved = files.filter((f) => dirty.has(f)).length
    notify(`Copied ${plural(files.length, 'note')} as context (about ${estimateTokens(text).toLocaleString()} tokens)${unsaved ? ` — ${plural(unsaved, 'unsaved note')} copied as last saved` : ''}`)
  }

  /** Above this, Copy as Context checks first (tests lower it, in development builds only). */
  const contextWarnTokens = () => (import.meta.env.DEV && (window as unknown as { __contextWarnTokens?: number }).__contextWarnTokens) || 100_000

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
    void win.setTitle(file ? titles.of(file) : opened ? basename(opened) : 'Quire')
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

  /** The theme button lives in the sidebar's status bar; without the sidebar, in the bottom-right pane's (or the top-right header). */
  const themeInSidebar = $derived(sidebarVisible && !isEmpty)
  const themeInStatus = $derived.by(() => {
    if (themeInSidebar) return null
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
    if (where === 'tab') await openWindow({ folder: opened, file: path, anchor, tab: true })
    else if (where === 'window') await openWindow({ folder: opened, file: path, anchor, tab: false })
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
    const bundle = path ? await bundleAround(path) : null
    opened = path
    root = bundle ?? path
    notes.scope = bundle ? path : null
    tree.setRoot(path)
    index.clear()
    if (root) {
      addRecent(path!, 'folder')
      await index.load(root, tree.showHidden).catch(() => {})
      notes.schedule(index, root, 0)
    } else notes.clear()
  }

  /** The OKF bundle `path` is a folder inside of (not the bundle itself), if any. */
  async function bundleAround(path: string): Promise<string | null> {
    const found = await projectRoots(path).catch(() => null)
    return found?.okf && found.okf !== path && isUnder(path, found.okf) ? found.okf : null
  }

  function onPaneLoaded(id: string, path: string) {
    addRecent(path, 'file')
    if (id === activeId) void tree.reveal(path)
  }

  async function autoOpenIndex() {
    if (!opened || active.file) return
    const candidates = ['README.md', 'readme.md', 'Readme.md', 'index.md', 'INDEX.md']
    for (const c of candidates) {
      const p = join(opened, c)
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
    if (root && isUnder(path, root)) {
      if (newTab) await openWindow({ folder: opened, file: path, tab: true })
      else await view().load(path)
      return
    }
    const base = dirname(path)
    const d = await discoverRoot(base)
    if (isEmpty && !newTab) {
      await openRootHere(base, d)
      await view().load(path)
    } else {
      await openWindow({ folder: d.folder, file: path, tab: true, discover: d.offer.length > 0 })
    }
  }

  type Enclosing = { kind: 'bundle' | 'vault' | 'repository'; path: string }
  /** Bundles / repositories this window's folder is inside, offered in a banner (Settings › Windows). */
  let rootOffer = $state<{ base: string; options: Enclosing[] } | null>(null)
  const shownOffer = $derived(rootOffer && rootOffer.base === opened ? rootOffer : null)
  const ROOT_CHOICE = 'rootChoice'
  const ENCLOSING: Record<Enclosing['kind'], { the: string; name: string; noun: string }> = {
    bundle: { the: 'the OKF bundle', name: 'Bundle', noun: 'bundle' },
    vault: { the: 'the Obsidian vault', name: 'Vault', noun: 'vault' },
    repository: { the: 'the repository', name: 'Repository', noun: 'repository' },
  }
  /** "Not now": not offered again in this window (session storage lasts as long as it). */
  const LATER = 'quire:rootLater'
  function laterSet(): Set<string> {
    try {
      return new Set(JSON.parse(sessionStorage.getItem(LATER) ?? '[]') as string[])
    } catch {
      return new Set()
    }
  }

  /**
   * The folder to open for `base` (the folder being opened, or a file's folder), and the
   * larger ones still to offer: the OKF bundle (nearest first) and git repository it's
   * inside. Always opens the first; an earlier answer for this folder is kept.
   */
  async function discoverRoot(base: string): Promise<{ folder: string; offer: Enclosing[] }> {
    const mode = settings.current.openEnclosing
    if (mode === 'never') return { folder: base, offer: [] }
    const found = await projectRoots(base).catch(() => null)
    const options: Enclosing[] = []
    // One per folder (a bundle before a vault before a repository), nearest first.
    for (const [kind, path] of [['bundle', found?.okf], ['vault', found?.vault], ['repository', found?.git]] as const)
      if (path && path !== base && isUnder(base, path) && !options.some((o) => o.path === path)) options.push({ kind, path })
    options.sort((a, b) => b.path.length - a.path.length)
    if (!options.length) return { folder: base, offer: [] }
    if (mode === 'always') return { folder: options[0].path, offer: [] }
    const chosen = pref<Record<string, string>>(ROOT_CHOICE, {})
    const known = chosen[base]
    if (known && (known === base || options.some((o) => o.path === known))) return { folder: known, offer: [] }
    // A bundle or repository you've had open as the folder before opens for anything inside it.
    const used = options.find((o) => chosen[o.path] === o.path)
    if (used) return { folder: used.path, offer: [] }
    if (laterSet().has(base)) return { folder: base, offer: [] }
    return { folder: base, offer: options }
  }

  function rememberRoot(base: string, pick: string) {
    const chosen = pref<Record<string, string>>(ROOT_CHOICE, {})
    // Opening the chosen folder later doesn't offer the larger ones again.
    save(ROOT_CHOICE, { ...chosen, [base]: pick, [pick]: chosen[pick] ?? pick })
  }

  /** Open `folder` here, offering the bundle / repository it's in. */
  async function openRootHere(base: string, d: { folder: string; offer: Enclosing[] }) {
    widened(base, d.folder)
    await setRoot(d.folder)
    rootOffer = d.offer.length ? { base, options: d.offer } : null
  }

  async function acceptOffer(path: string) {
    if (!rootOffer) return
    const { base } = rootOffer
    rememberRoot(base, path)
    rootOffer = null
    widened(base, path)
    await setRoot(path)
    // Links resolve against the new folder: render again even though the text hasn't changed.
    await tick()
    for (const p of panes.values()) void views[p.id]?.rerender(true)
    if (active.file) void tree.reveal(active.file)
  }

  function dismissOffer(how: 'later' | 'always' | 'never') {
    if (!rootOffer) return
    if (how === 'always') {
      settings.set('openEnclosing', 'always')
      void acceptOffer(rootOffer.options[0].path)
      return
    }
    if (how === 'never') settings.set('openEnclosing', 'never')
    else {
      try {
        sessionStorage.setItem(LATER, JSON.stringify([...laterSet(), rootOffer.base]))
      } catch {
        /* asked again next time */
      }
    }
    rootOffer = null
  }

  /** After a larger folder was chosen, a file opened from Finder shows the sidebar. */
  function widened(from: string, to: string) {
    if (to === from) return
    sidebarAutoHidden = false
    sidebarVisible = true
    sidebarMode = 'files'
  }

  async function openFolderSmart(path: string, newTab = false) {
    const d = await discoverRoot(path)
    if (isEmpty && !newTab) {
      await openRootHere(path, d)
      sidebarVisible = true
      sidebarMode = 'files'
      await autoOpenIndex()
    } else {
      await openWindow({ folder: d.folder, tab: true, discover: d.offer.length > 0 })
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
    if (f && (!opened || isUnder(f, opened))) return dirname(f)
    return opened
  }

  /** After changing files: reload the tree, file index and link/tag index (waiting for all three). */
  async function refreshFiles() {
    await tree.refresh()
    if (root) {
      await index.load(root, tree.showHidden)
      await notes.build(index, root)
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

  async function newFolder(dir: string | null = opened) {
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
    const dir = await openDialog({ directory: true, defaultPath: root ?? dirname(entry.path), title: `Move “${shownName(entry)}” To`, canCreateDirectories: true })
    if (typeof dir === 'string') await moveEntry(entry, dir)
  }

  const entryName = (e: Entry) => (e.is_dir ? e.name : displayName(e.name))
  /** As the sidebar shows it: a note's title (Settings › Reading), else its name. Renames show file names. */
  const shownName = (e: Entry) => (e.is_dir ? e.name : titles.own(e.path))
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
      const all = planEdits(links, from, dest, root, resolve, (p) => notes.bundleRoot(p, root))
      const edits = all.filter((e) => !dirty.has(e.path))
      return { edits, skipped: all.length - edits.length, others: new Set(edits.map((e) => e.path).filter((p) => !(p === dest || isUnder(p, dest)))) }
    }
    let { edits, skipped, others } = plan(to)
    let update = mode !== 'never' && edits.length > 0

    // More than one file affected: moving several, or links in other notes changing (or breaking).
    if (stats.files > 1 || others.size > 0) {
      const target = verb === 'Rename' ? `“${entry.is_dir ? basename(to) : displayName(basename(to))}”` : `“${basename(dirname(to)) || dirname(to)}”`
      const title = verb === 'Rename' ? `Rename “${entryName(entry)}” to ${target}?` : `Move “${shownName(entry)}” to ${target}?`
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
    let applied: LineEdit[] = []
    let msg = verb === 'Rename' ? `Renamed “${entryName(entry)}”` : `Moved “${shownName(entry)}” to “${basename(dirname(real))}”`
    if (update && edits.length) {
      try {
        await replaceInLines(edits)
        applied = edits
        await refreshFiles()
        const files = new Set(edits.map((e) => e.path)).size
        msg += ` and updated ${plural(edits.length, 'link')} in ${plural(files, 'note')}${skipped ? ` (${skipped} skipped: unsaved changes)` : ''}`
      } catch (e) {
        msg += `, but couldn’t update links: ${e}`
      }
    } else if (skipped && mode !== 'never') msg += ' (links in notes with unsaved changes weren’t updated)'
    pushUndo({
      label: verb === 'Rename' ? 'Rename' : 'Move',
      undo: async () => {
        if ((await pathKind(real)) === 'missing') throw `“${basename(real)}” is no longer there.`
        if ((await pathKind(from)) !== 'missing') throw `“${basename(from)}” already exists.`
        const back = dirname(real) === dirname(from) ? await renamePath(real, basename(from)) : await movePath(real, dirname(from))
        moved(real, back)
        await revertEdits(applied, mover(real, back))
        if (root && isUnder(back, root)) await tree.reveal(back)
      },
    })
    notify(msg, true)
  }

  /** Headings in `path` were renamed (on save): offer to fix links to them. */
  async function headingRenamed(path: string, changes: HeadingChanges, own: { count: number; apply: () => Promise<void> }) {
    const mode = settings.current.updateLinks
    if (mode === 'never') return
    const dirty = new Set([...panes.values()].filter((p) => p.dirty && p.file && p.file !== path).map((p) => p.file!))
    const edits: LineEdit[] = []
    let skipped = 0
    for (const b of notes.backlinksFor(path)) {
      const m = b.mention
      if (m.end <= m.start) continue
      const markup = m.text.slice(m.start, m.end)
      const next = retargetHeading(markup, changes)
      if (!next) continue
      if (dirty.has(b.from)) skipped++
      else if (!edits.some((e) => e.path === b.from && e.line === m.line && e.old === markup)) edits.push({ path: b.from, line: m.line, old: markup, new: next })
    }
    if (!edits.length && !own.count) return
    const files = new Set(edits.map((e) => e.path)).size
    // What to call the change: heading texts, or (a repeated heading) its anchor.
    const renames = changes.renames.length ? changes.renames : changes.anchors.map((a) => ({ old: '#' + a.old, new: '#' + a.new }))
    // Other notes change: always ask. Only this note's own links: ask unless set to Always.
    if (edits.length || mode === 'ask') {
      const where = [edits.length ? `${plural(edits.length, 'link')} in ${plural(files, 'other note')}` : '', own.count ? `${plural(own.count, 'link')} in this note` : '']
        .filter(Boolean)
        .join(' and ')
      const what = renames.length === 1 ? `“${renames[0].old}” is now “${renames[0].new}”.` : `Renamed: ${renames.map((r) => `“${r.old}” → “${r.new}”`).join(', ')}.`
      const answer = await message(`${what} ${where} still ${edits.length + own.count === 1 ? 'points' : 'point'} to the old ${renames.length === 1 ? 'heading' : 'headings'}.${skipped ? ` ${plural(skipped, 'link')} in notes with unsaved changes can’t be updated.` : ''}`, {
        title: renames.length === 1 ? `Update links to “${renames[0].new}”?` : `Update links to ${renames.length} renamed headings?`,
        kind: 'info',
        buttons: { ok: 'Update Links', cancel: 'Don’t Update' },
      })
      if (answer !== 'Update Links' && answer !== 'Ok') return
    }
    try {
      if (edits.length) await replaceInLines(edits)
      await own.apply()
      await refreshFiles()
    } catch (e) {
      return notify(`Couldn’t update links: ${e}`)
    }
    // No ⌘Z for this: undoing the links alone would break them (the heading stays renamed).
    // Renaming the heading back and saving offers to update them back.
    notify(`Updated ${plural(edits.length + own.count, 'link')} to the renamed ${renames.length === 1 ? 'heading' : 'headings'}`)
  }

  // ---------- OKF: folder overviews ----------

  /** A folder's notes (grouped by type, with descriptions) and subfolders, as index.md Markdown (OKF §8). */
  const folderIndex = (dir: string, allIndexed = false) => makeFolderIndex(index.markdownFiles, (p) => notes.info(p), dir, allIndexed)

  /** A folder's index.md, or (without one) a generated overview in Quick Look. */
  function showOverview(dir: string) {
    const idx = index.markdownFiles.find((f) => dirname(f) === dir && isIndex(f))
    if (idx) return void view().load(idx)
    view().showOverview(dir, folderIndex(dir))
  }

  // ---------- OKF: writing concepts ----------

  let newConceptDir = $state<string | null>(null)
  let changesPreview = $state<{ title: string; message: string; files: FileChange[]; applyLabel: string; apply: () => Promise<void> } | null>(null)
  let account = ''
  void userName().then((n) => (account = n))
  /** You, as an OKF actor (Settings › Editing › Your OKF name). */
  const okfActor = () => `human:${settings.current.okfActor || account || 'me'}`

  /** Change the active note's front matter (Mark Verified…), with ⌘Z when it was saved. */
  async function okfEdit(label: string, fn: (text: string) => string) {
    if (!active.file || !isMarkdown(active.file)) return notify('Open a note first')
    const r = await view()?.editText(fn)
    if (!r) return notify('Nothing to change')
    await refreshFiles()
    if (r.saved) {
      pushUndo({
        label,
        undo: async () => {
          if ((await readText(r.path)) !== r.after) throw 'the note has changed since.'
          await writeTextFile(r.path, r.before)
          for (const p of panes.values()) if (p.file === r.path) await views[p.id]?.rerender()
        },
      })
    }
    notify(`${label}: “${titles.of(r.path)}”${r.saved ? '' : ' (save to keep it)'}`, r.saved)
  }

  const markVerified = () => okfEdit('Mark Verified', (t) => addVerified(t, okfActor(), nowIso()))
  const markStatus = (status: 'stable' | 'draft' | 'deprecated') =>
    okfEdit(`Mark ${status[0].toUpperCase()}${status.slice(1)}`, (t) => setField(t, 'status', status))

  /** Add a dated entry to the nearest log.md (up to the bundle's top), linking the active note, and edit it. */
  async function logEntry() {
    const file = active.file
    if (!file || !root || !isUnder(file, root)) return notify('Open a note in the folder first')
    const bundle = notes.bundleRoot(file, root) ?? root
    let log: string | null = null
    for (let d = dirname(file); ; d = dirname(d)) {
      if (index.files.includes(join(d, 'log.md'))) {
        log = join(d, 'log.md')
        break
      }
      if (d === bundle || !isUnder(d, bundle) || d === dirname(d)) break
    }
    const path = log ?? join(bundle, 'log.md')
    if ([...panes.values()].some((p) => p.file === path && p.dirty)) return notify('Save the log first')
    const before = log ? await readText(path) : null
    const link = file === path ? '' : ` [${titles.of(file).replace(/([[\]])/g, '\\$1')}](${encodeDest('/' + relative(bundle, file))})`
    const { text, line } = addLogEntry(before ?? '', `* **Update**:${link} `)
    try {
      await writeTextFile(path, text)
    } catch (e) {
      return notify(`Couldn’t write the log: ${e}`)
    }
    await refreshFiles()
    pushUndo({
      label: 'Add Log Entry',
      undo: async () => {
        if ((await readText(path)) !== text) throw 'the log has changed since.'
        if (before === null) await trashPath(path)
        else await writeTextFile(path, before)
      },
    })
    await view().load(path)
    await view().editAtLine(line)
  }

  /** File-name form of a title: lowercase, hyphenated (the convention in OKF bundles). */
  const slugName = (title: string) =>
    title
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'concept'

  async function createConcept(c: { type: string; title: string; description: string; tags: string[] }): Promise<string | null> {
    const dir = newConceptDir
    if (!dir) return null
    let path: string
    try {
      path = await createNote(dir, slugName(c.title))
    } catch (e) {
      return String(e)
    }
    const text = conceptTemplate({ ...c, actor: okfActor() })
    await writeTextFile(path, text)
    newConceptDir = null
    if (root && isUnder(path, root)) await tree.reveal(path)
    await refreshFiles()
    await view().load(path)
    await view().editAtLine(text.split('\n').length)
    return null
  }

  /** Every folder in a bundle that holds notes (at any depth below it). */
  const bundleFolders = (bundle: string) => listBundleFolders(index.markdownFiles, bundle)

  /** Regenerate the bundle's index.md files (OKF §8), after showing what would change. */
  async function updateIndexes() {
    const file = active.file
    const bundle = file && root && isUnder(file, root) ? (notes.bundleRoot(file, root) ?? root) : root
    if (!bundle) return notify('Open a folder first')
    if ([...panes.values()].some((p) => p.dirty && p.file && isIndex(p.file))) return notify('Save the index.md you’re editing first')
    const files: FileChange[] = []
    for (const dir of bundleFolders(bundle)) {
      const path = join(dir, 'index.md')
      const before = index.files.includes(path) ? await readText(path) : null
      const after = mergeIndex(before, folderIndex(dir, true))
      if (after !== before) files.push({ path, label: relative(root, path), before, after })
    }
    if (!files.length) return notify('Every index.md is up to date')
    previewIndexChanges(
      files,
      `Update ${plural(files.length, 'index.md file')}?`,
      `Each folder in “${basename(bundle)}” gets an index.md listing its concepts by type, with their descriptions, and its subfolders. Front matter, any introduction above the lists, and descriptions you wrote are kept.`,
    )
  }

  /** Show index.md changes, and write them (with ⌘Z) if you go ahead. */
  function previewIndexChanges(files: FileChange[], title: string, message: string) {
    changesPreview = {
      title,
      message,
      files,
      applyLabel: files.length === 1 ? (files[0].before === null ? 'Create' : 'Update') : `Update ${plural(files.length, 'File')}`,
      apply: async () => {
        changesPreview = null
        const done: FileChange[] = []
        try {
          for (const f of files) {
            await writeTextFile(f.path, f.after)
            done.push(f)
          }
        } catch (e) {
          notify(`Couldn’t write ${done.length ? 'all of them' : 'the files'}: ${e}`)
        }
        await refreshFiles()
        if (!done.length) return
        pushUndo({
          label: 'Update index.md Files',
          undo: async () => {
            let changed = 0
            for (const f of done) {
              if ((await readText(f.path).catch(() => null)) !== f.after) changed++
              else if (f.before === null) await trashPath(f.path)
              else await writeTextFile(f.path, f.before)
            }
            if (changed) throw `${plural(changed, 'file')} changed since and ${changed === 1 ? 'was' : 'were'} left alone.`
          },
        })
        notify(`Updated ${plural(done.length, 'index.md file')}`, true)
      },
    }
  }

  // ---------- problems (View › Problems) ----------

  let problems = $state<Problem[]>([])
  let checkingProblems = $state(false)
  /** Notes as last read for Problems, by when they were modified: unchanged files aren't read again. */
  const problemTexts = new Map<string, { modified: number; text: string }>()
  let problemRun = 0
  let problemTimer = 0

  async function checkProblems() {
    const r = root
    if (!r || !notes.ready) {
      problems = []
      return
    }
    const run = ++problemRun
    checkingProblems = true
    try {
      // One call for every note's modified time; then only changed notes are read.
      const files = index.markdownFiles
      const stamps = await filesModified(files)
      const modified = new Map(files.map((f, i) => [f, stamps[i]]))
      for (const p of problemTexts.keys()) if (!modified.has(p)) problemTexts.delete(p)
      const found = await findProblems({
        root: r,
        notes: index.markdownFiles,
        info: (p) => notes.info(p),
        frontLines: (p) => notes.frontLines(p),
        isOkf: (p) => notes.isOkf(p, r),
        bundleRoot: (p) => notes.bundleRoot(p, r),
        broken: notes.brokenLinks(),
        // A note with unsaved edits is checked as it is in its pane.
        read: async (p) => {
          for (const q of panes.values()) if (q.file === p) {
            const t = views[q.id]?.unsavedText()
            if (t !== null && t !== undefined) return t
          }
          const at = modified.get(p)
          const known = problemTexts.get(p)
          if (known && at != null && known.modified === at) return known.text
          const text = await readText(p)
          if (at != null) problemTexts.set(p, { modified: at, text })
          return text
        },
        exists: (p) => index.has(p),
        missingIndex: settings.current.problemsMissingIndex,
        links: notes.linksTouching(() => true).map((l) => ({ from: l.from, to: l.to, mention: l.mention })),
        selfLinks: notes.selfLinks(),
        headings: (text) => headingList(text),
        orphans: settings.current.problemsOrphans,
      })
      if (run === problemRun) {
        problems = opened && opened !== r ? found.filter((p) => isUnder(p.path, opened!)) : found
        notes.problemPaths = new Set(problems.map((p) => p.path))
      }
    } finally {
      if (run === problemRun) checkingProblems = false
    }
  }

  // Re-check after the note index is rebuilt (files changed, saved, renamed…).
  $effect(() => {
    void notes.version
    void root
    void settings.current.problemsMissingIndex
    void settings.current.problemsOrphans
    // Unsaved edits count too (checked a moment after typing stops).
    for (const p of panes.values()) void (p.dirty && p.edits)
    clearTimeout(problemTimer)
    problemTimer = window.setTimeout(() => void checkProblems(), 600)
  })

  async function openProblem(p: Problem, e: MouseEvent) {
    if (p.kind === 'index-missing') return showOverview(dirname(p.path))
    if (e.metaKey) return openIn(p.path, 'tab')
    if (e.altKey) await openIn(p.path, 'right')
    else if (p.path !== active.file) await view().load(p.path)
    const m = p.mention
    if (m) {
      const markup = m.text.slice(m.start, m.end)
      if (markup) await view().revealText(markup, m.text, 0, m.line)
    }
  }

  /** Change a note on disk (not one with unsaved edits), with ⌘Z. */
  async function rewriteNote(path: string, label: string, fn: (text: string) => string): Promise<boolean> {
    if ([...panes.values()].some((p) => p.file === path && p.dirty)) {
      notify(`Save “${titles.own(path)}” first`)
      return false
    }
    const before = await readText(path)
    const after = fn(before)
    if (after === before) return false
    await writeTextFile(path, after)
    for (const p of panes.values()) if (p.file === path) await views[p.id]?.rerender()
    await refreshFiles()
    pushUndo({
      label,
      undo: async () => {
        if ((await readText(path)) !== after) throw 'the note has changed since.'
        await writeTextFile(path, before)
        for (const p of panes.values()) if (p.file === path) await views[p.id]?.rerender()
      },
    })
    notify(`${label}: “${titles.own(path)}”`, true)
    return true
  }

  async function fixProblem(p: Problem) {
    const fix = p.fix
    if (!fix || !root) return
    try {
      switch (fix.kind) {
        case 'retarget': {
          const m = fix.mention
          const markup = m.text.slice(m.start, m.end)
          const next = retarget(markup, p.path, fix.to, root, (t, f) => index.resolve(t, f, root), notes.bundleRoot(p.path, root))
          if (!next) return notify('Nothing to change')
          await rewriteNote(p.path, 'Fix Link', (text) => {
            const lines = text.split('\n')
            const i = m.line - 1
            if (!lines[i]?.includes(markup)) throw 'the link has changed since.'
            lines[i] = lines[i].replace(markup, next)
            return lines.join('\n')
          })
          return
        }
        case 'reanchor': {
          const m = fix.mention
          const markup = m.text.slice(m.start, m.end)
          const enc = (s: string) => (markup.replace(/^!/, '').startsWith('[[') ? s : encodeURIComponent(s).replace(/%2F/g, '/'))
          // As the link wrote it: encoded in a Markdown destination, or as written.
          const old = markup.includes('#' + enc(fix.from)) ? '#' + enc(fix.from) : '#' + fix.from
          const next = markup.replace(old, '#' + enc(fix.to))
          if (next === markup) return notify('Nothing to change')
          await rewriteNote(p.path, 'Fix Link', (text) => {
            const lines = text.split('\n')
            const i = m.line - 1
            if (!lines[i]?.includes(markup)) throw 'the link has changed since.'
            lines[i] = lines[i].replace(markup, next)
            return lines.join('\n')
          })
          return
        }
        case 'create': {
          const made = await createNote(dirname(fix.path), basename(fix.path))
          await refreshFiles()
          pushUndo({ label: 'Create Note', undo: async () => void (await trashPath(made)) })
          await view().load(made)
          notify(`Created “${basename(made)}”`, true)
          return
        }
        case 'set-type':
          await rewriteNote(p.path, 'Set Type', (t) => setField(t, 'type', fix.type))
          return
        case 'verify':
          await rewriteNote(p.path, 'Mark Verified', (t) => setField(addVerified(t, okfActor(), nowIso()), 'stale_after', fix.staleAfter))
          return
        case 'index': {
          if ([...panes.values()].some((q) => q.file === p.path && q.dirty)) return notify('Save the index.md you’re editing first')
          const before = index.files.includes(p.path) ? await readText(p.path) : null
          const after = before === fix.before ? fix.after : mergeIndex(before, folderIndex(dirname(p.path)))
          previewIndexChanges(
            [{ path: p.path, label: relative(root, p.path), before, after }],
            before === null ? 'Create index.md?' : 'Update index.md?',
            'Lists the folder’s concepts by type, with their descriptions, and its subfolders. Front matter, any introduction above the lists, and descriptions you wrote are kept.',
          )
          return
        }
      }
    } catch (e) {
      notify(`Couldn’t fix it: ${e}`)
    }
  }

  // ---------- tags ----------

  async function tagMenu(tag: string) {
    const menu = await Menu.new({
      items: [
        { id: 'show', text: `Show Notes Tagged #${tag}`, action: () => search.searchTag(tag) },
        { id: 'rename', text: 'Rename Tag…', action: () => (search.renamingTag = tag) },
      ],
    })
    await menu.popup()
  }

  /** Rename `#from` (and tags nested under it) to `#to` in every note, asking first if several change. */
  async function renameTag(from: string, to: string) {
    if (!validTag(to)) return notify(`“#${to}” isn’t a valid tag — use letters, numbers, _ - and /`)
    const result = notes.tagResult(from)
    const dirty = new Set([...panes.values()].filter((p) => p.dirty && p.file).map((p) => p.file!))
    const paths = result.files.map((f) => f.path)
    const targets = paths.filter((p) => !dirty.has(p))
    const skipped = paths.length - targets.length
    if (!targets.length) return notify(skipped ? 'Save the notes with unsaved changes first' : `No notes are tagged #${from}`)
    const key = (t: string) => t.toLowerCase()
    const all = notes.tagCounts()
    const nested = all.some((t) => key(t.tag).startsWith(key(from) + '/'))
    const merge = key(to) !== key(from) && all.some((t) => key(t.tag) === key(to))
    if (targets.length > 1) {
      const lines = [
        `${plural(result.total, 'use')} in ${plural(targets.length, 'note')} will change.`,
        nested ? `Nested tags like #${from}/… become #${to}/….` : '',
        merge ? `#${to} is already used, so the two tags will be merged.` : '',
        skipped ? `${plural(skipped, 'note')} with unsaved changes won’t be changed.` : '',
      ].filter(Boolean)
      const answer = await message(lines.join(' '), {
        title: `Rename #${from} to #${to}?`,
        kind: 'info',
        buttons: { ok: 'Rename', cancel: 'Cancel' },
      })
      if (answer !== 'Rename' && answer !== 'Ok') return
    }
    const changes: { path: string; before: string; after: string }[] = []
    let count = 0
    try {
      for (const path of targets) {
        const before = await readText(path)
        const r = renameTagInText(before, from, to)
        if (!r.count) continue
        await writeTextFile(path, r.text)
        changes.push({ path, before, after: r.text })
        count += r.count
      }
    } catch (e) {
      notify(`Couldn’t rename the tag: ${e}`)
    }
    await refreshFiles()
    if (search.tag && key(search.tag) === key(from)) search.searchTag(to)
    if (!changes.length) return
    pushUndo({
      label: 'Rename Tag',
      undo: async () => {
        let changed = 0
        for (const c of changes) {
          // Only put back notes nobody has edited since.
          if ((await readText(c.path).catch(() => null)) === c.after) await writeTextFile(c.path, c.before)
          else changed++
        }
        if (search.tag && key(search.tag) === key(to)) search.searchTag(from)
        if (changed) throw `${plural(changed, 'note')} changed since and ${changed === 1 ? 'was' : 'were'} left as ${changed === 1 ? 'it is' : 'they are'}.`
      },
    })
    notify(`Renamed #${from} to #${to} (${plural(count, 'use')} in ${plural(changes.length, 'note')})${skipped ? `; ${skipped} unsaved skipped` : ''}`, true)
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
        title: `Move “${shownName(entry)}” to the Trash?`,
        kind: 'warning',
        buttons: { ok: 'Move to Trash', cancel: 'Cancel' },
      })
      if (answer !== 'Move to Trash' && answer !== 'Ok') return
    }
    let trashed: string | null
    try {
      trashed = await trashPath(entry.path)
    } catch (e) {
      return notify(`Couldn’t move to the Trash: ${e}`)
    }
    const reopen = order.filter((id) => hit(panes.get(id)?.file ?? null)).map((id) => [id, panes.get(id)!.file!] as const)
    for (const [id] of reopen) views[id]?.clear()
    tree.made.delete(entry.path)
    await refreshFiles()
    if (trashed) {
      const from = trashed
      pushUndo({
        label: 'Move to Trash',
        undo: async () => {
          await putBack(from, entry.path)
          if (root && isUnder(entry.path, root)) await tree.reveal(entry.path)
          // Reopen what was showing, where the pane is still empty.
          for (const [id, file] of reopen) if (panes.get(id) && !panes.get(id)!.file) await views[id]?.load(file)
        },
      })
    }
    notify(`Moved “${shownName(entry)}” to the Trash`, !!trashed)
  }

  async function rootContext() {
    if (!root) return
    const menu = await Menu.new({
      items: [
        { id: 'new', text: 'New Note', action: () => newNote(opened) },
        { id: 'folder', text: 'New Folder', action: () => newFolder(opened) },
        { item: 'Separator' as const },
        { id: 'overview', text: 'Show Overview', action: () => showOverview(opened!) },
        { item: 'Separator' as const },
        { id: 'reveal', text: 'Reveal in Finder', action: () => revealItemInDir(opened!) },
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
            { id: 'concept', text: 'New Concept…', action: () => (newConceptDir = entry.path) },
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
          { id: 'overview', text: 'Show Overview', action: () => showOverview(entry.path) },
          { id: 'tab', text: 'Open Folder in New Tab', action: () => openWindow({ folder: entry.path, tab: true }) },
          { id: 'win', text: 'Open Folder in New Window', action: () => openWindow({ folder: entry.path, tab: false }) },
        ]
      : [
          { id: 'open', text: 'Open', action: () => view().load(entry.path) },
          { id: 'right', text: 'Open to the Right', action: () => openIn(entry.path, 'right') },
          { id: 'down', text: 'Open Below', action: () => openIn(entry.path, 'down') },
          { id: 'tab', text: 'Open in New Tab', action: () => openWindow({ folder: opened, file: entry.path, tab: true }) },
          { id: 'win', text: 'Open in New Window', action: () => openWindow({ folder: opened, file: entry.path, tab: false }) },
          { id: 'ext', text: 'Open in Default App', action: () => openLocal(entry.path) },
        ]
    const menu = await Menu.new({
      items: [
        ...items,
        { item: 'Separator' as const },
        { id: 'reveal', text: 'Reveal in Finder', action: () => revealItemInDir(entry.path) },
        { id: 'copy', text: 'Copy Path', action: () => navigator.clipboard.writeText(entry.path) },
        entry.is_dir
          ? { id: 'context', text: 'Copy Folder as Context', action: () => void copyContext({ folder: entry.path }).catch((e) => notify(`Copy failed: ${e}`)) }
          : { id: 'context', text: 'Copy Note and Linked Notes as Context', action: () => void copyContext({ note: entry.path }).catch((e) => notify(`Copy failed: ${e}`)) },
        ...edit,
      ],
    })
    await menu.popup()
  }

  // ---------- menu commands ----------

  async function command(id: string) {
    switch (id) {
      case 'new_tab':
        return openWindow({ folder: opened, tab: true })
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
        if (active.file || opened) await revealItemInDir((active.file ?? opened)!)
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
        return view()?.save()
      case 'undo':
      case 'redo':
        return undoRedo(id)
      case 'new_note':
        return newNote()
      case 'new_folder':
        return newFolder()
      case 'rename_note':
        if (active.file) startRename(active.file)
        return
      case 'new_concept':
        newConceptDir = newNoteDir()
        if (!newConceptDir) notify('Open a folder first')
        return
      case 'okf_verify':
        return markVerified()
      case 'okf_stable':
        return markStatus('stable')
      case 'okf_draft':
        return markStatus('draft')
      case 'okf_deprecated':
        return markStatus('deprecated')
      case 'okf_log':
        return logEntry()
      case 'okf_index':
        return updateIndexes()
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
      case 'copy_context_note':
        if (!active.file) return notify('Open a note first')
        return copyContext({ note: active.file }).catch((e) => notify(`Copy failed: ${e}`))
      case 'copy_context_related':
        if (!active.file) return notify('Open a note first')
        return copyContext({ note: active.file, related: true }).catch((e) => notify(`Copy failed: ${e}`))
      case 'copy_context_bundle':
        return copyContext('bundle').catch((e) => notify(`Copy failed: ${e}`))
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
      case 'show_problems':
        sidebarVisible = true
        sidebarMode = 'problems'
        void checkProblems()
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
      case 'toggle_width': {
        // Full ⇄ the width you had (remembered per window).
        const now = settings.current.pageWidth
        if (now !== 'full') save('pageWidthBeforeFull', now)
        return settings.set('pageWidth', now === 'full' ? (pref('pageWidthBeforeFull', 'medium') as PageWidth) : 'full')
      }
      case 'width_narrow':
      case 'width_medium':
      case 'width_wide':
      case 'width_full':
      case 'width_custom':
        return settings.set('pageWidth', id.slice(6) as PageWidth)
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

  /** A #tag, or a filter query from a concept card's pill (`trust:human-reviewed`), in Find in Files. */
  function showTag(tag: string, e?: MouseEvent) {
    if (!root) return
    sidebarVisible = true
    sidebarMode = 'search'
    // ⌘ / ⇧ / ⌥-click adds it to the current filters (and / or / exclude).
    search.addTerm(tag.includes(':') ? tag : '#' + tag, e ? modeFor(e) : 'replace')
  }

  // ---------- command palette ----------

  /** Commands handled in this window; anything else goes to the native menu handler. */
  const LOCAL = new Set([
    'new_tab', 'open_file', 'open_folder', 'quick_open', 'reveal', 'open_external', 'find', 'find_next', 'find_prev',
    'find_in_files', 'split_right', 'split_down', 'focus_next_pane', 'focus_prev_pane', 'close', 'toggle_sidebar',
    'show_files', 'show_outline', 'show_problems', 'zoom_in', 'zoom_out', 'zoom_reset', 'toggle_width', 'width_narrow', 'width_medium', 'width_wide', 'width_full', 'width_custom', 'toggle_hidden', 'reload',
    'back', 'forward', 'toggle_source', 'save', 'new_note', 'new_folder', 'rename_note', 'move_note', 'trash_note', 'new_concept', 'okf_verify', 'okf_stable', 'okf_draft', 'okf_deprecated', 'okf_log', 'okf_index', 'toggle_graph', 'print', 'export_pdf', 'export_html', 'copy_rich', 'copy_markdown', 'copy_context_note', 'copy_context_related', 'copy_context_bundle',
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
      c('Concept', 'new_concept', 'New Concept…'),
      c('Concept', 'okf_verify', 'Mark Verified'),
      c('Concept', 'okf_stable', 'Mark Stable'),
      c('Concept', 'okf_draft', 'Mark Draft'),
      c('Concept', 'okf_deprecated', 'Mark Deprecated'),
      c('Concept', 'okf_log', 'Add Log Entry'),
      c('Concept', 'okf_index', 'Update index.md Files…'),
      c('File', 'trash_note', 'Move Note to Trash'),
      c('File', 'print', 'Print…', '⌘P'),
      c('File', 'export_pdf', 'Export as PDF…'),
      c('File', 'export_html', 'Export as HTML…'),
      c('Edit', 'copy_rich', 'Copy Note as Rich Text', '⌥⇧⌘C'),
      c('Edit', 'copy_markdown', 'Copy Note as Markdown'),
      c('Edit', 'copy_context_note', 'Copy Note and Linked Notes as Context'),
      c('Edit', 'copy_context_related', 'Copy Note and Related Notes as Context'),
      c('Edit', 'copy_context_bundle', 'Copy Bundle as Context'),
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
      c('View', 'show_problems', 'Show Problems', '⇧⌘M'),
      c('View', 'show_outline', 'Show Outline', '⇧⌘L'),
      c('View', 'split_right', 'Split Right', '⌘D'),
      c('View', 'split_down', 'Split Down', '⌥⌘D'),
      c('View', 'zoom_in', 'Zoom In', '⌘+'),
      c('View', 'zoom_out', 'Zoom Out', '⌘−'),
      c('View', 'zoom_reset', 'Actual Size', '⌘0'),
      c('View', 'toggle_source', 'Edit Markdown', '⌥⌘U', { checked: active?.source }),
      c('View', 'toggle_graph', 'Graph View', '⌥⌘G', { checked: active?.graph }),
      c('View', 'toggle_width', 'Toggle Full Width', '⌥⌘W', { checked: !readable }),
      c('View', 'width_narrow', 'Page Width: Narrow', undefined, { checked: settings.current.pageWidth === 'narrow' }),
      c('View', 'width_medium', 'Page Width: Medium', undefined, { checked: settings.current.pageWidth === 'medium' }),
      c('View', 'width_wide', 'Page Width: Wide', undefined, { checked: settings.current.pageWidth === 'wide' }),
      c('View', 'width_full', 'Page Width: Full', undefined, { checked: settings.current.pageWidth === 'full' }),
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
  let fileDrag = $state<{ path: string; x: number; y: number; zone: DropZone | null; folder: string | null; link: string | null } | null>(null)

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
        if (folder && folder !== opened && !tree.expanded.has(folder)) spring = window.setTimeout(() => tree.expanded.has(folder) || tree.toggle(folder), 700)
      }
      let zone = folder || isDir ? null : zoneAt(ev.clientX, ev.clientY)
      // The middle of a note being edited: drop inserts a link there (edges still split).
      const link = zone?.side === 'center' && !!views[zone.pane]?.dragOver(ev.clientX, ev.clientY) ? zone.pane : null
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
      // Swallow the click that may follow the drag (e.g. released over the same row).
      const stop = (ev: Event) => {
        ev.stopPropagation()
        ev.preventDefault()
      }
      window.addEventListener('click', stop, { capture: true, once: true })
      setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 0)
      const zone = fileDrag?.zone
      const folder = fileDrag?.folder
      const link = fileDrag?.link
      const at = fileDrag ? [fileDrag.x, fileDrag.y] : [0, 0]
      fileDrag = null
      if (!drop) return
      if (folder) void moveEntry({ name: basename(path), path, is_dir: isDir }, folder)
      else if (link) views[link]?.dropNoteLink(path, at[0], at[1])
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
    void setUnsaved(files, files.map((f) => titles.own(f))).catch(() => {})
  })

  // ---------- session (restore windows, tabs, panes on launch) ----------

  let restoring = true
  let saveTimer = 0

  function snapshot(): SessionState {
    return {
      root: opened,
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

  // Notes are shown by their front-matter title (Settings › Reading).
  titles.lookup = (p) => (settings.current.noteTitles ? notes.info(p)?.title : undefined)

  // Dev only: drive sidebar file operations from tests (their context menu is native).
  if (import.meta.env.DEV) (window as unknown as { __root: () => string | null }).__root = () => opened
  if (import.meta.env.DEV) (window as unknown as { __files: object }).__files = { copyContext, trashEntry, moveEntry, renameEntry, renameTag, undoLast, showOverview, folderIndex, updateIndexes }

  onMount(() => {
    const unlisten: Array<Promise<() => void>> = [
      win.listen<string>('menu', (e) => void command(e.payload)),
      win.listen('app:save-all', () => {
        for (const id of order) void views[id]?.flushSave()
      }),
      win.listen<{ folder: string | null; file: string | null; hideSidebar?: boolean; discover?: boolean }>('open-path', async (e) => {
        if (e.payload.hideSidebar) {
          sidebarAutoHidden = true
          sidebarVisible = false
        }
        if (e.payload.folder) {
          const base = e.payload.folder
          await openRootHere(base, e.payload.discover ? await discoverRoot(base) : { folder: base, offer: [] })
        }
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
          if (init?.folder) {
            const base = init.folder
            await openRootHere(base, init.discover ? await discoverRoot(base) : { folder: base, offer: [] })
          }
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
      onnewnote={() => newNote(opened)}
      onrootcontext={rootContext}
      onheading={(id) => view().scrollToAnchor(id)}
      onopenfolder={chooseFolder}
      {search}
      tags={notes.tagCounts()}
      types={notes.typeCounts()}
      lifecycle={notes.lifecycle()}
      onsearchopen={openSearchMatch}
      ontagmenu={(tag) => void tagMenu(tag)}
      onrenametag={(from, to) => void renameTag(from, to)}
      ondragfile={startFileDrag}
      {appearance}
      ontheme={cycleAppearance}
      onsettings={() => void openSettings()}
      {problems}
      {checkingProblems}
      onproblem={(p, e) => void openProblem(p, e)}
      onfixproblem={(p) => void fixProblem(p)}
      onfixindexes={() => void updateIndexes()}
      renderPreview={(path) => views[activeId]?.previewHtml(path) ?? Promise.resolve(null)}
      onquicklook={(path) => views[activeId]?.quickLookNote(path)}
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
            trailing={corner.topRight && !themeInStatus && !themeInSidebar ? themeButton : undefined}
            status={themeInStatus === id ? themeButton : undefined}
            backlinks={notes.backlinksFor(panes.get(id)?.file ?? null)}
            {notes}
            onbacklink={openBacklink}
            onedit={(path, text) => {
              for (const p of panes.values()) if (p.id !== id && p.file === path) views[p.id]?.liveUpdate(text)
            }}
            onheadingrename={headingRenamed}
            ontag={showTag}
            onfocus={() => (activeId = id)}
            onopen={(path, where, anchor) => openIn(path, where, anchor)}
            onloaded={(path) => onPaneLoaded(id, path)}
            onsplit={(dir) => {
              activeId = id
              void split(dir)
            }}
            onclose={() => void closePane(id)}
            oncopy={(what) => {
              activeId = id
              void command({ markdown: 'copy_markdown', rich: 'copy_rich', context: 'copy_context_note', related: 'copy_context_related' }[what])
            }}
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
        onsettings={() => void openSettings()}
      />
    {/if}
  </main>

  {#if newConceptDir}
    <NewConcept
      types={notes.typeCounts().map((t) => t.type)}
      folder={root ? relative(root, newConceptDir) || basename(root) : basename(newConceptDir)}
      actor={okfActor()}
      oncreate={createConcept}
      onclose={() => (newConceptDir = null)}
    />
  {/if}
  {#if changesPreview}
    <ChangesPreview {...changesPreview} onapply={() => void changesPreview?.apply()} onclose={() => (changesPreview = null)} />
  {/if}

  {#if quickOpen}
    <QuickOpen
      files={opened && opened !== root ? index.markdownFiles.filter((f) => isUnder(f, opened!)) : index.markdownFiles}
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

  {#if shownOffer}
    {@const o = shownOffer}
    {@const many = o.options.length > 1}
    <div class="root-offer" role="region" aria-label="Open a larger folder">
      <p>
        <strong title={o.base}>{basename(o.base)}</strong> is inside {#each o.options as opt, i (opt.path)}{i ? ', in ' : ''}{ENCLOSING[opt.kind].the} <strong title={opt.path}>{basename(opt.path)}</strong>{/each}.
      </p>
      <div class="root-offer-actions">
        {#each o.options as opt, i (opt.path)}
          <button class="btn" class:primary={i === 0} onclick={() => void acceptOffer(opt.path)}>Open {many ? ENCLOSING[opt.kind].name + ' ' : ''}“{basename(opt.path)}”</button>
        {/each}
        <button class="btn" title="Always open the whole {ENCLOSING[o.options[0].kind].noun}" onclick={() => dismissOffer('always')}>Always</button>
        <button class="btn" title="Don’t offer this again" onclick={() => dismissOffer('never')}>Never</button>
      </div>
      <button class="root-offer-close" aria-label="Not now" title="Not now" onclick={() => dismissOffer('later')}>×</button>
    </div>
  {/if}
  {#if toast}
    <div class="toast" role="status">
      {toast.msg}
      {#if toast.undo}<button class="toast-action" onclick={() => void undoLast()}>Undo</button>{/if}
    </div>
  {/if}

  {#if fileDrag}
    <div class="drag-ghost" style:left="{fileDrag.x}px" style:top="{fileDrag.y}px">
      {isMarkdown(fileDrag.path) ? titles.of(fileDrag.path) : basename(fileDrag.path)}{#if fileDrag.folder}<span class="drag-dest">→ {fileDrag.folder === opened ? basename(opened) : basename(fileDrag.folder)}</span>{:else if fileDrag.link}<span class="drag-dest">Insert link</span>{/if}
    </div>
  {/if}

  {#if dragging}
    <div class="drop-overlay"><div>Drop to open</div></div>
  {/if}
</div>
