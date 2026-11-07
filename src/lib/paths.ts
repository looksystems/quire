export const MD_EXTS = new Set(['md', 'markdown', 'mdown', 'mkd', 'mkdn', 'mdx', 'mdwn'])
export const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'avif', 'bmp', 'ico', 'heic', 'tif', 'tiff'])
export const AUDIO_EXTS = new Set(['mp3', 'wav', 'm4a', 'ogg', 'flac', 'aac', 'webm'])
export const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v', 'ogv'])

export function dirname(p: string): string {
  const i = p.lastIndexOf('/')
  return i <= 0 ? '/' : p.slice(0, i)
}

export function basename(p: string): string {
  return p.slice(p.lastIndexOf('/') + 1)
}

export function extname(p: string): string {
  const b = basename(p)
  const i = b.lastIndexOf('.')
  return i <= 0 ? '' : b.slice(i + 1).toLowerCase()
}

export function stem(p: string): string {
  const b = basename(p)
  const i = b.lastIndexOf('.')
  return i <= 0 ? b : b.slice(0, i)
}

export function normalize(p: string): string {
  const abs = p.startsWith('/')
  const out: string[] = []
  for (const seg of p.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') out.pop()
    else out.push(seg)
  }
  return (abs ? '/' : '') + out.join('/')
}

export function join(...parts: string[]): string {
  return normalize(parts.join('/'))
}

export function isUnder(p: string, root: string): boolean {
  if (p === root) return true
  return p.startsWith(root.endsWith('/') ? root : root + '/')
}

export function relative(root: string | null, p: string): string {
  if (!root || !isUnder(p, root)) return p
  return p.slice(root.length).replace(/^\//, '')
}

export const isMarkdown = (p: string) => MD_EXTS.has(extname(p))
export const isImage = (p: string) => IMAGE_EXTS.has(extname(p))
export const isAudio = (p: string) => AUDIO_EXTS.has(extname(p)) && !VIDEO_EXTS.has(extname(p))
export const isVideo = (p: string) => VIDEO_EXTS.has(extname(p))

/** Strip a trailing markdown extension for display. */
export function displayName(p: string): string {
  return isMarkdown(p) ? stem(p) : basename(p)
}

export function safeDecode(s: string): string {
  try {
    return decodeURI(s)
  } catch {
    return s
  }
}
