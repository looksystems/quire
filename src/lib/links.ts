/** What a clicked link leads to: a note (and heading), a file, a web page, or nothing. */
import { dirname, extname, isMarkdown, join } from './paths'

/** A link clicked in a note, as the viewer sees it (⌘: new tab, ⌥: split). */
export type LinkAction =
  | { kind: 'doc'; path: string; anchor?: string; newTab: boolean; split: boolean }
  | { kind: 'local'; target: string; anchor?: string; newTab: boolean; split: boolean }
  | { kind: 'external'; url: string }
  | { kind: 'anchor'; anchor: string }
  | { kind: 'unresolved'; name: string }

export type Target =
  { kind: 'external'; url: string } | { kind: 'doc'; path: string; anchor?: string } | { kind: 'file'; path: string } | { kind: 'unresolved'; name: string }

/** What resolving needs to know about the folder. */
export interface LinkContext {
  /** The folder the window works in. */
  root: string | null
  /** Every file in it. */
  has(path: string): boolean
  /** A note by name or path, as wikilinks find it. */
  resolve(target: string, from: string): string | null
  /** The OKF bundle a note is in, if any. */
  bundleRoot(path: string): string | null
}

/**
 * Turn a clicked link in the note `from` into something to open: relative paths,
 * `/`-paths from the bundle's top (OKF), front-matter paths and bare note names.
 */
export function resolveLink(a: LinkAction, from: string | null, ctx: LinkContext): Target | null {
  switch (a.kind) {
    case 'external':
      return { kind: 'external', url: a.url }
    case 'unresolved':
      return { kind: 'unresolved', name: a.name }
    case 'anchor':
      return from ? { kind: 'doc', path: from, anchor: a.anchor } : null
    case 'doc':
      return { kind: 'doc', path: a.path, anchor: a.anchor }
  }
  const t = a.target
  if (!t) return from && a.anchor ? { kind: 'doc', path: from, anchor: a.anchor } : null
  const { root } = ctx
  const base = from ? dirname(from) : (root ?? '/')
  let path = t.startsWith('/') ? t : join(base, t)
  if (t.startsWith('/') && root && !ctx.has(path)) {
    // `/x.md` means "from the top of the bundle" (OKF), or of the open folder.
    const bundle = from ? ctx.bundleRoot(from) : null
    const hit = [bundle, root]
      .filter((r): r is string => !!r)
      .map((r) => join(r, t))
      .find((p) => ctx.has(p))
    if (hit) path = hit
  }
  // Front matter paths like `policies/x.md` are often meant from the bundle's top (OKF §6.2).
  if (!t.startsWith('/') && !t.startsWith('.') && root && from && !ctx.has(path)) {
    const bundle = ctx.bundleRoot(from)
    if (bundle && ctx.has(join(bundle, t))) path = join(bundle, t)
  }
  if (!extname(path)) {
    const guess = ctx.resolve(t, from ?? path)
    if (guess) path = guess
    else if (ctx.has(path + '.md')) path = path + '.md'
  }
  return isMarkdown(path) ? { kind: 'doc', path, anchor: a.anchor } : { kind: 'file', path }
}
