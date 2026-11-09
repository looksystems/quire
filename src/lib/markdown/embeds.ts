/**
 * Discord/Slack-style link embeds.
 *
 * - A bare URL alone in a paragraph becomes an embed when we recognise it.
 * - `![alt](url)` embeds too when the URL is a video/audio file or a known service
 *   (Obsidian does the same for YouTube).
 *
 * Direct media render as <img>/<video>/<audio>. Services render as a placeholder
 * (`.embed-frame[data-url]`) that the viewer turns into a click-to-load card; the
 * viewer re-derives the iframe URL from `data-url` with `classifyUrl`, so raw HTML
 * in a document can't smuggle in an arbitrary frame.
 */
import type { MarkdownIt, Token } from 'markdown-it'

export type Embed =
  | { kind: 'image' | 'video' | 'audio'; src: string }
  /** Any other web page: a Discord/Slack-style preview card (fetched by the app). */
  | { kind: 'site' }
  | {
      kind: 'frame'
      provider: string
      /** iframe URL, loaded only after a click. */
      src: string
      /** Preview image, when the service offers one without an API call. */
      thumb?: string
      /** CSS aspect-ratio for video players; otherwise a fixed height. */
      aspect?: string
      height?: number
      /** Cap on the card width (posts, portrait video). */
      maxWidth?: number
      /** Load via the app's loopback page (players that refuse a tauri:// parent). */
      hosted?: boolean
      /** Query parameter that takes `light` / `dark`. */
      themeParam?: string
      /** Social post: resizes itself via postMessage once loaded. */
      post?: boolean
      /** Short caption for the card (e.g. `@user`); defaults to the URL. */
      label?: string
      /** The provider has oEmbed: real width/height (and title) can be looked up. */
      oembed?: boolean
    }

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i
const VIDEO_EXT = /\.(mp4|m4v|webm|mov|ogv)$/i
const AUDIO_EXT = /\.(mp3|m4a|wav|ogg|oga|flac|aac|opus)$/i

/** Origins the CSP `frame-src` must allow (a test checks tauri.conf.json lists them). */
export const FRAME_ORIGINS = [
  'https://www.youtube-nocookie.com',
  'https://player.vimeo.com',
  'https://www.loom.com',
  'https://open.spotify.com',
  'https://w.soundcloud.com',
  'https://codepen.io',
  'https://platform.twitter.com',
  'https://www.instagram.com',
  'https://www.tiktok.com',
]

function youtubeStart(u: URL): number {
  const t = u.searchParams.get('t') ?? u.searchParams.get('start')
  if (!t) return 0
  if (/^\d+$/.test(t)) return Number(t)
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(t)
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) : 0
}

function youtube(u: URL, host: string): Embed | null {
  let id: string | null = null
  let short = false
  if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0]
  else if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com' || host === 'youtube-nocookie.com') {
    const [, first, second] = u.pathname.split('/')
    if (first === 'watch') id = u.searchParams.get('v')
    else if (first === 'shorts') {
      id = second
      short = true
    } else if (first === 'embed' || first === 'live' || first === 'v') id = second
  }
  if (!id || !/^[\w-]{6,20}$/.test(id)) return null
  const start = youtubeStart(u)
  return {
    kind: 'frame',
    provider: 'YouTube',
    src: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0${start ? `&start=${start}` : ''}`,
    thumb: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    aspect: short ? '9 / 16' : '16 / 9',
    // A guess until the real size is known (Shorts are usually vertical).
    maxWidth: short ? 340 : undefined,
    hosted: true,
    oembed: true,
  }
}

/** X/Twitter, Instagram and TikTok posts. */
function socialPost(host: string, path: string): Embed | null {
  let m: RegExpExecArray | null
  if (/^(x|twitter|mobile\.twitter|mobile\.x)\.com$/.test(host) && (m = /^\/(\w{1,15})\/status(?:es)?\/(\d{1,25})/.exec(path))) {
    return {
      kind: 'frame',
      provider: 'X',
      src: `https://platform.twitter.com/embed/Tweet.html?id=${m[2]}&dnt=true`,
      themeParam: 'theme',
      height: 560,
      maxWidth: 550,
      post: true,
      label: `@${m[1]}`,
    }
  }
  if (host === 'instagram.com' && (m = /^\/(?:[\w.]+\/)?(p|reel|reels|tv)\/([\w-]+)/.exec(path))) {
    const kind = m[1] === 'p' ? 'p' : m[1] === 'tv' ? 'tv' : 'reel'
    return {
      kind: 'frame',
      provider: 'Instagram',
      src: `https://www.instagram.com/${kind}/${m[2]}/embed/captioned/`,
      height: kind === 'p' ? 640 : 760,
      maxWidth: 480,
      post: true,
      label: kind === 'p' ? 'Post' : 'Reel',
    }
  }
  if ((host === 'tiktok.com' || host === 'm.tiktok.com') && (m = /^\/@([\w.-]+)\/(?:video|photo)\/(\d{8,25})/.exec(path))) {
    return {
      kind: 'frame',
      provider: 'TikTok',
      src: `https://www.tiktok.com/player/v1/${m[2]}?autoplay=1&rel=0&description=1`,
      aspect: '9 / 16',
      maxWidth: 340,
      label: `@${m[1]}`,
      oembed: true,
    }
  }
  return null
}

