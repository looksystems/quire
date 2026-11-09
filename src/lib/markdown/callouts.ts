import type { MarkdownIt } from 'markdown-it'
import type { Token } from 'markdown-it'
import { icon } from './icons'

/**
 * Obsidian callouts (`> [!note] Title`, foldable with `+`/`-`) and
 * GitHub alerts (`> [!NOTE]`), which are the same syntax without titles.
 */

const MARKER = /^\[!([\w-]+)\]([+-]?)(?:[ \t]+(.*))?$/

// alias -> canonical type (drives colour + icon)
const ALIASES: Record<string, string> = {
  note: 'note',
  abstract: 'abstract',
  summary: 'abstract',
  tldr: 'abstract',
  info: 'info',
  todo: 'todo',
  tip: 'tip',
  hint: 'tip',
  important: 'important',
  success: 'success',
  check: 'success',
  done: 'success',
  question: 'question',
  help: 'question',
  faq: 'question',
  warning: 'warning',
  caution: 'warning',
  attention: 'warning',
  failure: 'failure',
  fail: 'failure',
  missing: 'failure',
  danger: 'danger',
  error: 'danger',
  bug: 'bug',
  example: 'example',
  quote: 'quote',
  cite: 'quote',
}

const ICONS: Record<string, string> = {
  note: 'pencil',
  abstract: 'clipboard',
  info: 'info',
  todo: 'circleCheck',
  tip: 'flame',
  important: 'message',
  success: 'check',
  question: 'help',
  warning: 'alert',
  failure: 'x',
  danger: 'zap',
  bug: 'bug',
  example: 'list',
  quote: 'quote',
}

interface CalloutMeta {
  raw: string
  kind: string
  fold: string
}

function titleCase(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase()
}

export function callouts(md: MarkdownIt): void {
  md.core.ruler.after('block', 'callouts', (state) => {
    const tokens = state.tokens
    for (let i = 0; i < tokens.length; i++) {
      const open = tokens[i]
      if (open.type !== 'blockquote_open') continue
      const pOpen = tokens[i + 1]
      const inline = tokens[i + 2]
      if (pOpen?.type !== 'paragraph_open' || inline?.type !== 'inline') continue

      const nl = inline.content.indexOf('\n')
      const first = (nl === -1 ? inline.content : inline.content.slice(0, nl)).trim()
      const m = MARKER.exec(first)
      if (!m) continue

      let depth = 0
      let close = -1
      for (let j = i; j < tokens.length; j++) {
        if (tokens[j].type === 'blockquote_open') depth++
        else if (tokens[j].type === 'blockquote_close' && --depth === 0) {
          close = j
          break
        }
      }
      if (close < 0) continue

      const raw = m[1].toLowerCase()
      const kind = ALIASES[raw] ?? 'note'
      const fold = m[2]
      const meta = { raw, kind, fold }
      const rest = nl === -1 ? '' : inline.content.slice(nl + 1)

      open.type = 'callout_open'
      open.meta = meta
      tokens[close].type = 'callout_close'
      tokens[close].meta = meta

      const mk = (type: string, nesting: Token['nesting']) => {
        const t = new state.Token(type, 'div', nesting)
        t.meta = meta
        t.block = true
        return t
      }
      const title = new state.Token('inline', '', 0)
      title.content = m[3]?.trim() || titleCase(raw)
      title.children = []
      title.map = inline.map

      const head = [mk('callout_title_open', 1), title, mk('callout_title_close', -1), mk('callout_body_open', 1)]
      if (rest.trim()) {
        inline.content = rest
        tokens.splice(i + 1, 0, ...head)
        close += head.length
      } else {
        // marker-only paragraph: replace paragraph_open/inline/paragraph_close
        tokens.splice(i + 1, 3, ...head)
        close += head.length - 3
      }
      tokens.splice(close, 0, mk('callout_body_close', -1))
    }
  })

  const r = md.renderer.rules
  r.callout_open = (tokens, idx) => {
    const { raw, kind, fold } = tokens[idx].meta as unknown as CalloutMeta
    const attrs = `class="callout callout-${kind}" data-callout="${md.utils.escapeHtml(raw)}"`
    return fold ? `<details ${attrs}${fold === '+' ? ' open' : ''}>` : `<div ${attrs}>`
  }
  r.callout_close = (tokens, idx) => ((tokens[idx].meta as unknown as CalloutMeta).fold ? '</details>\n' : '</div>\n')
  r.callout_title_open = (tokens, idx) => {
    const { kind, fold } = tokens[idx].meta as unknown as CalloutMeta
    const tag = fold ? 'summary' : 'div'
    return `<${tag} class="callout-title"><span class="callout-icon">${icon(ICONS[kind])}</span><span class="callout-title-inner">`
  }
  r.callout_title_close = (tokens, idx) => {
    const { fold } = tokens[idx].meta as unknown as CalloutMeta
    return fold ? `</span><span class="callout-fold">${icon('chevron')}</span></summary>` : '</span></div>'
  }
  r.callout_body_open = () => '<div class="callout-content">'
  r.callout_body_close = () => '</div>'
}
