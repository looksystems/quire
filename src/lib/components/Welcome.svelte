<script lang="ts">
  import { basename, dirname } from '../paths'
  import { onMount } from 'svelte'
  import { defaultAppStatus, makeDefaultApp, type Recent } from '../api'

  interface Props {
    recent: Recent[]
    onopenfile: () => void
    onopenfolder: () => void
    onrecent: (r: Recent, e: MouseEvent) => void
    onremoverecent: (r: Recent) => void
    onclearrecent: () => void
    onsettings: () => void
  }
  let { recent, onopenfile, onopenfolder, onrecent, onremoverecent, onclearrecent, onsettings }: Props = $props()

  // Offer (once, dismissible) to become the default app for Markdown files.
  const DISMISS_KEY = 'quire:defaultAppOfferDismissed'
  let offer = $state<string | null>(null)
  onMount(async () => {
    try {
      if (localStorage.getItem(DISMISS_KEY)) return
    } catch {
      return
    }
    const s = await defaultAppStatus()
    if (!s.isDefault) offer = s.current ?? 'another app'
  })
  function dismiss() {
    offer = null
    try {
      localStorage.setItem(DISMISS_KEY, '1')
    } catch {
      /* ignore */
    }
  }
  async function accept() {
    try {
      await makeDefaultApp()
    } finally {
      dismiss()
    }
  }
</script>

<div class="welcome">
  <div class="welcome-inner">
    <h1>Quire</h1>
    <p class="sub">A quiet place to read Markdown.</p>
    <div class="welcome-actions">
      <button class="btn primary" onclick={onopenfile}>Open File… <kbd>⇧⌘O</kbd></button>
      <button class="btn" onclick={onopenfolder}>Open Folder… <kbd>⌥⌘O</kbd></button>
      <button class="btn welcome-settings" title="Settings (⌘,)" aria-label="Settings" onclick={onsettings}>
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path
            d="M6.24 3.43 L6.61 1.45 L9.39 1.45 L9.76 3.43 L11.08 4.19 L12.98 3.52 L14.37 5.93 L12.84 7.23 L12.84 8.77 L14.37 10.07 L12.98 12.48 L11.08 11.81 L9.76 12.57 L9.39 14.55 L6.61 14.55 L6.24 12.57 L4.92 11.81 L3.02 12.48 L1.63 10.07 L3.16 8.77 L3.16 7.23 L1.63 5.93 L3.02 3.52 L4.92 4.19Z"
            fill="none"
            stroke="currentColor"
            stroke-width="1.3"
            stroke-linejoin="round"
          />
          <circle cx="8" cy="8" r="2.2" fill="none" stroke="currentColor" stroke-width="1.3" />
        </svg>
      </button>
    </div>
    <p class="drop-hint">or drop a file or folder here</p>
    {#if offer}
      <div class="default-offer" role="status">
        <span>Markdown files open in <strong>{offer}</strong>. Open them in Quire instead?</span>
        <span class="offer-actions">
          <button class="btn primary" onclick={accept}>Make Default</button>
          <button class="link-btn" onclick={dismiss}>Not now</button>
        </span>
      </div>
    {/if}
    {#if recent.length}
      <div class="recent-head">
        <h2>Recent</h2>
        <button class="link-btn" onclick={onclearrecent}>Clear</button>
      </div>
      <ul class="recent">
        {#each recent as r (r.path)}
          <li>
            <button class="recent-remove" title="Remove from Recent" aria-label="Remove {basename(r.path)} from Recent" onclick={() => onremoverecent(r)}>
              <svg viewBox="0 0 16 16" width="11" height="11"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
            </button>
            <button onclick={(e) => onrecent(r, e)} title={r.path}>
              <span class="kind">{r.kind === 'folder' ? '📁' : '📄'}</span>
              <span class="name">{basename(r.path)}</span>
              <span class="hint">{dirname(r.path).replace(/^\/Users\/[^/]+/, '~')}</span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</div>
