import markdownit, { type MarkdownIt } from 'markdown-it'
import footnote from 'markdown-it-footnote'
import taskLists from 'markdown-it-task-lists'
import mark from 'markdown-it-mark'
import anchor from 'markdown-it-anchor'
import katexPluginModule from '@vscode/markdown-it-katex'
import DOMPurify from 'dompurify'
import { load as loadYaml } from 'js-yaml'
import { convertFileSrc } from '@tauri-apps/api/core'

import { callouts } from './callouts'
import { tags, wikilinks } from './obsidian'
import { linkEmbeds } from './embeds'
import { highlight, prepareLanguages } from './highlight'
import { dirname, join, safeDecode } from '../paths'
import { slugify } from './slug'

export interface RenderEnv {
  /** Absolute path of the document being rendered. */
  docPath: string
  /** Folder open in the sidebar, if any. */
  root: string | null
  /** Resolve a wikilink target (`Note`, `folder/Note`, `image.png`) to an absolute path. */
  resolve(target: string): string | null
}

export const DIAGRAM_LANGS = new Set(['mermaid', 'pele'])

export const ID_PREFIX = 'user-content-'

export { slugify } from './slug'

const katexPlugin = ((katexPluginModule as unknown as { default?: unknown }).default ?? katexPluginModule) as (
  md: MarkdownIt,
  opts?: object,
) => void

function createMarkdown(): MarkdownIt {
  const md = markdownit({
    html: true,
    linkify: true,
    typographer: false,
    highlight: (code, lang) => highlight(code.replace(/\n$/, ""), lang) ?? "",
  })

  const fence = md.renderer.rules.fence!
  md.renderer.rules.fence = (tokens, idx, opts, env, self) => {
    const token = tokens[idx]
    const lang = token.info.trim().split(/\s+/)[0]?.toLowerCase() ?? ''
    if (DIAGRAM_LANGS.has(lang)) {
      return `<div class="diagram" data-kind="mermaid"><pre class="diagram-source">${md.utils.escapeHtml(token.content)}</pre></div>\n`
    }
    const inner = fence(tokens, idx, opts, env, self)
    return `<div class="code-block" data-lang="${md.utils.escapeHtml(lang)}">${inner}</div>\n`
  }

  const codeBlock = md.renderer.rules.code_block!
  md.renderer.rules.code_block = (tokens, idx, opts, env, self) =>
    `<div class="code-block" data-lang="">${codeBlock(tokens, idx, opts, env, self)}</div>\n`

  md.renderer.rules.table_open = () => '<div class="table-wrap"><table>\n'
  md.renderer.rules.table_close = () => '</table></div>\n'

  md.use(katexPlugin, { enableFencedBlocks: true, throwOnError: false, trust: false })
    .use(footnote)
    .use(taskLists, { enabled: false, label: true })
    .use(mark)
    .use(callouts)
    .use(wikilinks)
    .use(tags)
    .use(linkEmbeds)
    .use(headingIds)
    // A repeated custom id gets a -1 suffix like a repeated heading (instead of failing the render).
    .use(anchor, { slugify, tabIndex: false, failOnNonUnique: false })

  return md
}

