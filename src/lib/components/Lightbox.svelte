<script lang="ts" module>
  export type LightboxItem = { kind: 'image'; src: string; alt?: string } | { kind: 'svg'; svg: SVGSVGElement; source: string }
</script>

<script lang="ts">
  // The zoomed image or diagram is a standalone copy placed by hand.
  /* eslint-disable svelte/no-dom-manipulating */
  import { onMount, tick } from 'svelte'
  import { standaloneSvg } from '../export'

  interface Props {
    item: LightboxItem
    onclose: () => void
  }
  let { item, onclose }: Props = $props()

  let stage: HTMLDivElement
  let holder: HTMLDivElement
  let natural = { w: 0, h: 0 }
  let scale = $state(1)
  let x = $state(0)
  let y = $state(0)
  let fitScale = 1
  let note = $state('')

  let svgCopy: SVGSVGElement | null = null

  onMount(() => {
    void (async () => {
      if (item.kind === 'svg') {
        svgCopy = standaloneSvg(item.svg)
        holder.replaceChildren(svgCopy)
        natural = { w: +svgCopy.getAttribute('width')!, h: +svgCopy.getAttribute('height')! }
      } else {
        const img = new Image()
        img.src = item.src
        await img.decode().catch(() => {})
        natural = { w: img.naturalWidth || 800, h: img.naturalHeight || 600 }
        img.alt = item.alt ?? ''
        img.draggable = false
        holder.replaceChildren(img)
      }
      await tick()
      fit()
    })()
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onclose()
      else if (e.key === '+' || e.key === '=') zoomBy(1.25)
      else if (e.key === '-') zoomBy(0.8)
      else if (e.key === '0') fit()
      else if (e.key === '1') actual()
      else return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  })

  function fit() {
    const r = stage.getBoundingClientRect()
    fitScale = Math.min((r.width - 48) / natural.w, (r.height - 48) / natural.h, item.kind === 'image' ? 1 : 4)
    scale = fitScale
    x = (r.width - natural.w * scale) / 2
    y = (r.height - natural.h * scale) / 2
  }

  function actual() {
    zoomTo(1)
  }

  /** Zoom keeping the point (cx, cy) in stage coordinates fixed. */
  function zoomTo(next: number, cx?: number, cy?: number) {
    const r = stage.getBoundingClientRect()
    const px = cx ?? r.width / 2
    const py = cy ?? r.height / 2
    next = Math.min(16, Math.max(0.05, next))
    x = px - ((px - x) * next) / scale
    y = py - ((py - y) * next) / scale
    scale = next
  }

  const zoomBy = (f: number, cx?: number, cy?: number) => zoomTo(scale * f, cx, cy)

  function onwheel(e: WheelEvent) {
    e.preventDefault()
    const r = stage.getBoundingClientRect()
    if (e.ctrlKey || e.metaKey) {
      // pinch / ⌘-scroll zooms around the pointer
      zoomBy(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top)
    } else {
      x -= e.deltaX
      y -= e.deltaY
    }
  }

  function onpointerdown(e: PointerEvent) {
    if (e.button !== 0 || (e.target as Element).closest('.lb-tools')) return
    const sx = e.clientX - x
    const sy = e.clientY - y
    let moved = false
    const move = (ev: PointerEvent) => {
      moved = true
      x = ev.clientX - sx
      y = ev.clientY - sy
    }
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      // A click on the backdrop (not a drag, not on the picture) closes.
      if (!moved && ev.target === stage) onclose()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  function ondblclick(e: MouseEvent) {
    const r = stage.getBoundingClientRect()
    if (Math.abs(scale - fitScale) < 0.01) zoomTo(Math.max(1, fitScale * 2), e.clientX - r.left, e.clientY - r.top)
    else fit()
  }

  function flash(msg: string) {
    note = msg
    setTimeout(() => (note = ''), 1400)
  }

  function svgMarkup(): string {
    return new XMLSerializer().serializeToString(svgCopy!)
  }

  async function copySvg() {
    await navigator.clipboard.writeText(svgMarkup())
    flash('SVG copied')
  }

  async function copyPng() {
    try {
      const blob = new Blob([svgMarkup()], { type: 'image/svg+xml' })
      const url = URL.createObjectURL(blob)
      const img = new Image()
      img.src = url
      await img.decode()
      const k = 2
      const canvas = document.createElement('canvas')
      canvas.width = natural.w * k
      canvas.height = natural.h * k
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--bg') || '#fff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      URL.revokeObjectURL(url)
      const png = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), 'image/png'))
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
      flash('PNG copied')
    } catch (err) {
      flash(`Couldn’t copy PNG: ${(err as Error).message ?? err}`)
    }
  }

  async function copySource() {
    if (item.kind === 'svg') await navigator.clipboard.writeText(item.source)
    flash('Source copied')
  }
</script>

<div class="lightbox" role="dialog" aria-modal="true" aria-label={item.kind === 'image' ? 'Image viewer' : 'Diagram viewer'}>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="lb-stage" bind:this={stage} {onwheel} {onpointerdown} {ondblclick}>
    <div class="lb-holder" bind:this={holder} style:transform="translate({x}px, {y}px) scale({scale})"></div>
  </div>
  <div class="lb-tools">
    <button class="icon-btn" title="Zoom out (−)" aria-label="Zoom out" onclick={() => zoomBy(0.8)}>
      <svg viewBox="0 0 16 16" width="15" height="15"><path d="M4 8h8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
    </button>
    <button class="lb-zoom" title="Actual size (1)" onclick={actual}>{Math.round(scale * 100)}%</button>
    <button class="icon-btn" title="Zoom in (+)" aria-label="Zoom in" onclick={() => zoomBy(1.25)}>
      <svg viewBox="0 0 16 16" width="15" height="15"><path d="M4 8h8M8 4v8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
    </button>
    <button class="lb-text" title="Fit to window (0)" onclick={fit}>Fit</button>
    {#if item.kind === 'svg'}
      <span class="lb-sep"></span>
      <button class="lb-text" onclick={copySvg}>Copy SVG</button>
      <button class="lb-text" onclick={copyPng}>Copy PNG</button>
      <button class="lb-text" onclick={copySource}>Copy source</button>
    {/if}
    <span class="lb-sep"></span>
    <button class="icon-btn" title="Close (Esc)" aria-label="Close" onclick={onclose}>
      <svg viewBox="0 0 16 16" width="14" height="14"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
    </button>
  </div>
  {#if note}<div class="lb-note" role="status">{note}</div>{/if}
</div>
