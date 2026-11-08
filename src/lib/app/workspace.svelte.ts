/**
 * The folder a window works in, and what's known about it: the sidebar's tree, every
 * file, the notes' links, tags and front matter, and Find in Files.
 */
import { projectRoots } from '../api'
import { NoteIndexState } from '../notes.svelte'
import { isUnder } from '../paths'
import { SearchState } from '../search.svelte'
import { settings } from '../settings.svelte'
import { titles } from '../titles.svelte'
import { FileIndexState, TreeState } from '../workspace.svelte'

export class Workspace {
  readonly tree = new TreeState()
  readonly index = new FileIndexState()
  readonly notes = new NoteIndexState()
  readonly search: SearchState

  /**
   * The folder links, backlinks, the log and index files work in. Usually the one you
   * opened (`opened`); when that's inside an OKF bundle, the bundle, so the bundle works
   * while the sidebar shows only your folder.
   */
  root = $state<string | null>(null)
  /** The folder you opened (the sidebar's). */
  opened = $state<string | null>(null)

  constructor(private onOpened: (folder: string) => void = () => {}) {
    // Find in Files, Quick Open and Problems look in the sidebar's folder.
    this.search = new SearchState(() => this.sidebarFiles, this.notes)
    // Notes are shown by their front-matter title (Settings › Reading).
    titles.lookup = (p) => (settings.current.noteTitles ? this.notes.info(p)?.title : undefined)
  }

  /** Markdown files in the sidebar's folder (the index may cover the bundle around it). */
  get sidebarFiles(): string[] {
    const { opened, root } = this
    return opened && opened !== root ? this.index.markdownFiles.filter((f) => isUnder(f, opened)) : this.index.markdownFiles
  }

  /** Inside the folder the window works in. */
  has(path: string): boolean {
    return !!this.root && isUnder(path, this.root)
  }

  /** Open `path` as the window's folder (null: none), widening to the bundle around it. */
  async open(path: string | null) {
    const bundle = path ? await this.bundleAround(path) : null
    this.opened = path
    this.root = bundle ?? path
    this.notes.scope = bundle ? path : null
    this.tree.setRoot(path)
    this.index.clear()
    if (this.root) {
      this.onOpened(path!)
      await this.index.load(this.root, this.tree.showHidden).catch(() => {})
      this.notes.schedule(this.index, this.root, 0)
    } else this.notes.clear()
  }

  /** The OKF bundle `path` is a folder inside of (not the bundle itself), if any. */
  async bundleAround(path: string): Promise<string | null> {
    const found = await projectRoots(path).catch(() => null)
    return found?.okf && found.okf !== path && isUnder(path, found.okf) ? found.okf : null
  }

  /** After changing files: reload the tree, the file index and the notes (waiting for all three). */
  async refresh() {
    await this.tree.refresh()
    if (this.root) {
      await this.index.load(this.root, this.tree.showHidden)
      await this.notes.build(this.index, this.root)
    }
  }

  /** Files changed on disk (from elsewhere): catch up, rebuilding the notes a moment later. */
  async changedOnDisk(delay?: number) {
    await this.tree.refresh()
    if (this.root) {
      await this.index.load(this.root, this.tree.showHidden)
      this.notes.schedule(this.index, this.root, delay)
    }
  }

  async toggleHidden() {
    this.tree.showHidden = !this.tree.showHidden
    await this.tree.refresh()
    if (this.root) await this.index.load(this.root, this.tree.showHidden)
  }
}
