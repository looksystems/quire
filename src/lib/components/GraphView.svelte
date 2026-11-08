<script lang="ts">
  import { titles } from '../titles.svelte'
  import { onMount } from 'svelte'
  import {
    forceCollide,
    forceLink,
    forceManyBody,
    forceSimulation,
    forceX,
    forceY,
    type Simulation,
    type SimulationLinkDatum,
    type SimulationNodeDatum,
  } from 'd3-force'
  import type { NoteIndexState } from '../notes.svelte'
  import type { OpenWhere } from '../pane.svelte'
  import { displayName, relative } from '../paths'
  import { isIndex, isLog, isStale } from '../okf'

  interface Props {
    notes: NoteIndexState
    root: string | null
    /** The pane's note (highlighted; centre of the local graph). */
    current: string | null
    onopen: (path: string, where: OpenWhere) => void
    ontag: (tag: string) => void
    /** Space: Quick Look a note. */
    onpreview: (path: string) => void
  }
  let { notes, root, current, onopen, ontag, onpreview }: Props = $props()

  /** The primary (clicked) node: stays highlighted; centre of the local graph. */
  let selected = $state<string | null>(null)
  const centre = $derived(selected && !selected.startsWith('tag:') ? selected : current)

  type Kind = 'note' | 'tag'
  interface Node extends SimulationNodeDatum {
    id: string
    kind: Kind
    label: string
    degree: number
    r: number
    /** OKF concept type (coloured), if it has one. */
    type?: string
    /** Deprecated or past stale_after: drawn faded. */
    faded?: boolean
  }
  type Link = SimulationLinkDatum<Node> & { kind: Kind }

  // ---------- options (remembered per window) ----------

  function pref<T>(key: string, fallback: T): T {
    try {
      const v = localStorage.getItem('quire:graph:' + key)
      return v === null ? fallback : (JSON.parse(v) as T)
    } catch {
      return fallback
    }
  }
  let showTags = $state(pref('tags', true))
  let showOrphans = $state(pref('orphans', true))
  let local = $state(pref('local', false))
  let depth = $state(pref('depth', 1))
  let showIndex = $state(pref('index', true))
  /** Concept types switched off in the legend. */
  let hiddenTypes = $state<string[]>(pref('hiddenTypes', []))
  let filter = $state('')
  $effect(() => {
    try {
      localStorage.setItem('quire:graph:tags', JSON.stringify(showTags))
      localStorage.setItem('quire:graph:orphans', JSON.stringify(showOrphans))
      localStorage.setItem('quire:graph:local', JSON.stringify(local))
      localStorage.setItem('quire:graph:depth', JSON.stringify(depth))
      localStorage.setItem('quire:graph:index', JSON.stringify(showIndex))
      localStorage.setItem('quire:graph:hiddenTypes', JSON.stringify(hiddenTypes))
    } catch {
      /* ignore */
    }
  })

  // ---------- data ----------

  let nodes: Node[] = []
  let links: Link[] = []
  let byId = new Map<string, Node>()
  let neighbours = new Map<string, Set<string>>()
  /** Labelled even when zoomed out: the most connected nodes. */
  let hubs = new Set<string>()
  let counts = $state({ notes: 0, tags: 0, links: 0 })
  /** OKF types in the folder, most common first, each with its colour (the rest share the note colour). */
  let typeLegend = $state<{ type: string; count: number; color: string }[]>([])
  let typeColor = new Map<string, string>()
  let hasIndexFiles = $state(false)
  // No blue (plain notes) or purple (tags). Untyped notes turn grey once there are types.
  const PALETTE = ['#e07b39', '#2e9e6b', '#c9a01a', '#2a9fb5', '#d4587c', '#7d8c3a', '#9c6b3c', '#5b6fd6']
  const UNTYPED = '#9aa3ad'
  const positions = new Map<string, { x: number; y: number }>()

  let lastScope = ''
  let fitTimer = 0

  function build() {
    // A different scope (all/local/depth/tags/orphans) gets re-fitted once the layout settles.
    const scope = `${local}|${depth}|${showTags}|${showOrphans}|${showIndex}|${hiddenTypes.join()}|${local ? centre : ''}`
    if (scope !== lastScope) {
      lastScope = scope
      clearTimeout(fitTimer)
      fitTimer = window.setTimeout(() => fit(), 700)
    }
    const g = notes.graph()
    // Colours for the most common types; legend entries switch a type off.
    const types = notes.typeCounts()
    typeColor = new Map(types.slice(0, PALETTE.length).map((t, i) => [t.type, PALETTE[i]]))
    typeLegend = types.slice(0, PALETTE.length).map((t) => ({ ...t, color: typeColor.get(t.type)! }))
    hasIndexFiles = g.notes.some((n) => isIndex(n) || isLog(n))
    const now = Date.now()
    const shown = (n: string) => {
      if (!showIndex && (isIndex(n) || isLog(n))) return false
      const t = notes.info(n)?.type
      return !t || !hiddenTypes.includes(t)
    }
    const noteSet = new Set(g.notes.filter(shown))
    const edges: { a: string; b: string; kind: Kind }[] = []
    for (const [a, b] of g.links) if (noteSet.has(a) && noteSet.has(b)) edges.push({ a, b, kind: 'note' })
    if (showTags) for (const [p, t] of g.tagged) if (noteSet.has(p)) edges.push({ a: p, b: 'tag:' + t, kind: 'tag' })

    const adj = new Map<string, Set<string>>()
    const add = (x: string, y: string) => {
      if (!adj.has(x)) adj.set(x, new Set())
      adj.get(x)!.add(y)
    }
    for (const e of edges) {
      add(e.a, e.b)
      add(e.b, e.a)
    }

    let keep: Set<string>
    if (local && centre) {
      keep = new Set([centre])
      if (selected) keep.add(selected)
      let frontier = [centre]
      for (let d = 0; d < depth; d++) {
        const next: string[] = []
        for (const id of frontier) for (const n of adj.get(id) ?? []) if (!keep.has(n)) (keep.add(n), next.push(n))
        frontier = next
      }
    } else {
      keep = new Set([...g.notes.filter((n) => noteSet.has(n) && (showOrphans || adj.has(n) || n === current)), ...[...adj.keys()].filter((k) => k.startsWith('tag:'))])
    }

    // Keep positions of nodes that survive a rebuild, so the layout doesn't jump.
    for (const n of nodes) if (n.x !== undefined) positions.set(n.id, { x: n.x, y: n.y! })
    byId = new Map()
    nodes = [...keep].map((id) => {
      const kind: Kind = id.startsWith('tag:') ? 'tag' : 'note'
      const degree = adj.get(id)?.size ?? 0
      const p = positions.get(id)
      const info = kind === 'note' ? notes.info(id) : null
      const n: Node = {
        id,
        kind,
        type: info?.type,
        faded: !!info && (info.status === 'deprecated' || isStale(info, now)),
        label: kind === 'tag' ? '#' + (g.tagNames.get(id.slice(4)) ?? id.slice(4)) : titles.of(id),
        degree,
        r: kind === 'tag' ? 3 + Math.sqrt(degree) * 1.1 : 3.5 + Math.sqrt(degree) * 1.6,
        x: p?.x ?? (Math.random() - 0.5) * 400,
        y: p?.y ?? (Math.random() - 0.5) * 400,
      }
      byId.set(id, n)
      return n
    })
    links = edges.filter((e) => byId.has(e.a) && byId.has(e.b)).map((e) => ({ source: e.a, target: e.b, kind: e.kind }))
    neighbours = new Map()
    for (const l of links) {
      const a = l.source as string
      const b = l.target as string
      if (!neighbours.has(a)) neighbours.set(a, new Set())
      if (!neighbours.has(b)) neighbours.set(b, new Set())
      neighbours.get(a)!.add(b)
      neighbours.get(b)!.add(a)
    }
    hubs = new Set([...nodes].sort((a, b) => b.degree - a.degree).slice(0, 25).filter((n) => n.degree > 1).map((n) => n.id))
    // The hovered node object was replaced; keep hovering its successor (if still shown).
    if (hover) hover = byId.get(hover.id) ?? null
    if (selected && !byId.has(selected)) selected = null
    counts = { notes: nodes.filter((n) => n.kind === 'note').length, tags: nodes.filter((n) => n.kind === 'tag').length, links: links.length }
    restart()
  }

  // ---------- simulation ----------

  let sim: Simulation<Node, Link> | null = null

  function restart() {
    sim?.stop()
    sim = forceSimulation<Node, Link>(nodes)
      .force(
        'link',
        forceLink<Node, Link>(links)
          .id((d) => d.id)
          .distance((l) => (l.kind === 'tag' ? 40 : 55))
          .strength(0.35),
      )
      .force('charge', forceManyBody<Node>().strength((d) => (d.kind === 'tag' ? -60 : -110)).distanceMax(600))
      .force('collide', forceCollide<Node>((d) => d.r + 3))
      .force('x', forceX<Node>(0).strength(0.04))
      .force('y', forceY<Node>(0).strength(0.04))
      .alpha(positions.size ? 0.4 : 1)
      .on('tick', draw)
    if (!positions.size) {
      // First layout: settle a bit before showing, then fit.
      sim.tick(80)
      fitSoon = true
    }
  }

  // ---------- view transform & drawing ----------

  let canvas: HTMLCanvasElement
  let wrap: HTMLDivElement
  let width = 0
  let height = 0
  let k = 1
  let tx = 0
  let ty = 0
  let hover: Node | null = null
  let fitSoon = false
  let colors = {
    note: '#0a6cff',
    tag: '#8250df',
    current: '#d4380d',
    selected: '#0a6cff',
    edge: 'rgba(0,0,0,.15)',
    label: '#1f2328',
    dim: 'rgba(0,0,0,.08)',
    bg: '#fff',
  }

  function readColors() {
    const cs = getComputedStyle(wrap)
    const v = (name: string, fb: string) => cs.getPropertyValue(name).trim() || fb
    colors = {
      note: v('--graph-note', colors.note),
      tag: v('--graph-tag', colors.tag),
      current: v('--graph-current', colors.current),
      selected: v('--accent', colors.selected),
      edge: v('--graph-edge', colors.edge),
      label: v('--graph-label', colors.label),
      dim: v('--graph-dim', colors.dim),
      bg: v('--bg', colors.bg),
    }
  }

  const query = $derived(filter.trim().toLowerCase())
  const matches = (n: Node) => !query || n.label.toLowerCase().includes(query) || (n.kind === 'note' && relative(root, n.id).toLowerCase().includes(query))

  function draw() {
    if (!canvas) return
    if (fitSoon) {
      fitSoon = false
      fit(false)
    }
    const dpr = window.devicePixelRatio || 1
    const ctx = canvas.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)
    ctx.save()
    ctx.translate(tx, ty)
    ctx.scale(k, k)

    const focusNode = hover ?? (selected ? (byId.get(selected) ?? null) : null)
    const focus = focusNode ? new Set([focusNode.id, ...(neighbours.get(focusNode.id) ?? [])]) : null
    const dimmed = (n: Node) => (focus ? !focus.has(n.id) : !!query && !matches(n))

    ctx.lineWidth = 1 / k
    for (const l of links) {
      const a = l.source as Node
      const b = l.target as Node
      const lit = focus && (focus.has(a.id) && focus.has(b.id)) && (a === focusNode || b === focusNode)
      ctx.strokeStyle = lit ? (l.kind === 'tag' ? colors.tag : colors.note) : focus || query ? colors.dim : colors.edge
      ctx.lineWidth = (lit ? 1.6 : 1) / k
      ctx.beginPath()
      ctx.moveTo(a.x!, a.y!)
      ctx.lineTo(b.x!, b.y!)
      ctx.stroke()
    }

    for (const n of nodes) {
      const isCurrent = n.id === current
      ctx.globalAlpha = dimmed(n) ? 0.2 : n.faded ? 0.4 : 1
      ctx.fillStyle = isCurrent ? colors.current : n.kind === 'tag' ? colors.tag : n.type ? (typeColor.get(n.type) ?? UNTYPED) : typeColor.size ? UNTYPED : colors.note
      ctx.beginPath()
      if (n.kind === 'tag') {
        const s = n.r * 1.7
        ctx.roundRect(n.x! - s / 2, n.y! - s / 2, s, s, s * 0.3)
      } else ctx.arc(n.x!, n.y!, n.r, 0, Math.PI * 2)
      ctx.fill()
      if (n.id === selected) {
        // Selection ring
        ctx.lineWidth = 2.5 / k
        ctx.strokeStyle = colors.selected
        ctx.beginPath()
        ctx.arc(n.x!, n.y!, n.r + 3.5 / k + 1, 0, Math.PI * 2)
        ctx.stroke()
      } else if (isCurrent || n === hover) {
        ctx.lineWidth = 2 / k
        ctx.strokeStyle = colors.bg
        ctx.stroke()
      }
    }
    ctx.globalAlpha = 1

    // Labels: in screen space so they stay crisp; shown when zoomed in, or for hovered/important nodes.
    ctx.restore()
    ctx.font = '11px -apple-system, BlinkMacSystemFont, system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'top'
    const big = k > 1.25
    for (const n of nodes) {
      const lit = n === hover || n.id === current || n.id === selected || (focus?.has(n.id) ?? false) || (!!query && matches(n))
      if (!lit && !big && !hubs.has(n.id)) continue
      if (focus && !focus.has(n.id)) continue
      const sx = n.x! * k + tx
      const sy = n.y! * k + ty + n.r * k + 3
      if (sx < -80 || sx > width + 80 || sy < -20 || sy > height + 20) continue
      ctx.globalAlpha = dimmed(n) ? 0.35 : 1
      ctx.fillStyle = colors.label
      ctx.font = `${n === hover || n.id === current || n.id === selected ? '600 ' : ''}11px -apple-system, BlinkMacSystemFont, system-ui, sans-serif`
      ctx.fillText(n.label.length > 40 ? n.label.slice(0, 39) + '…' : n.label, sx, sy)
    }
    ctx.globalAlpha = 1
  }

  function fit(animate = true) {
    if (!nodes.length || !width) return
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    for (const n of nodes) {
      x0 = Math.min(x0, n.x! - n.r)
      y0 = Math.min(y0, n.y! - n.r)
      x1 = Math.max(x1, n.x! + n.r)
      y1 = Math.max(y1, n.y! + n.r)
    }
    const pad = 60
    const nk = Math.min(2.5, Math.max(0.05, Math.min((width - pad * 2) / (x1 - x0 || 1), (height - pad * 2) / (y1 - y0 || 1))))
    const ntx = width / 2 - ((x0 + x1) / 2) * nk
    const nty = height / 2 - ((y0 + y1) / 2) * nk
    if (!animate) {
      k = nk
      tx = ntx
      ty = nty
      draw()
      return
    }
    const [sk, sx, sy] = [k, tx, ty]
    const t0 = performance.now()
    const step = (t: number) => {
      const p = Math.min(1, (t - t0) / 250)
      const e = 1 - (1 - p) ** 3
      k = sk + (nk - sk) * e
      tx = sx + (ntx - sx) * e
      ty = sy + (nty - sy) * e
      draw()
      if (p < 1) requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }

  // ---------- interaction ----------

  function toWorld(e: { clientX: number; clientY: number }) {
    const r = canvas.getBoundingClientRect()
    return { x: (e.clientX - r.left - tx) / k, y: (e.clientY - r.top - ty) / k }
  }

  function nodeAt(e: { clientX: number; clientY: number }): Node | null {
    const p = toWorld(e)
    let best: Node | null = null
    let bestD = Infinity
    for (const n of nodes) {
      const d = Math.hypot(n.x! - p.x, n.y! - p.y)
      if (d < n.r + 4 / k && d < bestD) {
        best = n
        bestD = d
      }
    }
    return best
  }

  function onpointermove(e: PointerEvent) {
    pointerInside = true
    if (dragging) return
    const n = nodeAt(e)
    if (n !== hover) {
      hover = n
      canvas.style.cursor = n ? 'pointer' : 'grab'
      draw()
    }
  }

  let dragging = false

  function onpointerdown(e: PointerEvent) {
    if (e.button !== 0) return
    const n = nodeAt(e)
    const start = { x: e.clientX, y: e.clientY }
    let moved = false
    dragging = true
    canvas.setPointerCapture(e.pointerId)
    const startT = { tx, ty }
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) return
      moved = true
      if (n) {
        const p = toWorld(ev)
        n.fx = p.x
        n.fy = p.y
        sim?.alphaTarget(0.25).restart()
      } else {
        tx = startT.tx + ev.clientX - start.x
        ty = startT.ty + ev.clientY - start.y
        canvas.style.cursor = 'grabbing'
        draw()
      }
    }
    const up = (ev: PointerEvent) => {
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerup', up)
      dragging = false
      canvas.style.cursor = n ? 'pointer' : 'grab'
      if (n) {
        n.fx = null
        n.fy = null
        sim?.alphaTarget(0)
      }
      if (!moved) select(n)
    }
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerup', up)
  }

  function select(n: Node | null) {
    selected = n?.id ?? null
    canvas.focus({ preventScroll: true })
    draw()
  }

  function ondblclick(e: MouseEvent) {
    const n = nodeAt(e)
    if (n) activate(n, e)
    else fit()
  }

  // Space previews (hovered node, else the selection); Esc clears the selection.
  let pointerInside = false
  function onkeydown(e: KeyboardEvent) {
    const typing = (e.target as Element)?.closest?.('input, textarea, .quicklook, .palette')
    if (typing || !(pointerInside || document.activeElement === canvas)) return
    if (e.key === ' ' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const n = hover ?? (selected ? byId.get(selected) : null)
      if (!n) return
      e.preventDefault()
      e.stopPropagation()
      if (n.kind === 'tag') ontag(n.label.slice(1))
      else onpreview(n.id)
    } else if (e.key === 'Escape' && selected) {
      selected = null
      draw()
    } else if (e.key === 'Enter' && selected && document.activeElement === canvas) {
      const n = byId.get(selected)
      if (n) activate(n, e as unknown as MouseEvent)
    }
  }

  function activate(n: Node, e: MouseEvent) {
    if (n.kind === 'tag') ontag(n.label.slice(1))
    else onopen(n.id, e.metaKey ? 'tab' : e.altKey ? 'right' : 'here')
  }

  function onwheel(e: WheelEvent) {
    e.preventDefault()
    const r = canvas.getBoundingClientRect()
    const px = e.clientX - r.left
    const py = e.clientY - r.top
    const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0025))
    const nk = Math.min(8, Math.max(0.05, k * factor))
    tx = px - ((px - tx) * nk) / k
    ty = py - ((py - ty) * nk) / k
    k = nk
    draw()
  }

  function onpointerleave() {
    pointerInside = false
    if (hover && !dragging) {
      hover = null
      draw()
    }
  }

  // ---------- lifecycle ----------

  onMount(() => {
    readColors()
    const ro = new ResizeObserver(() => {
      const r = wrap.getBoundingClientRect()
      const firstSize = !width
      width = r.width
      height = r.height
      const dpr = window.devicePixelRatio || 1
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      if (firstSize) fit(false)
      else draw()
    })
    ro.observe(wrap)
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const recolor = () => requestAnimationFrame(() => (readColors(), draw()))
    mq.addEventListener('change', recolor)
    const mo = new MutationObserver(recolor)
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => {
      ro.disconnect()
      mo.disconnect()
      mq.removeEventListener('change', recolor)
      sim?.stop()
      clearTimeout(fitTimer)
    }
  })

  // Rebuild when the index changes or the options do.
  $effect(() => {
    void notes.version
    void showTags
    void showOrphans
    void showIndex
    void hiddenTypes
    void local
    void depth
    void current
    build()
  })

  $effect(() => {
    void query
    draw()
  })

  /** Enter in the filter opens the first matching note. */
  function filterKey(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      const n = nodes.find((x) => x.kind === 'note' && matches(x))
      if (n) onopen(n.id, e.metaKey ? 'tab' : e.altKey ? 'right' : 'here')
    } else if (e.key === 'Escape') filter = ''
  }
