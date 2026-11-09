/** Getting notes out: print, PDF and HTML, and copying (rich text, Markdown, as context for an AI chat). */
import { tick } from 'svelte'
import { message, save as saveDialog } from '@tauri-apps/plugin-dialog'
import { exportPdf, printWindow, readText, writeTextFile } from '../api'
import { contextDocument, estimateTokens } from '../context'
import { exportHtml, preparePrint, richTextBlobs } from '../export'
import { isIndex } from '../okf'
import { basename, dirname, isMarkdown, isUnder, join, relative } from '../paths'
import { plural } from '../text'
import { titles } from '../titles.svelte'
import type { QuireWindow } from './window.svelte'

/** What Copy … as Context copies: a note (and its links), a folder, or the active note's bundle. */
export type ContextTarget = { note: string; related?: boolean } | { folder: string } | 'bundle'

const stemOf = (p: string) => basename(p).replace(/\.[^.]+$/, '')

/** Above this, Copy as Context checks first (tests lower it, in development builds only). */
const warnTokens = () => (import.meta.env.DEV && (window as { __contextWarnTokens?: number }).__contextWarnTokens) || 100_000

export class Share {
  constructor(private w: QuireWindow) {}

  /** The active note, rendered, and its path. */
  #article(): { el: HTMLElement; file: string } | null {
    const file = this.w.panes.active.file
    const el = file ? this.w.panes.view()?.article() : null
    return el && file ? { el, file } : null
  }

  async print() {
    const a = this.#article()
    if (!a) return
    preparePrint(a.el, stemOf(a.file))
    await tick()
    await printWindow()
  }

  async exportPdf() {
    const a = this.#article()
    if (!a) return
    const path = await saveDialog({ defaultPath: join(dirname(a.file), stemOf(a.file) + '.pdf'), filters: [{ name: 'PDF', extensions: ['pdf'] }] })
    if (!path) return
    preparePrint(a.el, stemOf(a.file))
    await tick()
    await exportPdf(path)
    this.w.notify(`Exported ${basename(path)}`)
  }

  async exportHtml() {
    const a = this.#article()
    if (!a) return
    const path = await saveDialog({ defaultPath: join(dirname(a.file), stemOf(a.file) + '.html'), filters: [{ name: 'HTML', extensions: ['html', 'htm'] }] })
    if (!path) return
    await writeTextFile(path, await exportHtml(a.el, stemOf(a.file)))
    this.w.notify(`Exported ${basename(path)}`)
  }

  async copyRich() {
    const a = this.#article()
    if (!a) return
    const { html, text } = await richTextBlobs(a.el)
    await navigator.clipboard.write([
      new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) }),
    ])
    this.w.notify('Copied note as rich text')
  }

  async copyMarkdown() {
    const file = this.w.panes.active.file
    if (!file) return
    await navigator.clipboard.writeText(await readText(file))
    this.w.notify('Copied note as Markdown')
  }

  /**
   * Edit › Copy … as Context: notes as one document for an AI chat. A note and the notes
   * it links to (and, `related`, those linking to it); every note in a folder; or the
   * active note's OKF bundle (else the open folder), its index.md first.
   */
  async copyContext(what: ContextTarget) {
    const { root } = this.w.workspace
    const { notes, index } = this.w.workspace
    const notify = this.w.notify
    if (!root) return notify('Open a folder first')
    let files: string[]
    let base: string
    let extra = ''
    if (what === 'bundle' || 'folder' in what) {
      const file = this.w.panes.active.file
      const dir = what === 'bundle' ? (file && isUnder(file, root) ? (notes.bundleRoot(file, root) ?? root) : root) : what.folder
      // The folder's index.md first (what's here), then the rest by path.
      const first = (f: string) => Number(dirname(f) === dir && isIndex(f))
      files = index.markdownFiles.filter((f) => isUnder(f, dir)).sort((a, b) => first(b) - first(a) || a.localeCompare(b))
      base = what === 'bundle' ? dir : (notes.bundleRoot(join(dir, 'index.md'), root) ?? root)
      if (what !== 'bundle' && dir !== base) extra = `everything in “${relative(base, dir)}”`
    } else {
      const linked = notes.linksFrom(what.note).filter((p) => isMarkdown(p) && p !== what.note)
      const linking = what.related ? [...new Set(notes.backlinksFor(what.note).map((b) => b.from))].filter((p) => p !== what.note && !linked.includes(p)) : []
      files = [what.note, ...linked, ...linking]
      base = notes.bundleRoot(what.note, root) ?? root
      const n = (k: number) => (k === 1 ? 'note' : `${k} notes`)
      const parts = [linked.length ? `the ${n(linked.length)} it links to` : '', linking.length ? `the ${n(linking.length)} linking to it` : ''].filter(Boolean)
      extra = `“${titles.of(what.note)}”${parts.length ? ` and ${parts.join(' and ')}` : ''}`
    }
    if (!files.length) return notify('No notes to copy')
    const docs = []
    for (const f of files) docs.push({ source: relative(base, f), text: await readText(f).catch(() => '') })
    const bundle = notes.isOkf(files[0], root) && notes.bundleRoot(files[0], root) === base
    const name = titles.of(join(base, 'index.md')) || basename(base)
    const text = contextDocument(docs, bundle ? `the OKF bundle “${name}”` : `the folder “${basename(base)}”`, extra)
    const tokens = estimateTokens(text)
    // Bigger than many chats take in one message: say so before filling the clipboard.
    if (tokens > warnTokens()) {
      const answer = await message(
        `That’s about ${tokens.toLocaleString()} tokens — more than many AI chats accept at once. You could copy a folder, or a note and its links, instead.`,
        {
          title: `Copy ${plural(files.length, 'note')} as context?`,
          kind: 'warning',
          buttons: { ok: 'Copy Anyway', cancel: 'Cancel' },
        },
      )
      if (answer !== 'Copy Anyway' && answer !== 'Ok') return
    }
    await navigator.clipboard.writeText(text)
    const dirty = new Set(this.w.panes.dirtyFiles())
    const unsaved = files.filter((f) => dirty.has(f)).length
    notify(
      `Copied ${plural(files.length, 'note')} as context (about ${tokens.toLocaleString()} tokens)${unsaved ? ` — ${plural(unsaved, 'unsaved note')} copied as last saved` : ''}`,
    )
  }
}
