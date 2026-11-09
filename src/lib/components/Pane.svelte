<script lang="ts">
  /**
   * One pane: its toolbar, the note (rendered, or as Markdown in the editor), the graph,
   * backlinks, status bar and Quick Look. The note's life — loading, editing, saving —
   * is `PaneDocument`'s; App drives a pane through the functions exported here.
   */
  import type { Snippet } from 'svelte'
  import { openUrl, revealItemInDir } from '@tauri-apps/plugin-opener'
  import { convertFileSrc } from '@tauri-apps/api/core'
  import { importAttachment, openLocal, pathKind, quickLookFile, readText, saveAttachment, userName, type Mention } from '../api'
  import { attachmentName, base64, isGenericName } from '../attachments'
  import { groupBacklinks } from '../backlinks'
  import type { CompletionData } from '../editing'
  import type { HeadingChanges } from '../headings'
  import { fileLink, linkFor, markdownNoteLink, type LinkingContext } from '../linking'
  import { resolveLink as resolve, type LinkAction, type Target } from '../links'
  import { renderMarkdown, type RenderEnv } from '../markdown/render'
  import { popupMenu, separator, type MenuItem } from '../menus'
  import type { Backlink, NoteIndexState } from '../notes.svelte'
  import { PaneDocument } from '../pane-document.svelte'
  import type { CopyWhat, OpenWhere, PaneState } from '../pane.svelte'
  import { basename, dirname, isImage, isUnder, join, relative, stem } from '../paths'
  import { settings } from '../settings.svelte'
  import { ago } from '../time'
  import { titles } from '../titles.svelte'
  import type { FileIndexState } from '../workspace.svelte'
  import Backlinks from './Backlinks.svelte'
  import GraphView from './GraphView.svelte'
  import QuickLook, { type QuickLookTarget } from './QuickLook.svelte'
  import SourceEditor from './SourceEditor.svelte'
  import Viewer from './Viewer.svelte'

  interface Props {
    pane: PaneState
    root: string | null
    index: FileIndexState
    zoom: number
    readable: boolean
    active: boolean
    multiple: boolean
    /** Extra controls at the start/end of this pane's header (sidebar toggle, theme button). */
    leading?: Snippet
    trailing?: Snippet
    /** Extra controls at the end of the status bar (theme button). */
    status?: Snippet
    /** Notes linking to this pane's note. */
    backlinks?: Backlink[]
    /** Link/tag index (for the graph view). */
    notes?: NoteIndexState
    onbacklink?: (from: string, mention: Mention, e: MouseEvent) => void
    /** The note was edited in this pane (unsaved text, for live previews elsewhere). */
    onedit?: (path: string, text: string) => void
    /**
     * Headings in the saved note were renamed. `own` counts and rewrites the note's
     * links to its own headings (`[[#Old]]`); the app handles links in other notes.
     */
    onheadingrename?: (path: string, changes: HeadingChanges, own: { count: number; apply: () => Promise<void> }) => Promise<void>
    ontag?: (tag: string, e?: MouseEvent) => void
    onfocus: () => void
    onopen: (path: string, where: OpenWhere, anchor?: string) => void
    onloaded: (path: string) => void
    onsplit: (dir: 'right' | 'down') => void
    onclose: () => void
    /** Copy this pane's note: as Markdown, rich text, or as context for an AI chat. */
    oncopy?: (what: CopyWhat) => void
    /** You scrolled this pane (not it following another). */
    onscrolled?: () => void
  }

  let {
    pane,
    root,
    index,
    zoom,
    readable,
    active,
    multiple,
    leading,
    trailing,
    status,
    backlinks = [],
    notes,
    onbacklink,
    onedit,
    onheadingrename,
    ontag,
    onfocus,
    onopen,
    onloaded,
    onsplit,
    onclose,
    oncopy,
    onscrolled,
  }: Props = $props()

  let viewer: Viewer
  let editor: SourceEditor | undefined = $state()
  let editorHost: HTMLDivElement | undefined = $state()
  let backlinksView: Backlinks | undefined = $state()

  const crumbs = $derived(pane.file ? relative(root, pane.file).split('/') : [])

  /** How links in a note resolve: by name, from its folder, from its bundle's top. */
  function env(path: string): RenderEnv {
    return { docPath: path, root: notes?.bundleRoot(path, root) ?? root, resolve: (t) => index.resolve(t, path, root) }
  }

  // A pane keeps its PaneState for its whole life.
  // svelte-ignore state_referenced_locally
  const doc = new PaneDocument(pane, {
    viewer: () => viewer,
    editor: () => editor,
    env,
    loaded: (path) => onloaded(path),
    edited: (path, text) => onedit?.(path, text),
    headingsRenamed: async (path, changes, own) => onheadingrename?.(path, changes, own),
  })

  // ---------- what App asks of a pane (via bind:this) ----------

  export const load = (path: string, opts?: { anchor?: string; scrollTop?: number; push?: boolean }) => doc.load(path, opts)
  export const rerender = (force = false) => doc.rerender(force)
  export const liveUpdate = (text: string) => doc.liveUpdate(text)
  export const go = (delta: number) => doc.go(delta)
  export const clear = () => doc.clear()
  export const toggleSource = () => doc.toggleSource()
  export const editText = (fn: (text: string) => string) => doc.editText(fn)
  export const editAtLine = (line: number) => doc.editAtLine(line)
  export const save = () => doc.save()
  export const flushSave = () => doc.flushSave()
  export const unsavedText = () => doc.unsavedText()
  export const confirmLeave = () => doc.confirmLeave()
  /** Edit › Undo / Redo with focus in this pane's editor; false if it doesn't have focus. */
  export const editorHistory = (dir: 'undo' | 'redo') => !!editor?.hasFocus() && editor.undoRedo(dir)
  export const toggleGraph = () => (pane.graph = !pane.graph)
  export const focusEditor = () => editor?.focus()
  export const getScroll = () => viewer.getScroll()
  /** The note's line at the top of the view, in the editor or the preview (see scrollsync.ts). */
  export const topLine = () => (pane.source && editor ? editor.topLine() : viewer.topLine())
  export const scrollToLine = (line: number) => (pane.source && editor ? editor.scrollToLine(line) : viewer.scrollToLine(line))

  let section: HTMLElement
  /** Scrolled: it leads only while you're using it (pointer over it, or typing in it). */
  function progressed(p: number) {
    doc.progress = p
    if (section?.matches(':hover') || section?.contains(document.activeElement)) onscrolled?.()
  }
  export const article = () => viewer.contentEl()
  export const scrollToAnchor = (id: string) => viewer.scrollToAnchor(id)
  export const openFind = () => (pane.source && editor ? editor.openFind() : viewer.openFind())
  export const findNext = (dir: number) => (pane.source && editor ? editor.findNext(dir) : viewer.findNext(dir))
  export const revealText = (text: string, context: string, nth: number, line?: number) =>
    pane.source && editor ? (line ? editor.goToLine(line) : undefined) : viewer.revealText(text, context, nth)
  export const refreshPreviews = () => viewer.refreshPreviews()

  // ---------- writing links in the editor ----------

  let account = ''
  void userName().then((n) => (account = n))

  /** How a link from this note is written (Settings › Editing › Insert links as). */
  function linking(): LinkingContext | null {
    const from = pane.file
    if (!from) return null
    const style = settings.current.linkStyle
    const okf = !!notes?.isOkf(from, root)
    return {
      from,
      root,
      markdown: style === 'markdown' || (style === 'auto' && okf),
      bundle: okf ? (notes?.bundleRoot(from, root) ?? null) : null,
      title: (p) => titles.of(p),
      resolve: (name) => index.resolve(name, from, root),
    }
  }

  const completion: CompletionData = {
    files: () => index.files,
    tags: () => notes?.tagCounts() ?? [],
    docPath: () => pane.file,
    root: () => root,
    // By name or path, else by title (`[[Monthly Revenue#…` in an OKF bundle).
    resolve: (t) =>
      pane.file ? (index.resolve(t, pane.file, root) ?? index.markdownFiles.find((f) => titles.of(f).toLowerCase() === t.trim().toLowerCase()) ?? null) : null,
    title: (p) => titles.of(p),
    read: readText,
    markdownLink: (path, anchor, text) => {
      const ctx = linking()
      return ctx ? markdownNoteLink(ctx, path, anchor, text) : null
    },
    types: () => notes?.typeCounts().map((t) => t.type) ?? [],
    actor: () => `human:${settings.current.okfActor || account || 'me'}`,
  }

  /** Pasted or dropped file data: saved next to the note, linked where it's pasted. */
  async function saveFiles(files: File[]): Promise<string | null> {
    if (!pane.file) return null
    const from = pane.file
    const out: string[] = []
    try {
      for (const f of files) {
        const path = await saveAttachment(dirname(from), attachmentName(f), base64(await f.arrayBuffer()))
        out.push(fileLink(from, path, isGenericName(f.name) ? '' : stem(path)))
      }
    } catch (e) {
      pane.error = `Couldn’t save the file: ${e}`
    }
    return out.length ? out.join('\n') : null
  }

  /** Is a window point over this pane's editor? */
  function overEditor(x: number, y: number): boolean {
    if (!editor || !pane.source || pane.graph || !pane.file) return false
    const el = document.elementFromPoint(x, y)
    return !!el && !!editorHost?.contains(el)
  }

  /** A note dragged from the sidebar onto the editor: link to it where it's dropped. False if not over the editor. */
  export function dropNoteLink(path: string, x: number, y: number): boolean {
    const ctx = linking()
    if (!ctx || !overEditor(x, y)) return false
    editor!.insert(linkFor(ctx, path), editor!.posAt(x, y) ?? undefined)
    return true
  }

  /** A Finder drag is over the window: true (and show the drop point) if it's over the editor. */
  export function dragOver(x: number, y: number): boolean {
    if (!overEditor(x, y)) return false
    editor!.dropHint(x, y)
    return true
  }

  /**
   * Files dropped from Finder onto the editor: link to them (copying files from outside
   * the folder next to the note first). False if not over the editor.
   */
  export async function dropPaths(paths: string[], x: number, y: number): Promise<boolean> {
    if (!overEditor(x, y)) return false
    const from = pane.file!
    const at = editor!.posAt(x, y) ?? undefined
    const dir = dirname(from)
    const out: string[] = []
    try {
      for (const p of paths) {
        if ((await pathKind(p)) !== 'file') continue
        const inside = root ? isUnder(p, root) : dirname(p) === dir
        out.push(fileLink(from, inside ? p : await importAttachment(p, dir)))
      }
    } catch (e) {
      pane.error = `Couldn’t add the file: ${e}`
    }
    if (out.length) editor!.insert(out.join('\n'), at)
    return true
  }

  // ---------- following links ----------

  /** Where a clicked link leads, from `from` (this note unless said otherwise). */
  const resolveLink = (a: LinkAction, from: string | null = pane.file): Target | null =>
    resolve(a, from, {
      root,
      has: (p) => index.has(p),
      resolve: (t, f) => index.resolve(t, f, root),
      bundleRoot: (p) => notes?.bundleRoot(p, root) ?? null,
    })

  /** ⌘-click opens a new tab, ⌥-click a split. */
  const whereFor = (a: LinkAction): OpenWhere => {
    const mods = a.kind === 'doc' || a.kind === 'local' ? a : null
    return mods?.newTab ? 'tab' : mods?.split ? 'right' : 'here'
  }

  async function openTarget(t: Target, where: OpenWhere) {
    if (t.kind === 'external') {
      await openUrl(t.url).catch(() => (pane.error = `Can’t open “${t.url}” — only http, https, mailto and tel links are allowed.`))
    } else if (t.kind === 'file') await openLocal(t.path).catch((e) => (pane.error = String(e)))
    else if (t.kind === 'doc') {
      // Splits and tabs are relative to the pane the link lives in.
      onfocus()
      if (where !== 'here') onopen(t.path, where, t.anchor)
      else if (t.path === pane.file) {
        if (t.anchor) viewer.scrollToAnchor(t.anchor)
      } else await doc.load(t.path, { anchor: t.anchor })
    }
  }

  async function handleLink(a: LinkAction) {
    const t = resolveLink(a)
    if (t) await openTarget(t, whereFor(a))
  }

  // ---------- Quick Look ----------

  let ql = $state<QuickLookTarget | null>(null)

  /** Preview a link target without leaving the current note. */
  function quickLook(t: Target) {
    if (t.kind === 'doc') ql = { kind: 'doc', path: t.path, anchor: t.anchor }
    else if (t.kind === 'external') ql = { kind: 'web', url: t.url }
    else if (t.kind === 'file') {
      if (isImage(t.path)) viewer.showImage(convertFileSrc(t.path), basename(t.path))
      else void quickLookFile(t.path).catch((e) => (pane.error = String(e)))
    }
  }

  /** A generated overview of a folder (it has no index.md), in Quick Look. */
  export function showOverview(dir: string, markdown: string) {
    ql = { kind: 'doc', path: join(dir, 'index.md'), text: markdown, title: `${basename(dir)} — Overview` }
  }

  /** Show a note in this pane's Quick Look panel (Space over a sidebar row). */
  export function quickLookNote(path: string) {
    ql = { kind: 'doc', path }
  }

  function quickLookOpen(where: OpenWhere | 'browser') {
    const t = ql
    if (t?.kind === 'doc' && t.text !== undefined) return
    ql = null
    if (!t) return
    if (t.kind === 'web') void openUrl(t.url).catch(() => {})
    else {
      // Opening "here" from the graph leaves graph view.
      if (where === 'here' || where === 'browser') pane.graph = false
      void openTarget({ kind: 'doc', path: t.path, anchor: t.anchor }, where === 'browser' ? 'here' : where)
    }
  }

  function quickLookLink(a: LinkAction, from: string) {
    ql = null
    const t = resolveLink(a, from)
    if (t) void openTarget(t, whereFor(a))
  }

  // ---------- previews ----------

  async function renderEmbed(path: string): Promise<string> {
    return renderMarkdown(await readText(path), env(path))
  }

  /** A note rendered for a hover preview elsewhere (the sidebar), or null if it can't be read. */
  export async function previewHtml(path: string): Promise<string | null> {
    return renderEmbed(path).catch(() => null)
  }

  /** Hover preview for a note link: the note (or its section), rendered. */
  async function previewFor(a: LinkAction): Promise<{ html: string; anchor?: string } | null> {
    const t = resolveLink(a)
    if (!t || t.kind !== 'doc' || (t.path === pane.file && !t.anchor)) return null
    const html = await renderEmbed(t.path).catch(() => null)
    return html === null ? null : { html, anchor: t.anchor }
  }

  // ---------- menus ----------

  /** The toolbar's Copy button: a menu of ways to copy the note. */
  async function copyMenu() {
    const path = pane.file
    if (!path) return
    onfocus()
    await popupMenu([
      { id: 'markdown', text: 'Copy as Markdown', action: () => oncopy?.('markdown') },
      { id: 'rich', text: 'Copy as Rich Text', enabled: !pane.source, action: () => oncopy?.('rich') },
      { id: 'path', text: 'Copy Path', action: () => navigator.clipboard.writeText(path) },
      separator,
      { id: 'context', text: 'Copy Note and Linked Notes as Context', action: () => oncopy?.('context') },
      { id: 'related', text: 'Copy Note and Related Notes as Context', action: () => oncopy?.('related') },
    ])
  }

  /** Native context menu for a right-clicked link. */
  async function linkMenu(a: LinkAction) {
    const t = resolveLink(a)
    if (!t) return
    const copy = (text: string) => navigator.clipboard.writeText(text)
    const look: MenuItem = { id: 'quicklook', text: 'Quick Look', action: () => quickLook(t) }
    let items: MenuItem[]
    if (t.kind === 'external') {
      items = [
        look,
        separator,
        { id: 'open', text: 'Open Link in Browser', action: () => openTarget(t, 'here') },
        separator,
        { id: 'copy', text: 'Copy Link Address', action: () => copy(t.url) },
      ]
    } else if (t.kind === 'unresolved') {
      items = [{ id: 'missing', text: `“${t.name}” not found`, enabled: false }, separator, { id: 'copy', text: 'Copy Link Text', action: () => copy(t.name) }]
    } else if (t.kind === 'file') {
      items = [
        look,
        separator,
        { id: 'open', text: `Open “${basename(t.path)}” in Default App`, action: () => openTarget(t, 'here') },
        { id: 'reveal', text: 'Reveal in Finder', action: () => revealItemInDir(t.path) },
        separator,
        { id: 'copy', text: 'Copy Path', action: () => copy(t.path) },
      ]
    } else {
      const section = t.path === pane.file && !!t.anchor
      items = [
        look,
        separator,
        { id: 'open', text: section ? 'Jump to Section' : 'Open', action: () => openTarget(t, 'here') },
        { id: 'tab', text: 'Open in New Tab', action: () => openTarget(t, 'tab') },
        { id: 'window', text: 'Open in New Window', action: () => openTarget(t, 'window') },
        separator,
        { id: 'right', text: 'Open to the Right', action: () => openTarget(t, 'right') },
        { id: 'down', text: 'Open Below', action: () => openTarget(t, 'down') },
        separator,
        { id: 'reveal', text: 'Reveal in Finder', action: () => revealItemInDir(t.path) },
        { id: 'copy', text: `Copy Path of “${section ? 'Section' : titles.of(t.path)}”`, action: () => copy(t.path) },
      ]
    }
    await popupMenu(items)
  }

  // ---------- backlinks and the status bar ----------

  const backlinkGroups = $derived(groupBacklinks(backlinks, (p) => titles.of(p)))
  const minutes = $derived(Math.max(1, Math.round(doc.words / 230)))

  // Refresh "x minutes ago" now and then.
  let tickNow = $state(0)
  $effect(() => {
    const id = setInterval(() => tickNow++, 60_000)
    return () => clearInterval(id)
  })
  const modifiedText = $derived.by(() => {
    void tickNow
    return doc.modified ? ago(doc.modified) : ''
  })
