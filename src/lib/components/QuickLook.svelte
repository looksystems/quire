<script lang="ts" module>
  /** `text`: show this Markdown as if it were the note at `path` (a generated folder overview). */
  export type QuickLookTarget = { kind: 'doc'; path: string; anchor?: string; text?: string; title?: string } | { kind: 'web'; url: string }
</script>

<script lang="ts">
  import { titles } from '../titles.svelte'
  import { onMount, tick } from 'svelte'
  import Viewer from './Viewer.svelte'
  import type { LinkAction } from '../links'
  import { fetchLinkPreview, type LinkPreview } from '../api'
  import type { OpenWhere } from '../pane.svelte'

  interface Props {
    target: QuickLookTarget
    zoom: number
    /** Render a note to HTML (same pipeline as the pane). */
    render: (path: string) => Promise<string>
    /** Render Markdown as the note at `path` (for generated pages). */
    renderText?: (text: string, path: string) => Promise<string>
    /** Open the previewed target for real. */
    onopen: (where: OpenWhere | 'browser') => void
    /** A link clicked inside the preview (resolved relative to the previewed note). */
    onlink: (a: LinkAction, from: string) => void
    onclose: () => void
  }
  let { target, zoom, render, renderText, onopen, onlink, onclose }: Props = $props()

  let viewer: Viewer | undefined = $state()
  let panel: HTMLDivElement
  let error = $state<string | null>(null)
  let site = $state<LinkPreview | null | 'loading'>('loading')

  const title = $derived(
    target.kind === 'doc'
      ? (target.title ?? titles.of(target.path)) + (target.anchor ? ` › ${target.anchor}` : '')
      : (() => {
          try {
            return new URL(target.url).hostname.replace(/^www\./, '')
          } catch {
            return target.url
          }
        })(),
  )

  onMount(() => {
    void (async () => {
      if (target.kind === 'doc') {
        try {
          const html = target.text !== undefined && renderText ? await renderText(target.text, target.path) : await render(target.path)
          await tick()
          await viewer?.show(html, { anchor: target.anchor, path: target.path })
        } catch (e) {
          error = String(e)
        }
      } else {
        site = await fetchLinkPreview(target.url).catch(() => null)
      }
      panel?.querySelector<HTMLElement>('.viewer')?.focus()
    })()
    // Capture phase: Space/Esc close the panel before anything underneath sees them.
    const key = (e: KeyboardEvent) => {
      const typing = (e.target as Element)?.closest?.('input, textarea')
      if (e.key === 'Escape' || (e.key === ' ' && !typing && !e.metaKey && !e.altKey && !e.ctrlKey)) {
        e.preventDefault()
        e.stopPropagation()
        onclose()
      } else if (e.key === 'Enter' && !typing) {
        e.preventDefault()
        e.stopPropagation()
        onopen(target.kind === 'web' ? 'browser' : e.metaKey ? 'tab' : e.altKey ? 'right' : 'here')
      }
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  })
</script>

<div class="quicklook" role="presentation" onclick={(e) => e.target === e.currentTarget && onclose()}>
  <div class="ql-panel" role="dialog" aria-modal="true" aria-label="Quick Look: {title}" bind:this={panel}>
    <header class="ql-head">
      <span class="ql-title" title={target.kind === 'doc' ? target.path : target.url}>{title}</span>
      <span class="ql-actions">
        {#if target.kind === 'doc' && target.text !== undefined}
          <!-- A generated page: nothing to open. -->
        {:else if target.kind === 'doc'}
          <button class="btn" title="Open (↩)" onclick={() => onopen('here')}>Open</button>
          <button class="icon-btn" title="Open in New Tab (⌘↩)" aria-label="Open in New Tab" onclick={() => onopen('tab')}>
            <svg viewBox="0 0 16 16" width="15" height="15"
              ><rect x="1.75" y="3.75" width="12.5" height="9.5" rx="2" fill="none" stroke="currentColor" stroke-width="1.3" /><path
                d="M1.75 6.5h12.5M9 3.75V6.5"
                stroke="currentColor"
                stroke-width="1.3"
              /></svg
            >
          </button>
          <button class="icon-btn" title="Open to the Right (⌥↩)" aria-label="Open to the Right" onclick={() => onopen('right')}>
            <svg viewBox="0 0 16 16" width="15" height="15"
              ><rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2" fill="none" stroke="currentColor" stroke-width="1.3" /><path
                d="M8 3v10"
                stroke="currentColor"
                stroke-width="1.3"
              /></svg
            >
          </button>
        {:else}
          <button class="btn" title="Open in Browser (↩)" onclick={() => onopen('browser')}>Open in Browser</button>
        {/if}
        <button class="icon-btn" title="Close (Space or Esc)" aria-label="Close" onclick={onclose}>
          <svg viewBox="0 0 16 16" width="14" height="14"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
        </button>
      </span>
    </header>
    <div class="ql-body">
      {#if target.kind === 'doc'}
        {#if error}
          <div class="ql-empty">{error}</div>
        {:else}
          <Viewer
            bind:this={viewer}
            {zoom}
            readable
            onlink={(a) => target.kind === 'doc' && onlink(a, target.path)}
            onlinkmenu={() => {}}
            onoutline={() => {}}
            onactiveheading={() => {}}
            renderEmbed={render}
          />
        {/if}
      {:else if site === 'loading'}
        <div class="ql-empty"><span class="spinner"></span></div>
      {:else if site}
        <div class="ql-site markdown-body">
          {#if site.image}<img class="ql-site-image" src={site.image} alt="" />{/if}
          <p class="ql-site-name">{site.site_name ?? title}</p>
          {#if site.title}<h2>{site.title}</h2>{/if}
          {#if site.description}<p>{site.description}</p>{/if}
          <p class="ql-site-url">{target.url}</p>
        </div>
      {:else}
        <div class="ql-empty">
          <p>No preview available for</p>
          <p class="ql-site-url">{target.url}</p>
        </div>
      {/if}
    </div>
  </div>
</div>
