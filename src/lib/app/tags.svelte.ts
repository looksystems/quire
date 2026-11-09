/** Tags: showing a tag (or a card's filter) in Find in Files, and renaming one everywhere. */
import { message } from '@tauri-apps/plugin-dialog'
import { popupMenu } from '../menus'
import { modeFor } from '../query'
import { renameTagInText, validTag } from '../tags'
import { plural } from '../text'
import type { QuireWindow } from './window.svelte'

const key = (t: string) => t.toLowerCase()

export class TagActions {
  constructor(private w: QuireWindow) {}

  /** A #tag, or a filter from a concept card's pill (`trust:human-reviewed`), in Find in Files. */
  show = (tag: string, e?: MouseEvent) => {
    if (!this.w.workspace.root) return
    this.w.ui.showSidebar('search')
    // ⌘ / ⇧ / ⌥-click adds it to the current filters (and / or / exclude).
    this.w.workspace.search.addTerm(tag.includes(':') ? tag : '#' + tag, e ? modeFor(e) : 'replace')
  }

  menu = async (tag: string) => {
    const { search } = this.w.workspace
    await popupMenu([
      { id: 'show', text: `Show Notes Tagged #${tag}`, action: () => search.searchTag(tag) },
      { id: 'rename', text: 'Rename Tag…', action: () => (search.renamingTag = tag) },
    ])
  }

  /** Rename `#from` (and tags nested under it) to `#to` in every note, asking first if several change. */
  rename = async (from: string, to: string) => {
    const { workspace, panes, notify } = this.w
    const { notes, search } = workspace
    if (!validTag(to)) return notify(`“#${to}” isn’t a valid tag — use letters, numbers, _ - and /`)
    const result = notes.tagResult(from)
    const paths = result.files.map((f) => f.path)
    const targets = paths.filter((p) => !panes.isDirty(p))
    const skipped = paths.length - targets.length
    if (!targets.length) return notify(skipped ? 'Save the notes with unsaved changes first' : `No notes are tagged #${from}`)
    const all = notes.tagCounts()
    const nested = all.some((t) => key(t.tag).startsWith(key(from) + '/'))
    const merge = key(to) !== key(from) && all.some((t) => key(t.tag) === key(to))
    if (targets.length > 1) {
      const lines = [
        `${plural(result.total, 'use')} in ${plural(targets.length, 'note')} will change.`,
        nested ? `Nested tags like #${from}/… become #${to}/….` : '',
        merge ? `#${to} is already used, so the two tags will be merged.` : '',
        skipped ? `${plural(skipped, 'note')} with unsaved changes won’t be changed.` : '',
      ].filter(Boolean)
      const answer = await message(lines.join(' '), { title: `Rename #${from} to #${to}?`, kind: 'info', buttons: { ok: 'Rename', cancel: 'Cancel' } })
      if (answer !== 'Rename' && answer !== 'Ok') return
    }
    let count = 0
    const r = await this.w.edits.rewrite(
      'Rename Tag',
      targets,
      (text) => {
        const renamed = renameTagInText(text, from, to)
        count += renamed.count
        return renamed.count ? renamed.text : null
      },
      // Undoing (and redoing) follows the tag in Find in Files.
      {
        onUndo: () => search.tag && key(search.tag) === key(to) && search.searchTag(from),
        onRedo: () => search.tag && key(search.tag) === key(from) && search.searchTag(to),
      },
    )
    if (r.error !== undefined) notify(`Couldn’t rename the tag: ${r.error}`)
    if (search.tag && key(search.tag) === key(from)) search.searchTag(to)
    if (!r.changes.length) return
    notify(`Renamed #${from} to #${to} (${plural(count, 'use')} in ${plural(r.changes.length, 'note')})${skipped ? `; ${skipped} unsaved skipped` : ''}`, true)
  }
}
