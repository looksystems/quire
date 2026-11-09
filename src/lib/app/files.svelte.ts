/**
 * New, rename, move and trash for notes and folders, keeping links working
 * (Settings › Editing › Update links), with ⌘Z. Also the sidebar's right-click menus.
 */
import { message, open as openDialog } from '@tauri-apps/plugin-dialog'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import {
  createFolder,
  createNote,
  folderStats,
  movePath,
  openLocal,
  openWindow,
  pathKind,
  putBack,
  renamePath,
  trashPath,
  type Entry,
  type LineEdit,
} from '../api'
import { retargetHeading, type HeadingChanges } from '../headings'
import { popupMenu, separator, type MenuItem } from '../menus'
import { basename, dirname, displayName, isUnder, join } from '../paths'
import { mover, planEdits } from '../relink'
import { settings } from '../settings.svelte'
import { folderContents, plural } from '../text'
import { titles } from '../titles.svelte'
import type { QuireWindow } from './window.svelte'

/** A file or folder's name for messages: a note's without its extension. */
const entryName = (e: Entry) => (e.is_dir ? e.name : displayName(e.name))
/** As the sidebar shows it: a note's title (Settings › Reading), else its name. */
const shownName = (e: Entry) => (e.is_dir ? e.name : titles.own(e.path))
export const entryFor = (path: string, is_dir = false): Entry => ({ name: basename(path), path, is_dir })

export class FileActions {
  constructor(private w: QuireWindow) {}

  /** Where a new note goes: the active note's folder (inside the open folder), else the folder. */
  newNoteDir(): string | null {
    const f = this.w.panes.active?.file
    const { opened } = this.w.workspace
    if (f && (!opened || isUnder(f, opened))) return dirname(f)
    return opened
  }

  /** Make "Untitled.md", open it for editing, and let you name it in the sidebar. */
  newNote = async (dir = this.newNoteDir()) => {
    if (!dir) return
    const { workspace, panes, ui } = this.w
    let path: string
    try {
      path = await createNote(dir)
    } catch (e) {
      return this.w.notify(`Couldn’t create a note: ${e}`)
    }
    if (workspace.has(path)) {
      await workspace.tree.reveal(path)
      await workspace.refresh()
      ui.showSidebar('files')
    }
    panes.active.source = true
    await panes.view().load(path)
    if (workspace.has(path)) workspace.tree.renaming = path
    else panes.view().focusEditor()
  }

  newFolder = async (dir: string | null = this.w.workspace.opened) => {
    if (!dir) return
    const { tree } = this.w.workspace
    try {
      const path = await createFolder(dir)
      tree.made.add(path)
      await tree.reveal(path)
      await this.w.workspace.refresh()
      tree.renaming = path
    } catch (e) {
      this.w.notify(`Couldn’t create a folder: ${e}`)
    }
  }

  /** Name a note or folder in place, in the sidebar. */
  startRename = (path: string) => {
    if (!this.w.workspace.has(path)) return
    this.w.ui.showSidebar('files')
    void this.w.workspace.tree.reveal(path).then(() => (this.w.workspace.tree.renaming = path))
  }

  /** The sidebar's rename field closed (null: cancelled). */
  rename = async (entry: Entry, name: string | null) => {
    const { panes, workspace } = this.w
    const active = panes.active
    const wasNew = workspace.tree.renaming === entry.path && !entry.is_dir && active?.file === entry.path && active.source
    workspace.tree.renaming = null
    if (name !== null) {
      try {
        const to = await renamePath(entry.path, name, true)
        if (to !== entry.path) await this.#relocate(entry, to, 'Rename', () => renamePath(entry.path, name))
      } catch (e) {
        this.w.notify(String(e))
      }
    }
    if (wasNew) panes.view().focusEditor()
  }

  /** Move a note or folder into another folder (from the sidebar, or File › Move To…). */
  move = async (entry: Entry, dir: string) => {
    const to = join(dir, entry.name)
    if (to === entry.path || dirname(entry.path) === dir) return
    if (dir === entry.path || isUnder(dir, entry.path)) return this.w.notify('A folder can’t be moved into itself.')
    try {
      await this.#relocate(entry, to, 'Move', () => movePath(entry.path, dir))
    } catch (e) {
      this.w.notify(String(e))
    }
  }

  chooseMoveTarget = async (entry: Entry) => {
    const dir = await openDialog({
      directory: true,
      defaultPath: this.w.workspace.root ?? dirname(entry.path),
      title: `Move “${shownName(entry)}” To`,
      canCreateDirectories: true,
    })
    if (typeof dir === 'string') await this.move(entry, dir)
  }

