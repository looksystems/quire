/**
 * Writing a link from one note to another (link completion, notes dragged into the
 * editor, pasted images): a wikilink, or a Markdown link where those are wanted
 * (Settings › Editing › Insert links as; OKF bundles have no wikilinks).
 */
import { encodeDest, relPath } from './relink'
import { dirname, isImage, isMarkdown, isUnder, relative, stem } from './paths'

export interface LinkingContext {
  /** The note the link goes in. */
  from: string
  /** The folder the window works in. */
  root: string | null
  /** Markdown links rather than wikilinks. */
  markdown: boolean
  /** The OKF bundle the note is in (links go from its top), if any. */
  bundle: string | null
  title(path: string): string
  /** A note by name, as wikilinks find it. */
  resolve(name: string): string | null
}

const escapeLabel = (s: string) => s.replace(/([[\]])/g, '\\$1')

/** A relative Markdown link to any file; an image is embedded. */
export function fileLink(from: string, path: string, alt = stem(path)): string {
  const dest = encodeDest(relPath(dirname(from), path))
  return isImage(path) ? `![${alt}](${dest})` : `[${alt}](${dest})`
}

/**
 * `[Title](/path.md#anchor)` from the OKF bundle's top (the spec's recommended form),
 * or relative outside a bundle; null when wikilinks are wanted.
 */
export function markdownNoteLink(ctx: LinkingContext, path: string, anchor?: string, text?: string): string | null {
  if (!ctx.markdown) return null
  const label = escapeLabel(text ?? ctx.title(path))
  if (path === ctx.from && anchor) return `[${label}](#${anchor})`
  const dest = ctx.bundle && isUnder(path, ctx.bundle) ? '/' + relative(ctx.bundle, path) : relPath(dirname(ctx.from), path)
  return `[${label}](${encodeDest(dest)}${anchor ? '#' + anchor : ''})`
}

/** The link for a note or file dropped into the editor: `[[Name]]` (by path if the name is taken), or Markdown. */
export function linkFor(ctx: LinkingContext, path: string): string {
  if (!isMarkdown(path)) return fileLink(ctx.from, path)
  const md = markdownNoteLink(ctx, path)
  if (md) return md
  const name = stem(path)
  if (!ctx.root || ctx.resolve(name) === path) return `[[${name}]]`
  return `[[${relative(ctx.root, path).replace(/\.[^./]+$/, '')}]]`
}
