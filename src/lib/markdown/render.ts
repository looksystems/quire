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
import { computationSpec, isComputation } from '../computation'
import { actorName, isStale, lastVerified, noteInfo, relativeDate, shortDate, trustTier, type NoteInfo, type Source } from '../okf'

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

const katexPlugin = ((katexPluginModule as unknown as { default?: unknown }).default ?? katexPluginModule) as (md: MarkdownIt, opts?: object) => void

function createMarkdown(): MarkdownIt {
  const md = markdownit({
    html: true,
    linkify: true,
    typographer: false,
    highlight: (code, lang) => highlight(code.replace(/\n$/, ''), lang) ?? '',
  })

  // Each block's line in the note (1-based, counting front matter), so the preview can
  // scroll along with the editor. Blocks wrapped below carry it on their wrapper.
  md.core.ruler.push('source_lines', (state) => {
    const offset = (state.env as { lineOffset?: number }).lineOffset ?? 0
    for (const t of state.tokens) if (t.map && t.block && t.nesting !== -1 && t.type !== 'inline') t.attrSet('data-line', String(t.map[0] + 1 + offset))
  })
  const lineOf = (token: { attrGet(name: string): string | number | null }) => {
    const line = token.attrGet('data-line')
    return line ? ` data-line="${line}"` : ''
  }

  const fence = md.renderer.rules.fence!
  md.renderer.rules.fence = (tokens, idx, opts, env, self) => {
    const token = tokens[idx]
    const lang = token.info.trim().split(/\s+/)[0]?.toLowerCase() ?? ''
    if (DIAGRAM_LANGS.has(lang)) {
      return `<div class="diagram" data-kind="mermaid"${lineOf(token)}><pre class="diagram-source">${md.utils.escapeHtml(token.content)}</pre></div>\n`
    }
    const line = lineOf(token)
    token.attrs = token.attrs?.filter(([k]) => k !== 'data-line') ?? null
    const inner = fence(tokens, idx, opts, env, self)
    return `<div class="code-block" data-lang="${md.utils.escapeHtml(lang)}"${line}>${inner}</div>\n`
  }

  const codeBlock = md.renderer.rules.code_block!
  md.renderer.rules.code_block = (tokens, idx, opts, env, self) => {
    const line = lineOf(tokens[idx])
    tokens[idx].attrs = null
    return `<div class="code-block" data-lang=""${line}>${codeBlock(tokens, idx, opts, env, self)}</div>\n`
  }

  md.renderer.rules.table_open = (tokens, idx) => `<div class="table-wrap"${lineOf(tokens[idx])}><table>\n`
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

  // OKF citations: a footnote whose label is a `sources[].id` (spec §5.1) names its source.
  const citedSource = (env: Record<string, unknown> | undefined, meta: { id?: number; label?: string } | null): Source | undefined => {
    const list = (env?.footnotes as { list?: { label?: string }[] } | undefined)?.list
    const label = meta?.label ?? (meta?.id !== undefined ? list?.[meta.id]?.label : undefined)
    return label ? (env?.okfSources as Map<string, Source> | undefined)?.get(label) : undefined
  }
  const footnoteRef = md.renderer.rules.footnote_ref!
  md.renderer.rules.footnote_ref = (tokens, idx, opts, env, self) => {
    const html = footnoteRef(tokens, idx, opts, env, self)
    const src = citedSource(env, tokens[idx].meta)
    if (!src) return html
    return html.replace('<sup class="footnote-ref">', `<sup class="footnote-ref okf-cite" title="${md.utils.escapeHtml(sourceLine(src))}">`)
  }
  const footnoteAnchor = md.renderer.rules.footnote_anchor!
  md.renderer.rules.footnote_anchor = (tokens, idx, opts, env, self) => {
    const html = footnoteAnchor(tokens, idx, opts, env, self)
    const src = citedSource(env, tokens[idx].meta)
    if (!src || Number(tokens[idx].meta?.subId ?? 0) > 0) return html
    return renderSource(src) + html
  }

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
  // Front matter is cut off before parsing (invalid YAML is replaced by a block of the same height).
  const { body, lines: offset } = splitFrontmatter(src)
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

const FRONTMATTER = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/

/** The front matter's data, and the body after it (`lines`: how many lines it took). */
function splitFrontmatter(src: string): { data: Record<string, unknown> | null; body: string; lines: number } {
  const m = FRONTMATTER.exec(src)
  if (!m) return { data: null, body: src, lines: 0 }
  const lines = m[0].split('\n').length - 1
  try {
    const data = loadYaml(m[1])
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      return { data: data as Record<string, unknown>, body: src.slice(m[0].length), lines }
    }
  } catch {
    // Invalid YAML: show it as a code block rather than dropping it (the same number of lines).
    return { data: null, body: '```yaml\n' + m[1] + '\n```\n' + src.slice(m[0].length), lines: 0 }
  }
  return { data: null, body: src.slice(m[0].length), lines }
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

function renderProperties(data: Record<string, unknown>, env: RenderEnv, open = true): string {
  const rows = Object.entries(data)
    .map(([k, v]) => `<tr><th>${md.utils.escapeHtml(k)}</th><td>${renderValue(k, v, env)}</td></tr>`)
    .join('')
  return `<details class="properties"${open ? ' open' : ''}><summary>Properties</summary><table>${rows}</table></details>`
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
  const { data, body, lines } = splitFrontmatter(src)
  await prepareLanguages(body)
  const info = data ? noteInfo(data) : null
  // An OKF concept (it has a `type`): a summary card, and citations keyed to its sources.
  const okf = !!info?.type
  const renderEnv: Record<string, unknown> = { ...env, lineOffset: lines, okfSources: new Map(info?.sources.filter((s) => s.id).map((s) => [s.id!, s])) }
  let html = md.render(body, renderEnv)
  // Under a card, Properties only when they hold more than the card already shows.
  // A computation's own fields are in its panel.
  const shown = data && isComputation(info) ? Object.fromEntries(Object.entries(data).filter(([k]) => !COMPUTATION_KEYS.has(k))) : data
  const extra = shown ? Object.keys(shown).some((k) => !CARD_KEYS.has(k)) : false
  if (shown && Object.keys(shown).length && (!okf || extra)) html = renderProperties(shown, env, !okf) + html
  // An Attested Computation: how to run it and check a run (a panel mounted by the viewer).
  if (okf && isComputation(info)) html = computationPlaceholder(data!, body, env) + html
  if (okf) html = renderCard(info!, env.docPath) + html
  const name = env.docPath.slice(env.docPath.lastIndexOf('/') + 1).toLowerCase()
  if (name === 'log.md') html = logTimeline(html)
  else if (name === 'index.md') html = indexEntries(html)
  return sanitize(html, env)
}

function computationPlaceholder(data: Record<string, unknown>, body: string, env: RenderEnv): string {
  const spec = computationSpec(data, body)
  const p = spec.computationPath
  // `computation:` names a file (OKF §6.2): from the bundle's top with `/`, else next to the note.
  const file =
    p && !/^[a-z][a-z0-9+.-]*:/i.test(p) ? (p.startsWith('/') ? join(env.root ?? dirname(env.docPath), p) : join(dirname(env.docPath), safeDecode(p))) : ''
  return `<section class="okf-computation" data-spec="${esc(JSON.stringify(spec))}" data-file="${esc(file)}"></section>`
}

/** log.md (OKF §9): date headings get "3 days ago", and the page a timeline look. */
function logTimeline(html: string): string {
  const now = Date.now()
  const out = html.replace(/<h2([^>]*)>(\d{4}-\d{2}-\d{2})<\/h2>/g, (_, attrs: string, date: string) => {
    const ago = relativeDate(date + 'T12:00:00Z', now)
    return `<h2${attrs} class="okf-log-date">${date} <span class="okf-ago">${esc(ago)}</span></h2>`
  })
  return out === html ? html : `<div class="okf-log">${out}</div>`
}

/** index.md (OKF §8): `* [Title](x.md) - description` entries as a title and a description. */
function indexEntries(html: string): string {
  return html.replace(
    /<li>(<a [^>]*>[^<]*<\/a>)\s*(?:-|–|—)\s*([^<]*(?:<(?!\/li>|li[ >])[^<]*)*)<\/li>/g,
    (_, link: string, desc: string) => `<li class="okf-entry">${link}<span class="okf-entry-desc">${desc.trim()}</span></li>`,
  )
}

// ---------- OKF concept card ----------

const esc = (s: string) => md.utils.escapeHtml(s)

/** "Title · by jonas · 15 Aug 2026", for a source. */
function sourceLine(s: Source): string {
  return [s.title ?? s.resource ?? s.id, s.author && `by ${actorName(s.author)}`, s.last_modified && shortDate(s.last_modified)].filter(Boolean).join(' · ')
}

/** A cited source under its footnote: a link to it when it can be opened. */
function renderSource(s: Source): string {
  const label = esc(s.title ?? s.resource ?? s.id ?? '')
  const r = s.resource
  const linkable = r && (/^https?:\/\//i.test(r) || (!/^[a-z][a-z0-9+.-]*:/i.test(r) && !/\s/.test(r)))
  const name = linkable ? `<a href="${esc(r!)}">${label}</a>` : label
  const meta = [s.author && esc(actorName(s.author)), s.last_modified && esc(shortDate(s.last_modified))].filter(Boolean).join(', ')
  return ` <span class="okf-source">Source: ${name}${meta ? ` <span class="okf-source-meta">(${meta})</span>` : ''}</span> `
}

/** Front-matter keys the concept card shows in full. */
const CARD_KEYS = new Set(['type', 'title', 'description', 'status', 'resource'])
const COMPUTATION_KEYS = new Set(['runtime', 'parameters', 'executor', 'attester', 'computation'])

/** A title from the file name when there's none (OKF §4.1): "monthly-recurring-revenue.md" → "Monthly recurring revenue". */
function titleFromFile(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '')
  const words = name.replace(/[-_]+/g, ' ').trim()
  return words ? words[0].toUpperCase() + words.slice(1) : name
}

const TRUST_LABEL = { unverified: 'Unverified', 'machine-confirmed': 'Machine-confirmed', 'human-reviewed': 'Human-reviewed' } as const

/** The summary at the top of an OKF concept: type, status, trust, freshness, what it describes. */
function renderCard(i: NoteInfo, path: string): string {
  const now = Date.now()
  const tier = trustTier(i)
  const stale = isStale(i, now)
  const status = i.status ?? 'stable'
  // Each pill finds the concepts sharing it (clicking runs that search).
  const q = (query: string) => `data-query="${esc(query)}" title="Find: ${esc(query)}"`
  const quoted = (v: string) => (/\s/.test(v) ? `"${v}"` : v)
  const badges = [
    `<span class="okf-badge okf-type" ${q('type:' + quoted(i.type!))}>${esc(i.type!)}</span>`,
    status !== 'stable'
      ? `<span class="okf-badge okf-status" data-status="${esc(status)}" ${q('status:' + quoted(status))}>${esc(status[0].toUpperCase() + status.slice(1))}</span>`
      : '',
    `<span class="okf-badge okf-trust" data-trust="${tier}" ${q('trust:' + tier)}>${TRUST_LABEL[tier]}</span>`,
    stale ? `<span class="okf-badge okf-stale" ${q('is:stale')}>Stale</span>` : '',
  ].join('')
  const who = (by: string) => `<span class="okf-who" ${q('by:' + quoted(by))}>${esc(actorName(by))}</span>`
  const last = lastVerified(i)
  const facts: string[] = []
  if (last)
    facts.push(
      `Verified by ${who(last.by)}${last.at ? ` <time datetime="${esc(last.at)}" title="${esc(last.at)}">${esc(relativeDate(last.at, now))}</time>` : ''}`,
    )
  if (i.generated)
    facts.push(
      `Written by ${who(i.generated.by)}${i.generated.at ? ` <time datetime="${esc(i.generated.at)}" title="${esc(i.generated.at)}">${esc(shortDate(i.generated.at))}</time>` : ''}`,
    )
  if (i.staleAfter)
    facts.push(stale ? `<span class="okf-stale-text">Stale since ${esc(shortDate(i.staleAfter))}</span>` : `Fresh until ${esc(shortDate(i.staleAfter))}`)
  if (i.sources.length) facts.push(`${i.sources.length} ${i.sources.length === 1 ? 'source' : 'sources'}`)
  let resource = ''
  if (i.resource) {
    const r = i.resource
    resource =
      /^https?:\/\//i.test(r) || !/^[a-z][a-z0-9+.-]*:/i.test(r)
        ? `<a class="okf-resource" href="${esc(r)}">${esc(r)}</a>`
        : `<code class="okf-resource" title="The asset this concept describes">${esc(r)}</code>`
  }
  const banner =
    status === 'deprecated'
      ? `<div class="okf-banner" data-status="deprecated"><strong>Deprecated.</strong> Kept for links and history; no longer current.</div>`
      : status === 'draft'
        ? `<div class="okf-banner" data-status="draft"><strong>Draft.</strong> Not yet reviewed; possibly incomplete.</div>`
        : stale
          ? `<div class="okf-banner" data-status="stale"><strong>Stale.</strong> Past its <code>stale_after</code> date (${esc(shortDate(i.staleAfter!))}); check it before relying on it.</div>`
          : ''
  const title = i.title ?? titleFromFile(path)
  return `<section class="okf-card">${banner}<div class="okf-badges">${badges}</div><div class="okf-title"${i.title ? '' : ' title="From the file name (no title in the front matter)"'}>${esc(title)}</div>${
    i.description ? `<p class="okf-description">${esc(i.description)}</p>` : ''
  }${resource ? `<div class="okf-resource-row">${resource}</div>` : ''}${facts.length ? `<div class="okf-facts">${facts.join('<span class="okf-sep">·</span>')}</div>` : ''}</section>`
}
