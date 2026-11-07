import type { MarkdownIt } from 'markdown-it'
import { isAudio, isImage, isMarkdown, isVideo, extname, stem } from '../paths'
import type { RenderEnv } from './render'

/** Split `Target#Heading|Alias` (Obsidian allows `\|` inside tables). */
function parseWikilink(inner: string) {
  const unescaped = inner.replace(/\\\|/g, '|')
  const bar = unescaped.indexOf('|')
  const target = (bar === -1 ? unescaped : unescaped.slice(0, bar)).trim()
  const alias = bar === -1 ? null : unescaped.slice(bar + 1).trim()
  const hash = target.indexOf('#')
  const name = hash === -1 ? target : target.slice(0, hash)
  const anchor = hash === -1 ? null : target.slice(hash + 1).replace(/^\^/, '')
  return { name: name.trim(), anchor, alias }
}

function parseSize(alias: string | null): { width?: string; height?: string } {
  const m = alias && /^(\d+)(?:x(\d+))?$/.exec(alias)
  return m ? { width: m[1], height: m[2] } : {}
}

export function wikilinks(md: MarkdownIt): void {
  const esc = md.utils.escapeHtml

  md.inline.ruler.before('link', 'wikilink', (state, silent) => {
    const src = state.src
    let pos = state.pos
    let embed = false
    if (src.charCodeAt(pos) === 0x21 /* ! */) {
      if (!src.startsWith('[[', pos + 1)) return false
      embed = true
      pos++
    }
    if (!src.startsWith('[[', pos)) return false
    const end = src.indexOf(']]', pos + 2)
    if (end < 0) return false
    const inner = src.slice(pos + 2, end)
    if (!inner.trim() || inner.includes('\n') || inner.includes('[[')) return false
    if (!silent) {
      const tok = state.push('wikilink', '', 0)
      tok.meta = { ...parseWikilink(inner), embed }
    }
    state.pos = end + 2
    return true
  })

  md.renderer.rules.wikilink = (tokens, idx, _opts, envArg) => {
    const env = envArg as unknown as RenderEnv
    const { name, anchor, alias, embed } = tokens[idx].meta as ReturnType<typeof parseWikilink> & { embed: boolean }
    const resolved = name ? env.resolve(name) : env.docPath
    const anchorAttr = anchor ? ` data-anchor="${esc(anchor)}"` : ''

    if (embed && name) {
      const ext = extname(name)
      const size = parseSize(alias)
      const sizeAttrs = (size.width ? ` width="${size.width}"` : '') + (size.height ? ` height="${size.height}"` : '')
      if (isImage(name)) {
        const src = resolved ?? name
        return `<img class="embed-image" src="${esc(src)}" alt="${esc(alias && !size.width ? alias : stem(name))}"${sizeAttrs}>`
      }
      if (isVideo(name)) return `<video class="embed-media" controls src="${esc(resolved ?? name)}"${sizeAttrs}></video>`
      if (isAudio(name)) return `<audio class="embed-media" controls src="${esc(resolved ?? name)}"></audio>`
      if ((ext === '' || isMarkdown(name)) && resolved) {
        return `<div class="embed-note" data-path="${esc(resolved)}"${anchorAttr}></div>`
      }
    }

    let label = alias || (name ? stem(name) : '') + (anchor ? (name ? ' › ' : '') + anchor : '')
    if (!label) label = name
    if (!resolved) {
      return `<a href="#" class="wikilink unresolved" data-target="${esc(name)}" title="Not found: ${esc(name)}">${esc(label)}</a>`
    }
    return `<a href="#" class="wikilink" data-path="${esc(resolved)}"${anchorAttr}>${esc(label)}</a>`
  }
}

/** Obsidian-style `#tags` (must not be all digits; nested tags with `/`). */
export function tags(md: MarkdownIt): void {
  const TAG = /^#([\p{L}\p{N}_\-/]+)/u
  md.inline.ruler.after('emphasis', 'tag', (state, silent) => {
    if (state.src.charCodeAt(state.pos) !== 0x23 /* # */) return false
    const prev = state.pos === 0 ? '' : state.src[state.pos - 1]
    if (prev && !/[\s(,]/.test(prev)) return false
    const m = TAG.exec(state.src.slice(state.pos))
    if (!m || /^[\d/]+$/.test(m[1])) return false
    if (!silent) {
      const tok = state.push('tag', '', 0)
      tok.content = m[1]
    }
    state.pos += m[0].length
    return true
  })
  md.renderer.rules.tag = (tokens, idx) => {
    const t = md.utils.escapeHtml(tokens[idx].content)
    return `<span class="tag" data-tag="${t}">#${t}</span>`
  }
}
