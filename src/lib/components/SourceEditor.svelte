<script lang="ts">
  import { onMount } from 'svelte'
  import { Compartment, EditorState } from '@codemirror/state'
  import { EditorView, drawSelection, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers, rectangularSelection } from '@codemirror/view'
  import { defaultKeymap, history, historyKeymap, indentWithTab, redo, undo } from '@codemirror/commands'
  import { HighlightStyle, bracketMatching, indentOnInput, syntaxHighlighting } from '@codemirror/language'
  import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
  import { languages } from '@codemirror/language-data'
  import {
    findNext as cmFindNext,
    findPrevious,
    highlightSelectionMatches,
    openSearchPanel,
    closeSearchPanel,
    searchPanelOpen,
    search,
    searchKeymap,
  } from '@codemirror/search'
  import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete'
  import { frontMatterSource, insertLink, tagSource, toggleMark, wikilinkSource, type CompletionData } from '../editing'
  import { tags as t } from '@lezer/highlight'
  import { END, TOP } from '../scrollsync'

  interface Props {
    /** Text to start with (later changes from outside go through `setText`). */
    text: string
    zoom: number
    lines: boolean
    onchange: (text: string) => void
    onsave: () => void
    /** Scroll position changed (0..1). */
    onprogress?: (p: number) => void
    /** Notes, headings and tags for completion. */
    complete?: CompletionData
    /** Files pasted or dropped: save them and return the Markdown to insert (or null). */
    onfiles?: (files: File[]) => Promise<string | null>
  }
  let { text, zoom, lines, onchange, onsave, onprogress, complete, onfiles }: Props = $props()

  let host: HTMLDivElement
  let view: EditorView | undefined
  const gutter = new Compartment()

  const highlight = HighlightStyle.define([
    { tag: t.heading1, fontWeight: '700', fontSize: '1.3em', color: 'var(--ed-heading)' },
    { tag: t.heading2, fontWeight: '700', fontSize: '1.15em', color: 'var(--ed-heading)' },
    { tag: [t.heading3, t.heading4, t.heading5, t.heading6], fontWeight: '700', color: 'var(--ed-heading)' },
    { tag: t.strong, fontWeight: '700' },
    { tag: t.emphasis, fontStyle: 'italic' },
    { tag: t.strikethrough, textDecoration: 'line-through' },
    { tag: [t.link, t.url], color: 'var(--ed-link)' },
    { tag: t.monospace, color: 'var(--ed-code)' },
    { tag: [t.processingInstruction, t.meta, t.contentSeparator], color: 'var(--ed-mark)' },
    { tag: t.quote, color: 'var(--fg-muted)' },
    { tag: [t.keyword, t.operator, t.modifier], color: 'var(--ed-keyword)' },
    { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--ed-string)' },
    { tag: [t.number, t.bool, t.atom, t.null], color: 'var(--ed-number)' },
    { tag: [t.comment, t.lineComment, t.blockComment], color: 'var(--fg-faint)', fontStyle: 'italic' },
    { tag: [t.function(t.variableName), t.function(t.propertyName)], color: 'var(--ed-func)' },
    { tag: [t.typeName, t.className, t.tagName], color: 'var(--ed-type)' },
    { tag: [t.propertyName, t.attributeName], color: 'var(--ed-prop)' },
    { tag: t.invalid, color: '#e5534b' },
  ])

  const theme = EditorView.theme({
    '&': { height: '100%', color: 'var(--fg)', backgroundColor: 'var(--bg)' },
    '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.65', overflow: 'auto' },
    '.cm-content': {
      padding: '28px 0 40vh',
      caretColor: 'var(--accent)',
      maxWidth: 'var(--editor-max, calc(var(--doc-width, 780px) * var(--zoom, 1) + 96px))',
      margin: '0 auto',
      width: '100%',
      boxSizing: 'border-box',
    },
    '.cm-line': { padding: '0 32px' },
    '&.cm-focused': { outline: 'none' },
    '.cm-cursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'var(--active) !important' },
    '.cm-activeLine': { backgroundColor: 'var(--hover)' },
    '.cm-gutters': { backgroundColor: 'var(--bg)', color: 'var(--fg-faint)', border: 'none', paddingLeft: '8px' },
    '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--fg-muted)' },
    '.cm-selectionMatch': { backgroundColor: 'var(--find)' },
    '.cm-searchMatch': { backgroundColor: 'var(--find)', borderRadius: '2px' },
    '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--find-current)' },
    '.cm-matchingBracket': { backgroundColor: 'var(--active)', outline: 'none' },
    '.cm-panels': { backgroundColor: 'var(--bg-elev)', color: 'var(--fg)', fontFamily: 'var(--font-ui)' },
    '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--border)' },
    '.cm-tooltip': {
      backgroundColor: 'var(--bg-elev)',
      border: '1px solid var(--border)',
      borderRadius: '8px',
      boxShadow: '0 8px 24px rgba(0,0,0,.18)',
      overflow: 'hidden',
    },
    '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--font-ui)', fontSize: '13px', maxHeight: '16em', minWidth: '220px', padding: '4px' },
    '.cm-tooltip.cm-tooltip-autocomplete > ul > li': { padding: '3px 8px', borderRadius: '5px', lineHeight: '1.5' },
    '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: 'var(--accent)', color: 'var(--accent-fg, #fff)' },
    '.cm-completionDetail': { marginLeft: '10px', fontStyle: 'normal', opacity: '0.6', float: 'right' },
    '.cm-completionMatchedText': { textDecoration: 'none', fontWeight: '600' },
  })

  function makeState(doc: string) {
    return EditorState.create({
      doc,
      extensions: [
        gutter.of(lines ? [lineNumbers(), highlightActiveLineGutter()] : []),
        history(),
        drawSelection(),
        rectangularSelection(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        search({ top: true }),
        EditorView.lineWrapping,
        markdown({ base: markdownLanguage, codeLanguages: languages }),
        syntaxHighlighting(highlight),
        theme,
        autocompletion({
          override: complete ? [frontMatterSource(complete), wikilinkSource(complete), tagSource(complete)] : [],
          icons: false,
          closeOnBlur: true,
        }),
        EditorView.domEventHandlers({
          paste: (e, view) => takeFiles(e.clipboardData, e, view, null),
          drop: (e, view) => takeFiles(e.dataTransfer, e, view, view.posAtCoords({ x: e.clientX, y: e.clientY })),
        }),
        keymap.of([
          { key: 'Mod-s', preventDefault: true, run: () => (onsave(), true) },
          { key: 'Mod-b', preventDefault: true, run: toggleMark('**') },
          { key: 'Mod-i', preventDefault: true, run: toggleMark('*') },
          { key: 'Mod-k', preventDefault: true, run: insertLink },
          ...completionKeymap,
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...searchKeymap,
          ...historyKeymap,
          indentWithTab,
        ]),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) onchange(u.state.doc.toString())
        }),
        EditorView.contentAttributes.of({ spellcheck: 'true', autocorrect: 'off', autocapitalize: 'off', 'aria-label': 'Markdown source' }),
      ],
    })
  }

  /** Pasted or dropped files: hand them over and insert the Markdown that comes back. */
  function takeFiles(dt: DataTransfer | null, e: Event, v: EditorView, at: number | null): boolean {
    const files = [...(dt?.files ?? [])]
    if (!files.length || !onfiles) return false
    // Office apps add a picture of copied text: paste the text.
    if (dt!.types.includes('text/html') && dt!.getData('text/plain').trim()) return false
    e.preventDefault()
    void onfiles(files).then((md) => md && insert(md, at ?? undefined, v))
    return true
  }

  onMount(() => {
    view = new EditorView({ state: makeState(text), parent: host })
    if (import.meta.env.DEV) (host as unknown as { __view: EditorView }).__view = view
    const scroller = view.scrollDOM
    const onscroll = () => {
      const max = scroller.scrollHeight - scroller.clientHeight
      onprogress?.(max > 0 ? Math.min(1, scroller.scrollTop / max) : 1)
    }
    scroller.addEventListener('scroll', onscroll, { passive: true })
    return () => {
      scroller.removeEventListener('scroll', onscroll)
      view?.destroy()
      view = undefined
    }
  })

  $effect(() => {
    const on = lines
    view?.dispatch({ effects: gutter.reconfigure(on ? [lineNumbers(), highlightActiveLineGutter()] : []) })
  })

  // ---------- public API ----------

  export const getText = () => view?.state.doc.toString() ?? text

  /** Replace the text (changed on disk) keeping the cursor and scroll as close as possible. */
  export function setText(next: string) {
    if (!view || next === view.state.doc.toString()) return
    const cur = view.state.doc.toString()
    // Replace only the differing middle, so the selection maps sensibly.
    let a = 0
    while (a < cur.length && a < next.length && cur[a] === next[a]) a++
    let b = 0
    while (b < cur.length - a && b < next.length - a && cur[cur.length - 1 - b] === next[next.length - 1 - b]) b++
    view.dispatch({ changes: { from: a, to: cur.length - b, insert: next.slice(a, next.length - b) } })
  }

  export const focus = () => view?.focus()

  /** Edit › Undo / Redo while the editor has focus. */
  export function undoRedo(dir: 'undo' | 'redo'): boolean {
    if (!view) return false
    ;(dir === 'undo' ? undo : redo)(view)
    return true
  }

  export const hasFocus = () => !!view?.hasFocus

  /** Insert text at `at` (default: replacing the selection), leaving the cursor after it. */
  export function insert(md: string, at?: number, v = view) {
    if (!v) return
    const { from, to } = at === undefined ? v.state.selection.main : { from: at, to: at }
    v.dispatch({
      changes: { from, to, insert: md },
      selection: { anchor: from + md.length },
      scrollIntoView: true,
      userEvent: 'input.paste',
    })
    v.focus()
  }

  /** The document position under a window point (for drops from Finder), or null. */
  export function posAt(x: number, y: number): number | null {
    return view?.posAtCoords({ x, y }) ?? null
  }

  /** Show where a drag from Finder would land by moving the cursor there. */
  export function dropHint(x: number, y: number) {
    const pos = posAt(x, y)
    if (view && pos !== null) view.dispatch({ selection: { anchor: pos } })
  }

  export function toggleFind() {
    if (!view) return
    if (searchPanelOpen(view.state)) closeSearchPanel(view)
    else openSearchPanel(view)
  }
  export function openFind() {
    if (view) openSearchPanel(view)
  }
  export function findNext(dir: number) {
    if (!view) return
    if (!searchPanelOpen(view.state)) openSearchPanel(view)
    else if (dir < 0) findPrevious(view)
    else cmFindNext(view)
  }

  export function scrollToFraction(f: number) {
    if (!view) return
    const s = view.scrollDOM
    s.scrollTop = f * (s.scrollHeight - s.clientHeight)
  }

  /** The (fractional) line at the top of the view (`TOP` / `END` at either end), to scroll a preview along. */
  export function topLine(): number {
    if (!view) return TOP
    const s = view.scrollDOM
    if (s.scrollTop <= 0) return TOP
    if (s.scrollTop >= s.scrollHeight - s.clientHeight - 1) return END
    const h = s.getBoundingClientRect().top - view.documentTop
    const block = view.lineBlockAtHeight(h)
    return view.state.doc.lineAt(block.from).number + Math.max(0, Math.min(1, (h - block.top) / Math.max(1, block.height)))
  }

  /** Scroll so (fractional) `line` is at the top (`TOP` / `END`: either end). */
  export function scrollToLine(line: number) {
    if (!view) return
    const s = view.scrollDOM
    const max = s.scrollHeight - s.clientHeight
    if (line === TOP || line === END) return void (s.scrollTop = line === TOP ? 0 : max)
    const doc = view.state.doc
    const l = doc.line(Math.min(doc.lines, Math.max(1, Math.floor(line))))
    // Partway down a long (wrapped) line: about as far into its text. CodeMirror places
    // it once it has measured, where heights it hasn't drawn yet are only estimates.
    const at = l.from + Math.round((line - l.number) * l.length)
    view.dispatch({ effects: EditorView.scrollIntoView(at, { y: 'start', yMargin: 0 }) })
  }

  /** Put the cursor on a (1-based) line and show it. */
  export function goToLine(line: number, end = false) {
    if (!view) return
    const l = view.state.doc.line(Math.max(1, Math.min(line, view.state.doc.lines)))
    const at = end ? l.to : l.from
    view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'center' }) })
    view.focus()
  }
</script>

<div class="source-editor" bind:this={host} style:--zoom={zoom} style:font-size="calc(var(--doc-size, 16px) * 0.88 * {zoom})"></div>
