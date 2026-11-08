/**
 * Renamed headings: noticing them between two versions of a note, and pointing
 * `[[Note#Heading]]` / `[text](Note.md#heading)` links at the new text.
 */
import { slugify } from './markdown/slug'
import { encodeDest } from './relink'

export interface HeadingRename {
  old: string
  new: string
}

const ATX = /^ {0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/
const FENCE = /^ {0,3}(```|~~~)/

/** The ATX headings of a note, in order (not those inside code fences). */
export function headingsOf(text: string): string[] {
  const out: string[] = []
  let fence: string | null = null
  for (const line of text.split('\n')) {
    const f = FENCE.exec(line)
    if (f) {
      if (!fence) fence = f[1]
      else if (f[1] === fence) fence = null
      continue
    }
    if (fence) continue
    const h = ATX.exec(line)
    if (h) out.push(h[1].trim())
  }
  return out
}

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()

/**
 * Headings whose text changed between `before` and `after` (same position among
 * the unchanged ones). Ambiguous cases — the old text still exists, or the new
 * text already did — are left out, since links to them still resolve somewhere.
 */
export function headingRenames(before: string[], after: string[]): HeadingRename[] {
  // Longest common subsequence, then pair up equal-sized gaps between matches.
  const n = before.length
  const m = after.length
  const dp = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) dp[i][j] = before[i] === after[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
  const pairs: HeadingRename[] = []
  let i = 0
  let j = 0
  let gi = 0
  let gj = 0
  const flush = () => {
    if (i - gi === j - gj) for (let k = 0; k < i - gi; k++) pairs.push({ old: before[gi + k], new: after[gj + k] })
  }
  while (i < n && j < m) {
    if (before[i] === after[j]) {
      flush()
      i++
      j++
      gi = i
      gj = j
    } else if (dp[i + 1][j] >= dp[i][j + 1]) i++
    else j++
  }
  i = n
  j = m
  flush()
  const oldSet = new Set(after.map(norm))
  const newSet = new Set(before.map(norm))
  return pairs.filter((p) => norm(p.old) !== norm(p.new) && !oldSet.has(norm(p.old)) && !newSet.has(norm(p.new)))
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

/** The link markup with its heading part renamed, or null if it doesn't point at a renamed heading. */
export function retargetHeading(markup: string, renames: HeadingRename[]): string | null {
  const w = WIKI.exec(markup)
  if (w) {
    const r = renames.find((r) => norm(r.old) === norm(w[2]))
    return r ? w[1] + r.new + w[3] : null
  }
  const m = MD.exec(markup)
  if (m) {
    const anchor = m[2]
    for (const r of renames) {
      // GitHub-style slug (what Quire renders), or the heading text itself (Obsidian writes these).
      if (anchor === slugify(r.old)) return m[1] + slugify(r.new) + m[3]
      if (norm(decode(anchor)) === norm(r.old)) return m[1] + encodeDest(r.new) + m[3]
    }
  }
  return null
}

const LINKS = /!?\[\[[^\]\n]*\]\]|!?\[[^\]\n]*\]\([^)\n]*\)/g

/**
 * Rewrite a note's links to its own renamed headings: `[[#Old]]`, `[[This Note#Old]]`
 * and `[x](#old)`. `self` is the note's name (file name without extension).
 */
export function renameSelfLinks(text: string, renames: HeadingRename[], self: string): { text: string; count: number } {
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
              const next = retargetHeading(link, renames)
              if (!next) return link
              count++
              return next
            }),
      )
      .join('')
  })
  return { text: lines.join('\n'), count }
}
