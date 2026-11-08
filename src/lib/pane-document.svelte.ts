/**
 * The note a pane shows, from loading to saving: what's on disk, what the editor holds,
 * what the rendered view shows, and keeping them in step (edits in another pane,
 * changes from another app, Auto-save, leaving with unsaved edits, renamed headings).
 *
 * The pane draws it; the viewer and editor components are passed in as handles.
 */
import { tick } from 'svelte'
import { message } from '@tauri-apps/plugin-dialog'
import { fileModified, pathKind, readText, writeTextFile } from './api'
import type SourceEditor from './components/SourceEditor.svelte'
import type Viewer from './components/Viewer.svelte'
import { headingChanges, headingList, renameSelfLinks, type Heading, type HeadingChanges } from './headings'
import { renderMarkdown, type RenderEnv } from './markdown/render'
import { lastScroll, type PaneState } from './pane.svelte'
import { basename, displayName, stem } from './paths'
import { settings } from './settings.svelte'

/** Waited after typing stops before Auto-save writes. */
const SAVE_DELAY = 500

export interface PaneDocumentIO {
  viewer(): Viewer
  editor(): SourceEditor | undefined
  /** How links in a note resolve. */
  env(path: string): RenderEnv
  /** A note was opened. */
  loaded(path: string): void
  /** The note was edited here (for live previews in other panes). */
  edited(path: string, text: string): void
  /**
   * Headings in the saved note were renamed. `own` counts and rewrites the note's links to
   * its own headings (`[[#Old]]`); links in other notes are the window's business.
   */
  headingsRenamed(path: string, changes: HeadingChanges, own: { count: number; apply: () => Promise<void> }): Promise<void>
}

export class PaneDocument {
  /** What the editor started with (it owns the text after that); null when not editing. */
  editorText = $state<string | null>(null)
  /** Changes to start the editor afresh. */
  editorKey = $state(0)
  saving = $state(false)
  /** For the status bar. */
  words = $state(0)
  progress = $state(0)
  modified = $state<number | null>(null)

  /** What's on disk as far as we know. */
  #saved = ''
  /** What the rendered view shows. */
  #shown: string | null = null
  /** The editor's current text. */
  #latest = ''
  /** Headings as last saved (or loaded), to notice renames on the next save. */
  #headings: Heading[] = []
  #saveTimer = 0
  #live: string | null = null
  #liveBusy = false

  constructor(
    private pane: PaneState,
    private io: PaneDocumentIO,
  ) {
    // With Auto-save, also save when the window loses focus.
    $effect(() => {
      if (!settings.current.autoSave) return
      const save = () => void this.flushSave()
      window.addEventListener('blur', save)
      window.addEventListener('pagehide', save)
      return () => {
        window.removeEventListener('blur', save)
        window.removeEventListener('pagehide', save)
      }
    })
  }

  get editing(): boolean {
    return this.editorText !== null
  }

