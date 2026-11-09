/** A window's panes: how they're laid out, which is focused, and what each shows. */
import { tick } from 'svelte'
import { SvelteMap } from 'svelte/reactivity'
import { openWindow } from '../api'
import type Pane from '../components/Pane.svelte'
import { computeLayout, newId, paneOrder, removePane, single, splitPane, type LayoutNode } from '../layout'
import { PaneState, lastScroll, type OpenWhere } from '../pane.svelte'
import { isUnder } from '../paths'
import { settings } from '../settings.svelte'
import type { QuireWindow } from './window.svelte'

export class Panes {
  readonly firstId = newId('pane')
  readonly states = new SvelteMap<string, PaneState>([[this.firstId, new PaneState(this.firstId)]])
  /** Each pane's component (bound by App), for what only it can do: load, render, scroll. */
  readonly views: Record<string, Pane> = {}
  layout = $state<LayoutNode>(single(this.firstId))
  activeId = $state(this.firstId)

  computed = $derived(computeLayout(this.layout))
  order = $derived(paneOrder(this.layout))
  active = $derived(this.states.get(this.activeId)!)
  /** Notes open in any pane. */
  openFiles = $derived([...new Set([...this.states.values()].map((p) => p.file).filter((f): f is string => !!f))])

  constructor(private w: QuireWindow) {}

  /** The focused pane's component. */
  view(): Pane {
    return this.views[this.activeId]
  }

  #followedAt = new Map<string, number>()
  #syncFrame = 0

  /**
   * You scrolled pane `id`: the same note open in the other mode (editor / preview)
   * follows, line for line. A pane that just followed doesn't lead back.
   */
  scrolled(id: string) {
    if (performance.now() - (this.#followedAt.get(id) ?? 0) < 150) return
    cancelAnimationFrame(this.#syncFrame)
    this.#syncFrame = requestAnimationFrame(() => {
      const from = this.states.get(id)
      if (!from?.file) return
      const followers = this.showing(from.file).filter((p) => p.id !== id && p.source !== from.source && !p.graph)
      if (!followers.length) return
      const line = this.views[id]?.topLine()
      if (line === undefined) return
      for (const p of followers) {
        this.#followedAt.set(p.id, performance.now())
        this.views[p.id]?.scrollToLine(line)
      }
    })
  }

  /** Panes showing `path`. */
  showing(path: string): PaneState[] {
    return [...this.states.values()].filter((p) => p.file === path)
  }

  isDirty(path: string): boolean {
    return this.showing(path).some((p) => p.dirty)
  }

  /** Notes with unsaved edits. */
  dirtyFiles(): string[] {
    return [...new Set([...this.states.values()].filter((p) => p.dirty && p.file).map((p) => p.file!))]
  }

  /** A note's unsaved text in a pane, if it has unsaved edits. */
  unsavedText(path: string): string | null {
    for (const p of this.showing(path)) {
      const t = this.views[p.id]?.unsavedText()
      if (t !== null && t !== undefined) return t
    }
    return null
  }

  /** Show these notes again (changed on disk). */
  async rerender(paths: string[]) {
    for (const p of this.states.values()) if (p.file && paths.includes(p.file)) await this.views[p.id]?.rerender()
  }

  /** Render every pane from scratch (links resolve differently now, say). */
  async rerenderAll() {
    await Promise.all(this.order.map((id) => this.views[id]?.rerender(true)))
  }

  /** Split the focused pane, showing `path` (else the same note) in the new one. */
  async split(dir: 'right' | 'down', path?: string, anchor?: string, before = false) {
    const source = this.active
    const id = newId('pane')
    this.states.set(id, new PaneState(id))
    this.layout = splitPane(this.layout, this.activeId, dir === 'right' ? 'row' : 'column', id, before)
    this.activeId = id
    await tick()
    const file = path ?? source?.file
    if (file) {
      const scrollTop = path ? undefined : this.views[source.id]?.getScroll()
      await this.views[id].load(file, { anchor, scrollTop })
    }
  }

  /**
   * Close a pane. With several, it goes away; the last one closes its note and, per
   * Settings, stays blank or returns the window to the start screen. False when there
   * was nothing to close here (so ⌘W closes the window).
   */
  async close(id: string): Promise<boolean> {
    const { order, views } = this
    if (order.length <= 1) {
      const toWelcome = settings.current.closeLastPane === 'welcome'
      if (!this.states.get(id)?.file && !(toWelcome && this.w.workspace.root)) return false
      if (!(await views[id]?.confirmLeave())) return true
      views[id]?.clear()
      if (toWelcome) await this.w.closeFolder()
      return true
    }
    const i = order.indexOf(id)
    if (!removePane(this.layout, id)) return false
    if (!(await views[id]?.confirmLeave())) return true
    const next = removePane(this.layout, id)
    if (!next) return false
    this.layout = next
    this.states.delete(id)
    delete views[id]
    if (this.activeId === id) {
      const remaining = paneOrder(next)
      this.activeId = remaining[Math.max(0, Math.min(i - 1, remaining.length - 1))]
    }
    return true
  }

  focusNext(delta: number) {
    const i = this.order.indexOf(this.activeId)
    this.activeId = this.order[(i + delta + this.order.length) % this.order.length]
  }

  /** Open a note: here, in a split, or in a new tab or window. */
  async open(path: string, where: OpenWhere = 'here', anchor?: string) {
    const folder = this.w.workspace.opened
    if (where === 'tab') await openWindow({ folder, file: path, anchor, tab: true })
    else if (where === 'window') await openWindow({ folder, file: path, anchor, tab: false })
    else if (where === 'right' || where === 'down') await this.split(where, path, anchor)
    else await this.view().load(path, { anchor })
  }

  /** Open from a click: ⌘ in a new tab, ⌥ to the right, else here. Returns false for a new tab. */
  async openFromClick(path: string, e: MouseEvent): Promise<boolean> {
    if (e.metaKey) {
      await this.open(path, 'tab')
      return false
    }
    if (e.altKey) await this.open(path, 'right')
    else if (path !== this.active.file) await this.view().load(path)
    return true
  }

  /** A file or folder moved: point panes (and their history) at where it is now. */
  moved(from: string, to: string) {
    const map = (p: string) => (p === from ? to : isUnder(p, from) ? to + p.slice(from.length) : p)
    for (const p of this.states.values()) {
      if (p.file) p.file = map(p.file)
      for (const h of p.history) h.path = map(h.path)
    }
    for (const [k, v] of [...lastScroll]) {
      const m = map(k)
      if (m !== k) {
        lastScroll.delete(k)
        lastScroll.set(m, v)
      }
    }
  }

  /** Which corners of the window a pane touches (where the window's controls go). */
  cornerOf(id: string) {
    const r = this.computed.panes.get(id)
    const top = !!r && r.y < 0.001
    const right = !!r && r.x + r.w > 0.999
    return { topLeft: top && r!.x < 0.001, topRight: top && right, bottomRight: right && !!r && r.y + r.h > 0.999 }
  }
}
