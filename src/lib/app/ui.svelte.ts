/** The window's own interface state: the sidebar, zoom, appearance and what's open over it. */
import { setAppearance, type Appearance } from '../api'
import { settings } from '../settings.svelte'
import { getPref, setPref } from './prefs'

export type SidebarMode = 'files' | 'outline' | 'search' | 'problems'

const MODES: SidebarMode[] = ['files', 'search', 'outline', 'problems']
export const sidebarMode = (m: unknown): SidebarMode => (MODES.includes(m as SidebarMode) ? (m as SidebarMode) : 'files')

export class WindowUi {
  // A single file opened from Finder starts without the sidebar, without changing the
  // saved preference (until you show it again).
  #autoHidden = !!window.__QUIRE_INIT__?.hideSidebar
  sidebarVisible = $state(this.#autoHidden ? false : getPref('sidebarVisible', true))
  sidebarWidth = $state(getPref('sidebarWidth', 260))
  sidebarMode = $state<SidebarMode>(sidebarMode(getPref('sidebarMode', 'files')))
  zoom = $state(getPref('zoom', 1))
  appearance = $state<Appearance>(window.__QUIRE_INIT__?.appearance ?? 'system')

  quickOpen = $state(false)
  palette = $state(false)
  /** Load Website Previews Automatically, as the palette shows it (read when it opens). */
  paletteLinkPreviews = $state(false)
  /** Files from Finder are being dragged over the window. */
  dragging = $state(false)

  /** The text column has a max width (Settings › Reading › Page width), unless it's Full. */
  readable = $derived(settings.current.pageWidth !== 'full')

  constructor() {
    $effect(() => {
      const visible = this.sidebarVisible
      if (this.#autoHidden) {
        if (!visible) return
        this.#autoHidden = false
      }
      setPref('sidebarVisible', visible)
    })
    $effect(() => setPref('sidebarWidth', this.sidebarWidth))
    $effect(() => setPref('sidebarMode', this.sidebarMode))
    $effect(() => setPref('zoom', this.zoom))
  }

  showSidebar(mode: SidebarMode) {
    this.#autoHidden = false
    this.sidebarVisible = true
    this.sidebarMode = mode
  }

  /** Opened from Finder as a single file: start without the sidebar. */
  hideSidebarForFile() {
    this.#autoHidden = true
    this.sidebarVisible = false
  }

  zoomBy(delta: number) {
    this.zoom = Math.min(2.4, Math.max(0.6, +(this.zoom + delta).toFixed(2)))
  }

  cycleAppearance = () => {
    const order: Appearance[] = ['system', 'light', 'dark']
    void setAppearance(order[(order.indexOf(this.appearance) + 1) % order.length])
  }

  /** View › Toggle Full Width: Full ⇄ the width you had (remembered per window). */
  toggleFullWidth() {
    const now = settings.current.pageWidth
    if (now !== 'full') setPref('pageWidthBeforeFull', now)
    return settings.set('pageWidth', now === 'full' ? getPref('pageWidthBeforeFull', 'medium') : 'full')
  }
}
