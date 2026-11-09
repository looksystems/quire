/** View › Show Problems: checking the folder (src/lib/problems.ts does the finding), opening and fixing. */
import { createNote, filesModified, readText, trashPath, type Mention } from '../api'
import { addVerified, nowIso, setField } from '../frontmatter'
import { headingList } from '../headings'
import { mergeIndex } from '../okf'
import { basename, dirname, isUnder, relative } from '../paths'
import { findProblems, type Problem } from '../problems'
import { retarget } from '../relink'
import { settings } from '../settings.svelte'
import { titles } from '../titles.svelte'
import type { QuireWindow } from './window.svelte'

/** Replace `markup` with `next` on the mention's line (refusing if the line has changed). */
const replaceOnLine = (m: Mention, markup: string, next: string) => (text: string) => {
  const lines = text.split('\n')
  const i = m.line - 1
  if (!lines[i]?.includes(markup)) throw 'the link has changed since.'
  lines[i] = lines[i].replace(markup, next)
  return lines.join('\n')
}

export class ProblemsController {
  list = $state<Problem[]>([])
  checking = $state(false)
  /** Notes as last read, by when they were modified: unchanged files aren't read again. */
  #texts = new Map<string, { modified: number; text: string }>()
  #run = 0
  #timer = 0

  constructor(private w: QuireWindow) {
    // Check again after the notes are rebuilt (files changed, saved, renamed…), and a
    // moment after typing stops: unsaved edits count too.
    $effect(() => {
      void w.workspace.notes.version
      void w.workspace.root
      void settings.current.problemsMissingIndex
      void settings.current.problemsOrphans
      for (const p of w.panes.states.values()) void (p.dirty && p.edits)
      clearTimeout(this.#timer)
      this.#timer = window.setTimeout(() => void this.check(), 600)
    })
  }

  async check() {
    const { workspace, panes } = this.w
    const { notes, index } = workspace
    const root = workspace.root
    if (!root || !notes.ready) {
      this.list = []
      return
    }
    const run = ++this.#run
    this.checking = true
    try {
      // One call for every note's modified time; then only changed notes are read.
      const files = index.markdownFiles
      const stamps = await filesModified(files)
      const modified = new Map(files.map((f, i) => [f, stamps[i]]))
      for (const p of this.#texts.keys()) if (!modified.has(p)) this.#texts.delete(p)
      const found = await findProblems({
        root,
        notes: files,
        info: (p) => notes.info(p),
        frontLines: (p) => notes.frontLines(p),
        isOkf: (p) => notes.isOkf(p, root),
        bundleRoot: (p) => notes.bundleRoot(p, root),
        broken: notes.brokenLinks(),
        // A note with unsaved edits is checked as it is in its pane.
        read: async (p) => {
          const unsaved = panes.unsavedText(p)
          if (unsaved !== null) return unsaved
          const at = modified.get(p)
          const known = this.#texts.get(p)
          if (known && at != null && known.modified === at) return known.text
          const text = await readText(p)
          if (at != null) this.#texts.set(p, { modified: at, text })
          return text
        },
        exists: (p) => index.has(p),
        missingIndex: settings.current.problemsMissingIndex,
        links: notes.linksTouching(() => true).map((l) => ({ from: l.from, to: l.to, mention: l.mention })),
        selfLinks: notes.selfLinks(),
        headings: (text) => headingList(text),
        orphans: settings.current.problemsOrphans,
      })
      if (run === this.#run) {
        const opened = workspace.opened
        this.list = opened && opened !== root ? found.filter((p) => isUnder(p.path, opened)) : found
        notes.problemPaths = new Set(this.list.map((p) => p.path))
      }
    } finally {
      if (run === this.#run) this.checking = false
    }
  }

  /** Open the note a problem is in, at the problem. */
  async open(p: Problem, e: MouseEvent) {
    const { panes, okf } = this.w
    if (p.kind === 'index-missing') return okf.showOverview(dirname(p.path))
    if (!(await panes.openFromClick(p.path, e))) return
    const m = p.mention
    const markup = m?.text.slice(m.start, m.end)
    if (m && markup) await panes.view().revealText(markup, m.text, 0, m.line)
  }

  async fix(p: Problem) {
    const fix = p.fix
    const { workspace, notify } = this.w
    const root = workspace.root
    if (!fix || !root) return
    try {
      switch (fix.kind) {
        case 'retarget': {
          const m = fix.mention
          const markup = m.text.slice(m.start, m.end)
          const next = retarget(markup, p.path, fix.to, root, (t, f) => workspace.index.resolve(t, f, root), workspace.notes.bundleRoot(p.path, root))
          if (!next) return notify('Nothing to change')
          return void (await this.#rewrite(p.path, 'Fix Link', replaceOnLine(m, markup, next)))
        }
        case 'reanchor': {
          const m = fix.mention
          const markup = m.text.slice(m.start, m.end)
          const enc = (s: string) => (markup.replace(/^!/, '').startsWith('[[') ? s : encodeURIComponent(s).replace(/%2F/g, '/'))
          // As the link wrote it: encoded in a Markdown destination, or as written.
          const old = markup.includes('#' + enc(fix.from)) ? '#' + enc(fix.from) : '#' + fix.from
          const next = markup.replace(old, '#' + enc(fix.to))
          if (next === markup) return notify('Nothing to change')
          return void (await this.#rewrite(p.path, 'Fix Link', replaceOnLine(m, markup, next)))
        }
        case 'create': {
          let made = await createNote(dirname(fix.path), basename(fix.path))
          await workspace.refresh()
          this.w.edits.record({
            label: 'Create Note',
            undo: async () => void (await trashPath(made)),
            redo: async () => void (made = await createNote(dirname(fix.path), basename(fix.path))),
          })
          await this.w.panes.view().load(made)
          return notify(`Created “${basename(made)}”`, true)
        }
        case 'set-type':
          return void (await this.#rewrite(p.path, 'Set Type', (t) => setField(t, 'type', fix.type)))
        case 'verify':
          return void (await this.#rewrite(p.path, 'Mark Verified', (t) =>
            setField(addVerified(t, this.w.okf.actor(), nowIso()), 'stale_after', fix.staleAfter),
          ))
        case 'index': {
          if (this.w.panes.isDirty(p.path)) return notify('Save the index.md you’re editing first')
          const before = workspace.index.files.includes(p.path) ? await readText(p.path) : null
          const after = before === fix.before ? fix.after : mergeIndex(before, this.w.okf.folderIndex(dirname(p.path)))
          this.w.okf.previewIndexChanges(
            [{ path: p.path, label: relative(root, p.path), before, after }],
            before === null ? 'Create index.md?' : 'Update index.md?',
            'Lists the folder’s concepts by type, with their descriptions, and its subfolders. Front matter, any introduction above the lists, and descriptions you wrote are kept.',
          )
          return
        }
      }
    } catch (e) {
      notify(`Couldn’t fix it: ${e}`)
    }
  }

  /** Rewrite one note for a fix, as a ⌘Z step (a note with unsaved edits is left alone). */
  async #rewrite(path: string, label: string, fn: (text: string) => string): Promise<boolean> {
    const r = await this.w.edits.rewrite(label, [path], fn)
    const notify = this.w.notify
    if (r.skipped.length) notify(`Save “${titles.own(path)}” first`)
    else if (r.error !== undefined) notify(`Couldn’t fix it: ${r.error}`)
    else if (r.changes.length) notify(`${label}: “${titles.own(path)}”`, true)
    return r.changes.length > 0
  }
}
