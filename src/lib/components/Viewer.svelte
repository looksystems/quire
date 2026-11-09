<script lang="ts">
  // The rendered note is placed and patched by hand (fast updates, kept scroll), not by Svelte.
  /* eslint-disable svelte/no-dom-manipulating */
  import { titles } from '../titles.svelte'
  import { mount, tick, unmount, type Snippet } from 'svelte'
  import ComputationPanel from './ComputationPanel.svelte'
  import { mountAsync } from 'pele/lazy'
  import { ID_PREFIX, slugify } from '../markdown/render'
  import { displayName } from '../paths'
  import { classifyUrl } from '../markdown/embeds'
  import { embedPort, fetchLinkPreview, fetchOembed, getLinkPreviewsAuto, type LinkPreview } from '../api'
  import type { OutlineItem } from '../pane.svelte'
  import Lightbox, { type LightboxItem } from './Lightbox.svelte'
  import { settings } from '../settings.svelte'
  import type { LinkAction } from '../links'
  import { END, lineAt, offsetOf, ordered, TOP, type Mark } from '../scrollsync'

  interface Props {
    zoom: number
    readable: boolean
    onlink: (a: LinkAction) => void
    /** Right-click on a link. */
    onlinkmenu: (a: LinkAction) => void
    onoutline: (items: OutlineItem[]) => void
    onactiveheading: (id: string | null) => void
    renderEmbed: (path: string) => Promise<string>
    /** Rendered HTML for hovering a note link (null: not previewable). */
    previewFor?: (a: LinkAction) => Promise<{ html: string; anchor?: string } | null>
    /** Word count etc. after each render. */
    onstats?: (s: { words: number }) => void
    /** Scroll progress, 0..1. */
    onprogress?: (p: number) => void
    /** Space over a link (or on a focused link): open it in Quick Look. */
    onquicklook?: (a: LinkAction) => void
    /** A #tag was clicked (the tag), or a concept card's pill (a search query like `type:Metric`). */
    ontag?: (tag: string, e?: MouseEvent) => void
    /** Shown after the note, inside the scroll area (backlinks). Not part of the document. */
    footer?: Snippet
  }
  let { zoom, readable, onlink, onlinkmenu, onoutline, onactiveheading, renderEmbed, previewFor, onstats, onprogress, onquicklook, ontag, footer }: Props =
    $props()

  let scroller: HTMLDivElement
  let content: HTMLElement
  let html = $state('')
  let mounts: { el: Element; destroy(): void }[] = []
  let headings: HTMLElement[] = []
  let generation = 0
  let docPath: string | null = null

  // ---------- public API ----------

  export async function show(newHtml: string, opts: { scrollTop?: number; anchor?: string; path?: string } = {}) {
    const gen = ++generation
    for (const m of mounts) m.destroy()
    mounts = []
    hidePreview(true)
    docPath = opts.path ?? docPath
    html = newHtml
    await tick()
    if (gen !== generation || !content) return
    content.innerHTML = newHtml
    recordSources()
    await enhance(content, opts.path ? [opts.path] : [], gen)
    if (gen !== generation) return
    collectHeadings()
    addHeadingLinks()
    if (opts.anchor) scrollToAnchor(opts.anchor, false)
    else scroller.scrollTop = opts.scrollTop ?? 0
    updateActiveHeading()
    if (findOpen) runFind(false)
    onstats?.({ words: countWords(content) })
  }

  /**
   * Each top-level block's HTML as rendered (before enhancement), to tell what changed.
   * Without source lines: a line added above moves every block's line, not its content.
   */
  let sources = new WeakMap<Element, string>()
  const unlined = (html: string) => html.replace(/ data-line="\d+"/g, '')
  function recordSources() {
    sources = new WeakMap()
    for (const el of content.children) sources.set(el, unlined(el.outerHTML))
  }

  /** A kept block takes the source lines of its new rendering. */
  function copyLines(to: Element, from: Element) {
    const lined = (el: Element) => [el, ...el.querySelectorAll('[data-line]')].filter((e) => e.hasAttribute('data-line'))
    const a = lined(to)
    const b = lined(from)
    if (a.length === b.length) a.forEach((el, i) => el.setAttribute('data-line', b[i].getAttribute('data-line')!))
  }

  /**
   * Update to new HTML of the same document (live editing), replacing only the blocks
   * that changed — embeds, videos and diagrams elsewhere are left alone.
   */
  export async function patch(newHtml: string) {
    if (!content || !html) return show(newHtml, { scrollTop: scroller?.scrollTop, path: docPath ?? undefined })
    const gen = generation
    html = newHtml
    const tpl = document.createElement('template')
    tpl.innerHTML = newHtml
    const next = [...tpl.content.children]
    const old = [...content.children]
    const same = (o: Element, n: Element) => sources.get(o) === unlined(n.outerHTML)
    let a = 0
    while (a < old.length && a < next.length && same(old[a], next[a])) a++
    let b = 0
    while (b < old.length - a && b < next.length - a && same(old[old.length - 1 - b], next[next.length - 1 - b])) b++
    for (let i = 0; i < a; i++) copyLines(old[i], next[i])
    for (let i = 1; i <= b; i++) copyLines(old[old.length - i], next[next.length - i])
    const removed = old.slice(a, old.length - b)
    const added = next.slice(a, next.length - b)
    if (!removed.length && !added.length) return
    hidePreview(true)
    const anchor = old[old.length - b] ?? null
    for (const el of removed) el.remove()
    for (const el of added) {
      sources.set(el, unlined(el.outerHTML))
      content.insertBefore(el, anchor)
    }
    // Diagrams that went away.
    mounts = mounts.filter((m) => {
      if (m.el.isConnected) return true
      m.destroy()
      return false
    })
    // Keep the edit in view.
    const first = added[0] as HTMLElement | undefined
    if (first && scroller) {
      const r = first.getBoundingClientRect()
      const v = scroller.getBoundingClientRect()
      if (r.bottom < v.top || r.top > v.bottom) first.scrollIntoView({ block: 'center' })
    }
    await enhance(content, docPath ? [docPath] : [], gen)
    if (gen !== generation) return
    collectHeadings()
    addHeadingLinks()
    updateActiveHeading()
    if (findOpen) runFind(false)
    onstats?.({ words: countWords(content) })
  }

  /** Re-check the link-preview setting for cards that haven't loaded yet. */
  export function refreshPreviews() {
    if (!content) return
    for (const el of content.querySelectorAll<HTMLElement>('.embed-site')) {
      if (el.querySelector('.site-load')) delete el.dataset.mounted
    }
    void mountSiteCards(content)
  }

  export function clear() {
    generation++
    for (const m of mounts) m.destroy()
    mounts = []
    html = ''
    if (content) content.innerHTML = ''
    headings = []
    onoutline([])
  }

  /** Scroll to a fraction (0..1) of the document, e.g. to keep your place when switching to source. */
  export function scrollToFraction(f: number) {
    if (!scroller) return
    scroller.scrollTop = f * (scroller.scrollHeight - scroller.clientHeight)
  }

  /** Rendered blocks and the lines they start at, down the scrolling content. */
  function marks(): Mark[] {
    const base = scroller.getBoundingClientRect().top - scroller.scrollTop
    const blocks = [...content.querySelectorAll<HTMLElement>('[data-line]')].filter((el) => el.getClientRects().length)
    return ordered(blocks.map((el) => ({ line: Number(el.dataset.line), top: el.getBoundingClientRect().top - base })))
  }

  /** The note's line at the top of the view (`TOP` / `END` at either end), to scroll an editor along. */
  export function topLine(): number {
    if (!scroller || !content) return TOP
    if (scroller.scrollTop <= 0) return TOP
    if (scroller.scrollTop >= scroller.scrollHeight - scroller.clientHeight - 1) return END
    return lineAt(marks(), scroller.scrollTop)
  }

  /** Scroll so the note's `line` is at the top (`TOP` / `END`: either end). */
  export function scrollToLine(line: number) {
    if (!scroller || !content) return
    const max = scroller.scrollHeight - scroller.clientHeight
    scroller.scrollTop = line === TOP ? 0 : line === END ? max : Math.min(max, offsetOf(marks(), line))
  }

  /** The rendered article (for print / export). */
  export const contentEl = () => content

  export function getScroll(): number {
    return scroller?.scrollTop ?? 0
  }

  /**
   * The element an anchor points to: by id (as written or slugged), else a heading
   * with that text — `[[Note#Title]]` still finds `## Title {#custom-id}`.
   */
  function findAnchor(root: ParentNode, raw: string): Element | null {
    const id = raw.replace(/^#/, '').replace(ID_PREFIX, '')
    let decoded = id
    try {
      decoded = decodeURIComponent(id)
    } catch {
      // Not percent-encoded: use it as written.
    }
    const bare = [id, slugify(id), slugify(decoded)]
    for (const c of [...bare.map((c) => ID_PREFIX + c), ...bare]) {
      const el = root.querySelector(`[id="${CSS.escape(c)}"]`) ?? root.querySelector(`[name="${CSS.escape(c)}"]`)
      if (el) return el
    }
    const want = slugify(decoded)
    return [...root.querySelectorAll('h1, h2, h3, h4, h5, h6')].find((h) => slugify(h.textContent ?? '') === want) ?? null
  }

  export function scrollToAnchor(raw: string, smooth = true) {
    if (!content || !scroller) return
    const el = findAnchor(content, raw)
    if (!el) return
    const top = (el as HTMLElement).getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 12
    scroller.scrollTo({ top, behavior: smooth ? 'smooth' : 'instant' })
    el.classList.remove('flash')
    void (el as HTMLElement).offsetWidth
    el.classList.add('flash')
  }

  // ---------- enhancement passes ----------

  /** `chain` = paths of the documents that (transitively) embed `root`. */
  async function enhance(root: HTMLElement, chain: string[], gen: number) {
    addCopyButtons(root)
    mountComputations(root)
    wireImages(root)
    mountEmbedCards(root)
    void mountSiteCards(root)
    await Promise.all([mountDiagrams(root, gen), embedNotes(root, chain, gen)])
  }

  /** An Attested Computation's panel, in the placeholder the renderer left under its card. */
  function mountComputations(root: HTMLElement) {
    for (const el of root.querySelectorAll<HTMLElement>('.okf-computation:not([data-mounted])')) {
      el.dataset.mounted = '1'
      try {
        const panel = mount(ComputationPanel, { target: el, props: { spec: JSON.parse(el.dataset.spec ?? '{}'), file: el.dataset.file ?? '' } })
        mounts.push({ el, destroy: () => void unmount(panel) })
      } catch {
        /* a malformed spec: just the card */
      }
    }
  }

  function escapeHtml(s: string) {
    return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
  }

  /** Copy + Wrap buttons on every code block, and per-line spans (for line numbers). */
  function addCopyButtons(root: HTMLElement) {
    for (const block of root.querySelectorAll<HTMLElement>('.code-block')) {
      if (block.querySelector(':scope > .code-tools')) continue
      const code = block.querySelector('pre > code')
      if (code && !code.querySelector('.line')) splitLines(code as HTMLElement)

      const tools = document.createElement('div')
      tools.className = 'code-tools'
      const wrap = document.createElement('button')
      wrap.className = 'copy-btn'
      wrap.type = 'button'
      wrap.textContent = 'Wrap'
      wrap.title = 'Toggle line wrapping for this block'
      wrap.addEventListener('click', (e) => {
        e.stopPropagation()
        const wrapped = block.classList.contains('wrap') || (settings.current.codeWrap && !block.classList.contains('nowrap'))
        block.classList.toggle('wrap', !wrapped)
        block.classList.toggle('nowrap', wrapped)
      })
      const btn = document.createElement('button')
      btn.className = 'copy-btn'
      btn.type = 'button'
      btn.textContent = 'Copy'
      btn.addEventListener('click', async (e) => {
        e.stopPropagation()
        const lines = [...block.querySelectorAll('pre > code .line')]
        const text = lines.length ? lines.map((l) => l.textContent).join('\n') : (block.querySelector('pre')?.innerText ?? '')
        await navigator.clipboard.writeText(text.replace(/\n$/, ''))
        btn.textContent = 'Copied'
        setTimeout(() => (btn.textContent = 'Copy'), 1200)
      })
      tools.append(wrap, btn)
      block.appendChild(tools)
    }
  }

  /** Plain (unhighlighted) code: wrap each line in `.line` like Shiki does. */
  function splitLines(code: HTMLElement) {
    const lines = code.innerHTML.replace(/\n$/, '').split('\n')
    code.innerHTML = lines.map((l) => `<span class="line">${l}</span>`).join('\n')
  }

  function countWords(root: HTMLElement): number {
    let n = 0
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (t) =>
        t.parentElement?.closest('.katex-mathml, .code-tools, .copy-btn, .diagram-source, .embed-frame, .heading-link, script, style')
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT,
    })
    for (let t = walker.nextNode(); t; t = walker.nextNode()) n += t.textContent!.match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu)?.length ?? 0
    return n
  }

  /** Hover a heading to get a button that copies a Markdown link to it. */
  function addHeadingLinks() {
    if (!docPath) return
    const file = encodeURI(docPath.slice(docPath.lastIndexOf('/') + 1))
    for (const h of headings) {
      if (h.querySelector(':scope > .heading-link')) continue
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'heading-link'
      b.title = 'Copy link to this heading'
      b.setAttribute('aria-label', 'Copy link to heading')
      b.innerHTML =
        '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M6.5 9.5l3-3M7 4.5l1-1a2.5 2.5 0 013.5 3.5l-1 1M9 11.5l-1 1A2.5 2.5 0 014.5 9l1-1" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>'
      b.addEventListener('click', async (e) => {
        e.stopPropagation()
        const text = (h.textContent ?? '').trim().replace(/[[\]]/g, '')
        await navigator.clipboard.writeText(`[${text}](${file}#${h.id.replace(ID_PREFIX, '')})`)
        b.classList.add('copied')
        b.title = 'Copied'
        setTimeout(() => {
          b.classList.remove('copied')
          b.title = 'Copy link to this heading'
        }, 1200)
      })
      h.prepend(b)
    }
  }

  const PLAY_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>'
  const POST_ICON =
    '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M5 5.5h14M5 10h14M5 14.5h9" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" fill="none"/><path d="M16.5 14.5l2.5 3 2.5-3" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none" transform="translate(-2 1)"/></svg>'

  const isDark = () =>
    document.documentElement.dataset.theme === 'dark' || (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches)

  /** Social embeds report their content height via postMessage; size their frames to fit. */
  function onEmbedMessage(ev: MessageEvent) {
    // Direct frames, or relayed by the loopback host page (which only forwards its own player's messages).
    if (!/^(https:\/\/(platform\.twitter\.com|www\.instagram\.com)|http:\/\/127\.0\.0\.1:\d+)$/.test(ev.origin)) return
    let data: unknown = ev.data
    if (typeof data === 'string') {
      try {
        data = JSON.parse(data)
      } catch {
        return
      }
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- messages from embedded players, of any shape
    const d = data as Record<string, any>
    const height =
      d?.['twttr.embed']?.method === 'twttr.private.resize'
        ? d['twttr.embed'].params?.[0]?.height
        : d?.type === 'MEASURE'
          ? d.details?.height
          : d?.type === 'resize.embed'
            ? d.data
            : undefined
    if (typeof height !== 'number' || !(height > 40) || height > 5000) return
    for (const frame of content?.querySelectorAll<HTMLIFrameElement>('.embed-frame.is-post iframe') ?? []) {
      if (frame.contentWindow === ev.source) frame.parentElement!.style.height = `${Math.ceil(height)}px`
    }
  }

  /**
   * Size a video card from the video itself (oEmbed width/height), and fill in a
   * missing title or thumbnail. Looked up on play, or on open if previews are automatic.
   */
  async function applyOembed(el: HTMLElement, url: string, hasTitle: boolean) {
    if (el.dataset.sized) return
    el.dataset.sized = '1'
    const o = await fetchOembed(url)
    if (!o) return
    if (o.width && o.height) {
      const ratio = o.width / o.height
      el.style.aspectRatio = `${o.width} / ${o.height}`
      // Portrait videos get a narrower card so they don't become enormous.
      el.style.maxWidth = ratio < 1 ? `${Math.round(Math.min(420, Math.max(280, 600 * ratio)))}px` : ''
    }
    if (el.classList.contains('loaded')) return
    if (o.title && !hasTitle) {
      const label = el.querySelector('.embed-label')
      if (label) label.textContent = o.title
    }
    if (o.thumbnail_url && !el.querySelector('.embed-thumb')) {
      const img = Object.assign(document.createElement('img'), { className: 'embed-thumb', alt: '', src: o.thumbnail_url, loading: 'lazy' })
      img.addEventListener('load', () => el.classList.remove('no-thumb'), { once: true })
      img.addEventListener('error', () => img.remove(), { once: true })
      el.prepend(img)
    }
  }

  /** Turn `.embed-frame` placeholders into click-to-load cards (nothing third-party loads until clicked). */
  function mountEmbedCards(root: HTMLElement) {
    const auto = getLinkPreviewsAuto()
    for (const el of root.querySelectorAll<HTMLElement>('.embed-frame[data-url]')) {
      if (el.dataset.mounted) continue
      el.dataset.mounted = '1'
      const url = el.dataset.url!
      const e = classifyUrl(url)
      if (!e || e.kind !== 'frame') {
        el.remove()
        continue
      }
      // The URL itself is shown as a link above the card, so the caption stays short.
      const title = el.dataset.title || e.label || ''
      el.classList.add(e.aspect ? 'is-video' : 'is-player')
      if (e.post) el.classList.add('is-post')
      if (!e.thumb) el.classList.add('no-thumb')
      if (e.maxWidth) el.style.maxWidth = `${e.maxWidth}px`
      // Players stay compact until played, then take the service's own height.
      if (e.aspect) el.style.aspectRatio = e.aspect
      else el.style.height = '72px'
      el.innerHTML =
        (e.thumb ? `<img class="embed-thumb" alt="" src="${escapeHtml(e.thumb)}" loading="lazy">` : '') +
        `<button type="button" class="embed-play" aria-label="${e.post ? 'Load' : 'Play'} ${escapeHtml(e.provider)} embed">${e.post ? POST_ICON : PLAY_ICON}</button>` +
        `<span class="embed-caption"><span class="embed-provider">${escapeHtml(e.provider)}</span>` +
        `<span class="embed-label">${escapeHtml(title)}</span></span>`
      if (e.oembed) void auto.then((on) => (on ? applyOembed(el, url, !!title) : undefined))
      el.addEventListener('click', async (ev) => {
        if ((ev.target as Element).closest('a') || el.classList.contains('loaded')) return
        ev.stopPropagation()
        if (e.oembed) void applyOembed(el, url, !!title)
        let src = e.src
        if (e.themeParam) src += `${src.includes('?') ? '&' : '?'}${e.themeParam}=${isDark() ? 'dark' : 'light'}`
        // In the app, YouTube/Vimeo load via a loopback page so they get an http origin
        // (they refuse to play inside a tauri:// page).
        const port = e.hosted ? await embedPort() : null
        const frame = document.createElement('iframe')
        frame.src = port ? `http://127.0.0.1:${port}/embed?u=${encodeURIComponent(src)}` : src
        frame.title = title ? `${e.provider}: ${title}` : e.provider
        frame.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture; clipboard-write'
        frame.allowFullscreen = true
        frame.referrerPolicy = 'strict-origin-when-cross-origin'
        frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox')
        if (!e.aspect) el.style.height = `${e.height ?? 152}px`
        el.replaceChildren(frame)
        el.classList.add('loaded')
      })
    }
  }

  const hostOf = (url: string) => {
    try {
      return new URL(url).hostname.replace(/^www\./, '')
    } catch {
      return url
    }
  }

  /** Website preview cards (Discord/Slack style). Fetching is automatic only if the user turned it on. */
  async function mountSiteCards(root: HTMLElement) {
    const cards = [...root.querySelectorAll<HTMLElement>('.embed-site[data-url]')].filter((el) => !el.dataset.mounted)
    if (!cards.length) return
    const auto = await getLinkPreviewsAuto()
    for (const el of cards) {
      el.dataset.mounted = '1'
      const url = el.dataset.url!
      if (auto) {
        void loadSiteCard(el, url)
        continue
      }
      el.innerHTML = `<button type="button" class="site-load">Show preview` + `<span class="site-load-host">${escapeHtml(hostOf(url))}</span></button>`
      el.querySelector('button')!.addEventListener('click', (ev) => {
        ev.stopPropagation()
        void loadSiteCard(el, url)
      })
    }
  }

  async function loadSiteCard(el: HTMLElement, url: string) {
    el.classList.add('loading')
    el.innerHTML = `<span class="site-skeleton" aria-label="Loading preview"></span>`
    let p: LinkPreview | null = null
    let error = ''
    try {
      p = await fetchLinkPreview(url)
    } catch (e) {
      error = String(e)
    }
    el.classList.remove('loading')
    if (!p) {
      // The link above stays; just say why there's no card.
      el.innerHTML = `<span class="site-none"${error ? ` title="${escapeHtml(error.slice(0, 200))}"` : ''}>No preview available</span>`
      return
    }
    const site = p.site_name || hostOf(p.url)
    el.innerHTML =
      `<a class="site-card" href="${escapeHtml(url)}">` +
      `<span class="site-body">` +
      `<span class="site-name">${p.icon ? `<img class="site-icon" alt="" src="${escapeHtml(p.icon)}">` : ''}${escapeHtml(site)}</span>` +
      (p.title ? `<span class="site-title">${escapeHtml(p.title)}</span>` : '') +
      (p.description ? `<span class="site-desc">${escapeHtml(p.description)}</span>` : '') +
      `</span>` +
      (p.image ? `<img class="site-image" alt="" src="${escapeHtml(p.image)}">` : '') +
      `</a>`
    if (p.theme_color) el.style.setProperty('--site-accent', p.theme_color)
    for (const img of el.querySelectorAll('img')) img.addEventListener('error', () => img.remove(), { once: true })
  }

  let lightbox = $state<LightboxItem | null>(null)

  /** Show an image in the full-window viewer (e.g. Quick Look on a link to an image). */
  export function showImage(src: string, alt = '') {
    lightbox = { kind: 'image', src, alt }
  }

  function openImage(img: HTMLImageElement) {
    lightbox = { kind: 'image', src: img.currentSrc || img.src, alt: img.alt }
  }

  function openDiagram(block: HTMLElement) {
    const svg = block.querySelector('.diagram-canvas svg')
    if (!svg) return
    lightbox = { kind: 'svg', svg: svg as SVGSVGElement, source: block.dataset.source ?? '' }
  }

  function wireImages(root: HTMLElement) {
    for (const img of root.querySelectorAll<HTMLImageElement>('img[data-fallback]')) {
      img.addEventListener(
        'error',
        () => {
          const fb = img.dataset.fallback
          if (fb && img.src !== fb) img.src = fb
        },
        { once: true },
      )
    }
  }

  async function mountDiagrams(root: HTMLElement, gen: number) {
    const blocks = [...root.querySelectorAll<HTMLElement>('.diagram[data-kind="mermaid"]')].filter((b) => !b.dataset.mounted)
    await Promise.all(
      blocks.map(async (block) => {
        block.dataset.mounted = '1'
        const source = block.querySelector('.diagram-source')?.textContent ?? ''
        const canvas = document.createElement('div')
        canvas.className = 'diagram-canvas'
        block.dataset.source = source
        const tools = document.createElement('div')
        tools.className = 'code-tools'
        const expand = document.createElement('button')
        expand.className = 'copy-btn'
        expand.type = 'button'
        expand.textContent = 'Expand'
        expand.title = 'Open full-window with zoom'
        expand.addEventListener('click', (e) => {
          e.stopPropagation()
          openDiagram(block)
        })
        const copy = document.createElement('button')
        copy.className = 'copy-btn'
        copy.type = 'button'
        copy.textContent = 'Copy source'
        copy.addEventListener('click', async (e) => {
          e.stopPropagation()
          await navigator.clipboard.writeText(source)
          copy.textContent = 'Copied'
          setTimeout(() => (copy.textContent = 'Copy source'), 1200)
        })
        tools.append(expand, copy)
        canvas.addEventListener('dblclick', () => openDiagram(block))
        block.replaceChildren(canvas, tools)
        try {
          const m = await mountAsync(canvas, source, { zoom: 'auto' })
          if (gen !== generation) m.destroy()
          else mounts.push({ el: canvas, destroy: () => m.destroy() })
        } catch (err) {
          canvas.innerHTML = ''
          const pre = document.createElement('pre')
          pre.className = 'diagram-error'
          pre.textContent = String((err as Error)?.message ?? err)
          canvas.appendChild(pre)
        }
      }),
    )
  }

  async function embedNotes(root: HTMLElement, chain: string[], gen: number) {
    const embeds = [...root.querySelectorAll<HTMLElement>('.embed-note[data-path]')].filter((e) => !e.dataset.done)
    await Promise.all(
      embeds.map(async (el) => {
        el.dataset.done = '1'
        const path = el.dataset.path!
        const anchor = el.dataset.anchor
        if (chain.includes(path)) {
          el.innerHTML = `<p class="embed-error">Skipped recursive embed of ${escapeHtml(displayName(path))}</p>`
          return
        }
        if (chain.length >= 5) {
          el.innerHTML = '<p class="embed-error">Embed depth limit reached</p>'
          return
        }
        try {
          const body = document.createElement('div')
          body.className = 'embed-body'
          body.innerHTML = await renderEmbed(path)
          if (gen !== generation) return
          if (anchor) extractSection(body, anchor)
          const title = document.createElement('a')
          title.href = '#'
          title.className = 'wikilink embed-title'
          title.dataset.path = path
          if (anchor) title.dataset.anchor = anchor
          title.textContent = titles.of(path) + (anchor ? ` › ${anchor}` : '')
          el.replaceChildren(title, body)
          await enhance(body, [...chain, path], gen)
        } catch (err) {
          el.innerHTML = ''
          const p = document.createElement('p')
          p.className = 'embed-error'
          p.textContent = `Could not embed ${displayName(path)}: ${err}`
          el.appendChild(p)
        }
      }),
    )
  }

  /** Keep only the heading matching `anchor` and the content up to the next heading of equal or higher rank. */
  function extractSection(body: HTMLElement, anchor: string) {
    const heading = findAnchor(body, anchor) as HTMLElement | null
    if (!heading || !/^H[1-6]$/.test(heading.tagName)) return
    const level = Number(heading.tagName[1])
    const keep: Node[] = [heading]
    for (let n = heading.nextSibling; n; n = n.nextSibling) {
      if (n instanceof HTMLElement && /^H[1-6]$/.test(n.tagName) && Number(n.tagName[1]) <= level) break
      keep.push(n)
    }
    body.replaceChildren(...keep)
  }

  function collectHeadings() {
    headings = [...content.querySelectorAll<HTMLElement>('h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]')].filter(
      (h) => !h.closest('.embed-note, .callout, .footnotes'),
    )
    onoutline(headings.map((h) => ({ level: Number(h.tagName[1]), text: h.textContent?.trim() ?? '', id: h.id })))
  }

  let raf = 0
  function updateActiveHeading() {
    cancelAnimationFrame(raf)
    raf = requestAnimationFrame(() => {
      if (!scroller) return
      const top = scroller.getBoundingClientRect().top + 80
      let current: string | null = headings[0]?.id ?? null
      for (const h of headings) {
        if (h.getBoundingClientRect().top <= top) current = h.id
        else break
      }
      onactiveheading(current)
      const max = scroller.scrollHeight - scroller.clientHeight
      onprogress?.(max > 4 ? Math.min(1, scroller.scrollTop / max) : 1)
    })
  }

  // ---------- links ----------

  /** Classify a clicked link; modifier keys pick where it should open. */
  function linkAction(a: HTMLAnchorElement, e: MouseEvent): LinkAction | null {
    const newTab = e.metaKey
    const split = e.altKey && !e.metaKey
    if (a.classList.contains('wikilink')) {
      if (a.classList.contains('unresolved')) return { kind: 'unresolved', name: a.dataset.target ?? a.textContent ?? '' }
      return { kind: 'doc', path: a.dataset.path!, anchor: a.dataset.anchor, newTab, split }
    }
    const href = a.getAttribute('href') ?? ''
    if (!href) return null
    if (href.startsWith('#')) return { kind: 'anchor', anchor: decodeURIComponent(href.slice(1)) }
    if (/^[a-z][a-z0-9+.-]*:/i.test(href) && !/^file:/i.test(href)) return { kind: 'external', url: href }
    const clean = href.replace(/^file:\/\//i, '')
    const hash = clean.indexOf('#')
    const rawTarget = hash === -1 ? clean : clean.slice(0, hash)
    let target = rawTarget
    try {
      target = decodeURIComponent(rawTarget)
    } catch {
      /* keep as-is */
    }
    const anchor = hash === -1 ? undefined : decodeURIComponent(clean.slice(hash + 1))
    return { kind: 'local', target, anchor, newTab, split }
  }

  function linkAt(e: MouseEvent): HTMLAnchorElement | null {
    const a = (e.target as Element).closest('a')
    return a && (content.contains(a) || popover?.contains(a)) ? a : null
  }

  function onclick(e: MouseEvent) {
    // A concept card's pill: search for what it shows (`trust:human-reviewed`…).
    const queryEl = (e.target as Element).closest<HTMLElement>('[data-query]')
    if (queryEl && ontag && content.contains(queryEl) && queryEl.dataset.query) {
      e.preventDefault()
      ontag(queryEl.dataset.query, e)
      return
    }
    const tagEl = (e.target as Element).closest('.tag')
    if (tagEl && ontag && content.contains(tagEl)) {
      const tag = (tagEl as HTMLElement).dataset.tag ?? tagEl.textContent?.replace(/^#/, '').trim()
      if (tag) {
        e.preventDefault()
        ontag(tag, e)
        return
      }
    }
    const a = linkAt(e)
    const img = (e.target as Element).closest('img')
    if (!a && img instanceof HTMLImageElement && !img.closest('.embed-frame, .embed-site, .site-card') && img.naturalWidth) {
      openImage(img)
      return
    }
    if (!a) return
    e.preventDefault()
    const action = linkAction(a, e)
    if (!action || action.kind === 'unresolved') return
    hidePreview(true)
    if (action.kind === 'anchor') scrollToAnchor(action.anchor)
    else onlink(action)
  }

  // ---------- hover previews (notes, footnotes) ----------

  let popover: HTMLDivElement | undefined = $state()
  let preview = $state<{ html: string; x: number; y: number; above: boolean; width: number } | null>(null)
  let hoverTimer = 0
  let hideTimer = 0
  let hoverLink: HTMLAnchorElement | null = null

  function hidePreview(now = false) {
    clearTimeout(hoverTimer)
    clearTimeout(hideTimer)
    if (now) {
      preview = null
      hoverLink = null
    } else hideTimer = window.setTimeout(() => ((preview = null), (hoverLink = null)), 220)
  }

  /** The link under the pointer (for Space → Quick Look), in every preview mode. */
  let pointerLink: HTMLAnchorElement | null = null

  function onmouseover(e: MouseEvent) {
    const a = (e.target as Element).closest('a')
    if (a && content.contains(a)) pointerLink = a
    if (settings.current.linkPreview !== 'hover') return
    if (!a || !content.contains(a) || a === hoverLink) return
    clearTimeout(hideTimer)
    clearTimeout(hoverTimer)
    hoverLink = a
    hoverTimer = window.setTimeout(() => void showPreviewFor(a, e), 420)
  }

  function onmouseout(e: MouseEvent) {
    const a = (e.target as Element).closest('a')
    if (a && a === pointerLink && !a.contains(e.relatedTarget as Node)) pointerLink = null
    if (a && a === hoverLink && !a.contains(e.relatedTarget as Node)) {
      clearTimeout(hoverTimer)
      if (preview) hidePreview()
      else hoverLink = null
    }
  }

  // Keyboard: focusing a link (Tab) previews it too.
  function onfocusin(e: FocusEvent) {
    if (settings.current.linkPreview !== 'hover') return
    const a = (e.target as Element).closest('a')
    if (!a || !content.contains(a)) return
    clearTimeout(hideTimer)
    clearTimeout(hoverTimer)
    hoverLink = a
    hoverTimer = window.setTimeout(() => void showPreviewFor(a, new MouseEvent('mouseover')), 300)
  }

  function onfocusout() {
    if (hoverLink) hidePreview()
  }

  async function showPreviewFor(a: HTMLAnchorElement, e: MouseEvent) {
    let body: string | null = null
    const href = a.getAttribute('href') ?? ''
    // Footnote reference → the footnote's own text.
    if (a.closest('.footnote-ref') && href.startsWith('#')) {
      const id = decodeURIComponent(href.slice(1)).replace(ID_PREFIX, '')
      const target = content.querySelector(`[id="${CSS.escape(ID_PREFIX + id)}"], [id="${CSS.escape(id)}"]`)
      if (target) {
        const clone = target.cloneNode(true) as HTMLElement
        clone.querySelectorAll('.footnote-backref').forEach((b) => b.remove())
        body = clone.innerHTML
      }
    } else if (previewFor) {
      const action = linkAction(a, e)
      if (action && (action.kind === 'doc' || action.kind === 'local')) {
        const r = await previewFor(action)
        if (r) {
          const tmp = document.createElement('div')
          tmp.innerHTML = r.html
          if (r.anchor) extractSection(tmp, r.anchor)
          tmp
            .querySelectorAll('.diagram')
            .forEach((d) =>
              d.replaceWith(Object.assign(document.createElement('p'), { className: 'preview-note', textContent: 'Diagram — open the note to view' })),
            )
          body = tmp.innerHTML
        }
      }
    }
    if (!body || hoverLink !== a) return
    const rect = a.getBoundingClientRect()
    const width = Math.min(460, window.innerWidth - 24)
    const above = rect.bottom + 320 > window.innerHeight && rect.top > window.innerHeight / 2
    preview = {
      html: body,
      width,
      x: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)),
      y: above ? window.innerHeight - rect.top + 6 : rect.bottom + 6,
      above,
    }
  }

  // ---------- Quick Look (Space over a link) ----------

  function onwindowkeydown(e: KeyboardEvent) {
    if (e.key !== ' ' || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
    if (settings.current.linkPreview === 'off' || !content) return
    const target = e.target as Element | null
    if (target?.closest?.('input, textarea, select, [contenteditable="true"], .quicklook, .palette, .lightbox')) return
    const focused = document.activeElement instanceof HTMLAnchorElement && content.contains(document.activeElement) ? document.activeElement : null
    const hovered = pointerLink && content.contains(pointerLink) && pointerLink.matches(':hover') ? pointerLink : null
    const a = focused ?? hovered
    if (!a) return
    e.preventDefault()
    e.stopPropagation()
    clearTimeout(hoverTimer)
    // Footnotes stay a small popover; everything else goes to the Quick Look panel.
    if (a.closest('.footnote-ref')) {
      hoverLink = a
      void showPreviewFor(a, new MouseEvent('mouseover'))
      return
    }
    hidePreview(true)
    const action = linkAction(a, new MouseEvent('click'))
    if (action && action.kind !== 'unresolved') onquicklook?.(action)
  }

  // ---------- jump to a Find-in-Files match ----------

  /** Highlight `text` (as Find does) and scroll to the occurrence nearest `context` (the source line). */
  export async function revealText(text: string, context: string, nth: number) {
    query = text
    findOpen = true
    await tick()
    runFind(false)
    if (!matches.length) return
    const norm = (s: string) =>
      s
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim()
    const want = norm(context)
    const scored = matches.map((r, i) => {
      const block = r.startContainer.parentElement?.closest('p, li, td, th, h1, h2, h3, h4, h5, h6, blockquote, pre, dd, dt')
      const have = norm(block?.textContent ?? '')
      return { i, ok: want.length > 0 && have.includes(want) }
    })
    const hits = scored.filter((s) => s.ok)
    // Prefer the match whose paragraph matches the source line; else fall back to the nth match.
    current = hits.length ? hits[0].i : Math.min(Math.max(0, nth), matches.length - 1)
    showCurrent()
  }

  function oncontextmenu(e: MouseEvent) {
    const a = linkAt(e)
    if (!a) return
    const action = linkAction(a, e)
    if (!action) return
    e.preventDefault()
    onlinkmenu(action)
  }

  // ---------- find in page (CSS Custom Highlight API) ----------

  let findOpen = $state(false)
  let query = $state('')
  let matches: Range[] = []
  let current = $state(-1)
  let count = $state(0)
  let findInput: HTMLInputElement | undefined = $state()

  export async function openFind() {
    findOpen = true
    await tick()
    findInput?.focus()
    findInput?.select()
  }

  export function toggleFind() {
    if (findOpen) closeFind()
    else void openFind()
  }

  export function findNext(dir = 1) {
    if (!findOpen) {
      void openFind()
      return
    }
    if (!matches.length) return
    current = (current + dir + matches.length) % matches.length
    showCurrent()
  }

  function closeFind() {
    findOpen = false
    CSS.highlights?.delete('find')
    CSS.highlights?.delete('find-current')
    matches = []
    count = 0
    current = -1
  }

  function runFind(scroll = true) {
    matches = []
    const q = query.toLowerCase()
    if (q && content) {
      const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT, {
        acceptNode: (n) => (n.parentElement?.closest('.katex-mathml, .copy-btn, .diagram-source') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
      })
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const text = n.textContent!.toLowerCase()
        for (let i = text.indexOf(q); i !== -1; i = text.indexOf(q, i + q.length)) {
          const r = new Range()
          r.setStart(n, i)
          r.setEnd(n, i + q.length)
          matches.push(r)
        }
      }
    }
    count = matches.length
    CSS.highlights?.set('find', new Highlight(...matches))
    if (!matches.length) {
      current = -1
      CSS.highlights?.delete('find-current')
      return
    }
    // first match below the current viewport top
    const top = scroller.getBoundingClientRect().top
    const idx = matches.findIndex((r) => r.getBoundingClientRect().top >= top)
    current = idx === -1 ? 0 : idx
    if (scroll) showCurrent()
    else CSS.highlights?.set('find-current', new Highlight(matches[current]))
  }

  function showCurrent() {
    const r = matches[current]
    if (!r) return
    CSS.highlights?.set('find-current', new Highlight(r))
    // open collapsed callouts / details containing the match
    for (let el = r.startContainer.parentElement; el && el !== content; el = el.parentElement) {
      if (el instanceof HTMLDetailsElement && !el.open) el.open = true
    }
    const rect = r.getBoundingClientRect()
    const box = scroller.getBoundingClientRect()
    if (rect.top < box.top + 40 || rect.bottom > box.bottom - 40) {
      scroller.scrollTo({ top: scroller.scrollTop + rect.top - box.top - box.height / 3, behavior: 'instant' })
    }
  }

  function findKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') closeFind()
    else if (e.key === 'Enter') findNext(e.shiftKey ? -1 : 1)
  }
