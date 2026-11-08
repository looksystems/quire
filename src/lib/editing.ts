/**
 * Editor extras for the Markdown source editor: formatting commands (⌘B, ⌘I, ⌘K)
 * and completion of [[wikilinks]] (notes and their headings) and #tags.
 */
import { EditorSelection, type EditorState, type StateCommand } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'
import { pickedCompletion, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { basename, dirname, extname, isImage, isMarkdown, relative, stem } from './paths'

// ---------- formatting ----------

/** Runs of `ch` directly before `pos` / from `pos`. */
function runBefore(state: EditorState, pos: number, ch: string) {
  let n = 0
  while (pos - n > 0 && state.sliceDoc(pos - n - 1, pos - n) === ch) n++
  return n
}
function runAfter(state: EditorState, pos: number, ch: string) {
  let n = 0
  while (pos + n < state.doc.length && state.sliceDoc(pos + n, pos + n + 1) === ch) n++
  return n
}

/** Whether a run of `n` markers contains our marker of length `len` (`*` in `***`, `**` in `**`…). */
const holds = (n: number, len: number) => (len === 1 ? n === 1 || n === 3 : n >= 2)

/** Wrap each selection in `mark` (`**`, `*`), or unwrap it if it already is. */
export function toggleMark(mark: string): StateCommand {
  const ch = mark[0]
  const len = mark.length
  return ({ state, dispatch }) => {
    const tr = state.changeByRange((range) => {
      const { from, to } = range
      // Markers just outside the selection: **|text|**
      const before = runBefore(state, from, ch)
      const after = runAfter(state, to, ch)
      if (holds(before, len) && holds(after, len)) {
        return {
          changes: [
            { from: from - len, to: from },
            { from: to, to: to + len },
          ],
          range: EditorSelection.range(from - len, to - len),
        }
      }
      // The selection includes the markers: |**text**|
      const text = state.sliceDoc(from, to)
      if (text.length >= 2 * len && text.startsWith(mark) && text.endsWith(mark)) {
        const inner = text.slice(len, text.length - len)
        const lead = inner.length - inner.replace(new RegExp(`^\\${ch}+`), '').length
        if (len === 2 || lead !== 1) {
          return { changes: { from, to, insert: inner }, range: EditorSelection.range(from, to - 2 * len) }
        }
      }
      // Nothing selected: wrap the word at the cursor, or leave the cursor between new markers.
      if (range.empty) {
        const word = state.wordAt(from)
        if (word && word.from < from && word.to > from) {
          return {
            changes: [
              { from: word.from, insert: mark },
              { from: word.to, insert: mark },
            ],
            range: EditorSelection.cursor(from + len),
          }
        }
        return { changes: { from, insert: mark + mark }, range: EditorSelection.cursor(from + len) }
      }
      return {
        changes: [
          { from, insert: mark },
          { from: to, insert: mark },
        ],
        range: EditorSelection.range(from + len, to + len),
      }
    })
    dispatch(state.update(tr, { scrollIntoView: true, userEvent: 'input.format' }))
    return true
  }
}

const URLISH = /^(https?:\/\/|mailto:|www\.)\S+$/i

/** ⌘K: make the selection a link. A selected URL becomes the target; otherwise the cursor goes where the URL is typed. */
export const insertLink: StateCommand = ({ state, dispatch }) => {
  const tr = state.changeByRange((range) => {
    let { from, to } = range
    if (range.empty) {
      const word = state.wordAt(from)
      if (word && word.from < from && word.to > from) ({ from, to } = word)
    }
    const text = state.sliceDoc(from, to)
    if (URLISH.test(text)) {
      const url = text.startsWith('www.') ? 'https://' + text : text
      return { changes: { from, to, insert: `[](${url})` }, range: EditorSelection.cursor(from + 1) }
    }
    if (!text) return { changes: { from, insert: '[]()' }, range: EditorSelection.cursor(from + 1) }
    const at = from + text.length + 3
    return { changes: { from, to, insert: `[${text}]()` }, range: EditorSelection.cursor(at) }
  })
  dispatch(state.update(tr, { scrollIntoView: true, userEvent: 'input.format' }))
  return true
}

// ---------- completion ----------

export interface CompletionData {
  /** Every file in the open folder. */
  files(): string[]
  /** Tags with how many notes use them. */
  tags(): { tag: string; count: number }[]
  docPath(): string | null
  root(): string | null
  /** Resolve a wikilink target from the current note (as clicking it would). */
  resolve(target: string): string | null
  read(path: string): Promise<string>
}

/** Inside code (fenced, indented or inline), where completion would only get in the way. */
function inCode(state: EditorState, pos: number): boolean {
  for (let n: ReturnType<ReturnType<typeof syntaxTree>['resolveInner']> | null = syntaxTree(state).resolveInner(pos, -1); n; n = n.parent) {
    if (/^(FencedCode|CodeBlock|InlineCode|CodeText|CodeInfo)$/.test(n.name)) return true
  }
  return false
}

/** Insert `text` and step over the `]]` that closeBrackets already typed (or add it). */
function closeLink(text: string) {
  return (view: EditorView, completion: Completion, from: number, to: number) => {
    const has = view.state.sliceDoc(to, to + 2) === ']]'
    const insert = text + (has ? '' : ']]')
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: from + text.length + 2 },
      annotations: pickedCompletion.of(completion),
      userEvent: 'input.complete',
    })
  }
}

