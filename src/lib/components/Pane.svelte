<script lang="ts">
  import { titles } from '../titles.svelte'
  import { tick, type Snippet } from 'svelte'
  import { Menu } from '@tauri-apps/api/menu'
  import { openUrl, revealItemInDir } from '@tauri-apps/plugin-opener'
  import { message } from '@tauri-apps/plugin-dialog'
  import Viewer, { type LinkAction } from './Viewer.svelte'
  import { convertFileSrc } from '@tauri-apps/api/core'
  import { fileModified, importAttachment, openLocal, pathKind, quickLookFile, readText, saveAttachment, userName, writeTextFile } from '../api'
  import type { CompletionData } from '../editing'
  import { headingChanges, headingList, renameSelfLinks, type Heading, type HeadingChanges } from '../headings'
  import { encodeDest, relPath } from '../relink'
  import SourceEditor from './SourceEditor.svelte'
  import QuickLook, { type QuickLookTarget } from './QuickLook.svelte'
  import type { Backlink, NoteIndexState } from '../notes.svelte'
  import GraphView from './GraphView.svelte'
  import type { Mention } from '../api'
  import { settings } from '../settings.svelte'
  import { renderMarkdown, type RenderEnv } from '../markdown/render'
  import type { FileIndexState } from '../workspace.svelte'
  import { lastScroll, type CopyWhat, type OpenWhere, type PaneState } from '../pane.svelte'
  import { basename, displayName, dirname, extname, isImage, isMarkdown, isUnder, join, relative, stem } from '../paths'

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
  }

  let { pane, root, index, zoom, readable, active, multiple, leading, trailing, status, backlinks = [], notes, onbacklink, onedit, onheadingrename, ontag, onfocus, onopen, onloaded, onsplit, onclose, oncopy }: Props =
    $props()

  let viewer: Viewer
  let editor: SourceEditor | undefined = $state()
  let editorHost: HTMLDivElement | undefined = $state()

  const crumbs = $derived(pane.file ? relative(root, pane.file).split('/') : [])

  function env(path: string): RenderEnv {
    return { docPath: path, root: notes?.bundleRoot(path, root) ?? root, resolve: (t) => index.resolve(t, path, root) }
  }

  // ---------- public API (used by App via bind:this) ----------

  export async function load(path: string, opts: { anchor?: string; scrollTop?: number; push?: boolean } = {}) {
    const push = opts.push ?? true
    if (path !== pane.file && !(await confirmLeave())) return
    pane.loading = true
    // Coming back to a note returns to where you left it.
    if (pane.file) lastScroll.set(pane.file, viewer.getScroll())
    const scrollTop = opts.scrollTop ?? (opts.anchor || path === pane.file ? undefined : lastScroll.get(path))
    try {
      const text = await readText(path)
      const html = await renderMarkdown(text, env(path))
      if (push) {
        const cur = pane.history[pane.historyIndex]
        if (cur) cur.scroll = viewer.getScroll()
        pane.history = pane.history.slice(0, pane.historyIndex + 1)
        if (pane.history[pane.historyIndex]?.path !== path) {
          pane.history.push({ path, scroll: 0 })
          pane.historyIndex = pane.history.length - 1
        }
      }
      const same = path === pane.file
      pane.file = path
      pane.error = null
      if (!same) editorText = null
      if (pane.source && editorText === null) startEditing(text)
      else if (editorText !== null && !pane.dirty) {
        savedText = latestText = text
        editor?.setText(text)
      }
      // A note with unsaved edits previews them, not what's on disk.
      const preview = editorText !== null && pane.dirty ? await renderMarkdown(latestText, env(path)) : html
      shownText = editorText !== null && pane.dirty ? latestText : text
      await viewer.show(preview, { anchor: opts.anchor, scrollTop: pane.source ? 0 : scrollTop, path })
      void fileModified(path).then((t) => (modified = t))
      onloaded(path)
    } catch (e) {
      pane.error = String(e)
    } finally {
      pane.loading = false
      pane.syncHistoryFlags()
    }
  }

  /** The file changed on disk (or, with `force`, re-render from scratch: View › Reload). */
  export async function rerender(force = false) {
    const path = pane.file
    if (!path) return
    if (force && !pane.source) {
      if ((await pathKind(path)) !== 'missing') await load(path, { scrollTop: viewer.getScroll(), push: false })
      return
    }
    if ((await pathKind(path)) === 'missing') {
      pane.error = `“${basename(path)}” was moved or deleted. Showing the last version.`
      return
    }
    let text: string
    try {
      text = await readText(path)
    } catch (e) {
      pane.error = String(e)
      return
    }
    if (path !== pane.file) return
    void fileModified(path).then((t) => (modified = t))
    if (editorText !== null) {
      // Our own save coming back, or what we're already showing.
      if (text === savedText || text === latestText) return
      if (pane.dirty) {
        pane.error = `“${basename(path)}” was changed by another app. Your unsaved edits are kept — saving will replace it.`
        return
      }
      savedText = latestText = text
      baseHeadings = headingList(text)
      editor?.setText(text)
    }
    if (text !== shownText) await showText(text)
  }

  /** Re-render from text (patching only the blocks that changed). */
  async function showText(text: string) {
    const path = pane.file
    if (!path) return
    shownText = text
    const html = await renderMarkdown(text, env(path))
    if (path === pane.file && text === shownText) await viewer.patch(html)
  }

  // Live preview: renders of edited text, one at a time, always ending on the latest.
  let liveText: string | null = null
  let liveBusy = false
  async function pumpLive() {
    if (liveBusy) return
    liveBusy = true
    try {
      while (liveText !== null) {
        const t = liveText
        liveText = null
        await showText(t)
      }
    } finally {
      liveBusy = false
    }
  }

  /** The note was edited in another pane: follow along. */
  export function liveUpdate(text: string) {
    if (editorText !== null) {
      if (pane.dirty) return
      savedText = latestText = text
      editor?.setText(text)
    }
    liveText = text
    void pumpLive()
  }

  export function go(delta: number) {
    const next = pane.historyIndex + delta
    if (next < 0 || next >= pane.history.length) return
    pane.history[pane.historyIndex].scroll = viewer.getScroll()
    pane.historyIndex = next
    const h = pane.history[next]
    void load(h.path, { scrollTop: h.scroll, push: false })
  }

  /** Close the document: the pane becomes empty (history too). */
  export function clear() {
    clearTimeout(saveTimer)
    pane.dirty = false
    editorText = null
    if (pane.file) lastScroll.set(pane.file, viewer.getScroll())
    viewer.clear()
    pane.file = null
    pane.error = null
    pane.outline = []
    pane.activeHeading = null
    pane.history = []
    pane.historyIndex = -1
    pane.syncHistoryFlags()
    words = 0
    modified = null
  }

  /** Switch between the rendered note and its Markdown source, keeping your place. */
  export async function toggleSource() {
    if (!pane.file) return
    const at = progress
    if (pane.source) {
      if (settings.current.autoSave && (await flushSave())) await checkHeadings()
      pane.source = false
      // Unsaved edits stay in the (hidden) editor; the preview shows them.
      if (!pane.dirty) editorText = null
      await tick()
      // Fresh render now that it's visible (diagrams size themselves to the pane).
      const text = pane.dirty ? latestText : savedText
      shownText = text
      await viewer.show(await renderMarkdown(text, env(pane.file)), { path: pane.file })
      viewer.scrollToFraction(at)
      void fileModified(pane.file).then((t) => (modified = t))
    } else {
      if (editorText === null) startEditing(shownText ?? (await readText(pane.file)))
      pane.source = true
      await tick()
      editor?.scrollToFraction(at)
      editor?.focus()
    }
  }

  // ---------- editing ----------

  /** Text the editor started with (it owns the text after that). */
  let editorText = $state<string | null>(null)
  let editorKey = $state(0)
  /** What's on disk as far as we know, and what the rendered view shows. */
  let savedText = ''
  let shownText: string | null = null
  /** The editor's current text. */
  let latestText = ''
  let saving = $state(false)
  let saveTimer = 0
  const SAVE_DELAY = 500

  // ---------- completion and attachments ----------

  const completion: CompletionData = {
    files: () => index.files,
    tags: () => notes?.tagCounts() ?? [],
    docPath: () => pane.file,
    root: () => root,
    // By name or path, else by title (`[[Monthly Revenue#…` in an OKF bundle).
    resolve: (t) => (pane.file ? (index.resolve(t, pane.file, root) ?? index.markdownFiles.find((f) => titles.of(f).toLowerCase() === t.trim().toLowerCase()) ?? null) : null),
    title: (p) => titles.of(p),
    read: readText,
    markdownLink: markdownLinkTo,
    types: () => notes?.typeCounts().map((t) => t.type) ?? [],
    actor: () => okfActor(),
  }

  /** You, as an OKF actor: `human:<Settings name or account name>`. */
  function okfActor(): string {
    return `human:${settings.current.okfActor || account || 'me'}`
  }
  let account = ''
  void userName().then((n) => (account = n))

  /**
   * Change the note's text through a command (Mark Verified…): in the editor when it's
   * open (saved if it had no other edits), else on disk. Returns what changed.
   */
  export async function editText(fn: (text: string) => string): Promise<{ path: string; before: string; after: string; saved: boolean } | null> {
    const path = pane.file
    if (!path) return null
    if (editorText !== null) {
      const before = latestText
      const after = fn(before)
      if (after === before) return null
      const wasDirty = pane.dirty
      if (editor) editor.setText(after)
      else edited(after)
      if (!wasDirty) await flushSave()
      return { path, before, after, saved: !wasDirty }
    }
    const before = await readText(path)
    const after = fn(before)
    if (after === before) return null
    await writeTextFile(path, after)
    await rerender()
    return { path, before, after, saved: true }
  }

  /** Edit the note with the cursor at the end of a line (a new log entry). */
  export async function editAtLine(line: number) {
    if (!pane.source) await toggleSource()
    await tick()
    editor?.goToLine(line, true)
  }

  /** Markdown linking the current note to `path` (an image is embedded). */
  function linkTo(path: string, alt = stem(path)): string {
    const dest = encodeDest(relPath(dirname(pane.file!), path))
    return isImage(path) ? `![${alt}](${dest})` : `[${alt}](${dest})`
  }

  function stamp() {
    const d = new Date()
    const p = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
  }

  function base64(buf: ArrayBuffer): string {
    const bytes = new Uint8Array(buf)
    let bin = ''
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return btoa(bin)
  }

  /** Pasted or dropped file data: saved next to the note. */
  async function saveFiles(files: File[]): Promise<string | null> {
    if (!pane.file) return null
    const dir = dirname(pane.file)
    const out: string[] = []
    try {
      for (const f of files) {
        // Screenshots and copied images arrive as "image.png": give them a findable name.
        const generic = !f.name || /^image\.\w+$/i.test(f.name)
        const ext = f.name.includes('.') ? f.name.split('.').pop()! : (f.type.split('/')[1] ?? 'png').replace('jpeg', 'jpg')
        const name = generic ? `Pasted image ${stamp()}.${ext}` : f.name
        const path = await saveAttachment(dir, name, base64(await f.arrayBuffer()))
        out.push(linkTo(path, generic ? '' : stem(path)))
      }
    } catch (e) {
      pane.error = `Couldn’t save the file: ${e}`
    }
    return out.length ? out.join('\n') : null
  }

  /** Edit › Undo / Redo with focus in this pane's editor; false if it doesn't have focus. */
  export function editorHistory(dir: 'undo' | 'redo'): boolean {
    return !!editor?.hasFocus() && editor.undoRedo(dir)
  }

  /** `[[Name]]` for a note (by path if the name is taken), a Markdown link for anything else. */
  /** Markdown links instead of wikilinks here (Settings › Editing › Insert links as; OKF bundles have no wikilinks). */
  function markdownLinks(): boolean {
    const style = settings.current.linkStyle
    return style === 'markdown' || (style === 'auto' && !!pane.file && !!notes?.isOkf(pane.file, root))
  }

  /**
   * `[Title](/path.md#anchor)` from the OKF bundle's top (the spec's recommended form),
   * or relative outside a bundle; null when wikilinks are wanted.
   */
  function markdownLinkTo(path: string, anchor?: string, text?: string): string | null {
    if (!pane.file || !markdownLinks()) return null
    const label0 = (text ?? titles.of(path)).replace(/([[\]])/g, '\\$1')
    if (path === pane.file && anchor) return `[${label0}](#${anchor})`
    const okf = !!notes?.isOkf(pane.file, root)
    const bundle = okf ? notes?.bundleRoot(pane.file, root) : null
    const dest = bundle && isUnder(path, bundle) ? '/' + relative(bundle, path) : relPath(dirname(pane.file), path)
    const label = (text ?? titles.of(path)).replace(/([[\]])/g, '\\$1')
    return `[${label}](${encodeDest(dest)}${anchor ? '#' + anchor : ''})`
  }

  function linkFor(path: string): string {
    if (!isMarkdown(path)) return linkTo(path)
    const md = markdownLinkTo(path)
    if (md) return md
    const name = stem(path)
    if (!root || index.resolve(name, pane.file!, root) === path) return `[[${name}]]`
    return `[[${relative(root, path).replace(/\.[^./]+$/, '')}]]`
  }

  /** A note dragged from the sidebar onto the editor: link to it where it's dropped. False if not over the editor. */
  export function dropNoteLink(path: string, x: number, y: number): boolean {
    if (!overEditor(x, y)) return false
    editor!.insert(linkFor(path), editor!.posAt(x, y) ?? undefined)
    return true
  }

  /** Is a window point over this pane's editor? */
  function overEditor(x: number, y: number): boolean {
    if (!editor || !pane.source || pane.graph || !pane.file) return false
    const el = document.elementFromPoint(x, y)
    return !!el && !!editorHost?.contains(el)
  }

  /** A Finder drag is over the window: true (and show the drop point) if it's over the editor. */
  export function dragOver(x: number, y: number): boolean {
    if (!overEditor(x, y)) return false
    editor!.dropHint(x, y)
    return true
  }

  /**
   * Files dropped from Finder onto the editor: link to them (copying files from
   * outside the folder next to the note first). False if not over the editor.
   */
  export async function dropPaths(paths: string[], x: number, y: number): Promise<boolean> {
    if (!overEditor(x, y)) return false
    const at = editor!.posAt(x, y) ?? undefined
    const dir = dirname(pane.file!)
    const out: string[] = []
    try {
      for (const p of paths) {
        if ((await pathKind(p)) !== 'file') continue
        const inside = root ? isUnder(p, root) : dirname(p) === dir
        out.push(linkTo(inside ? p : await importAttachment(p, dir)))
      }
    } catch (e) {
      pane.error = `Couldn’t add the file: ${e}`
    }
    if (out.length) editor!.insert(out.join('\n'), at)
    return true
  }

  function startEditing(text: string) {
    baseHeadings = headingList(text)
    savedText = latestText = text
    pane.dirty = false
    editorText = text
    editorKey++
  }

  function edited(text: string) {
    if (!pane.file) return
    latestText = text
    pane.dirty = text !== savedText
    pane.edits++
    onedit?.(pane.file, text)
    clearTimeout(saveTimer)
    if (pane.dirty && settings.current.autoSave) saveTimer = window.setTimeout(() => void flushSave(), SAVE_DELAY)
  }

  /** Write unsaved edits now (⌘S). False if that failed. */
  /** Headings as last saved (or loaded), to notice renames on the next save. */
  let baseHeadings: Heading[] = []

  /** After a save: offer to fix links to headings that were renamed since the last one. */
  async function checkHeadings() {
    const path = pane.file
    if (!path || editorText === null) return
    const now = headingList(savedText)
    const changes = headingChanges(baseHeadings, now)
    baseHeadings = now
    if ((!changes.renames.length && !changes.anchors.length) || !onheadingrename) return
    const own = renameSelfLinks(pane.dirty ? latestText : savedText, changes, stem(path))
    await onheadingrename(path, changes, {
      count: own.count,
      apply: async () => {
        if (!own.count || pane.file !== path) return
        const fresh = renameSelfLinks(pane.dirty ? latestText : savedText, changes, stem(path)).text
        const wasDirty = pane.dirty
        if (editor) editor.setText(fresh)
        else edited(fresh)
        if (!wasDirty) await flushSave()
      },
    })
  }

  /** File › Save: write the note, then look for renamed headings. */
  export async function save(): Promise<boolean> {
    const ok = await flushSave()
    if (ok) await checkHeadings()
    return ok
  }

  /** The note's text with unsaved edits, if it has any. */
  export function unsavedText(): string | null {
    return pane.dirty && pane.file ? latestText : null
  }

  export async function flushSave(): Promise<boolean> {
    clearTimeout(saveTimer)
    const path = pane.file
    if (!pane.dirty || !path) return true
    const text = latestText
    saving = true
    try {
      await writeTextFile(path, text)
      savedText = text
      pane.dirty = latestText !== text
      modified = Date.now()
      // Keep the (hidden) rendered view current for print, export and switching back.
      liveText = text
      void pumpLive()
      return true
    } catch (e) {
      pane.error = `Couldn’t save “${basename(path)}”: ${e}`
      return false
    } finally {
      saving = false
    }
  }

  /** Throw away unsaved edits (other panes go back to the saved text too). */
  function discard() {
    clearTimeout(saveTimer)
    if (!pane.dirty || !pane.file) return
    pane.dirty = false
    latestText = savedText
    onedit?.(pane.file, savedText)
    if (pane.source) {
      editorText = savedText
      editorKey++
    } else editorText = null
    liveText = savedText
    void pumpLive()
  }

  /**
   * Before this pane leaves the note: save (Auto-save) or ask Save / Don't Save / Cancel.
   * False means stay.
   */
  export async function confirmLeave(): Promise<boolean> {
    if (!pane.dirty || !pane.file) return true
    if (settings.current.autoSave) return save()
    const answer = await message('Your changes will be lost if you don’t save them.', {
      title: `Do you want to save the changes you made to “${displayName(pane.file)}”?`,
      kind: 'warning',
      buttons: { yes: 'Save', no: 'Don’t Save', cancel: 'Cancel' },
    })
    if (answer === 'Save' || answer === 'Yes') return save()
    if (answer === 'Don’t Save' || answer === 'No') {
      discard()
      return true
    }
    return false
  }

  // With Auto-save, also save when the window loses focus.
  $effect(() => {
    if (!settings.current.autoSave) return
    const save = () => void flushSave()
    window.addEventListener('blur', save)
    window.addEventListener('pagehide', save)
    return () => {
      window.removeEventListener('blur', save)
      window.removeEventListener('pagehide', save)
    }
  })

  /** Show / hide the graph in this pane. */
  export function toggleGraph() {
    pane.graph = !pane.graph
  }

  export const focusEditor = () => editor?.focus()
  export const getScroll = () => viewer.getScroll()
  export const article = () => viewer.contentEl()
  export const scrollToAnchor = (id: string) => viewer.scrollToAnchor(id)
  export const openFind = () => (pane.source && editor ? editor.openFind() : viewer.openFind())
  export const findNext = (dir: number) => (pane.source && editor ? editor.findNext(dir) : viewer.findNext(dir))
  export const revealText = (text: string, context: string, nth: number, line?: number) =>
    pane.source && editor ? (line ? editor.goToLine(line) : undefined) : viewer.revealText(text, context, nth)
  export const refreshPreviews = () => viewer.refreshPreviews()

  // ---------- links ----------

  type Target =
    | { kind: 'external'; url: string }
    | { kind: 'doc'; path: string; anchor?: string }
    | { kind: 'file'; path: string }
    | { kind: 'unresolved'; name: string }

  /** Turn a clicked link into something openable (resolving relative paths and bare note names). */
  function resolveLink(a: LinkAction, from: string | null = pane.file): Target | null {
    const file = from
    switch (a.kind) {
      case 'external':
        return { kind: 'external', url: a.url }
      case 'unresolved':
        return { kind: 'unresolved', name: a.name }
      case 'anchor':
        return file ? { kind: 'doc', path: file, anchor: a.anchor } : null
      case 'doc':
        return { kind: 'doc', path: a.path, anchor: a.anchor }
    }
    const t = a.target
    if (!t) return file && a.anchor ? { kind: 'doc', path: file, anchor: a.anchor } : null
    const base = file ? dirname(file) : (root ?? '/')
    let path = t.startsWith('/') ? t : join(base, t)
    if (t.startsWith('/') && root && !index.files.includes(path)) {
      // `/x.md` means "from the top of the bundle" (OKF), or of the open folder.
      const bundle = file ? notes?.bundleRoot(file, root) : null
      const hit = [bundle, root].filter((r): r is string => !!r).map((r) => join(r, t)).find((p) => index.files.includes(p))
      if (hit) path = hit
    }
    // Front matter paths like `policies/x.md` are often meant from the bundle's top (OKF §6.2).
    if (!t.startsWith('/') && !t.startsWith('.') && root && file && !index.files.includes(path)) {
      const bundle = notes?.bundleRoot(file, root)
      if (bundle && index.files.includes(join(bundle, t))) path = join(bundle, t)
    }
    if (!extname(path)) {
      const guess = index.resolve(t, file ?? path, root)
      if (guess) path = guess
      else if (index.files.includes(path + '.md')) path = path + '.md'
    }
    return isMarkdown(path) ? { kind: 'doc', path, anchor: a.anchor } : { kind: 'file', path }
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
      } else await load(t.path, { anchor: t.anchor })
    }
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
    if (!t) return
    const mods = a.kind === 'doc' || a.kind === 'local' ? a : null
    void openTarget(t, mods?.newTab ? 'tab' : mods?.split ? 'right' : 'here')
  }

  async function handleLink(a: LinkAction) {
    const t = resolveLink(a)
    if (!t) return
    const mods = a.kind === 'doc' || a.kind === 'local' ? a : null
    await openTarget(t, mods?.newTab ? 'tab' : mods?.split ? 'right' : 'here')
  }

  /** The toolbar's Copy button: a menu of ways to copy the note. */
  async function copyMenu() {
    const path = pane.file
    if (!path) return
    onfocus()
    const sep = { item: 'Separator' as const }
    const items = [
      { id: 'markdown', text: 'Copy as Markdown', action: () => oncopy?.('markdown') },
      { id: 'rich', text: 'Copy as Rich Text', enabled: !pane.source, action: () => oncopy?.('rich') },
      { id: 'path', text: 'Copy Path', action: () => navigator.clipboard.writeText(path) },
      sep,
      { id: 'context', text: 'Copy Note and Linked Notes as Context', action: () => oncopy?.('context') },
      { id: 'related', text: 'Copy Note and Related Notes as Context', action: () => oncopy?.('related') },
    ]
    // Menu.new() replaces each `action` with an IPC channel in place, so keep a copy for dev tooling.
    if (import.meta.env.DEV) (window as unknown as { __lastCopyMenu: typeof items }).__lastCopyMenu = items.map((i) => ({ ...i }))
    const menu = await Menu.new({ items })
    await menu.popup()
  }

  /** Native context menu for a right-clicked link. */
  async function linkMenu(a: LinkAction) {
    const t = resolveLink(a)
    if (!t) return
    const copy = (text: string) => navigator.clipboard.writeText(text)
    type Item = { id: string; text: string; enabled?: boolean; action?: () => unknown } | { item: 'Separator' }
    const sep: Item = { item: 'Separator' }
    let items: Item[]
    const look: Item = { id: 'quicklook', text: 'Quick Look', action: () => quickLook(t) }
    if (t.kind === 'external') {
      items = [
        look,
        sep,
        { id: 'open', text: 'Open Link in Browser', action: () => openTarget(t, 'here') },
        sep,
        { id: 'copy', text: 'Copy Link Address', action: () => copy(t.url) },
      ]
    } else if (t.kind === 'unresolved') {
      items = [
        { id: 'missing', text: `“${t.name}” not found`, enabled: false },
        sep,
        { id: 'copy', text: 'Copy Link Text', action: () => copy(t.name) },
      ]
    } else if (t.kind === 'file') {
      items = [
        look,
        sep,
        { id: 'open', text: `Open “${basename(t.path)}” in Default App`, action: () => openTarget(t, 'here') },
        { id: 'reveal', text: 'Reveal in Finder', action: () => revealItemInDir(t.path) },
        sep,
        { id: 'copy', text: 'Copy Path', action: () => copy(t.path) },
      ]
    } else {
      const same = t.path === pane.file
      const label = same && t.anchor ? 'Section' : titles.of(t.path)
      items = [
        look,
        sep,
        { id: 'open', text: same && t.anchor ? 'Jump to Section' : 'Open', action: () => openTarget(t, 'here') },
        { id: 'tab', text: 'Open in New Tab', action: () => openTarget(t, 'tab') },
        { id: 'window', text: 'Open in New Window', action: () => openTarget(t, 'window') },
        sep,
        { id: 'right', text: 'Open to the Right', action: () => openTarget(t, 'right') },
        { id: 'down', text: 'Open Below', action: () => openTarget(t, 'down') },
        sep,
        { id: 'reveal', text: 'Reveal in Finder', action: () => revealItemInDir(t.path) },
        { id: 'copy', text: `Copy Path of “${label}”`, action: () => copy(t.path) },
      ]
    }
    // Menu.new() replaces each `action` with an IPC channel in place, so keep a copy for dev tooling.
    if (import.meta.env.DEV) (window as unknown as { __lastLinkMenu: Item[] }).__lastLinkMenu = items.map((i) => ({ ...i }))
    const menu = await Menu.new({ items })
    await menu.popup()
  }

  async function renderEmbed(path: string): Promise<string> {
    return renderMarkdown(await readText(path), env(path))
  }

  /** A note rendered for a hover preview elsewhere (the sidebar), or null if it can't be read. */
  export async function previewHtml(path: string): Promise<string | null> {
    try {
      return await renderEmbed(path)
    } catch {
      return null
    }
  }

  /** Show a note in this pane's Quick Look panel (Space over a sidebar row). */
  export function quickLookNote(path: string) {
    ql = { kind: 'doc', path }
  }

  /** Hover preview for a note link: the note (or its section), rendered. */
  async function previewFor(a: LinkAction): Promise<{ html: string; anchor?: string } | null> {
    const t = resolveLink(a)
    if (!t || t.kind !== 'doc') return null
    if (t.path === pane.file && !t.anchor) return null
    try {
      return { html: await renderEmbed(t.path), anchor: t.anchor }
    } catch {
      return null
    }
  }

  // ---------- backlinks ----------

  let backlinksEl: HTMLElement | undefined = $state()
  const BL_LINES = 3
  let blExpanded = $state(new Set<string>())
  /** One entry per linking note; each line listed once (several links on a line → first one marked). */
  const backlinkGroups = $derived.by(() => {
    const groups = new Map<string, Mention[]>()
    for (const b of backlinks) {
      const list = groups.get(b.from) ?? []
      if (!list.some((m) => m.line === b.mention.line)) list.push(b.mention)
      groups.set(b.from, list)
    }
    for (const list of groups.values()) list.sort((a, b) => a.line - b.line)
    return [...groups.entries()].sort((a, b) => titles.of(a[0]).localeCompare(titles.of(b[0])))
  })

  function segments(m: Mention): { text: string; hit: boolean }[] {
    if (m.end <= m.start) return [{ text: m.text, hit: false }]
    return [
      { text: m.text.slice(0, m.start), hit: false },
      { text: m.text.slice(m.start, m.end), hit: true },
      { text: m.text.slice(m.end), hit: false },
    ].filter((x) => x.text)
  }

  // ---------- status bar ----------

  let words = $state(0)
  let progress = $state(0)
  let modified = $state<number | null>(null)
  const minutes = $derived(Math.max(1, Math.round(words / 230)))

  function ago(t: number): string {
    const s = (Date.now() - t) / 1000
    const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
    if (s < 60) return 'just now'
    if (s < 3600) return rtf.format(-Math.round(s / 60), 'minute')
    if (s < 86400) return rtf.format(-Math.round(s / 3600), 'hour')
    if (s < 86400 * 30) return rtf.format(-Math.round(s / 86400), 'day')
    return new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
  }

  // Refresh "x minutes ago" now and then.
  let tickNow = $state(0)
  $effect(() => {
    const id = setInterval(() => tickNow++, 60_000)
    return () => clearInterval(id)
  })
  const modifiedText = $derived.by(() => {
    void tickNow
    return modified ? ago(modified) : ''
  })
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<section class="pane" class:active class:multiple onpointerdowncapture={onfocus} onfocusin={onfocus}>
  <header class="toolbar">
    {@render leading?.()}
    <button class="icon-btn" title="Back (⌘[)" aria-label="Back" disabled={!pane.canBack} onclick={() => go(-1)}>
      <svg viewBox="0 0 16 16" width="15" height="15"><path d="M10 3.5L5.5 8l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
    </button>
    <button class="icon-btn" title="Forward (⌘])" aria-label="Forward" disabled={!pane.canForward} onclick={() => go(1)}>
      <svg viewBox="0 0 16 16" width="15" height="15"><path d="M6 3.5L10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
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
        <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><circle cx="4" cy="4.5" r="2" fill="none" stroke="currentColor" stroke-width="1.3" /><circle cx="12" cy="6" r="2" fill="none" stroke="currentColor" stroke-width="1.3" /><circle cx="6.5" cy="12" r="2" fill="none" stroke="currentColor" stroke-width="1.3" /><path d="M5.8 5.2l4.3.6M5 6.3l1 3.8M10.6 7.5l-2.8 3" stroke="currentColor" stroke-width="1.2" /></svg>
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
          <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" /><circle cx="8" cy="8" r="2" fill="none" stroke="currentColor" stroke-width="1.4" /></svg>
        {:else}
          <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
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
        <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><circle cx="7" cy="7" r="4.25" fill="none" stroke="currentColor" stroke-width="1.4" /><path d="M10.2 10.2l3.3 3.3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" /></svg>
      </button>
      {#if oncopy}
        <button class="icon-btn" title="Copy note…" aria-label="Copy note" aria-haspopup="menu" onclick={() => void copyMenu()}>
          <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><rect x="5.25" y="5.25" width="8" height="8.5" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.3" /><path d="M10.75 3.6V3.4a1.6 1.6 0 0 0-1.6-1.6H4.4a1.6 1.6 0 0 0-1.6 1.6v5.3a1.6 1.6 0 0 0 1.6 1.6h.35" fill="none" stroke="currentColor" stroke-width="1.3" /></svg>
        </button>
      {/if}
    {/if}
    <button class="icon-btn pane-action" title="Split right (⌘D)" aria-label="Split right" onclick={() => onsplit('right')}>
      <svg viewBox="0 0 16 16" width="15" height="15"><rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2" fill="none" stroke="currentColor" stroke-width="1.3" /><path d="M8 3v10" stroke="currentColor" stroke-width="1.3" /></svg>
    </button>
    <button class="icon-btn pane-action" title="Split down (⌥⌘D)" aria-label="Split down" onclick={() => onsplit('down')}>
      <svg viewBox="0 0 16 16" width="15" height="15"><rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2" fill="none" stroke="currentColor" stroke-width="1.3" /><path d="M2 8h12" stroke="currentColor" stroke-width="1.3" /></svg>
    </button>
    {#if multiple || pane.file}
      <button class="icon-btn pane-action" title={multiple ? 'Close pane (⌘W)' : 'Close note (⌘W)'} aria-label={multiple ? 'Close pane' : 'Close note'} onclick={onclose}>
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

  {#if editorText !== null && pane.file}
    <div class="doc-area" class:hidden={!pane.source || pane.graph} bind:this={editorHost}>
      {#key editorKey}
        <SourceEditor
          bind:this={editor}
          text={editorText}
          {zoom}
          lines={settings.current.codeLineNumbers}
          onchange={edited}
          onsave={() => void save()}
          onprogress={(p) => (progress = p)}
          complete={completion}
          onfiles={saveFiles}
        />
      {/key}
    </div>
  {/if}

  <div class="doc-area" class:hidden={!pane.file || pane.graph || (pane.source && editorText !== null)}>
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
      onstats={(st) => (words = st.words)}
      onprogress={(p) => (progress = p)}
      onquicklook={(a) => {
        const t = resolveLink(a)
        if (t) quickLook(t)
      }}
      {ontag}
      footer={pane.source ? undefined : backlinksFooter}
    />
    {#snippet backlinksFooter()}
      {#if backlinkGroups.length}
        <section class="backlinks" bind:this={backlinksEl} aria-label="Backlinks">
          <h3>Linked from {backlinkGroups.length} {backlinkGroups.length === 1 ? 'note' : 'notes'}</h3>
          {#each backlinkGroups as [from, mentions] (from)}
            <div class="bl-note">
              <button class="bl-title" title={from} onclick={(e) => onbacklink?.(from, mentions[0], e)}>{titles.of(from)}</button>
              {#each blExpanded.has(from) ? mentions : mentions.slice(0, BL_LINES) as m (m.line)}
                <button class="bl-line" title="Line {m.line}" onclick={(e) => onbacklink?.(from, m, e)}>
                  {#each segments(m) as seg, j (j)}{#if seg.hit}<mark>{seg.text}</mark>{:else}{seg.text}{/if}{/each}
                </button>
              {/each}
              {#if mentions.length > BL_LINES && !blExpanded.has(from)}
                <button class="bl-more" onclick={() => (blExpanded = new Set([...blExpanded, from]))}>{mentions.length - BL_LINES} more</button>
              {/if}
            </div>
          {/each}
        </section>
      {/if}
    {/snippet}
  </div>

  {#if settings.current.statusBar && pane.file && !pane.graph}
    <footer class="statusbar">
      <span>{words.toLocaleString()} {words === 1 ? 'word' : 'words'}</span>
      <span>{minutes} min read</span>
      {#if backlinks.length}
        <button class="status-link" title="Show backlinks" onclick={() => backlinksEl?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
          {backlinkGroups.length} {backlinkGroups.length === 1 ? 'backlink' : 'backlinks'}
        </button>
      {/if}
      <span class="grow"></span>
      {#if editorText !== null}
        {#if settings.current.autoSave}
          <span class="save-state" class:dirty={pane.dirty} title={pane.dirty ? 'Saving automatically' : 'All changes saved'}>{saving || pane.dirty ? 'Saving…' : 'Saved'}</span>
        {:else if pane.dirty}
          <button class="status-link save-state dirty" title="Save (⌘S)" onclick={() => void save()}>{saving ? 'Saving…' : 'Unsaved changes'}</button>
        {:else}
          <span class="save-state">Saved</span>
        {/if}
      {:else if modified}<span title={new Date(modified).toLocaleString()}>Edited {modifiedText}</span>{/if}
      <span class="progress" title="{Math.round(progress * 100)}% read"><span style:width="{progress * 100}%"></span></span>
      <span>{Math.round(progress * 100)}%</span>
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
    <QuickLook target={ql} {zoom} render={renderEmbed} renderText={(text, path) => renderMarkdown(text, env(path))} onopen={quickLookOpen} onlink={quickLookLink} onclose={() => (ql = null)} />
  {/if}
</section>
