/**
 * Every change Quire makes to your files on your behalf (fixes, renamed tags, index
 * files, log entries, links kept working after a rename…) goes through here, so they
 * all behave the same:
 *
 * - notes with unsaved edits are never changed (they're reported as skipped);
 * - open panes showing a changed note show the new text;
 * - each change is one step for ⌘Z (and ⇧⌘Z to do it again), and undoing or redoing
 *   only touches files nobody has changed since (the rest are left alone, and said so).
 *
 * File access comes in through `EditsIO`, so this has no idea it's in an app (and the
 * tests give it a pretend file system).
 */
import type { LineEdit } from './ipc'

/** A whole file's text before and after; `before: null` creates the file. */
export interface Change {
  path: string
  before: string | null
  after: string
}

/** A change shown before it's made (in ChangesPreview), labelled for people. */
export interface FileChange extends Change {
  /** Shown instead of the path. */
  label: string
}

export interface EditsIO {
  read(path: string): Promise<string>
  write(path: string, text: string): Promise<void>
  /** Take back a file this created (to the Trash). */
  remove(path: string): Promise<void>
  /** Change lines in place; returns the files changed. */
  replaceLines(edits: LineEdit[]): Promise<string[]>
  /** Has unsaved edits in a pane: leave it alone. */
  isDirty(path: string): boolean
  /** Files changed on disk: open panes show them again, indexes catch up. */
  changed(paths: string[]): Promise<void>
}

/** Something ⌘Z can take back, and ⇧⌘Z do again. Each throws a message when it can't. */
export interface UndoStep {
  /** "Rename Tag", "Fix Link"… for messages. */
  label: string
  undo: () => Promise<void>
  /** Do it again after an undo; without one, the step can't be redone. */
  redo?: () => Promise<void>
}

export interface Applied {
  /** What was written. */
  changes: Change[]
  /** Files left alone because they have unsaved edits. */
  skipped: string[]
  /** Set when writing stopped partway; `changes` holds what was written before. */
  error?: unknown
}

export interface StepOptions {
  /** Run after ⌘Z takes the step back (to follow a renamed tag in search, say)… */
  onUndo?: () => void
  /** …and after ⇧⌘Z does it again. */
  onRedo?: () => void
}

const MAX_UNDO = 30
const files = (n: number) => (n === 1 ? '1 file' : `${n} files`)

export class FileEdits {
  #undo: UndoStep[] = []
  #redo: UndoStep[] = []

  constructor(private io: EditsIO) {}

  // ---------- whole files ----------

  /**
   * Rewrite each file with `fn` (return the same text, or null, to leave it), as one
   * ⌘Z step. Files with unsaved edits are skipped.
   */
  async rewrite(label: string, paths: string[], fn: (text: string, path: string) => string | null, opts: StepOptions = {}): Promise<Applied> {
    const skipped = paths.filter((p) => this.io.isDirty(p))
    const changes: Change[] = []
    for (const path of paths) {
      if (skipped.includes(path)) continue
      const before = await this.io.read(path)
      const after = fn(before, path)
      if (after !== null && after !== before) changes.push({ path, before, after })
    }
    const applied = await this.apply(label, changes, opts)
    return { ...applied, skipped: [...skipped, ...applied.skipped] }
  }

  /** Write changes worked out beforehand (shown in a preview, say), as one ⌘Z step. */
  async apply(label: string, changes: Change[], opts: StepOptions = {}): Promise<Applied> {
    const skipped = changes.filter((c) => this.io.isDirty(c.path)).map((c) => c.path)
    const written: Change[] = []
    let error: unknown
    try {
      for (const c of changes) {
        if (skipped.includes(c.path)) continue
        await this.io.write(c.path, c.after)
        written.push(c)
      }
    } catch (e) {
      error = e
    }
    if (written.length) {
      // A step as soon as it's on disk: ⌘Z while the panes catch up takes back this, not the one before.
      this.remember(label, written, opts)
      await this.io.changed(written.map((c) => c.path))
    }
    return { changes: written, skipped, ...(error !== undefined ? { error } : {}) }
  }

  /** Make changes already written (by the editor, say) one ⌘Z step. */
  remember(label: string, changes: Change[], opts: StepOptions = {}) {
    this.record({
      label,
      undo: async () => {
        try {
          await this.#put(changes, 'before')
        } finally {
          opts.onUndo?.()
        }
      },
      redo: async () => {
        try {
          await this.#put(changes, 'after')
        } finally {
          opts.onRedo?.()
        }
      },
    })
  }

  /** Put files back as they were `before` (undo) or `after` (redo), keeping files someone has changed since. */
  async #put(changes: Change[], to: 'before' | 'after') {
    const from = to === 'before' ? 'after' : 'before'
    const left: string[] = []
    const back: string[] = []
    for (const c of changes) {
      const now = await this.io.read(c.path).catch(() => null)
      if (now !== c[from] || this.io.isDirty(c.path)) {
        left.push(c.path)
        continue
      }
      const text = c[to]
      if (text === null) await this.io.remove(c.path)
      else await this.io.write(c.path, text)
      back.push(c.path)
    }
    if (back.length) await this.io.changed(back)
    if (left.length) throw `${files(left.length)} changed since and ${left.length === 1 ? 'was' : 'were'} left alone.`
  }

  // ---------- lines ----------

  /**
   * Change lines in place (links after a rename, say), skipping files with unsaved
   * edits. Returns the edits made; `undoLines` takes them back. Not a ⌘Z step of its
   * own: it's usually part of a bigger one (the rename itself).
   */
  async editLines(edits: LineEdit[]): Promise<{ edits: LineEdit[]; skipped: number }> {
    const ok = edits.filter((e) => !this.io.isDirty(e.path))
    if (ok.length) {
      await this.io.replaceLines(ok)
      await this.io.changed([...new Set(ok.map((e) => e.path))])
    }
    return { edits: ok, skipped: edits.length - ok.length }
  }

  /** Take back `editLines` edits; `moved` gives where each file is now. */
  async undoLines(edits: LineEdit[], moved: (path: string) => string = (p) => p) {
    const back = edits.map((e) => ({ path: moved(e.path), line: e.line, old: e.new, new: e.old })).filter((e) => !this.io.isDirty(e.path))
    if (!back.length) return
    await this.io.replaceLines(back)
    await this.io.changed([...new Set(back.map((e) => e.path))])
  }

  // ---------- ⌘Z ----------

  /** Add a step of your own (a rename, a new note…). A new step ends what can be redone. */
  record(step: UndoStep) {
    this.#undo.push(step)
    if (this.#undo.length > MAX_UNDO) this.#undo.shift()
    this.#redo = []
  }

  get canUndo(): boolean {
    return this.#undo.length > 0
  }

  get canRedo(): boolean {
    return this.#redo.length > 0
  }

  /** Take back the last step. Returns its label (null: nothing to undo); throws `{ label, error }` when it can't. */
  async undo(): Promise<string | null> {
    const step = this.#undo.pop()
    if (!step) return null
    try {
      await step.undo()
    } catch (error) {
      throw { label: step.label, error }
    }
    if (step.redo) this.#redo.push(step)
    return step.label
  }

  /** Do the last undone step again. Returns its label (null: nothing to redo); throws `{ label, error }` when it can't. */
  async redo(): Promise<string | null> {
    const step = this.#redo.pop()
    if (!step) return null
    try {
      await step.redo!()
    } catch (error) {
      throw { label: step.label, error }
    }
    this.#undo.push(step)
    return step.label
  }
}
