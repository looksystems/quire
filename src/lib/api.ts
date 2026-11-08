/**
 * The app's Rust side, as friendly functions: names, defaults and fallbacks over the
 * typed contract in `./ipc` (which is where commands and their shapes are declared).
 */
import { call } from './ipc'
import type { Appearance, DefaultAppStatus, LineEdit, Recent, SearchOpts, SessionState } from './ipc'

export type * from './ipc'

/** What the window was opened with (set by Rust before the page loads). */
export interface InitState {
  folder: string | null
  file: string | null
}

// ---------- files and folders ----------

export const listDir = (path: string, showHidden: boolean) => call('list_dir', { path, showHidden })
export const listFiles = (root: string, showHidden: boolean) => call('list_files', { root, showHidden })
export const readText = (path: string) => call('read_text', { path })
export const resolvePath = (path: string) => call('resolve_path', { path })
export const pathKind = (path: string) => call('path_kind', { path })
/** The OKF bundle, git repository and Obsidian vault a folder (or a file's folder) is inside. */
export const projectRoots = (path: string) => call('project_roots', { path })
export const fileModified = (path: string) => call('file_modified', { path }).catch(() => null)
export const filesModified = (paths: string[]) => call('files_modified', { paths }).catch(() => paths.map(() => null))
/** Files in a folder on disk, hidden ones included (Finder's .DS_Store aside). */
export const folderStats = (path: string) => call('folder_stats', { path })
export const watchPaths = (root: string | null, files: string[]) => call('watch_paths', { root, files })
export const scanNotes = (files: string[]) => call('scan_notes', { files })
/** Null when a newer search superseded this one. */
export const searchFiles = (files: string[], query: string, opts: SearchOpts) => call('search_files', { files, query, opts })

// ---------- changing files ----------

export const createNote = (dir: string, name?: string) => call('create_note', { dir, name })
export const createFolder = (dir: string) => call('create_folder', { dir })
export const renamePath = (path: string, name: string, dryRun = false) => call('rename_path', { path, name, dryRun })
export const movePath = (path: string, dir: string) => call('move_path', { path, dir })
/** Returns where it went in the Trash (for undo), if known. */
export const trashPath = (path: string) => call('trash_path', { path })
export const putBack = (from: string, to: string) => call('put_back', { from, to })
export const replaceInLines = (edits: LineEdit[]) => call('replace_in_lines', { edits })
export const saveAttachment = (dir: string, name: string, data: string) => call('save_attachment', { dir, name, data })
export const importAttachment = (src: string, dir: string) => call('import_attachment', { src, dir })
export const writeTextFile = (path: string, contents: string) => call('write_text_file', { path, contents })

// ---------- windows ----------

export const openWindow = (opts: { folder?: string | null; file?: string | null; anchor?: string | null; tab: boolean; discover?: boolean }) =>
  call('open_window', { folder: opts.folder ?? null, file: opts.file ?? null, anchor: opts.anchor ?? null, tab: opts.tab, discover: opts.discover ?? false })
export const setWindowEmpty = (empty: boolean) => call('set_window_empty', { empty })
/** Notes in this window with unsaved edits (marks the window edited; closing/quitting asks). */
export const setUnsaved = (files: string[], titles: string[]) => call('set_unsaved', { files, titles })
export const saveSession = (state: SessionState) => call('save_session', { state })
/** Run a native menu command by id (used by the command palette). */
export const menuAction = (id: string) => call('menu_action', { id })
export const printWindow = () => call('print_window')
export const exportPdf = (path: string) => call('export_pdf', { path })

// ---------- other apps ----------

/** Open a non-Markdown local file in its default app. */
export const openLocal = (path: string) => call('open_local', { path })
/** Show a local file in macOS Quick Look (for files Quire doesn't preview itself). */
export const quickLookFile = (path: string) => call('quick_look_file', { path })
export const defaultAppStatus = () => call('default_app_status').catch((): DefaultAppStatus => ({ isDefault: true, current: null }))
export const makeDefaultApp = () => call('make_default_app')

// ---------- preferences and app state ----------

export const getAppearance = () => call('get_appearance')
export const setAppearance = (mode: Appearance) => call('set_appearance', { mode })

/** Reflect the chosen appearance on <html> so the CSS can follow it. */
export function applyAppearance(mode: Appearance) {
  if (mode === 'system') delete document.documentElement.dataset.theme
  else document.documentElement.dataset.theme = mode
}

export const getSettings = () => call('get_settings').catch(() => ({}))
export const setSetting = (key: string, value: unknown) => call('set_setting', { key, value })
export const openSettings = () => call('open_settings')
export const getRecent = () => call('get_recent')
export const addRecent = (path: string, kind: Recent['kind']) => call('add_recent', { path, kind })
export const removeRecent = (path: string) => call('remove_recent', { path })
export const clearRecent = () => call('clear_recent')
export const userName = () => call('user_name').catch(() => '')
export const appVersion = () => call('app_version').catch(() => '')
export const checkForUpdates = () => call('check_for_updates')

// ---------- the web ----------

/** Port of the loopback page that hosts YouTube's player (null outside the app). */
let embedPortPromise: Promise<number | null> | null = null
export const embedPort = () => (embedPortPromise ??= call('embed_port').catch(() => null))
export const getLinkPreviewsAuto = () => call('get_link_previews_auto').catch(() => false)
export const setLinkPreviewsAuto = (on: boolean) => call('set_link_previews_auto', { on })
/** Fetch a website's preview (Open Graph etc.) through the app; null when it has none. */
export const fetchLinkPreview = (url: string) => call('fetch_link_preview', { url })
/** Real dimensions/title of a YouTube, Vimeo, Loom or TikTok video (null if unknown). */
export const fetchOembed = (url: string) => call('fetch_oembed', { url }).catch(() => null)
