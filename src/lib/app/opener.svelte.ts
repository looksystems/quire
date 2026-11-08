/** Opening files and folders: from dialogs, Finder drops, the Recent list and the sidebar. */
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import { addRecent, getRecent, openWindow, pathKind, removeRecent, resolvePath, type Recent } from '../api'
import { MD_EXTS, dirname, isMarkdown, join } from '../paths'
import type { QuireWindow } from './window.svelte'

export class Opener {
  /** Shared by every window; kept by Rust so File › Open Recent shows it too. */
  recent = $state<Recent[]>([])

  constructor(private w: QuireWindow) {}

  async loadRecent() {
    this.recent = await getRecent()
    // One-time move of recents kept in localStorage by earlier versions.
    try {
      const legacy = JSON.parse(localStorage.getItem('quire:recent') ?? 'null') as Recent[] | null
      if (legacy?.length) for (const r of [...legacy].reverse()) await addRecent(r.path, r.kind)
      localStorage.removeItem('quire:recent')
    } catch {
      /* nothing to move */
    }
  }

  remember(path: string, kind: Recent['kind']) {
    if (this.recent[0]?.path === path && this.recent[0]?.kind === kind) return
    void addRecent(path, kind)
  }

  async openRecent(r: Recent, newTab: boolean) {
    if ((await pathKind(r.path)) === 'missing') return void (await removeRecent(r.path))
    await (r.kind === 'folder' ? this.openFolder(r.path, newTab) : this.openFile(r.path, newTab))
  }

  /** Open a file (from a dialog, a drop, Recent): in this window when it makes sense. */
  async openFile(path: string, newTab = false) {
    const { workspace, panes, roots } = this.w
    if (workspace.has(path)) {
      if (newTab) await openWindow({ folder: workspace.opened, file: path, tab: true })
      else await panes.view().load(path)
      return
    }
    const base = dirname(path)
    const d = await roots.discover(base)
    if (this.w.isEmpty && !newTab) {
      await roots.openHere(base, d)
      await panes.view().load(path)
    } else {
      await openWindow({ folder: d.folder, file: path, tab: true, discover: d.offer.length > 0 })
    }
  }

  async openFolder(path: string, newTab = false) {
    const d = await this.w.roots.discover(path)
    if (this.w.isEmpty && !newTab) {
      await this.w.roots.openHere(path, d)
      this.w.ui.showSidebar('files')
      await this.openIndex()
    } else {
      await openWindow({ folder: d.folder, tab: true, discover: d.offer.length > 0 })
    }
  }

  async chooseFile() {
    const picked = await openDialog({
      multiple: false,
      directory: false,
      defaultPath: this.w.workspace.root ?? undefined,
      filters: [{ name: 'Markdown', extensions: [...MD_EXTS] }],
    })
    if (typeof picked === 'string') await this.openFile(await resolvePath(picked))
  }

  async chooseFolder() {
    const picked = await openDialog({ multiple: false, directory: true, defaultPath: this.w.workspace.root ?? undefined })
    if (typeof picked === 'string') await this.openFolder(await resolvePath(picked))
  }

  /** Files and folders dropped from Finder: the first here (if it can be), the rest in tabs. */
  async drop(paths: string[]) {
    for (const [i, raw] of paths.entries()) {
      const p = await resolvePath(raw)
      const kind = await pathKind(p)
      if (kind === 'dir') await this.openFolder(p, i > 0)
      else if (kind === 'file' && isMarkdown(p)) await this.openFile(p, i > 0)
    }
  }

  /** A folder just opened shows its README.md or index.md, if it has one. */
  async openIndex() {
    const { opened } = this.w.workspace
    if (!opened || this.w.panes.active.file) return
    for (const name of ['README.md', 'readme.md', 'Readme.md', 'index.md', 'INDEX.md']) {
      const p = join(opened, name)
      if (this.w.workspace.index.files.includes(p)) return void (await this.w.panes.view().load(p))
    }
  }

  /** A note was opened in a pane. */
  loaded(paneId: string, path: string) {
    this.remember(path, 'file')
    if (paneId === this.w.panes.activeId) void this.w.workspace.tree.reveal(path)
  }

  /** A click in the sidebar: ⌘ opens a new tab, ⌥ to the right. */
  fromSidebar = (path: string, e: MouseEvent) => {
    const { panes } = this.w
    if (e.metaKey) void panes.open(path, 'tab')
    else if (e.altKey) void panes.open(path, 'right')
    else if (path !== panes.active.file) void panes.view().load(path)
  }
}
