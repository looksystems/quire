/**
 * The contract between the app and its Rust side: every command, the names of its
 * arguments, their types and what it returns. `call()` is the only way in, so a
 * wrong name, a missing argument or a mistyped result is a type error here rather
 * than a runtime surprise.
 *
 * Kept honest from both ends:
 * - `src/lib/__tests__/ipc.test.ts` checks the names and argument names against the
 *   Rust commands (`src-tauri/src`, registered in `lib.rs`);
 * - the browser stand-in (`src/dev/tauri-mock.ts`) must handle every command here.
 *
 * Argument names are as the app sends them: Tauri maps `showHidden` to `show_hidden`.
 */
import { invoke, type InvokeArgs } from '@tauri-apps/api/core'
import type { LayoutNode } from './layout.ts'

// ---------- shapes that cross the boundary ----------

export interface Entry {
  name: string
  path: string
  is_dir: boolean
}

export interface FileIndex {
  files: string[]
  truncated: boolean
}

export type Appearance = 'system' | 'light' | 'dark'

export interface Recent {
  path: string
  kind: 'file' | 'folder'
}

/** The OKF bundle, git repository and Obsidian vault a folder (or a file's folder) is inside. */
export interface ProjectRoots {
  okf: string | null
  git: string | null
  vault: string | null
}

export interface LinkPreview {
  url: string
  title: string | null
  description: string | null
  image: string | null
  site_name: string | null
  icon: string | null
  theme_color: string | null
}

export interface OEmbed {
  width: number | null
  height: number | null
  title: string | null
  thumbnail_url: string | null
}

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

export interface SessionState {
  root: string | null
  sidebar: { visible: boolean; mode: string }
  layout: LayoutNode
  panes: Record<string, { file: string | null; scroll: number; source?: boolean; graph?: boolean }>
  active: string
}

export interface DefaultAppStatus {
  isDefault: boolean
  /** App that currently opens Markdown files. */
  current: string | null
}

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

/** One line to change in a file: `old` must still be what's on that line. */
export interface LineEdit {
  path: string
  line: number
  old: string
  new: string
}

// ---------- the commands ----------

/** A command's arguments (`void`: none) and result, as types; `args` names them at runtime. */
export interface Command<A, R> {
  args: (keyof A)[]
  /** Never set: carries the types. */
  readonly types?: { args: A; result: R }
}

type None = Record<never, never>
const command = <A extends object = None, R = void>(...args: (keyof A & string)[]): Command<A, R> => ({ args })

type Path = { path: string }

export const commands = {
  // files and folders
  list_dir: command<{ path: string; showHidden: boolean }, Entry[]>('path', 'showHidden'),
  list_files: command<{ root: string; showHidden: boolean }, FileIndex>('root', 'showHidden'),
  read_text: command<Path, string>('path'),
  resolve_path: command<Path, string>('path'),
  path_kind: command<Path, 'dir' | 'file' | 'missing'>('path'),
  project_roots: command<Path, ProjectRoots>('path'),
  file_modified: command<Path, number | null>('path'),
  files_modified: command<{ paths: string[] }, (number | null)[]>('paths'),
  folder_stats: command<Path, { files: number; hidden: number }>('path'),
  watch_paths: command<{ root: string | null; files: string[] }>('root', 'files'),
  scan_notes: command<{ files: string[] }, NoteMeta[]>('files'),
  /** Null when a newer search superseded this one. */
  search_files: command<{ files: string[]; query: string; opts: SearchOpts }, SearchResult | null>('files', 'query', 'opts'),

  // changing files
  create_note: command<{ dir: string; name?: string }, string>('dir', 'name'),
  create_folder: command<{ dir: string }, string>('dir'),
  rename_path: command<{ path: string; name: string; dryRun?: boolean }, string>('path', 'name', 'dryRun'),
  move_path: command<{ path: string; dir: string }, string>('path', 'dir'),
  /** Returns where it went in the Trash (for undo), if known. */
  trash_path: command<Path, string | null>('path'),
  put_back: command<{ from: string; to: string }>('from', 'to'),
  /** The files changed. */
  replace_in_lines: command<{ edits: LineEdit[] }, string[]>('edits'),
  save_attachment: command<{ dir: string; name: string; data: string }, string>('dir', 'name', 'data'),
  import_attachment: command<{ src: string; dir: string }, string>('src', 'dir'),
  write_text_file: command<{ path: string; contents: string }>('path', 'contents'),

  // windows
  open_window: command<{ folder: string | null; file: string | null; anchor: string | null; tab: boolean; discover: boolean }>(
    'folder',
    'file',
    'anchor',
    'tab',
    'discover',
  ),
  set_window_empty: command<{ empty: boolean }>('empty'),
  set_unsaved: command<{ files: string[]; titles: string[] }>('files', 'titles'),
  save_session: command<{ state: SessionState }>('state'),
  menu_action: command<{ id: string }>('id'),
  print_window: command(),
  export_pdf: command<Path>('path'),

  // other apps
  open_local: command<Path>('path'),
  quick_look_file: command<Path>('path'),
  default_app_status: command<None, DefaultAppStatus>(),
  make_default_app: command(),

  // preferences and app state
  get_appearance: command<None, Appearance>(),
  set_appearance: command<{ mode: Appearance }>('mode'),
  get_settings: command<None, Record<string, unknown>>(),
  set_setting: command<{ key: string; value: unknown }>('key', 'value'),
  open_settings: command(),
  get_recent: command<None, Recent[]>(),
  add_recent: command<{ path: string; kind: Recent['kind'] }>('path', 'kind'),
  remove_recent: command<Path>('path'),
  clear_recent: command(),
  user_name: command<None, string>(),
  app_version: command<None, string>(),
  check_for_updates: command(),

  // the web
  embed_port: command<None, number | null>(),
  get_link_previews_auto: command<None, boolean>(),
  set_link_previews_auto: command<{ on: boolean }>('on'),
  fetch_link_preview: command<{ url: string }, LinkPreview | null>('url'),
  fetch_oembed: command<{ url: string }, OEmbed | null>('url'),
}

export type Commands = typeof commands
export type CommandName = keyof Commands
export type ArgsOf<K extends CommandName> = NonNullable<Commands[K]['types']>['args']
export type ResultOf<K extends CommandName> = NonNullable<Commands[K]['types']>['result']

/** Run a Rust command. Rejects with the command's error message (a string). */
export function call<K extends CommandName>(cmd: K, ...[args]: keyof ArgsOf<K> extends never ? [] : [ArgsOf<K>]): Promise<ResultOf<K>> {
  return invoke<ResultOf<K>>(cmd, args as InvokeArgs | undefined)
}
