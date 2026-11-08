/** File › Concept (Open Knowledge Format): writing concepts, the log, index files and folder overviews. */
import { createNote, readText, userName, writeTextFile } from '../api'
import { bundleFolders, folderIndex } from '../bundle'
import { addLogEntry, addVerified, conceptTemplate, nowIso, setField } from '../frontmatter'
import { isIndex, mergeIndex } from '../okf'
import { basename, dirname, isMarkdown, isUnder, join, relative } from '../paths'
import type { FileChange } from '../edits'
import { encodeDest } from '../relink'
import { settings } from '../settings.svelte'
import { plural } from '../text'
import { titles } from '../titles.svelte'
import type { QuireWindow } from './window.svelte'

export type ConceptStatus = 'stable' | 'draft' | 'deprecated'
export interface NewConceptFields {
  type: string
  title: string
  description: string
  tags: string[]
}

/** File-name form of a title: lowercase, hyphenated (the convention in OKF bundles). */
const slugName = (title: string) =>
  title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'concept'

export class OkfActions {
  /** File › Concept › New Concept… is asking, for a concept in this folder. */
  newConceptDir = $state<string | null>(null)
  /** Changes waiting for you to look at them before they're written (index files). */
  preview = $state<{ title: string; message: string; files: FileChange[]; applyLabel: string; apply: () => Promise<void> } | null>(null)
  #account = ''

  constructor(private w: QuireWindow) {
    void userName().then((n) => (this.#account = n))
  }

  /** You, as an OKF actor (Settings › Editing › Your OKF name). */
  actor = () => `human:${settings.current.okfActor || this.#account || 'me'}`

  /** A folder's notes (grouped by type, with descriptions) and subfolders, as index.md Markdown (OKF §8). */
  folderIndex = (dir: string, allIndexed = false) => {
    const { index, notes } = this.w.workspace
    return folderIndex(index.markdownFiles, (p) => notes.info(p), dir, allIndexed)
  }

  /** A folder's index.md, or (without one) a generated overview in Quick Look. */
  showOverview = (dir: string) => {
    const idx = this.w.workspace.index.markdownFiles.find((f) => dirname(f) === dir && isIndex(f))
    if (idx) return void this.w.panes.view().load(idx)
    this.w.panes.view().showOverview(dir, this.folderIndex(dir))
  }

  /** Change the active note's front matter (Mark Verified…), as a ⌘Z step once saved. */
  async #editActive(label: string, fn: (text: string) => string) {
    const { panes, notify } = this.w
    const file = panes.active.file
    if (!file || !isMarkdown(file)) return notify('Open a note first')
    const r = await panes.view()?.editText(fn)
    if (!r) return notify('Nothing to change')
    await this.w.workspace.refresh()
    if (r.saved) this.w.edits.remember(label, [{ path: r.path, before: r.before, after: r.after }])
    notify(`${label}: “${titles.of(r.path)}”${r.saved ? '' : ' (save to keep it)'}`, r.saved)
  }

  markVerified = () => this.#editActive('Mark Verified', (t) => addVerified(t, this.actor(), nowIso()))
  markStatus = (status: ConceptStatus) => this.#editActive(`Mark ${status[0].toUpperCase()}${status.slice(1)}`, (t) => setField(t, 'status', status))

  /** Add a dated entry to the nearest log.md (up to the bundle's top), linking the active note, and edit it. */
  async logEntry() {
    const { workspace, panes, notify } = this.w
    const file = panes.active.file
    const root = workspace.root
    if (!file || !root || !isUnder(file, root)) return notify('Open a note in the folder first')
    const bundle = workspace.notes.bundleRoot(file, root) ?? root
    let log: string | null = null
    for (let d = dirname(file); ; d = dirname(d)) {
      if (workspace.index.files.includes(join(d, 'log.md'))) {
        log = join(d, 'log.md')
        break
      }
      if (d === bundle || !isUnder(d, bundle) || d === dirname(d)) break
    }
    const path = log ?? join(bundle, 'log.md')
    const before = log ? await readText(path) : null
    const link = file === path ? '' : ` [${titles.of(file).replace(/([[\]])/g, '\\$1')}](${encodeDest('/' + relative(bundle, file))})`
    const { text, line } = addLogEntry(before ?? '', `* **Update**:${link} `)
    const r = await this.w.edits.apply('Add Log Entry', [{ path, before, after: text }])
    if (r.skipped.length) return notify('Save the log first')
    if (r.error !== undefined) return notify(`Couldn’t write the log: ${r.error}`)
    await panes.view().load(path)
    await panes.view().editAtLine(line)
  }

  /** File › Concept › New Concept…: a draft written by you, opened for editing. Returns an error to show, if any. */
  async createConcept(c: NewConceptFields): Promise<string | null> {
    const dir = this.newConceptDir
    if (!dir) return null
    let path: string
    try {
      path = await createNote(dir, slugName(c.title))
    } catch (e) {
      return String(e)
    }
    const text = conceptTemplate({ ...c, actor: this.actor() })
    await writeTextFile(path, text)
    this.newConceptDir = null
    const { workspace, panes } = this.w
    if (workspace.has(path)) await workspace.tree.reveal(path)
    await workspace.refresh()
    await panes.view().load(path)
    await panes.view().editAtLine(text.split('\n').length)
    return null
  }

  /** Regenerate the bundle's index.md files (OKF §8), after showing what would change. */
  async updateIndexes() {
    const { workspace, panes, notify } = this.w
    const file = panes.active.file
    const root = workspace.root
    const bundle = file && root && isUnder(file, root) ? (workspace.notes.bundleRoot(file, root) ?? root) : root
    if (!bundle) return notify('Open a folder first')
    if (panes.dirtyFiles().some(isIndex)) return notify('Save the index.md you’re editing first')
    const files: FileChange[] = []
    for (const dir of bundleFolders(workspace.index.markdownFiles, bundle)) {
      const path = join(dir, 'index.md')
      const before = workspace.index.files.includes(path) ? await readText(path) : null
      const after = mergeIndex(before, this.folderIndex(dir, true))
      if (after !== before) files.push({ path, label: relative(root, path), before, after })
    }
    if (!files.length) return notify('Every index.md is up to date')
    this.previewIndexChanges(
      files,
      `Update ${plural(files.length, 'index.md file')}?`,
      `Each folder in “${basename(bundle)}” gets an index.md listing its concepts by type, with their descriptions, and its subfolders. Front matter, any introduction above the lists, and descriptions you wrote are kept.`,
    )
  }

  /** Show index.md changes, and write them (as a ⌘Z step) if you go ahead. */
  previewIndexChanges(files: FileChange[], title: string, message: string) {
    this.preview = {
      title,
      message,
      files,
      applyLabel: files.length === 1 ? (files[0].before === null ? 'Create' : 'Update') : `Update ${plural(files.length, 'File')}`,
      apply: async () => {
        this.preview = null
        const r = await this.w.edits.apply('Update index.md Files', files)
        if (r.error !== undefined) this.w.notify(`Couldn’t write ${r.changes.length ? 'all of them' : 'the files'}: ${r.error}`)
        else if (r.changes.length) this.w.notify(`Updated ${plural(r.changes.length, 'index.md file')}`, true)
      },
    }
  }
}