  #stamp(path: string) {
    void fileModified(path).then((t) => (this.modified = t))
  }

  async load(path: string, opts: { anchor?: string; scrollTop?: number; push?: boolean } = {}) {
    const { pane, io } = this
    const viewer = io.viewer()
    const push = opts.push ?? true
    if (path !== pane.file && !(await this.confirmLeave())) return
    pane.loading = true
    // Coming back to a note returns to where you left it.
    if (pane.file) lastScroll.set(pane.file, viewer.getScroll())
    const scrollTop = opts.scrollTop ?? (opts.anchor || path === pane.file ? undefined : lastScroll.get(path))
    try {
      const text = await readText(path)
      const html = await renderMarkdown(text, io.env(path))
      if (push) {
        const cur = pane.history[pane.historyIndex]
        if (cur) cur.scroll = viewer.getScroll()
        pane.history = pane.history.slice(0, pane.historyIndex + 1)
        if (pane.history[pane.historyIndex]?.path !== path) {
          pane.history.push({ path, scroll: 0 })
          pane.historyIndex = pane.history.length - 1
        }
      }
      const same = path === pane.file
      pane.file = path
      pane.error = null
      if (!same) this.editorText = null
      if (pane.source && !this.editing) this.#startEditing(text)
      else if (this.editing && !pane.dirty) {
        this.#saved = this.#latest = text
        io.editor()?.setText(text)
      }
      // A note with unsaved edits previews them, not what's on disk.
      const unsaved = this.editing && pane.dirty
      const preview = unsaved ? await renderMarkdown(this.#latest, io.env(path)) : html
      this.#shown = unsaved ? this.#latest : text
      await viewer.show(preview, { anchor: opts.anchor, scrollTop: pane.source ? 0 : scrollTop, path })
      this.#stamp(path)
      io.loaded(path)
    } catch (e) {
      pane.error = String(e)
    } finally {
      pane.loading = false
      pane.syncHistoryFlags()
    }
  }

  /** The file changed on disk (or, with `force`, render from scratch: View › Reload). */
  async rerender(force = false) {
    const { pane, io } = this
    const path = pane.file
    if (!path) return
    if (force && !pane.source) {
      if ((await pathKind(path)) !== 'missing') await this.load(path, { scrollTop: io.viewer().getScroll(), push: false })
      return
    }
    if ((await pathKind(path)) === 'missing') {
      pane.error = `“${basename(path)}” was moved or deleted. Showing the last version.`
      return
    }
    let text: string
    try {
      text = await readText(path)
    } catch (e) {
      pane.error = String(e)
      return
    }
    if (path !== pane.file) return
    this.#stamp(path)
    if (this.editing) {
      // Our own save coming back, or what we're already showing.
      if (text === this.#saved || text === this.#latest) return
      if (pane.dirty) {
        pane.error = `“${basename(path)}” was changed by another app. Your unsaved edits are kept — saving will replace it.`
        return
      }
      this.#saved = this.#latest = text
      this.#headings = headingList(text)
      io.editor()?.setText(text)
    }
    if (text !== this.#shown) await this.#show(text)
  }

  /** Render from text (patching only the blocks that changed). */
  async #show(text: string) {
    const path = this.pane.file
    if (!path) return
    this.#shown = text
    const html = await renderMarkdown(text, this.io.env(path))
    if (path === this.pane.file && text === this.#shown) await this.io.viewer().patch(html)
  }

  /** Renders of edited text, one at a time, always ending on the latest. */
  #followLive(text: string) {
    this.#live = text
    void this.#pumpLive()
  }

  async #pumpLive() {
    if (this.#liveBusy) return
    this.#liveBusy = true
    try {
      while (this.#live !== null) {
        const t = this.#live
        this.#live = null
        await this.#show(t)
      }
    } finally {
      this.#liveBusy = false
    }
  }

  /** The note was edited in another pane: follow along. */
  liveUpdate(text: string) {
    if (this.editing) {
      if (this.pane.dirty) return
      this.#saved = this.#latest = text
      this.io.editor()?.setText(text)
    }
    this.#followLive(text)
  }

  /** Back (-1) or forward (1) through the pane's history. */
  go(delta: number) {
    const { pane } = this
    const next = pane.historyIndex + delta
    if (next < 0 || next >= pane.history.length) return
    pane.history[pane.historyIndex].scroll = this.io.viewer().getScroll()
    pane.historyIndex = next
    const h = pane.history[next]
    void this.load(h.path, { scrollTop: h.scroll, push: false })
  }

  /** Close the note: the pane becomes empty (history too). */
  clear() {
    const { pane } = this
    clearTimeout(this.#saveTimer)
    pane.dirty = false
    this.editorText = null
    if (pane.file) lastScroll.set(pane.file, this.io.viewer().getScroll())
    this.io.viewer().clear()
    pane.file = null
    pane.error = null
    pane.outline = []
    pane.activeHeading = null
    pane.history = []
    pane.historyIndex = -1
    pane.syncHistoryFlags()
    this.words = 0
    this.modified = null
  }

  /** Switch between the rendered note and its Markdown, keeping your place. */
  async toggleSource() {
    const { pane, io } = this
    if (!pane.file) return
    const at = this.progress
    if (pane.source) {
      if (settings.current.autoSave && (await this.flushSave())) await this.#checkHeadings()
      pane.source = false
      // Unsaved edits stay in the (hidden) editor; the rendered view shows them.
      if (!pane.dirty) this.editorText = null
      await tick()
      // A fresh render now that it's visible (diagrams size themselves to the pane).
      const text = pane.dirty ? this.#latest : this.#saved
      this.#shown = text
      await io.viewer().show(await renderMarkdown(text, io.env(pane.file)), { path: pane.file })
      io.viewer().scrollToFraction(at)
      this.#stamp(pane.file)
    } else {
      if (!this.editing) this.#startEditing(this.#shown ?? (await readText(pane.file)))
      pane.source = true
      await tick()
      io.editor()?.scrollToFraction(at)
      io.editor()?.focus()
    }
  }

  /** Edit the note with the cursor at the end of a line (a new log entry, say). */
  async editAtLine(line: number) {
    if (!this.pane.source) await this.toggleSource()
    await tick()
    this.io.editor()?.goToLine(line, true)
  }

  /**
   * Change the note through a command (Mark Verified…): in the editor when it's open
   * (saved if it had no other edits), else on disk. Returns what changed.
   */
  async editText(fn: (text: string) => string): Promise<{ path: string; before: string; after: string; saved: boolean } | null> {
    const path = this.pane.file
    if (!path) return null
    if (this.editing) {
      const before = this.#latest
      const after = fn(before)
      if (after === before) return null
      const wasDirty = this.pane.dirty
      this.#setText(after)
      if (!wasDirty) await this.flushSave()
      return { path, before, after, saved: !wasDirty }
    }
    const before = await readText(path)
    const after = fn(before)
    if (after === before) return null
    await writeTextFile(path, after)
    await this.rerender()
    return { path, before, after, saved: true }
  }

  /** Replace the editor's text (as if typed). */
  #setText(text: string) {
    const editor = this.io.editor()
    if (editor) editor.setText(text)
    else this.edited(text)
  }

  #startEditing(text: string) {
    this.#headings = headingList(text)
    this.#saved = this.#latest = text
    this.pane.dirty = false
    this.editorText = text
    this.editorKey++
  }

  /** The editor's text changed. */
  edited = (text: string) => {
    const { pane } = this
    if (!pane.file) return
    this.#latest = text
    pane.dirty = text !== this.#saved
    pane.edits++
    this.io.edited(pane.file, text)
    clearTimeout(this.#saveTimer)
    if (pane.dirty && settings.current.autoSave) this.#saveTimer = window.setTimeout(() => void this.flushSave(), SAVE_DELAY)
  }

  /** The note's text with unsaved edits, if it has any. */
  unsavedText(): string | null {
    return this.pane.dirty && this.pane.file ? this.#latest : null
  }

  /** File › Save: write the note, then look for renamed headings. */
  save = async (): Promise<boolean> => {
    const ok = await this.flushSave()
    if (ok) await this.#checkHeadings()
    return ok
  }

  /** Write unsaved edits now. False if that failed. */
  async flushSave(): Promise<boolean> {
    const { pane } = this
    clearTimeout(this.#saveTimer)
    const path = pane.file
    if (!pane.dirty || !path) return true
    const text = this.#latest
    this.saving = true
    try {
      await writeTextFile(path, text)
      this.#saved = text
      pane.dirty = this.#latest !== text
      this.modified = Date.now()
      // Keep the (hidden) rendered view current for print, export and switching back.
      this.#followLive(text)
      return true
    } catch (e) {
      pane.error = `Couldn’t save “${basename(path)}”: ${e}`
      return false
    } finally {
      this.saving = false
    }
  }

  /** After a save: offer to fix links to headings renamed since the last one. */
  async #checkHeadings() {
    const path = this.pane.file
    if (!path || !this.editing) return
    const now = headingList(this.#saved)
    const changes = headingChanges(this.#headings, now)
    this.#headings = now
    if (!changes.renames.length && !changes.anchors.length) return
    const current = () => (this.pane.dirty ? this.#latest : this.#saved)
    const own = renameSelfLinks(current(), changes, stem(path))
    await this.io.headingsRenamed(path, changes, {
      count: own.count,
      apply: async () => {
        if (!own.count || this.pane.file !== path) return
        const wasDirty = this.pane.dirty
        this.#setText(renameSelfLinks(current(), changes, stem(path)).text)
        if (!wasDirty) await this.flushSave()
      },
    })
  }

  /** Throw away unsaved edits (other panes go back to the saved text too). */
  #discard() {
    const { pane } = this
    clearTimeout(this.#saveTimer)
    if (!pane.dirty || !pane.file) return
    pane.dirty = false
    this.#latest = this.#saved
    this.io.edited(pane.file, this.#saved)
    if (pane.source) {
      this.editorText = this.#saved
      this.editorKey++
    } else this.editorText = null
    this.#followLive(this.#saved)
  }

  /** Before leaving the note: save (Auto-save), or ask Save / Don't Save / Cancel. False means stay. */
  async confirmLeave(): Promise<boolean> {
    const { pane } = this
    if (!pane.dirty || !pane.file) return true
    if (settings.current.autoSave) return this.save()
    const answer = await message('Your changes will be lost if you don’t save them.', {
      title: `Do you want to save the changes you made to “${displayName(pane.file)}”?`,
      kind: 'warning',
      buttons: { yes: 'Save', no: 'Don’t Save', cancel: 'Cancel' },
    })
    if (answer === 'Save' || answer === 'Yes') return this.save()
    if (answer === 'Don’t Save' || answer === 'No') {
      this.#discard()
      return true
    }
    return false
  }
}
