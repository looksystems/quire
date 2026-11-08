declare module 'markdown-it-task-lists' {
  import type { MarkdownIt } from 'markdown-it'
  const plugin: (md: MarkdownIt, opts?: { enabled?: boolean; label?: boolean; labelAfter?: boolean }) => void
  export default plugin
}

declare module 'markdown-it-mark' {
  import type { MarkdownIt } from 'markdown-it'
  const plugin: (md: MarkdownIt) => void
  export default plugin
}

interface Window {
  __QUIRE_INIT__?: {
    folder: string | null
    file: string | null
    appearance?: 'system' | 'light' | 'dark'
    anchor?: string
    /** Saved window state when restoring a session (see SessionState in api.ts). */
    session?: unknown
    /** Opened as a single file from Finder / the command line. */
    hideSidebar?: boolean
    discover?: boolean
  }
  /** Which UI this window shows ('settings' for the Settings window). */
  __QUIRE_VIEW__?: string
}

declare module 'markdown-it-footnote' {
  import type { MarkdownIt } from 'markdown-it'
  const plugin: (md: MarkdownIt) => void
  export default plugin
}
