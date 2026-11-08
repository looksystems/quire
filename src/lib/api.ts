import { invoke } from '@tauri-apps/api/core'

export interface Entry {
  name: string
  path: string
  is_dir: boolean
}

export interface FileIndex {
  files: string[]
  truncated: boolean
}

export interface InitState {
  folder: string | null
  file: string | null
}

export const listDir = (path: string, showHidden: boolean) => invoke<Entry[]>('list_dir', { path, showHidden })

export const listFiles = (root: string, showHidden: boolean) => invoke<FileIndex>('list_files', { root, showHidden })

export const readText = (path: string) => invoke<string>('read_text', { path })

export const watchPaths = (root: string | null, files: string[]) => invoke<void>('watch_paths', { root, files })

export const openWindow = (opts: { folder?: string | null; file?: string | null; anchor?: string | null; tab: boolean; discover?: boolean }) =>
  invoke<void>('open_window', { folder: opts.folder ?? null, file: opts.file ?? null, anchor: opts.anchor ?? null, tab: opts.tab, discover: opts.discover ?? false })

export const setWindowEmpty = (empty: boolean) => invoke<void>('set_window_empty', { empty })

export const resolvePath = (path: string) => invoke<string>('resolve_path', { path })

/** The OKF bundle and git repository a folder (or a file's folder) is inside, if any. */
export const projectRoots = (path: string) => invoke<{ okf: string | null; git: string | null; vault: string | null }>('project_roots', { path })
export const pathKind = (path: string) => invoke<'dir' | 'file' | 'missing'>('path_kind', { path })

export type Appearance = 'system' | 'light' | 'dark'

export const getAppearance = () => invoke<Appearance>('get_appearance')

export const setAppearance = (mode: Appearance) => invoke<void>('set_appearance', { mode })

/** Reflect the chosen appearance on <html> so the CSS can follow it. */
export function applyAppearance(mode: Appearance) {
  if (mode === 'system') delete document.documentElement.dataset.theme
  else document.documentElement.dataset.theme = mode
}

export interface Recent {
  path: string
  kind: 'file' | 'folder'
}

export const getRecent = () => invoke<Recent[]>('get_recent')

export const addRecent = (path: string, kind: Recent['kind']) => invoke<void>('add_recent', { path, kind })

export const removeRecent = (path: string) => invoke<void>('remove_recent', { path })

export const clearRecent = () => invoke<void>('clear_recent')

/** Open a non-Markdown local file in its default app. */
export const openLocal = (path: string) => invoke<void>('open_local', { path })

/** Port of the loopback page that hosts YouTube's player (null outside the app). */
let embedPortPromise: Promise<number | null> | null = null
export const embedPort = () => (embedPortPromise ??= invoke<number | null>('embed_port').catch(() => null))

export interface LinkPreview {
  url: string
  title: string | null
  description: string | null
  image: string | null
  site_name: string | null
  icon: string | null
  theme_color: string | null
}

/** Fetch a website's preview (Open Graph etc.) through the app; null when it has none. */
export const fetchLinkPreview = (url: string) => invoke<LinkPreview | null>('fetch_link_preview', { url })

export const getLinkPreviewsAuto = () => invoke<boolean>('get_link_previews_auto').catch(() => false)

export const setLinkPreviewsAuto = (on: boolean) => invoke<void>('set_link_previews_auto', { on })

// ---------- settings ----------

export const getSettings = () => invoke<Record<string, unknown>>('get_settings').catch(() => ({}))

export const setSetting = (key: string, value: unknown) => invoke<void>('set_setting', { key, value })

export const openSettings = () => invoke<void>('open_settings')

/** Run a native menu command by id (used by the command palette). */
export const menuAction = (id: string) => invoke<void>('menu_action', { id })

export const filesModified = (paths: string[]) => invoke<(number | null)[]>('files_modified', { paths }).catch(() => paths.map(() => null))
export const fileModified = (path: string) => invoke<number | null>('file_modified', { path }).catch(() => null)

// ---------- find in files ----------

export interface SearchOpts {
  caseSensitive: boolean
  wholeWord: boolean
  regex: boolean
}