const HEADING = /^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/

/** `[[` → notes (and attachments for `![[`), `[[Note#` → that note's headings. */
export function wikilinkSource(data: CompletionData) {
  return async (ctx: CompletionContext): Promise<CompletionResult | null> => {
    const m = ctx.matchBefore(/!?\[\[[^[\]|\n]*/)
    if (!m || inCode(ctx.state, ctx.pos)) return null
    const embed = m.text.startsWith('!')
    const open = m.from + (embed ? 3 : 2)
    const typed = ctx.state.sliceDoc(open, ctx.pos)
    const hash = typed.indexOf('#')

    if (hash >= 0) {
      const target = typed.slice(0, hash)
      const doc = data.docPath()
      const path = target.trim() ? data.resolve(target) : doc
      if (!path || !isMarkdown(path)) return null
      const text = path === doc ? ctx.state.doc.toString() : await data.read(path).catch(() => '')
      if (ctx.aborted) return null
      let fence = false
      const seen = new Set<string>()
      const options: Completion[] = []
      for (const line of text.split('\n')) {
        if (/^ {0,3}(```|~~~)/.test(line)) fence = !fence
        const h = !fence && HEADING.exec(line)
        if (!h || seen.has(h[1])) continue
        seen.add(h[1])
        const level = line.trim().indexOf(' ')
        options.push({ label: h[1], detail: 'H' + level, type: 'property', apply: closeLink(h[1]), boost: -options.length / 1000 })
      }
      return { from: open + hash + 1, options, validFor: /^[^[\]|#\n]*$/ }
    }

    const root = data.root()
    const doc = data.docPath()
    const files = data.files().filter((f) => f !== doc && (isMarkdown(f) || (embed && isImage(f))))
    // Names used by more than one note need their path to be unambiguous.
    const counts = new Map<string, number>()
    const key = (f: string) => (isMarkdown(f) ? stem(f) : basename(f)).toLowerCase()
    for (const f of files) counts.set(key(f), (counts.get(key(f)) ?? 0) + 1)
    const options: Completion[] = files.map((f) => {
      const name = isMarkdown(f) ? stem(f) : basename(f)
      const unique = counts.get(key(f)) === 1
      const rel = root ? relative(root, f) : f
      const insert = unique || !root ? name : extname(f) && isMarkdown(f) ? rel.slice(0, -extname(f).length - 1) : rel
      const folder = root && dirname(f) !== root ? relative(root, dirname(f)) : undefined
      return {
        label: insert,
        displayLabel: name,
        detail: folder,
        type: isMarkdown(f) ? 'text' : 'variable',
        apply: closeLink(insert),
        // Nearby notes first.
        boost: doc && dirname(f) === dirname(doc) ? 1 : 0,
      }
    })
    return { from: open, options, validFor: /^[^[\]|#\n]*$/ }
  }
}

/** `#ta` → tags already used in the folder. */
export function tagSource(data: CompletionData) {
  return (ctx: CompletionContext): CompletionResult | null => {
    const m = ctx.matchBefore(/(?:^|[\s(,])#[\p{L}\p{N}_\-/]*/u)
    if (!m) return null
    const from = m.from + m.text.indexOf('#') + 1
    // A bare "#" is usually a heading being typed; wait for a letter (or ⌃Space).
    if (from === ctx.pos && !ctx.explicit) return null
    if (inCode(ctx.state, ctx.pos)) return null
    const options: Completion[] = data.tags().map(({ tag, count }) => ({
      label: tag,
      detail: count === 1 ? '1 note' : `${count} notes`,
      type: 'keyword',
      boost: Math.min(count, 50) / 50,
    }))
    return { from, options, validFor: /^[\p{L}\p{N}_\-/]*$/u }
  }
}