export function classifyUrl(raw: string): Embed | null {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return null
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
  const host = u.hostname.replace(/^www\./, '')
  const path = u.pathname

  const yt = youtube(u, host)
  if (yt) return yt

  let m: RegExpExecArray | null
  if (host === 'vimeo.com' && (m = /^\/(\d+)(?:\/([\da-f]+))?\/?$/.exec(path))) {
    const hash = m[2] ? `&h=${m[2]}` : ''
    return {
      kind: 'frame',
      provider: 'Vimeo',
      src: `https://player.vimeo.com/video/${m[1]}?autoplay=1&dnt=1${hash}`,
      aspect: '16 / 9',
      hosted: true,
      oembed: true,
    }
  }
  if (host === 'loom.com' && (m = /^\/(?:share|embed)\/([\da-f]{20,})/.exec(path))) {
    return { kind: 'frame', provider: 'Loom', src: `https://www.loom.com/embed/${m[1]}?autoplay=1`, aspect: '16 / 9', oembed: true }
  }
  if (host === 'open.spotify.com' && (m = /^\/(?:intl-[\w-]+\/)?(track|album|playlist|episode|show|artist)\/([A-Za-z0-9]+)/.exec(path))) {
    const compact = m[1] === 'track' || m[1] === 'episode'
    return { kind: 'frame', provider: 'Spotify', src: `https://open.spotify.com/embed/${m[1]}/${m[2]}`, height: compact ? 80 : 352 }
  }
  if (host === 'soundcloud.com' && /^\/[\w-]+\/[\w-]+/.test(path)) {
    const target = encodeURIComponent(`https://soundcloud.com${path}`)
    return { kind: 'frame', provider: 'SoundCloud', src: `https://w.soundcloud.com/player/?url=${target}&auto_play=true&visual=false`, height: 166 }
  }
  if (host === 'codepen.io' && (m = /^\/([\w-]+)\/(?:pen|full|details)\/(\w+)/.exec(path))) {
    return { kind: 'frame', provider: 'CodePen', src: `https://codepen.io/${m[1]}/embed/${m[2]}?default-tab=result`, height: 420 }
  }

  const social = socialPost(host, path)
  if (social) return social

  if (IMAGE_EXT.test(path)) return { kind: 'image', src: raw }
  if (VIDEO_EXT.test(path)) return { kind: 'video', src: raw }
  if (AUDIO_EXT.test(path)) return { kind: 'audio', src: raw }
  return null
}

/** Video/audio by extension for relative paths in `![](clip.mp4)`. */
function classifyLocal(src: string): Embed | null {
  const path = src.split(/[?#]/)[0]
  if (VIDEO_EXT.test(path)) return { kind: 'video', src }
  if (AUDIO_EXT.test(path)) return { kind: 'audio', src }
  return null
}

export function embedHtml(e: Embed, url: string, alt: string, esc: (s: string) => string): string {
  switch (e.kind) {
    case 'image':
      return `<img class="embed-image" src="${esc(e.src)}" alt="${esc(alt)}">`
    case 'video':
      return `<video class="embed-media" controls preload="metadata" src="${esc(e.src)}"></video>`
    case 'audio':
      return `<audio class="embed-media" controls preload="metadata" src="${esc(e.src)}"></audio>`
    case 'frame':
      return `<span class="embed-frame" data-url="${esc(url)}" data-title="${esc(alt)}"></span>`
    case 'site':
      return `<span class="embed-site" data-url="${esc(url)}"></span>`
  }
}

/** The link itself, kept visible (and clickable / right-clickable) above every embed. */
export function embedLink(url: string, text: string, esc: (s: string) => string): string {
  return `<a class="embed-url" href="${esc(url)}">${esc(text)}</a>`
}

export function linkEmbeds(md: MarkdownIt) {
  const esc = md.utils.escapeHtml

  // A paragraph holding nothing but one bare URL → embed block.
  md.core.ruler.after('linkify', 'link_embeds', (state) => {
    const tokens = state.tokens
    for (let i = 0; i + 2 < tokens.length; i++) {
      if (tokens[i].type !== 'paragraph_open' || tokens[i + 1].type !== 'inline' || tokens[i + 2].type !== 'paragraph_close') continue
      const kids = (tokens[i + 1].children ?? []).filter((t: Token) => !(t.type === 'text' && !t.content.trim()) && t.type !== 'softbreak')
      if (kids.length !== 3 || kids[0].type !== 'link_open' || kids[2].type !== 'link_close' || kids[1].type !== 'text') continue
      const href = String(kids[0].attrGet('href') ?? '')
      const bare = kids[0].markup === 'linkify' || kids[0].markup === 'autolink' || kids[1].content === href
      if (!bare) continue
      const embed: Embed | null = classifyUrl(href) ?? (/^https?:\/\//i.test(href) ? { kind: 'site' } : null)
      if (!embed) continue
      const block = new state.Token('html_block', '', 0)
      block.content = `<div class="embed-block" data-kind="${embed.kind}">${embedLink(href, kids[1].content, esc)}${embedHtml(embed, href, '', esc)}</div>\n`
      block.map = tokens[i].map
      tokens.splice(i, 3, block)
    }
  })

  // ![alt](youtube / clip.mp4 / song.mp3) → embed instead of a broken <img>.
  const image = md.renderer.rules.image!
  md.renderer.rules.image = (tokens, idx, opts, env, self) => {
    const tok = tokens[idx]
    const src = String(tok.attrGet('src') ?? '')
    const e = /^https?:/i.test(src) ? classifyUrl(src) : classifyLocal(src)
    if (!e || e.kind === 'image') return image(tokens, idx, opts, env, self)
    return `<span class="embed-inline">${embedLink(src, tok.content || src, esc)}${embedHtml(e, src, tok.content, esc)}</span>`
  }
}