/** `## Title {#my-id}` (Pandoc / kramdown / MkDocs): the heading's id, not shown in its text. */
export const CUSTOM_ID = /\s*\{\s*#([^\s{}#]+)[^{}]*\}\s*$/

function headingIds(md: MarkdownIt) {
  // Before inline parsing, so the braces never become text (or a #tag).
  md.core.ruler.after('block', 'heading_ids', (state) => {
    const tokens = state.tokens
    for (let i = 0; i < tokens.length - 1; i++) {
      if (tokens[i].type !== 'heading_open' || tokens[i + 1].type !== 'inline') continue
      const inline = tokens[i + 1]
      const m = CUSTOM_ID.exec(inline.content)
      if (!m || m.index === 0) continue
      inline.content = inline.content.slice(0, m.index)
      tokens[i].attrSet('id', m[1])
    }
  })
}

const md = createMarkdown()

export interface ParsedHeading {
  /** As written, without a `{#id}` (lines of an underlined heading joined with a space). */
  text: string
  level: number
  /** 1-based line in the note. */
  line: number
  /** The id the page gives it: its slug made unique (`intro`, `intro-1`…), or its `{#id}`. */
  anchor: string
}

/**
 * Every heading in a note as the renderer sees it — inside blockquotes, lists and
 * callouts too — with the ids the rendered page gives them.
 */
export function listHeadings(src: string): ParsedHeading[] {
  const { body } = splitFrontmatter(src)
  // Front matter is cut off before parsing (invalid YAML is replaced by a block of the same height).
  const offset = src.endsWith(body) ? src.slice(0, src.length - body.length).split('\n').length - 1 : 0
  const env = { docPath: '/', root: null, resolve: () => null }
  const tokens = md.parse(body, env)
  const out: ParsedHeading[] = []
  for (let i = 0; i < tokens.length - 1; i++) {
    const t = tokens[i]
    if (t.type !== 'heading_open' || tokens[i + 1].type !== 'inline') continue
    out.push({
      text: tokens[i + 1].content.replace(/\s*\n\s*/g, ' ').trim(),
      level: Number(t.tag.slice(1)),
      line: (t.map?.[0] ?? 0) + 1 + offset,
      anchor: String(t.attrGet('id') ?? '').replace(ID_PREFIX, ''),
    })
  }
  return out
}

// ---------- front matter ----------

const FRONTMATTER = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/

function splitFrontmatter(src: string): { data: Record<string, unknown> | null; body: string } {
  const m = FRONTMATTER.exec(src)
  if (!m) return { data: null, body: src }
  try {
    const data = loadYaml(m[1])
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      return { data: data as Record<string, unknown>, body: src.slice(m[0].length) }
    }
  } catch {
    // Invalid YAML: show it as a code block rather than dropping it.
    return { data: null, body: '```yaml\n' + m[1] + '\n```\n' + src.slice(m[0].length) }
  }
  return { data: null, body: src.slice(m[0].length) }
}

/** A date (or date-time) from front matter, readable; the exact value on hover. */
function renderDate(d: Date, raw: string): string {
  const esc = md.utils.escapeHtml
  const midnight = d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0
  const text = midnight
    ? d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    : d.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  return `<time class="prop-date" datetime="${esc(d.toISOString())}" title="${esc(raw)}">${esc(text)}</time>`
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/

/** Keys whose values name something to open: a URL, or a path in the bundle (OKF §6.2). */
const LINK_KEYS = /^(resource|computation|url|link|href|source)$/i

function renderValue(key: string, value: unknown, env: RenderEnv, depth = 0): string {
  const esc = md.utils.escapeHtml
  if (value === null || value === undefined || value === '') return '<span class="prop-empty">—</span>'
  if (Array.isArray(value)) {
    if (!value.length) return '<span class="prop-empty">—</span>'
    // A list of records (OKF `sources`, `verified`, `parameters`): one small table each.
    if (value.every((v) => v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date))) {
      return `<div class="prop-records">${value.map((v) => renderValue(key, v, env, depth + 1)).join('')}</div>`
    }
    return `<div class="prop-list">${value.map((v) => `<span class="prop-chip">${renderValue(key, v, env, depth + 1)}</span>`).join('')}</div>`
  }
  if (value instanceof Date) return renderDate(value, value.toISOString())
  if (typeof value === 'boolean') return `<input type="checkbox" disabled${value ? ' checked' : ''}>`
  if (typeof value === 'number') return `<span class="prop-number">${esc(value.toLocaleString())}</span>`
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
    if (depth > 4) return `<code>${esc(JSON.stringify(value))}</code>`
    const rows = entries.map(([k, v]) => `<span class="prop-key">${esc(k)}</span><span class="prop-val">${renderValue(k, v, env, depth + 1)}</span>`).join('')
    return `<div class="prop-record">${rows}</div>`
  }
  const s = String(value)
  if (/^tags?$/i.test(key)) return `<span class="tag">#${esc(s.replace(/^#/, ''))}</span>`
  if (ISO_DATE.test(s.trim())) {
    const d = new Date(s.trim())
    if (!Number.isNaN(d.getTime())) return renderDate(d, s)
  }
  // OKF actors: human:jsmith, process:nightly, agent/version.
  const actor = /^(human|process):(.+)$/.exec(s.trim())
  if (actor || (/^(by|author)$/i.test(key) && /^[\w.-]+\/[\w.-]+$/.test(s.trim()))) {
    const kind = actor ? actor[1] : 'agent'
    const name = actor ? actor[2] : s.trim()
    return `<span class="prop-actor" data-kind="${kind}" title="${esc(s)}">${esc(name)}</span>`
  }
  if (LINK_KEYS.test(key) && !/\s/.test(s.trim())) {
    const t = s.trim()
    if (/^https?:\/\//i.test(t)) return `<a href="${esc(t)}">${esc(t)}</a>`
    // Another URI scheme (bigquery://, looker://…) names an asset Quire can't open.
    if (/^[a-z][a-z0-9+.-]*:/i.test(t)) return `<code>${esc(t)}</code>`
    return `<a href="${esc(t)}">${esc(t)}</a>`
  }
  // A fresh env: the body's footnotes live on `env` and would be appended to every value.
  const fresh: Record<string, unknown> = { ...env }
  delete fresh.footnotes
  return md.renderInline(s, fresh)
}

