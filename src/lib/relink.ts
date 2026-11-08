/**
 * Rewriting links when a note moves (rename), keeping each link's style:
 * `[[Name#heading|alias]]` stays a wikilink (by name, or by path if it had one),
 * `[text](../dir/Name.md#x)` stays a relative (or root-absolute) Markdown link.
 */
import { dirname, extname, isUnder, relative, stem } from './paths'
import type { Mention } from './api'

const WIKI = /^(!?\[\[)([^\]|#\n]*)((?:#[^\]|\n]*)?(?:\|[^\]\n]*)?\]\])$/
const MD = /^(!?\[[^\]\n]*\]\(\s*)(<?)([^)\s>]+|[^)>]+(?=>))(>?)((?:\s+"[^"]*")?\s*\))$/

/** Path from directory `from` to `to` (both absolute). */
export function relPath(from: string, to: string): string {
  const a = from.split('/').filter(Boolean)
  const b = to.split('/').filter(Boolean)
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  const up = a.slice(i).map(() => '..')
  return [...up, ...b.slice(i)].join('/') || '.'
}

/**
 * The link markup pointing at `newPath` instead (it pointed at the note now at `newPath`),
 * written from note `from`. Null if it doesn't need to change.
 */
export function retarget(
  markup: string,
  from: string,
  newPath: string,
  root: string | null,
  /** How a wikilink target resolves (to check a bare name isn't taken by another note). */
  resolve?: (target: string, from: string) => string | null,
  /** What `/` means in a Markdown link (an OKF bundle's top folder); default `root`. */
  linkRoot: string | null = root,
): string | null {
  const w = WIKI.exec(markup)
  if (w) {
    const target = w[2]
    const hadExt = !!extname(target)
    const byPath = target.includes('/')
    let next = byPath && root && isUnder(newPath, root) ? relative(root, newPath) : newPath.slice(newPath.lastIndexOf('/') + 1)
    if (!hadExt) next = byPath ? next.replace(/\.[^./]+$/, '') : stem(newPath)
    if (target.startsWith('/') && byPath) next = '/' + next
    // Another note has that name: link by path so it can't be ambiguous.
    if (!byPath && resolve && root && isUnder(newPath, root) && resolve(next, from) !== newPath) {
      next = relative(root, newPath)
      if (!hadExt) next = next.replace(/\.[^./]+$/, '')
    }
    return next === target.trim() ? null : w[1] + next + w[3]
  }
  const m = MD.exec(markup)
  if (m) {
    const raw = m[3]
    const hash = raw.indexOf('#')
    const anchor = hash >= 0 ? raw.slice(hash) : ''
    const angled = m[2] === '<'
    const absolute = raw.startsWith('/') && !!linkRoot && isUnder(newPath, linkRoot)
    let path = absolute ? '/' + relative(linkRoot, newPath) : relPath(dirname(from), newPath)
    const old = hash >= 0 ? raw.slice(0, hash) : raw
    if (old.startsWith('./') && !path.startsWith('.')) path = './' + path
    if (!extname(safeDecode(old))) path = path.replace(/\.(md|markdown)$/i, '')
    // Unbracketed destinations can't contain spaces; keep the encoding style it had.
    if (!angled) path = encodeDest(path)
    const next = path + anchor
    return next === raw ? null : m[1] + m[2] + next + m[4] + m[5]
  }
  return null
}

/** Escape what can't appear in an unbracketed link destination. */
export function encodeDest(path: string): string {
  return path.replace(/[%\s()#?<>]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'))
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

export interface LinkRef {
  /** The note the link is in. */
  from: string
  /** Where it points (resolved). */
  to: string
  mention: Mention
}

export interface LineEdit {
  path: string
  line: number
  old: string
  new: string
}

/** `p` after `from` (a file or folder) moves to `to`. */
export function mover(from: string, to: string) {
  return (p: string) => (p === from ? to : isUnder(p, from) ? to + p.slice(from.length) : p)
}

/**
 * The edits that keep links working once `from` has moved to `to`: links pointing
 * into it, and relative links inside it pointing out. Edits name the notes' new paths.
 */
export function planEdits(
  links: LinkRef[],
  from: string,
  to: string,
  root: string | null,
  resolve?: (target: string, from: string) => string | null,
  /** The top folder `/`-links in a note mean (by the note's current path). */
  linkRootOf?: (note: string) => string | null,
): LineEdit[] {
  const map = mover(from, to)
  // The index still has the old paths: resolve there, then follow the move.
  const after = resolve && ((t: string, f: string) => {
    const r = resolve(t, f)
    return r && map(r)
  })
  const edits: LineEdit[] = []
  const seen = new Set<string>()
  for (const l of links) {
    const m = l.mention
    if (m.end <= m.start) continue
    const markup = m.text.slice(m.start, m.end)
    const path = map(l.from)
    const next = retarget(markup, path, map(l.to), root, after, linkRootOf ? (linkRootOf(l.from) ?? root) : root)
    if (!next) continue
    const key = `${path}\n${m.line}\n${markup}`
    if (seen.has(key)) continue
    seen.add(key)
    edits.push({ path, line: m.line, old: markup, new: next })
  }
  return edits
}
