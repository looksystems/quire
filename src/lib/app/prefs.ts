/**
 * This window's own conveniences, kept in the browser's storage: sidebar width, zoom…
 * Shared, app-wide settings live in Rust (`settings.svelte.ts`); these may be lost
 * (private windows, cleared data) and the window still works.
 */
import type { SidebarMode } from './ui.svelte'
import type { PageWidth } from '../settings.svelte'

export interface WindowPrefs {
  sidebarVisible: boolean
  sidebarWidth: number
  sidebarMode: SidebarMode
  zoom: number
  /** What View › Toggle Full Width goes back to. */
  pageWidthBeforeFull: PageWidth
  /** Per folder: the larger folder chosen when it was opened (see `roots.svelte.ts`). */
  rootChoice: Record<string, string>
}

const PREFIX = 'quire:'

export function getPref<K extends keyof WindowPrefs>(key: K, fallback: WindowPrefs[K]): WindowPrefs[K] {
  try {
    const v = localStorage.getItem(PREFIX + key)
    return v === null ? fallback : (JSON.parse(v) as WindowPrefs[K])
  } catch {
    return fallback
  }
}

export function setPref<K extends keyof WindowPrefs>(key: K, value: WindowPrefs[K]) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value))
  } catch {
    /* fine: it's a convenience */
  }
}