</script>

<svelte:window {onkeydown} />

<div class="graph" bind:this={wrap}>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <canvas
    bind:this={canvas}
    {onpointermove}
    {onpointerdown}
    {onwheel}
    {onpointerleave}
    {ondblclick}
    tabindex="0"
    aria-label="Graph of notes, links and tags. Use the filter to find a note; Enter opens it."
  ></canvas>

  <div class="graph-controls">
    <input type="search" placeholder="Filter" bind:value={filter} onkeydown={filterKey} spellcheck="false" autocomplete="off" aria-label="Filter graph" />
    <div class="graph-toggles">
      <button class:on={!local} aria-pressed={!local} onclick={() => (local = false)} title="Every note in the folder">All</button>
      <button class:on={local} aria-pressed={local} onclick={() => (local = true)} title="Notes around this one" disabled={!current}>Local</button>
      {#if local}
        <button class="depth" title="How many links away" onclick={() => (depth = depth === 1 ? 2 : depth === 2 ? 3 : 1)}>Depth {depth}</button>
      {/if}
    </div>
    <label class="graph-check"><input type="checkbox" bind:checked={showTags} /> Tags</label>
    {#if !local}<label class="graph-check"><input type="checkbox" bind:checked={showOrphans} /> Unlinked notes</label>{/if}
    {#if hasIndexFiles}<label class="graph-check" title="index.md and log.md"><input type="checkbox" bind:checked={showIndex} /> Index &amp; log files</label>{/if}
    <button class="graph-fit" onclick={() => fit()} title="Fit (double-click)">Fit</button>
  </div>

  <div class="graph-legend">
    <span><i class="dot note"></i>{counts.notes} notes</span>
    {#each typeLegend as t (t.type)}
      {@const off = hiddenTypes.includes(t.type)}
      <button class="graph-type" class:off title={off ? `Show ${t.type}` : `Hide ${t.type}`} aria-pressed={!off}
        onclick={() => (hiddenTypes = off ? hiddenTypes.filter((x) => x !== t.type) : [...hiddenTypes, t.type])}>
        <i class="dot" style:background={t.color}></i>{t.type} <span class="n">{t.count}</span>
      </button>
    {/each}
    {#if showTags}<span><i class="dot tag"></i>{counts.tags} tags</span>{/if}
    <span>{counts.links} links</span>
    {#if !notes.ready}<span>Indexing…</span>{/if}
    <span class="graph-hint">Click to select · double-click to open · Space to preview</span>
  </div>
</div>