</script>

<section class="pane" class:active class:multiple onpointerdowncapture={onfocus} onfocusin={onfocus} bind:this={section}>
  <header class="toolbar">
    {@render leading?.()}
    <button class="icon-btn" title="Back (⌘[)" aria-label="Back" disabled={!pane.canBack} onclick={() => go(-1)}>
      <svg viewBox="0 0 16 16" width="15" height="15"
        ><path d="M10 3.5L5.5 8l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg
      >
    </button>
    <button class="icon-btn" title="Forward (⌘])" aria-label="Forward" disabled={!pane.canForward} onclick={() => go(1)}>
      <svg viewBox="0 0 16 16" width="15" height="15"
        ><path d="M6 3.5L10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg
      >
    </button>
    {#if pane.graph}
      <nav class="crumbs" aria-label="Path"><span class="last">Graph</span></nav>
    {:else}
      <nav class="crumbs" aria-label="Path">
        {#each crumbs as c, i (i)}
          {#if i > 0}<span class="sep">›</span>{/if}
          <span class:last={i === crumbs.length - 1}>{i === crumbs.length - 1 ? titles.own(pane.file!) : c}</span>
          {#if i === crumbs.length - 1 && pane.dirty}<span class="edited-dot" title="Unsaved changes" aria-label="Unsaved changes"></span>{/if}
        {/each}
      </nav>
    {/if}
    <span class="toolbar-spacer"></span>
    {#if pane.loading}<span class="spinner" aria-label="Loading"></span>{/if}
    {#if notes && root}
      <button
        class="icon-btn"
        class:on={pane.graph}
        title={pane.graph ? 'Back to the note (⌥⌘G)' : 'Graph view (⌥⌘G)'}
        aria-label={pane.graph ? 'Close graph view' : 'Graph view'}
        aria-pressed={pane.graph}
        onclick={() => {
          onfocus()
          toggleGraph()
        }}
      >
        <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"
          ><circle cx="4" cy="4.5" r="2" fill="none" stroke="currentColor" stroke-width="1.3" /><circle
            cx="12"
            cy="6"
            r="2"
            fill="none"
            stroke="currentColor"
            stroke-width="1.3"
          /><circle cx="6.5" cy="12" r="2" fill="none" stroke="currentColor" stroke-width="1.3" /><path
            d="M5.8 5.2l4.3.6M5 6.3l1 3.8M10.6 7.5l-2.8 3"
            stroke="currentColor"
            stroke-width="1.2"
          /></svg
        >
      </button>
    {/if}
    {#if pane.file && !pane.graph}
      <button
        class="icon-btn"
        title={pane.source ? 'Show rendered note (⌥⌘U)' : 'Edit Markdown (⌥⌘U)'}
        aria-label={pane.source ? 'Show rendered note' : 'Edit Markdown'}
        onclick={() => {
          onfocus()
          void toggleSource()
        }}
      >
        {#if pane.source}
          <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"
            ><path
              d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8z"
              fill="none"
              stroke="currentColor"
              stroke-width="1.4"
              stroke-linejoin="round"
            /><circle cx="8" cy="8" r="2" fill="none" stroke="currentColor" stroke-width="1.4" /></svg
          >
        {:else}
          <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"
            ><path
              d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
            /></svg
          >
        {/if}
      </button>
      <button
        class="icon-btn"
        title="Find in note (⌘F)"
        aria-label="Find in note"
        onclick={() => {
          onfocus()
          if (pane.source && editor) editor.toggleFind()
          else viewer.toggleFind()
        }}
      >
        <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"
          ><circle cx="7" cy="7" r="4.25" fill="none" stroke="currentColor" stroke-width="1.4" /><path
            d="M10.2 10.2l3.3 3.3"
            stroke="currentColor"
            stroke-width="1.4"
            stroke-linecap="round"
          /></svg
        >
      </button>
      {#if oncopy}
        <button class="icon-btn" title="Copy note…" aria-label="Copy note" aria-haspopup="menu" onclick={() => void copyMenu()}>
          <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"
            ><rect x="5.25" y="5.25" width="8" height="8.5" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.3" /><path
              d="M10.75 3.6V3.4a1.6 1.6 0 0 0-1.6-1.6H4.4a1.6 1.6 0 0 0-1.6 1.6v5.3a1.6 1.6 0 0 0 1.6 1.6h.35"
              fill="none"
              stroke="currentColor"
              stroke-width="1.3"
            /></svg
          >
        </button>
      {/if}
    {/if}
    <button class="icon-btn pane-action" title="Split right (⌘D)" aria-label="Split right" onclick={() => onsplit('right')}>
      <svg viewBox="0 0 16 16" width="15" height="15"
        ><rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2" fill="none" stroke="currentColor" stroke-width="1.3" /><path
          d="M8 3v10"
          stroke="currentColor"
          stroke-width="1.3"
        /></svg
      >
    </button>
    <button class="icon-btn pane-action" title="Split down (⌥⌘D)" aria-label="Split down" onclick={() => onsplit('down')}>
      <svg viewBox="0 0 16 16" width="15" height="15"
        ><rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2" fill="none" stroke="currentColor" stroke-width="1.3" /><path
          d="M2 8h12"
          stroke="currentColor"
          stroke-width="1.3"
        /></svg
      >
    </button>
    {#if multiple || pane.file}
      <button
        class="icon-btn pane-action"
        title={multiple ? 'Close pane (⌘W)' : 'Close note (⌘W)'}
        aria-label={multiple ? 'Close pane' : 'Close note'}
        onclick={onclose}
      >
        <svg viewBox="0 0 16 16" width="14" height="14"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" /></svg>
      </button>
    {/if}
    {@render trailing?.()}
  </header>

  {#if pane.error}
    <div class="error-banner" role="alert">
      <span>{pane.error}</span>
      <button class="icon-btn" aria-label="Dismiss" onclick={() => (pane.error = null)}>✕</button>
    </div>
  {/if}

  {#if pane.graph && notes}
    <div class="graph-area">
      <GraphView
        {notes}
        {root}
        current={pane.file}
        onopen={(path, where) => {
          if (where === 'here') {
            pane.graph = false
            if (path !== pane.file) void load(path)
          } else onopen(path, where)
        }}
        ontag={(tag) => ontag?.(tag)}
        onpreview={(path) => (ql = { kind: 'doc', path })}
      />
    </div>
  {/if}

  {#if doc.editorText !== null && pane.file}
    <div class="doc-area" class:hidden={!pane.source || pane.graph} bind:this={editorHost}>
      {#key doc.editorKey}
        <SourceEditor
          bind:this={editor}
          text={doc.editorText}
          {zoom}
          lines={settings.current.codeLineNumbers}
          onchange={doc.edited}
          onsave={() => void save()}
          onprogress={progressed}
          complete={completion}
          onfiles={saveFiles}
        />
      {/key}
    </div>
  {/if}

  <div class="doc-area" class:hidden={!pane.file || pane.graph || (pane.source && doc.editorText !== null)}>
    <Viewer
      bind:this={viewer}
      {zoom}
      {readable}
      onlink={handleLink}
      onlinkmenu={linkMenu}
      onoutline={(o) => (pane.outline = o)}
      onactiveheading={(id) => (pane.activeHeading = id)}
      {renderEmbed}
      {previewFor}
      onstats={(st) => (doc.words = st.words)}
      onprogress={progressed}
      onquicklook={(a) => {
        const t = resolveLink(a)
        if (t) quickLook(t)
      }}
      {ontag}
      footer={pane.source ? undefined : backlinksFooter}
    />
    {#snippet backlinksFooter()}
      <Backlinks bind:this={backlinksView} groups={backlinkGroups} {onbacklink} />
    {/snippet}
  </div>

  {#if settings.current.statusBar && pane.file && !pane.graph}
    <footer class="statusbar">
      <span>{doc.words.toLocaleString()} {doc.words === 1 ? 'word' : 'words'}</span>
      <span>{minutes} min read</span>
      {#if backlinks.length}
        <button class="status-link" title="Show backlinks" onclick={() => backlinksView?.scrollIntoView()}>
          {backlinkGroups.length}
          {backlinkGroups.length === 1 ? 'backlink' : 'backlinks'}
        </button>
      {/if}
      <span class="grow"></span>
      {#if doc.editorText !== null}
        {#if settings.current.autoSave}
          <span class="save-state" class:dirty={pane.dirty} title={pane.dirty ? 'Saving automatically' : 'All changes saved'}
            >{doc.saving || pane.dirty ? 'Saving…' : 'Saved'}</span
          >
        {:else if pane.dirty}
          <button class="status-link save-state dirty" title="Save (⌘S)" onclick={() => void save()}>{doc.saving ? 'Saving…' : 'Unsaved changes'}</button>
        {:else}
          <span class="save-state">Saved</span>
        {/if}
      {:else if doc.modified}<span title={new Date(doc.modified).toLocaleString()}>Edited {modifiedText}</span>{/if}
      <span class="progress" title="{Math.round(doc.progress * 100)}% read"><span style:width="{doc.progress * 100}%"></span></span>
      <span>{Math.round(doc.progress * 100)}%</span>
      {#if status}<span class="status-tools">{@render status()}</span>{/if}
    </footer>
  {/if}

  {#if !pane.file && !pane.graph}
    <div class="placeholder">
      <p>Select a document in the sidebar</p>
      {#if root}<p class="hint">or press <kbd>⌘O</kbd> to search {index.markdownFiles.length} files</p>{/if}
    </div>
  {/if}
  {#if ql}
    <QuickLook
      target={ql}
      {zoom}
      render={renderEmbed}
      renderText={(text, path) => renderMarkdown(text, env(path))}
      onopen={quickLookOpen}
      onlink={quickLookLink}
      onclose={() => (ql = null)}
    />
  {/if}
</section>
