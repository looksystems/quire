/**
 * Renamed headings: noticing them between two versions of a note, and pointing
 * `[[Note#Heading]]` / `[text](Note.md#heading)` links at the new text.
 */
import { slugify } from './markdown/slug'
import { encodeDest } from './relink'

export interface Heading {
  /** As written (inline Markdown included). */
  text: string
  level: number
  /** 1-based line of the heading text. */
  line: number
  /** The id the rendered page gives it (`intro`, then `intro-1` for a repeat…). */
  anchor: string
}

export interface HeadingRename {
  old: string
  new: string
}

/** What changed between two versions of a note's headings. */
export interface HeadingChanges {
  /** Heading text changes, as wikilinks see them (`[[Note#Text]]` means the first heading with that text). */
  renames: HeadingRename[]
  /** Anchor id changes, as `[x](Note.md#id)` links see them — renames, and repeats whose `-1` shifted. */
  anchors: HeadingRename[]
}

/** `## Text ##` (text may be empty: a bare `#` is still a heading). */
const ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/
const SETEXT = /^ {0,3}(=+|-+)[ \t]*$/
const FENCE = /^ {0,3}(```|~~~)/
/** Lines that can't be the text of an underlined heading. */
const NOT_PARA = /^\s*([-*+]\s|\d+[.)]\s|>|\||<)|^( {4}|\t)/

/**
 * The heading's text as the renderer slugs it: link text kept, wikilinks, images,
 * #tags and emphasis markers dropped (markdown-it-anchor uses the plain text).
 */
function plain(text: string): string {
  return text
    .replace(/!?\[\[[^\]]*\]\]/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(^|\s)#[\p{L}\p{N}_\-/]+/gu, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__|\*|_|~~|==)(?=\S)([^]*?\S)\1/g, '$2')
}

/** Every ATX (`## Text`) and underlined (`Text` / `===`) heading, outside code and front matter. */
export function headingList(text: string): Heading[] {
  const lines = text.split('\n')
  /** `slug`: the text the renderer makes the id from (lines of an underlined heading run together). */
  const out: (Omit<Heading, 'anchor'> & { slug: string })[] = []
  let i = 0
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((l, n) => n > 0 && /^(---|\.\.\.)\s*$/.test(l))
    if (end > 0) i = end + 1
  }
  let fence: string | null = null
  /** The paragraph so far (null: the current block can't become a heading). */
  let para: { lines: string[]; start: number } | null = null
  let blank = true
  for (; i < lines.length; i++) {
    const line = lines[i]
    const f = FENCE.exec(line)
    if (fence || f) {
      if (!fence) fence = f![1]
      else if (f && f[1] === fence) fence = null
      para = null
      blank = !fence
      continue
    }
    if (!line.trim()) {
      para = null
      blank = true
      continue
    }
    const atx = ATX.exec(line)
    if (atx) {
      const t = (atx[2] ?? '').trim()
      out.push({ text: t, slug: t, level: atx[1].length, line: i + 1 })
      para = null
      blank = true
      continue
    }
    const under = SETEXT.exec(line)
    if (under && para?.lines.length) {
      out.push({ text: para.lines.join(' ').replace(/\s+/g, ' ').trim(), slug: para.lines.join(''), level: under[1][0] === '=' ? 1 : 2, line: para.start + 1 })
      para = null
      blank = true
      continue
    }
    // A rule (---, ***) on its own ends the block.
    if (/^ {0,3}([-*_])( *\1){2,} *$/.test(line)) {
      para = null
      blank = true
      continue
    }
    if (blank) para = NOT_PARA.test(line) ? null : { lines: [], start: i }
    if (para) para.lines.push(line.trim())
    blank = false
  }
  // Ids as the renderer makes them unique: slug, slug-1, slug-2… (skipping ones taken).
  const taken = new Set<string>()
  return out.map(({ slug, ...h }) => {
    const base = slugify(plain(slug))
    let id = base
    for (let n = 1; taken.has(id); n++) id = `${base}-${n}`
    taken.add(id)
    return { ...h, anchor: id }
  })
}

/** Just the heading texts. */
export const headingsOf = (text: string) => headingList(text).map((h) => h.text)

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()

/** 0..1: how alike two heading texts are (edit distance, or one containing the other). */
function similarity(a: string, b: string): number {
  a = norm(a)
  b = norm(b)
  if (a === b) return 1
  const short = a.length < b.length ? a : b
  if (short.length >= 3 && (a.includes(b) || b.includes(a))) return 0.8
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]
    prev[0] = i
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j]
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1))
      diag = up
    }
  }
  return 1 - prev[b.length] / Math.max(a.length, b.length, 1)
}

