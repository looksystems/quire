/**
 * What to call a note in the UI: its front-matter `title` (OKF, Jekyll, Hugo…) when
 * Settings › Reading › Note titles is on, else its file name. The app plugs in the
 * note index; components just ask `titles.of(path)`.
 */
import { basename, dirname, displayName } from './paths'

class Titles {
  /** A note's front-matter title, if it has one (reactive: reads the note index). */
  lookup = $state<((path: string) => string | undefined) | null>(null)

  /** Title, else an index.md by its folder's name, else the file name. */
  of(path: string): string {
    const t = this.lookup?.(path)
    if (t) return t
    if (this.lookup && /(^|\/)index\.md$/i.test(path)) return basename(dirname(path)) || displayName(path)
    return displayName(path)
  }

  /** Title, else the file name (where the folder is already shown, like the file tree). */
  own(path: string): string {
    return this.lookup?.(path) || displayName(path)
  }
}

export const titles = new Titles()
