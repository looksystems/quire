/**
 * Editor extras for the Markdown source editor: formatting commands (⌘B, ⌘I, ⌘K)
 * and completion of [[wikilinks]] (notes and their headings) and #tags.
 */
import { EditorSelection, type EditorState, type StateCommand } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'
import { pickedCompletion, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { basename, dirname, extname, isImage, isMarkdown, relative, stem } from './paths'
import { headingList } from './headings'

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
  /** `[Title](…)` for a note (and heading anchor) when Markdown links are wanted here, else null (wikilinks). */
  markdownLink?(path: string, anchor?: string, text?: string): string | null
  /** What a note is called (its title), for listing notes when inserting Markdown links. */
  title?(path: string): string
  /** OKF concept types used in the folder (front-matter completion). */
  types?(): string[]
  /** You as an OKF actor (`human:…`). */
  actor?(): string
}

/** Inside code (fenced, indented or inline), where completion would only get in the way. */
function inCode(state: EditorState, pos: number): boolean {
  for (let n: ReturnType<ReturnType<typeof syntaxTree>['resolveInner']> | null = syntaxTree(state).resolveInner(pos, -1); n; n = n.parent) {
    if (/^(FencedCode|CodeBlock|InlineCode|CodeText|CodeInfo)$/.test(n.name)) return true
  }
  return false
}

/** Replace the whole `[[…` (from `start`, through any `]]` already typed) with a Markdown link. */
function markdownLink(markup: string, start: number) {
  return (view: EditorView, completion: Completion, _from: number, to: number) => {
    const end = view.state.sliceDoc(to, to + 2) === ']]' ? to + 2 : to
    view.dispatch({
      changes: { from: start, to: end, insert: markup },
      selection: { anchor: start + markup.length },
      annotations: pickedCompletion.of(completion),
      userEvent: 'input.complete',
    })
  }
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
      // A wikilink names the first heading with its text, so offer each text once.
      const seen = new Set<string>()
      const options: Completion[] = []
      for (const h of headingList(text)) {
        if (seen.has(h.text.toLowerCase())) continue
        seen.add(h.text.toLowerCase())
        const md = !embed && data.markdownLink?.(path, h.anchor, path === doc ? h.text : undefined)
        options.push({
          label: h.text,
          detail: 'H' + h.level,
          type: 'property',
          apply: md ? markdownLink(md, m.from) : closeLink(h.text),
          boost: -options.length / 1000,
        })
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
      // Markdown links show (and match) the note's title; wikilinks its name.
      const md = !embed && isMarkdown(f) ? data.markdownLink?.(f) : null
      const title = md ? (data.title?.(f) ?? name) : name
      return {
        label: md ? title : insert,
        displayLabel: title,
        detail: folder,
        type: isMarkdown(f) ? 'text' : 'variable',
        apply: md ? markdownLink(md, m.from) : closeLink(insert),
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

// ---------- front matter (OKF fields) ----------

const OKF_KEYS: [string, string][] = [
  ['type', 'Required: the kind of concept'],
  ['title', 'Display name'],
  ['description', 'One-sentence summary'],
  ['resource', 'URI of the asset it describes'],
  ['tags', 'List of tags'],
  ['status', 'draft | stable | deprecated'],
  ['stale_after', 'Stale from this date'],
  ['generated', '{ by, at }: who wrote it'],
  ['verified', 'List of { by, at }: who checked it'],
  ['sources', 'What it was written from'],
]

const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z')
function inMonths(n: number): string {
  const d = new Date()
  d.setUTCMonth(d.getUTCMonth() + n)
  d.setUTCHours(0, 0, 0, 0)
  return iso(d)
}

/** Completion inside the `---` block: OKF keys, types, statuses, dates, you as an actor, tags. */
export function frontMatterSource(data: CompletionData) {
  return (ctx: CompletionContext): CompletionResult | null => {
    const doc = ctx.state.doc
    if (doc.line(1).text.trim() !== '---') return null
    const line = doc.lineAt(ctx.pos)
    if (line.number === 1) return null
    for (let n = 2; n <= Math.min(doc.lines, line.number); n++) if (/^(---|\.\.\.)\s*$/.test(doc.line(n).text)) return null
    const before = doc.sliceString(line.from, ctx.pos)
    const at = (typed: string) => ctx.pos - typed.length

    let m = /^([a-z_]*)$/i.exec(before)
    if (m) {
      if (!m[1] && !ctx.explicit) return null
      const used = new Set<string>()
      for (let n = 2; n < line.number + 50 && n <= doc.lines; n++) {
        const k = /^([\w-]+)\s*:/.exec(doc.line(n).text)
        if (k && n !== line.number) used.add(k[1])
      }
      const options = OKF_KEYS.filter(([k]) => !used.has(k)).map(([k, detail], i) => ({ label: k, detail, type: 'property', apply: `${k}: `, boost: -i / 100 }))
      return { from: line.from, options, validFor: /^[a-z_]*$/i }
    }
    if ((m = /^type:\s*(.*)$/.exec(before))) {
      return { from: at(m[1]), options: (data.types?.() ?? []).map((t) => ({ label: t, type: 'enum' })), validFor: /^[^\n]*$/ }
    }
    if ((m = /^status:\s*(\w*)$/.exec(before))) {
      const detail = { draft: 'Not yet reviewed', stable: 'Ready (the default)', deprecated: 'Kept for links; no longer current' }
      return { from: at(m[1]), options: Object.entries(detail).map(([label, d]) => ({ label, detail: d, type: 'enum' })) }
    }
    if ((m = /(?:^stale_after|\bat|last_modified):\s*([\w:.+-]*)$/.exec(before))) {
      const options = [
        { label: iso(new Date()), detail: 'Now', type: 'constant' },
        { label: inMonths(3), detail: 'In 3 months', type: 'constant' },
        { label: inMonths(6), detail: 'In 6 months', type: 'constant' },
        { label: inMonths(12), detail: 'In a year', type: 'constant' },
      ]
      return { from: at(m[1]), options, filter: false }
    }
    if ((m = /\b(?:by|author):\s*([\w:@./-]*)$/.exec(before)) && data.actor) {
      return { from: at(m[1]), options: [{ label: data.actor(), detail: 'You', type: 'variable' }] }
    }
    if ((m = /^tags:\s*\[?(?:[^\]]*,\s*)?([\p{L}\p{N}_\-/]*)$/u.exec(before))) {
      return {
        from: at(m[1]),
        options: data.tags().map(({ tag, count }) => ({ label: tag, detail: count === 1 ? '1 note' : `${count} notes`, type: 'keyword' })),
        validFor: /^[\p{L}\p{N}_\-/]*$/u,
      }
    }
    return null
  }
}