function renderProperties(data: Record<string, unknown>, env: RenderEnv): string {
  const rows = Object.entries(data)
    .map(([k, v]) => `<tr><th>${md.utils.escapeHtml(k)}</th><td>${renderValue(k, v, env)}</td></tr>`)
    .join('')
  return `<details class="properties" open><summary>Properties</summary><table>${rows}</table></details>`
}

// ---------- sanitising + local asset rewriting ----------

let assetEnv: RenderEnv | null = null

function rewriteSrc(el: Element) {
  const raw = el.getAttribute('src')
  if (!raw || !assetEnv) return
  if (/^(https?:|data:|blob:|asset:)/i.test(raw)) return
  let path: string
  if (/^file:\/\//i.test(raw)) path = safeDecode(new URL(raw).pathname)
  else if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return
  else {
    const decoded = safeDecode(raw.split(/[?#]/)[0])
    path = decoded.startsWith('/') ? decoded : join(dirname(assetEnv.docPath), decoded)
    // `/img.png` may mean "relative to the folder root" (static-site style).
    if (decoded.startsWith('/') && assetEnv.root) {
      el.setAttribute('data-fallback', convertFileSrc(join(assetEnv.root, decoded)))
    }
  }
  el.setAttribute('data-fs-path', path)
  el.setAttribute('src', convertFileSrc(path))
}

// Only task-list checkboxes may remain as form controls.
DOMPurify.addHook('uponSanitizeElement', (node, data) => {
  if (data.tagName === 'input' && (node as Element).getAttribute?.('type') !== 'checkbox') {
    node.parentNode?.removeChild(node)
  }
})

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (!(node instanceof Element)) return
  const tag = node.tagName
  if (tag === 'IMG' || tag === 'VIDEO' || tag === 'AUDIO' || tag === 'SOURCE') rewriteSrc(node)
  if (tag === 'IMG') node.setAttribute('loading', 'lazy')
  if (tag === 'A') node.removeAttribute('target')
})

function sanitize(html: string, env: RenderEnv): string {
  assetEnv = env
  try {
    return DOMPurify.sanitize(html, {
      // Inline style attributes stay (Shiki and KaTeX need them); <style> blocks could restyle the app.
      FORBID_TAGS: ['style', 'form', 'textarea', 'select', 'button'],
      // <annotation> holds KaTeX's TeX source (plain text; used when copying as rich text).
      ADD_TAGS: ['annotation'],
      ADD_ATTR: ['open', 'encoding'],
      // Prefix ids/names with `user-content-` (like GitHub) instead of dropping
      // ones that collide with DOM properties such as `images` or `title`.
      SANITIZE_NAMED_PROPS: true,
    })
  } finally {
    assetEnv = null
  }
}

// ---------- public API ----------

export async function renderMarkdown(src: string, env: RenderEnv): Promise<string> {
  const { data, body } = splitFrontmatter(src)
  await prepareLanguages(body)
  let html = md.render(body, env as unknown as Record<string, unknown>)
  if (data && Object.keys(data).length) html = renderProperties(data, env) + html
  return sanitize(html, env)
}
