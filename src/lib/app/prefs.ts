/** This window's own conveniences (see `../local.ts` for where things are kept). */
import { readLocal, writeLocal } from '../local'
import type { PageWidth } from '../settings.svelte'
import type { SidebarMode } from './ui.svelte'

export interface WindowPrefs {
  sidebarVisible: boolean
  sidebarWidth: number
  sidebarMode: SidebarMode
  zoom: number
  /** What View › Toggle Full Width goes back to. */
  pageWidthBeforeFull: PageWidth
}

export const getPref = <K extends keyof WindowPrefs>(key: K, fallback: WindowPrefs[K]): WindowPrefs[K] => readLocal(key, fallback)

export const setPref = <K extends keyof WindowPrefs>(key: K, value: WindowPrefs[K]) => writeLocal(key, value)
