
/** Reactive state for one document pane; outlives the component that renders it. */
export class PaneState {
  readonly id: string
  file = $state<string | null>(null)
  error = $state<string | null>(null)
  loading = $state(false)
  /** Edited in this pane and not saved yet. */
  dirty = $state(false)
  /** Bumped on every edit (for things that follow unsaved text, like Problems). */
  edits = $state(0)
  outline = $state<OutlineItem[]>([])
  activeHeading = $state<string | null>(null)
  canBack = $state(false)
  canForward = $state(false)
  /** Showing the raw Markdown instead of the rendered note. */
  source = $state(false)
  /** Showing the graph of notes, links and tags instead of a note. */
  graph = $state(false)

  history: { path: string; scroll: number }[] = []
  historyIndex = -1

  constructor(id: string) {
    this.id = id
  }

  syncHistoryFlags() {
    this.canBack = this.historyIndex > 0
    this.canForward = this.historyIndex < this.history.length - 1
  }
}

/** Last scroll position per note, for this window (returning to a note resumes there). */
export const lastScroll = new Map<string, number>()

/** A heading in the outline. */
export interface OutlineItem {
  level: number
  text: string
  id: string
}

export type OpenWhere = 'here' | 'tab' | 'window' | 'right' | 'down'
/** What a pane's Copy button copies. */
export type CopyWhat = 'markdown' | 'rich' | 'context' | 'related'
