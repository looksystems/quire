/**
 * Getting back to where you were: the window's folder, sidebar, panes, notes and scroll
 * positions, saved as they change and restored on relaunch (Settings › Windows).
 */
import { tick } from 'svelte'
import { pathKind, saveSession, type SessionState } from '../api'
import { isLayout, paneOrder, remapIds, type LayoutNode } from '../layout'
import { PaneState } from '../pane.svelte'
import { sidebarMode } from './ui.svelte'
import type { QuireWindow } from './window.svelte'

export function isSession(v: unknown): v is SessionState {
  const s = v as SessionState
  return !!s && typeof s === 'object' && isLayout(s.layout) && typeof s.panes === 'object' && !!s.sidebar
}

export class Session {
  /** Until the window has opened what it started with, there's nothing to save. */
  #restoring = true
  #timer = 0

  constructor(private w: QuireWindow) {
    $effect(() => {
      const { panes, workspace, ui } = w
      void panes.layout
      void panes.activeId
      void workspace.root
      void ui.sidebarVisible
      void ui.sidebarMode
      for (const p of panes.states.values()) void (p.file, p.source, p.graph)
      this.save()
    })
  }

  snapshot(): SessionState {
    const { panes, workspace, ui } = this.w
    return {
      root: workspace.opened,
      sidebar: { visible: ui.sidebarVisible, mode: ui.sidebarMode },
      layout: $state.snapshot(panes.layout) as LayoutNode,
      panes: Object.fromEntries(
        panes.order.map((id) => {
          const p = panes.states.get(id)
          return [
            id,
            { file: p?.file ?? null, scroll: Math.round(panes.views[id]?.getScroll() ?? 0), source: p?.source || undefined, graph: p?.graph || undefined },
          ]
        }),
      ),
      active: panes.activeId,
    }
  }

  /** Save a moment after the last change. */
  save = () => {
    if (this.#restoring) return
    clearTimeout(this.#timer)
    this.#timer = window.setTimeout(() => void saveSession(this.snapshot()).catch(() => {}), 400)
  }

  /** The window has opened what it started with: save from now on. */
  started() {
    this.#restoring = false
    this.save()
  }

  async restore(s: SessionState) {
    const { panes, workspace, ui } = this.w
    ui.sidebarVisible = !!s.sidebar.visible
    ui.sidebarMode = sidebarMode(s.sidebar.mode)
    if (s.root && (await pathKind(s.root)) === 'dir') await workspace.open(s.root)
    const ids = new Map<string, string>()
    const next = remapIds(s.layout, ids)
    for (const id of paneOrder(next)) panes.states.set(id, new PaneState(id))
    panes.activeId = ids.get(s.active) ?? paneOrder(next)[0]
    panes.layout = next
    panes.states.delete(panes.firstId)
    await tick()
    for (const [old, id] of ids) {
      const p = s.panes[old]
      if (p?.source) panes.states.get(id)!.source = true
      if (p?.graph) panes.states.get(id)!.graph = true
      if (p?.file && (await pathKind(p.file)) === 'file') await panes.views[id]?.load(p.file, { scrollTop: p.scroll })
    }
  }
}