/** In-order pairs of alike headings between two runs (best total similarity). */
function alignBySimilarity(a: string[], b: string[], from: [number, number]): [number, number][] {
  const MIN = 0.5
  const score = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      const s = similarity(a[i - 1], b[j - 1])
      score[i][j] = Math.max(score[i - 1][j], score[i][j - 1], s >= MIN ? score[i - 1][j - 1] + s : -1)
    }
  const pairs: [number, number][] = []
  for (let i = a.length, j = b.length; i > 0 && j > 0; ) {
    if (score[i][j] === score[i - 1][j]) i--
    else if (score[i][j] === score[i][j - 1]) j--
    else {
      pairs.unshift([from[0] + i - 1, from[1] + j - 1])
      i--
      j--
    }
  }
  return pairs
}

/** Which old heading became which new one: unchanged ones first, then the gaps between them. */
function match(before: string[], after: string[]): [number, number][] {
  const n = before.length
  const m = after.length
  const lcs = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) lcs[i][j] = before[i] === after[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1])
  const pairs: [number, number][] = []
  let gi = 0
  let gj = 0
  const gap = (i: number, j: number) => {
    const a = before.slice(gi, i)
    const b = after.slice(gj, j)
    // Same number replaced: renamed in place. Otherwise pair the ones that still look alike.
    if (a.length === b.length) a.forEach((_, k) => pairs.push([gi + k, gj + k]))
    else if (a.length && b.length) pairs.push(...alignBySimilarity(a, b, [gi, gj]))
  }
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (before[i] === after[j]) {
      gap(i, j)
      pairs.push([i, j])
      i++
      j++
      gi = i
      gj = j
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) i++
    else j++
  }
  gap(n, m)
  return pairs
}

export function headingChanges(before: Heading[], after: Heading[]): HeadingChanges {
  const pairs = match(
    before.map((h) => h.text),
    after.map((h) => h.text),
  )
  const firstOld = new Map<string, number>()
  before.forEach((h, k) => firstOld.has(norm(h.text)) || firstOld.set(norm(h.text), k))
  const firstNew = new Map<string, number>()
  after.forEach((h, k) => firstNew.has(norm(h.text)) || firstNew.set(norm(h.text), k))
  const renames: HeadingRename[] = []
  const anchors: HeadingRename[] = []
  for (const [i, j] of pairs) {
    const a = before[i]
    const b = after[j]
    if (a.anchor !== b.anchor) anchors.push({ old: a.anchor, new: b.anchor })
    // A wikilink names the first heading with its text; follow that one, if it's
    // still the first with its new text (so the link can't land elsewhere).
    if (norm(a.text) !== norm(b.text) && firstOld.get(norm(a.text)) === i && firstNew.get(norm(b.text)) === j) {
      renames.push({ old: a.text, new: b.text })
    }
  }
  return { renames, anchors }
}

const WIKI = /^(!?\[\[[^\]|#\n]*#)([^\]|\n]*)((?:\|[^\]\n]*)?\]\])$/
const MD = /^(!?\[[^\]\n]*\]\(\s*<?[^)\s>#]*#)([^)\s>]+)(>?(?:\s+"[^"]*")?\s*\))$/

function decode(s: string) {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

/** The link markup pointing at the heading's new name, or null if it isn't affected. */
export function retargetHeading(markup: string, changes: HeadingChanges): string | null {
  const w = WIKI.exec(markup)
  if (w) {
    const r = changes.renames.find((r) => norm(r.old) === norm(w[2]))
    return r ? w[1] + r.new + w[3] : null
  }
  const m = MD.exec(markup)
  if (m) {
    // The rendered id (what Quire and GitHub use), or the heading text itself (Obsidian writes these).
    const a = changes.anchors.find((a) => a.old === m[2])
    if (a) return m[1] + a.new + m[3]
    const r = changes.renames.find((r) => norm(decode(m[2])) === norm(r.old))
    if (r) return m[1] + encodeDest(r.new) + m[3]
  }
  return null
}

const LINKS = /!?\[\[[^\]\n]*\]\]|!?\[[^\]\n]*\]\([^)\n]*\)/g

/**
 * Rewrite a note's links to its own renamed headings: `[[#Old]]`, `[[This Note#Old]]`
 * and `[x](#old)`. `self` is the note's name (file name without extension).
 */
export function renameSelfLinks(text: string, changes: HeadingChanges, self: string): { text: string; count: number } {
  let count = 0
  let fence: string | null = null
  const lines = text.split('\n').map((line) => {
    const f = FENCE.exec(line)
    if (f) {
      if (!fence) fence = f[1]
      else if (f[1] === fence) fence = null
      return line
    }
    if (fence) return line
    // Leave inline code alone.
    return line
      .split(/(`+[^`]*`+)/)
      .map((part) =>
        part.startsWith('`')
          ? part
          : part.replace(LINKS, (link) => {
              const wiki = /^!?\[\[([^\]|#\n]*)#/.exec(link)
              const md = /^!?\[[^\]\n]*\]\(\s*<?#/.exec(link)
              if (wiki ? wiki[1].trim() && norm(wiki[1]) !== norm(self) : !md) return link
              const next = retargetHeading(link, changes)
              if (!next) return link
              count++
              return next
            }),
      )
      .join('')
  })
  return { text: lines.join('\n'), count }
}
