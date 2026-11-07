<script lang="ts">
  import type { Snippet } from 'svelte'
  import { Menu } from '@tauri-apps/api/menu'
  import { openUrl, revealItemInDir } from '@tauri-apps/plugin-opener'
  import Viewer, { type LinkAction } from './Viewer.svelte'
  import { convertFileSrc } from '@tauri-apps/api/core'
  import { fileModified, openLocal, pathKind, quickLookFile, readText } from '../api'
  import QuickLook, { type QuickLookTarget } from './QuickLook.svelte'
  import { settings } from '../settings.svelte'
  import { renderMarkdown, renderSource, type RenderEnv } from '../markdown/render'
  import type { FileIndexState } from '../workspace.svelte'
  import { lastScroll, type OpenWhere, type PaneState } from '../pane.svelte'
  import { basename, displayName, dirname, extname, isImage, isMarkdown, join, relative } from '../paths'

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
    onfocus: () => void
    onopen: (path: string, where: OpenWhere, anchor?: string) => void
    onloaded: (path: string) => void
    onsplit: (dir: 'right' | 'down') => void
    onclose: () => void
  }

  let { pane, root, index, zoom, readable, active, multiple, leading, trailing, status, onfocus, onopen, onloaded, onsplit, onclose }: Props =
    $props()

  let viewer: Viewer

  const crumbs = $derived(pane.file ? relative(root, pane.file).split('/') : [])

  function env(path: string): RenderEnv {
    return { docPath: path, root, resolve: (t) => index.resolve(t, path, root) }
  }

  // ---------- public API (used by App via bind:this) ----------

  export async function load(path: string, opts: { anchor?: string; scrollTop?: number; push?: boolean } = {}) {
    const push = opts.push ?? true
    pane.loading = true
    // Coming back to a note returns to where you left it.
    if (pane.file) lastScroll.set(pane.file, viewer.getScroll())
    const scrollTop = opts.scrollTop ?? (opts.anchor || path === pane.file ? undefined : lastScroll.get(path))
    try {
      const text = await readText(path)
      const html = pane.source ? await renderSource(text) : await renderMarkdown(text, env(path))
      if (push) {
        const cur = pane.history[pane.historyIndex]
        if (cur) cur.scroll = viewer.getScroll()
        pane.history = pane.history.slice(0, pane.historyIndex + 1)
        if (pane.history[pane.historyIndex]?.path !== path) {
          pane.history.push({ path, scroll: 0 })
          pane.historyIndex = pane.history.length - 1
        }
      }
      pane.file = path
      pane.error = null
      await viewer.show(html, { anchor: opts.anchor, scrollTop, path })
      void fileModified(path).then((t) => (modified = t))
      onloaded(path)
    } catch (e) {
      pane.error = String(e)
    } finally {
      pane.loading = false
      pane.syncHistoryFlags()
    }
  }

  export async function rerender() {
    if (!pane.file) return
    if ((await pathKind(pane.file)) === 'missing') {
      pane.error = `“${basename(pane.file)}” was moved or deleted. Showing the last version.`
      return
    }
    await load(pane.file, { scrollTop: viewer.getScroll(), push: false })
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
    pane.source = !pane.source
    await load(pane.file, { push: false, scrollTop: 0 })
    viewer.scrollToFraction(at)
  }

  export const getScroll = () => viewer.getScroll()
  export const article = () => viewer.contentEl()
  export const scrollToAnchor = (id: string) => viewer.scrollToAnchor(id)
  export const openFind = () => viewer.openFind()
  export const findNext = (dir: number) => viewer.findNext(dir)
  export const revealText = (text: string, context: string, nth: number) => viewer.revealText(text, context, nth)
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
    if (t.startsWith('/') && root && !index.files.includes(path) && index.files.includes(join(root, t))) {
      path = join(root, t)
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

  function quickLookOpen(where: OpenWhere | 'browser') {
    const t = ql
    ql = null
    if (!t) return
    if (t.kind === 'web') void openUrl(t.url).catch(() => {})
    else void openTarget({ kind: 'doc', path: t.path, anchor: t.anchor }, where === 'browser' ? 'here' : where)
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
      const label = same && t.anchor ? 'Section' : displayName(t.path)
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
    <nav class="crumbs" aria-label="Path">
      {#each crumbs as c, i (i)}
        {#if i > 0}<span class="sep">›</span>{/if}
        <span class:last={i === crumbs.length - 1}>{i === crumbs.length - 1 ? c.replace(/\.(md|markdown|mdown|mkdn?|mdx|mdwn)$/i, '') : c}</span>
      {/each}
    </nav>
    <span class="toolbar-spacer"></span>
    {#if pane.loading}<span class="spinner" aria-label="Loading"></span>{/if}
    {#if pane.file}
      <button
        class="icon-btn"
        class:on={pane.source}
        title={pane.source ? 'Show rendered note (⌥⌘U)' : 'Show Markdown source (⌥⌘U)'}
        aria-label={pane.source ? 'Show rendered note' : 'Show Markdown source'}
        aria-pressed={pane.source}
        onclick={() => {
          onfocus()
          void toggleSource()
        }}
      >
        <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>
      <button
        class="icon-btn"
        title="Find in note (⌘F)"
        aria-label="Find in note"
        onclick={() => {
          onfocus()
          viewer.toggleFind()
        }}
      >
        <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><circle cx="7" cy="7" r="4.25" fill="none" stroke="currentColor" stroke-width="1.4" /><path d="M10.2 10.2l3.3 3.3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" /></svg>
      </button>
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

  <div class="doc-area" class:hidden={!pane.file}>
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
    />
  </div>

  {#if settings.current.statusBar && pane.file}
    <footer class="statusbar">
      <span>{words.toLocaleString()} {words === 1 ? 'word' : 'words'}</span>
      <span>{minutes} min read</span>
      <span class="grow"></span>
      {#if modified}<span title={new Date(modified).toLocaleString()}>Edited {modifiedText}</span>{/if}
      <span class="progress" title="{Math.round(progress * 100)}% read"><span style:width="{progress * 100}%"></span></span>
      <span>{Math.round(progress * 100)}%</span>
      {#if status}<span class="status-tools">{@render status()}</span>{/if}
    </footer>
  {/if}

  {#if !pane.file}
    <div class="placeholder">
      <p>Select a document in the sidebar</p>
      {#if root}<p class="hint">or press <kbd>⌘P</kbd> to search {index.markdownFiles.length} files</p>{/if}
    </div>
  {/if}
  {#if ql}
    <QuickLook target={ql} {zoom} render={renderEmbed} onopen={quickLookOpen} onlink={quickLookLink} onclose={() => (ql = null)} />
  {/if}
</section>