export interface LineMatch {
  line: number
  text: string
  /** [start, end) in `text`, JS string indices. */
  ranges: [number, number][]
}

export interface FileMatches {
  path: string
  matches: LineMatch[]
  total: number
}

export interface SearchResult {
  files: FileMatches[]
  total: number
  truncated: boolean
  searched: number
}

/** Null when a newer search superseded this one. */
export const searchFiles = (files: string[], query: string, opts: SearchOpts) =>
  invoke<SearchResult | null>('search_files', { files, query, opts })

// ---------- session ----------

export interface SessionState {
  root: string | null
  sidebar: { visible: boolean; mode: string }
  layout: import('./layout').LayoutNode
  panes: Record<string, { file: string | null; scroll: number; source?: boolean; graph?: boolean }>
  active: string
}

export const saveSession = (state: SessionState) => invoke<void>('save_session', { state })

export interface OEmbed {
  width: number | null
  height: number | null
  title: string | null
  thumbnail_url: string | null
}

/** Real dimensions/title of a YouTube, Vimeo, Loom or TikTok video (null if unknown). */
export const fetchOembed = (url: string) => invoke<OEmbed | null>('fetch_oembed', { url }).catch(() => null)

/** Show a local file in macOS Quick Look (for files Quire doesn't preview itself). */
export const quickLookFile = (path: string) => invoke<void>('quick_look_file', { path })

// ---------- print / export ----------

export const printWindow = () => invoke<void>('print_window')

export const exportPdf = (path: string) => invoke<void>('export_pdf', { path })

export const createNote = (dir: string, name?: string) => invoke<string>('create_note', { dir, name })
export const createFolder = (dir: string) => invoke<string>('create_folder', { dir })
export const renamePath = (path: string, name: string, dryRun = false) => invoke<string>('rename_path', { path, name, dryRun })
export const movePath = (path: string, dir: string) => invoke<string>('move_path', { path, dir })
/** Files in a folder on disk, hidden ones included (Finder's .DS_Store aside). */
export const folderStats = (path: string) => invoke<{ files: number; hidden: number }>('folder_stats', { path })
export const replaceInLines = (edits: { path: string; line: number; old: string; new: string }[]) =>
  invoke<string[]>('replace_in_lines', { edits })
export const saveAttachment = (dir: string, name: string, data: string) => invoke<string>('save_attachment', { dir, name, data })
export const importAttachment = (src: string, dir: string) => invoke<string>('import_attachment', { src, dir })
/** Returns where it went in the Trash (for undo), if known. */
export const trashPath = (path: string) => invoke<string | null>('trash_path', { path })
export const putBack = (from: string, to: string) => invoke<void>('put_back', { from, to })
/** Notes in this window with unsaved edits (marks the window edited; closing/quitting asks). */
export const setUnsaved = (files: string[], titles: string[]) => invoke<void>('set_unsaved', { files, titles })
export const writeTextFile = (path: string, contents: string) => invoke<void>('write_text_file', { path, contents })

// ---------- default app ----------

export interface DefaultAppStatus {
  isDefault: boolean
  /** App that currently opens Markdown files. */
  current: string | null
}

export const defaultAppStatus = () =>
  invoke<DefaultAppStatus>('default_app_status').catch((): DefaultAppStatus => ({ isDefault: true, current: null }))

export const makeDefaultApp = () => invoke<void>('make_default_app')

// ---------- updates ----------

export const checkForUpdates = () => invoke<void>('check_for_updates')

export const userName = () => invoke<string>('user_name').catch(() => '')
export const appVersion = () => invoke<string>('app_version').catch(() => '')

// ---------- links & tags index ----------

export interface Mention {
  /** Link target as written, or tag name (without #). */
  value: string
  line: number
  text: string
  start: number
  end: number
}

export interface NoteMeta {
  /** Raw YAML front matter, if the note has any. */
  front?: string
  path: string
  links: Mention[]
  tags: Mention[]
  /** Links to the note's own headings (`[[#Heading]]`, `[x](#id)`); `value` is the fragment. */
  anchors?: Mention[]
}

export const scanNotes = (files: string[]) => invoke<NoteMeta[]>('scan_notes', { files })