</script>

<svelte:window onmessage={onEmbedMessage} onkeydown={onwindowkeydown} />

<div class="viewer-wrap">
  {#if findOpen}
    <div class="findbar">
      <input
        bind:this={findInput}
        bind:value={query}
        oninput={() => runFind()}
        onkeydown={findKeydown}
        placeholder="Find"
        spellcheck="false"
        autocomplete="off"
      />
      <span class="find-count">{count ? `${current + 1} of ${count}` : query ? 'No results' : ''}</span>
      <button class="icon-btn" title="Previous (⇧⌘G)" onclick={() => findNext(-1)} aria-label="Previous match">
        <svg viewBox="0 0 16 16" width="14" height="14"
          ><path d="M4 10l4-4 4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg
        >
      </button>
      <button class="icon-btn" title="Next (⌘G)" onclick={() => findNext(1)} aria-label="Next match">
        <svg viewBox="0 0 16 16" width="14" height="14"
          ><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg
        >
      </button>
      <button class="icon-btn" title="Close (Esc)" onclick={closeFind} aria-label="Close find">
        <svg viewBox="0 0 16 16" width="14" height="14"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
      </button>
    </div>
  {/if}
  <div class="viewer" tabindex="-1" bind:this={scroller} onscroll={() => (updateActiveHeading(), preview && hidePreview(true))}>
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
    <article
      class="markdown-body"
      class:readable
      style:--zoom={zoom}
      bind:this={content}
      {onclick}
      {oncontextmenu}
      {onmouseover}
      {onmouseout}
      {onfocusin}
      {onfocusout}
    ></article>
    {#if footer && html}
      <div class="viewer-footer" class:readable style:--zoom={zoom}>{@render footer()}</div>
    {/if}
  </div>
  {#if preview}
    <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
    <div
      class="hover-preview markdown-body"
      bind:this={popover}
      style:left="{preview.x}px"
      style:top={preview.above ? undefined : `${preview.y}px`}
      style:bottom={preview.above ? `${preview.y}px` : undefined}
      style:width="{preview.width}px"
      onmouseenter={() => clearTimeout(hideTimer)}
      onmouseleave={() => hidePreview()}
      {onclick}
    >
      <!-- eslint-disable-next-line svelte/no-at-html-tags -- rendered by markdown/render.ts, which sanitises -->
      {@html preview.html}
    </div>
  {/if}
</div>

{#if lightbox}
  <Lightbox item={lightbox} onclose={() => (lightbox = null)} />
{/if}