  /** A file or folder moved: panes, history and the sidebar follow it. */
  #moved(from: string, to: string) {
    this.w.panes.moved(from, to)
    const { tree } = this.w.workspace
    if (tree.expanded.has(from)) {
      tree.expanded.delete(from)
      tree.expanded.add(to)
    }
    if (tree.made.delete(from)) tree.made.add(to)
  }

  /**
   * Rename or move `entry` to `to` (by `run`), keeping links to it — and relative links
   * inside it — working, per Settings › Editing › Update links. Asks first whenever more
   * than one file would change.
   */
  async #relocate(entry: Entry, to: string, verb: 'Rename' | 'Move', run: () => Promise<string>) {
    const { workspace, panes, edits, notify } = this.w
    const { notes, index, tree } = workspace
    const root = workspace.root
    const from = entry.path
    const inside = (p: string) => p === from || isUnder(p, from)
    const mode = settings.current.updateLinks
    const stats = entry.is_dir ? await folderStats(from) : { files: 1, hidden: 0 }
    const links = notes.linksTouching(inside)
    const resolve = (t: string, f: string) => index.resolve(t, f, root)
    const dirtyOld = panes.dirtyFiles()

    const plan = (dest: string) => {
      const map = mover(from, dest)
      const dirty = new Set(dirtyOld.map(map))
      const all = planEdits(links, from, dest, root, resolve, (p) => notes.bundleRoot(p, root))
      const edits = all.filter((e) => !dirty.has(e.path))
      return { edits, skipped: all.length - edits.length, others: new Set(edits.map((e) => e.path).filter((p) => !(p === dest || isUnder(p, dest)))) }
    }
    let { edits: lineEdits, skipped, others } = plan(to)
    let update = mode !== 'never' && lineEdits.length > 0

    // More than one file affected: moving several, or links in other notes changing (or breaking).
    if (stats.files > 1 || others.size > 0) {
      const target = verb === 'Rename' ? `“${entry.is_dir ? basename(to) : displayName(basename(to))}”` : `“${basename(dirname(to)) || dirname(to)}”`
      const title = verb === 'Rename' ? `Rename “${entryName(entry)}” to ${target}?` : `Move “${shownName(entry)}” to ${target}?`
      const files = new Set(lineEdits.map((e) => e.path)).size
      const links = `${plural(lineEdits.length, 'link')} in ${plural(files, 'note')}`
      const lines = [
        entry.is_dir && stats.files ? `The folder contains ${folderContents(stats)}.` : '',
        lineEdits.length
          ? mode === 'never'
            ? `${links} will stop working (Settings › Editing › Update links is off).`
            : mode === 'always'
              ? `${links} will be updated to match.`
              : `${links} need updating to keep working.`
          : '',
        skipped ? `${plural(skipped, 'link')} in notes with unsaved changes can’t be updated.` : '',
      ].filter(Boolean)
      const choose = mode === 'ask' && lineEdits.length > 0
      const answer = await message(lines.join('\n\n') || 'This affects more than one file.', {
        title,
        kind: 'info',
        buttons: choose ? { yes: `${verb} and Update Links`, no: `${verb} Only`, cancel: 'Cancel' } : { ok: verb, cancel: 'Cancel' },
      })
      if (answer === `${verb} Only`) update = false
      else if (answer !== verb && answer !== `${verb} and Update Links` && answer !== 'Ok' && answer !== 'Yes') return
    }

    const real = await run()
    if (real === from) return
    if (real !== to) ({ edits: lineEdits, skipped } = plan(real))
    this.#moved(from, real)
    if (workspace.has(real)) await tree.reveal(real)
    await workspace.refresh()
    let applied: LineEdit[] = []
    let msg = verb === 'Rename' ? `Renamed “${entryName(entry)}”` : `Moved “${shownName(entry)}” to “${basename(dirname(real))}”`
    if (update && lineEdits.length) {
      try {
        applied = (await edits.editLines(lineEdits)).edits
        const files = new Set(lineEdits.map((e) => e.path)).size
        msg += ` and updated ${plural(lineEdits.length, 'link')} in ${plural(files, 'note')}${skipped ? ` (${skipped} skipped: unsaved changes)` : ''}`
      } catch (e) {
        msg += `, but couldn’t update links: ${e}`
      }
    } else if (skipped && mode !== 'never') msg += ' (links in notes with unsaved changes weren’t updated)'
    edits.record({
      label: verb,
      undo: async () => {
        const back = await this.#putAt(real, from)
        await edits.undoLines(applied, mover(real, back))
      },
      redo: async () => {
        const again = await this.#putAt(from, real)
        await edits.editLines(applied.map((e) => ({ ...e, path: mover(real, again)(e.path) })))
      },
    })
    notify(msg, true)
  }

  /** Put a renamed or moved file or folder at `to` again (for ⌘Z / ⇧⌘Z); returns where it is. */
  async #putAt(from: string, to: string): Promise<string> {
    if ((await pathKind(from)) === 'missing') throw `“${basename(from)}” is no longer there.`
    if ((await pathKind(to)) !== 'missing') throw `“${basename(to)}” already exists.`
    const now = dirname(from) === dirname(to) ? await renamePath(from, basename(to)) : await movePath(from, dirname(to))
    this.#moved(from, now)
    if (this.w.workspace.has(now)) await this.w.workspace.tree.reveal(now)
    return now
  }

  /** Headings in `path` were renamed (on save): offer to fix links to them. */
  headingRenamed = async (path: string, changes: HeadingChanges, own: { count: number; apply: () => Promise<void> }) => {
    const mode = settings.current.updateLinks
    if (mode === 'never') return
    const { panes, workspace, notify } = this.w
    const dirty = new Set(panes.dirtyFiles().filter((p) => p !== path))
    const edits: LineEdit[] = []
    let skipped = 0
    for (const b of workspace.notes.backlinksFor(path)) {
      const m = b.mention
      if (m.end <= m.start) continue
      const markup = m.text.slice(m.start, m.end)
      const next = retargetHeading(markup, changes)
      if (!next) continue
      if (dirty.has(b.from)) skipped++
      else if (!edits.some((e) => e.path === b.from && e.line === m.line && e.old === markup))
        edits.push({ path: b.from, line: m.line, old: markup, new: next })
    }
    if (!edits.length && !own.count) return
    const files = new Set(edits.map((e) => e.path)).size
    // What to call the change: heading texts, or (a repeated heading) its anchor.
    const renames = changes.renames.length ? changes.renames : changes.anchors.map((a) => ({ old: '#' + a.old, new: '#' + a.new }))
    const one = renames.length === 1
    // Other notes change: always ask. Only this note's own links: ask unless set to Always.
    if (edits.length || mode === 'ask') {
      const where = [
        edits.length ? `${plural(edits.length, 'link')} in ${plural(files, 'other note')}` : '',
        own.count ? `${plural(own.count, 'link')} in this note` : '',
      ]
        .filter(Boolean)
        .join(' and ')
      const what = one ? `“${renames[0].old}” is now “${renames[0].new}”.` : `Renamed: ${renames.map((r) => `“${r.old}” → “${r.new}”`).join(', ')}.`
      const unsaved = skipped ? ` ${plural(skipped, 'link')} in notes with unsaved changes can’t be updated.` : ''
      const answer = await message(
        `${what} ${where} still ${edits.length + own.count === 1 ? 'points' : 'point'} to the old ${one ? 'heading' : 'headings'}.${unsaved}`,
        {
          title: one ? `Update links to “${renames[0].new}”?` : `Update links to ${renames.length} renamed headings?`,
          kind: 'info',
          buttons: { ok: 'Update Links', cancel: 'Don’t Update' },
        },
      )
      if (answer !== 'Update Links' && answer !== 'Ok') return
    }
    try {
      if (edits.length) await this.w.edits.editLines(edits)
      await own.apply()
      if (!edits.length) await workspace.refresh()
    } catch (e) {
      return notify(`Couldn’t update links: ${e}`)
    }
    // No ⌘Z for this: undoing the links alone would break them (the heading stays renamed).
    // Renaming the heading back and saving offers to update them back.
    notify(`Updated ${plural(edits.length + own.count, 'link')} to the renamed ${one ? 'heading' : 'headings'}`)
  }

  trash = async (entry: Entry) => {
    const { workspace, panes, notify } = this.w
    const hit = (p: string | null) => !!p && (p === entry.path || isUnder(p, entry.path))
    // Counted on disk: a folder that looks empty in the sidebar may still hold hidden or non-note files.
    const stats = entry.is_dir ? await folderStats(entry.path) : null
    const linking = new Set(
      workspace.notes
        .linksTouching(hit)
        .filter((l) => hit(l.to) && !hit(l.from))
        .map((l) => l.from),
    )
    const unsaved = panes.dirtyFiles().filter(hit)
    if ((stats && stats.files > 0) || linking.size || unsaved.length) {
      const lines = [
        stats?.files ? `The folder contains ${folderContents(stats)}.` : '',
        linking.size
          ? `${plural(linking.size, 'other note')} ${linking.size === 1 ? 'links' : 'link'} to ${entry.is_dir ? 'notes in it' : 'it'}; those links will show as missing.`
          : '',
        unsaved.length
          ? `Unsaved changes to ${unsaved.length === 1 ? `“${displayName(basename(unsaved[0]))}”` : plural(unsaved.length, 'note')} will be lost.`
          : '',
      ].filter(Boolean)
      const answer = await message(lines.join('\n\n'), {
        title: `Move “${shownName(entry)}” to the Trash?`,
        kind: 'warning',
        buttons: { ok: 'Move to Trash', cancel: 'Cancel' },
      })
      if (answer !== 'Move to Trash' && answer !== 'Ok') return
    }
    let trashed: string | null
    try {
      trashed = await trashPath(entry.path)
    } catch (e) {
      return notify(`Couldn’t move to the Trash: ${e}`)
    }
    const reopen = panes.order.filter((id) => hit(panes.states.get(id)?.file ?? null)).map((id) => [id, panes.states.get(id)!.file!] as const)
    for (const [id] of reopen) panes.views[id]?.clear()
    workspace.tree.made.delete(entry.path)
    await workspace.refresh()
    if (trashed) {
      let inTrash: string | null = trashed
      this.w.edits.record({
        label: 'Move to Trash',
        undo: async () => {
          if (!inTrash) throw `Quire can’t find “${shownName(entry)}” in the Trash.`
          await putBack(inTrash, entry.path)
          if (workspace.has(entry.path)) await workspace.tree.reveal(entry.path)
          // Reopen what was showing, where the pane is still empty.
          for (const [id, file] of reopen) if (panes.states.get(id) && !panes.states.get(id)!.file) await panes.views[id]?.load(file)
        },
        redo: async () => {
          if (panes.dirtyFiles().some(hit)) throw 'it has unsaved changes.'
          inTrash = await trashPath(entry.path)
          for (const [id, file] of reopen) if (panes.states.get(id)?.file === file) panes.views[id]?.clear()
        },
      })
    }
    notify(`Moved “${shownName(entry)}” to the Trash`, !!trashed)
  }

  // ---------- the sidebar's right-click menus ----------

  /** The open folder itself (the sidebar's empty space). */
  rootMenu = async () => {
    const { opened } = this.w.workspace
    if (!this.w.workspace.root || !opened) return
    await popupMenu([
      { id: 'new', text: 'New Note', action: () => this.newNote(opened) },
      { id: 'folder', text: 'New Folder', action: () => this.newFolder(opened) },
      separator,
      { id: 'overview', text: 'Show Overview', action: () => this.w.okf.showOverview(opened) },
      separator,
      { id: 'reveal', text: 'Reveal in Finder', action: () => revealItemInDir(opened) },
    ])
  }

  /** A note or folder in the sidebar. */
  entryMenu = async (entry: Entry) => {
    const { panes, workspace, share, okf, notify } = this.w
    const copyFailed = (e: unknown) => notify(`Copy failed: ${e}`)
    const open: MenuItem[] = entry.is_dir
      ? [
          { id: 'overview', text: 'Show Overview', action: () => okf.showOverview(entry.path) },
          { id: 'tab', text: 'Open Folder in New Tab', action: () => openWindow({ folder: entry.path, tab: true }) },
          { id: 'win', text: 'Open Folder in New Window', action: () => openWindow({ folder: entry.path, tab: false }) },
        ]
      : [
          { id: 'open', text: 'Open', action: () => panes.view().load(entry.path) },
          { id: 'right', text: 'Open to the Right', action: () => panes.open(entry.path, 'right') },
          { id: 'down', text: 'Open Below', action: () => panes.open(entry.path, 'down') },
          { id: 'tab', text: 'Open in New Tab', action: () => openWindow({ folder: workspace.opened, file: entry.path, tab: true }) },
          { id: 'win', text: 'Open in New Window', action: () => openWindow({ folder: workspace.opened, file: entry.path, tab: false }) },
          { id: 'ext', text: 'Open in Default App', action: () => openLocal(entry.path) },
        ]
    const create: MenuItem[] = entry.is_dir
      ? [
          { id: 'new', text: 'New Note in Folder', action: () => this.newNote(entry.path) },
          { id: 'concept', text: 'New Concept…', action: () => (okf.newConceptDir = entry.path) },
          { id: 'folder', text: 'New Folder', action: () => this.newFolder(entry.path) },
        ]
      : [{ id: 'new', text: 'New Note', action: () => this.newNote(dirname(entry.path)) }]
    await popupMenu([
      ...open,
      separator,
      { id: 'reveal', text: 'Reveal in Finder', action: () => revealItemInDir(entry.path) },
      { id: 'copy', text: 'Copy Path', action: () => navigator.clipboard.writeText(entry.path) },
      entry.is_dir
        ? { id: 'context', text: 'Copy Folder as Context', action: () => void share.copyContext({ folder: entry.path }).catch(copyFailed) }
        : { id: 'context', text: 'Copy Note and Linked Notes as Context', action: () => void share.copyContext({ note: entry.path }).catch(copyFailed) },
      separator,
      ...create,
      separator,
      { id: 'rename', text: 'Rename…', action: () => this.startRename(entry.path) },
      { id: 'move', text: 'Move To…', action: () => this.chooseMoveTarget(entry) },
      { id: 'trash', text: 'Move to Trash', action: () => this.trash(entry) },
    ])
  }
}
