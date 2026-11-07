<script lang="ts">
  import type { Appearance } from '../api'

  interface Props {
    mode: Appearance
    onclick: () => void
  }
  let { mode, onclick }: Props = $props()

  const labels: Record<Appearance, string> = {
    system: 'Appearance: System (click for Light)',
    light: 'Appearance: Light (click for Dark)',
    dark: 'Appearance: Dark (click for System)',
  }
</script>

<button class="icon-btn theme-btn" title="{labels[mode]} · ⇧⌘D toggles" aria-label={labels[mode]} {onclick}>
  {#if mode === 'light'}
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <circle cx="8" cy="8" r="3" fill="none" stroke="currentColor" stroke-width="1.4" />
      <path
        d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1"
        stroke="currentColor"
        stroke-width="1.4"
        stroke-linecap="round"
      />
    </svg>
  {:else if mode === 'dark'}
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <path d="M13.2 10.1A5.6 5.6 0 0 1 5.9 2.8a5.6 5.6 0 1 0 7.3 7.3z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" />
    </svg>
  {:else}
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" stroke-width="1.4" />
      <path d="M8 2.4a5.6 5.6 0 0 1 0 11.2z" fill="currentColor" />
    </svg>
  {/if}
</button>
