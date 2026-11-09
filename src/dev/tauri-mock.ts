/**
 * Browser-only stand-in for the Tauri backend, so the real interface runs in a normal
 * browser (development, and the end-to-end tests). Loaded only in dev, outside Tauri.
 *
 * - Every command in the contract (`src/lib/ipc.ts`) has a handler below; the type
 *   system insists. File system commands go to the dev server (`src/dev/devfs.ts`),
 *   which works on real files.
 * - `window.__mock` is the one place tests reach in: simulated events, answers to
 *   questions, and what the app last asked for (see `MockHooks`).
 */
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import { emit } from '@tauri-apps/api/event'
import type { ArgsOf, CommandName, ResultOf } from '../lib/ipc'
import type { MenuItem } from '../lib/menus'

export interface MockHooks {
  // ---- simulate what the native side would send ----
  /** A native menu item chosen: `menu('find')`. */
  menu(id: string): void
  fileChanged(path: string): void
  treeChanged(): void
  /** A Finder drag at window point (x, y). */
  drag(type: 'enter' | 'over' | 'drop' | 'leave', paths: string[], x: number, y: number): void

  // ---- questions (native message dialogs) ----
  /** Answers to the next questions, in order; then `defaultAnswer`. */
  answers: string[]
  defaultAnswer: string
  /** Every question asked, oldest first. */
  asked: { title?: string; message?: string; [k: string]: unknown }[]
  /** What the next Save / Open dialog returns. */
  nextSave: string | null
  nextOpen: string | string[] | null

  // ---- what the app last did ----
  lastMenu?: MenuItem[]
  lastMenuAction?: string
  lastOpenWindow?: ArgsOf<'open_window'>
  lastOpener?: { cmd: string; args: unknown }
  lastExport?: { cmd: string; args: unknown }
  lastSession?: unknown
  unsaved?: string[]
}

declare global {
  interface Window {
    __mock?: MockHooks
  }
}

// ---------- window setup (from the URL) ----------

const params = new URLSearchParams(location.search)
if (params.get('view')) window.__QUIRE_VIEW__ = params.get('view')!
window.__QUIRE_INIT__ = { folder: params.get('folder'), file: params.get('file'), anchor: params.get('anchor') ?? undefined }
if (params.get('hideSidebar')) window.__QUIRE_INIT__.hideSidebar = true
if (params.get('discover')) window.__QUIRE_INIT__.discover = true
// /?restore=1 reopens the last state this tab saved (simulates relaunch).
if (params.get('restore')) window.__QUIRE_INIT__.session = JSON.parse(localStorage.getItem('mock:session') ?? 'null') ?? undefined

const hooks: MockHooks = {
  menu: (id) => void emit('menu', id),
  fileChanged: (path) => void emit('fs:file-changed', path),
  treeChanged: () => void emit('fs:tree-changed'),
  drag: (type, paths, x, y) => void emit(`tauri://drag-${type}`, { paths, position: { x: x * devicePixelRatio, y: y * devicePixelRatio } }),
  // ?answers=[…] answers questions asked while the page starts.
  answers: params.get('answers') ? JSON.parse(params.get('answers')!) : [],
  defaultAnswer: 'Cancel',
  asked: [],
  nextSave: null,
  nextOpen: null,
}
window.__mock = hooks

// ---------- helpers ----------

/** A file system command, run by the dev server on real files. */
async function devfs(cmd: string, args: unknown) {
  const res = await fetch('/__devfs', { method: 'POST', body: JSON.stringify({ cmd, args }) })
  const json = await res.json()
  if (!json.ok) throw json.error
  return json.result
}

const stored = <T>(key: string, fallback: T): T => JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback
const store = (key: string, v: unknown) => localStorage.setItem(key, JSON.stringify(v))
/** Emit after the command has returned, as the native side does. */
const later = (event: string, payload?: unknown) => setTimeout(() => void emit(event, payload))

function updateRecent(change: (list: { path: string; kind: string }[]) => { path: string; kind: string }[]) {
  const list = change(stored('mock:recent', []))
  store('mock:recent', list)
  later('recent-changed', list)
}

// ---------- every command in the contract ----------

type Handlers = { [K in CommandName]: (args: ArgsOf<K>) => ResultOf<K> | Promise<ResultOf<K>> }
const fs =
  <K extends CommandName>(cmd: K) =>
  (args: ArgsOf<K>) =>
    devfs(cmd, args) as Promise<ResultOf<K>>

const handlers: Handlers = {
  // files and folders (real files, through the dev server)
  list_dir: fs('list_dir'),
  list_files: fs('list_files'),
  read_text: fs('read_text'),
  resolve_path: fs('resolve_path'),
  path_kind: fs('path_kind'),
  project_roots: fs('project_roots'),
  file_modified: () => Date.now() - 1000 * 60 * 42,
  files_modified: fs('files_modified'),
  folder_stats: fs('folder_stats'),
  watch_paths: () => {},
  scan_notes: fs('scan_notes'),
  search_files: fs('search_files'),

  // changing files
  create_note: fs('create_note'),
  create_folder: fs('create_folder'),
  rename_path: fs('rename_path'),
  move_path: fs('move_path'),
  trash_path: fs('trash_path'),
  put_back: fs('put_back'),
  replace_in_lines: fs('replace_in_lines'),
  save_attachment: fs('save_attachment'),
  import_attachment: fs('import_attachment'),
  write_text_file: (args) => {
    hooks.lastExport = { cmd: 'write_text_file', args }
    return devfs('write_text_file', args)
  },

  // windows
  open_window: (args) => {
    hooks.lastOpenWindow = args
    const q = new URLSearchParams()
    if (args.folder) q.set('folder', args.folder)
    if (args.file) q.set('file', args.file)
    if (args.anchor) q.set('anchor', args.anchor)
    if (args.discover) q.set('discover', '1')
    window.open(`/?${q}`, '_blank')
  },
  set_window_empty: () => {},
  set_unsaved: ({ files }) => void (hooks.unsaved = files),
  save_session: ({ state }) => {
    hooks.lastSession = state
    store('mock:session', state)
  },
  menu_action: ({ id }) => {
    hooks.lastMenuAction = id
    if (id === 'settings') window.open('/?view=settings', '_blank')
    else later('menu', id)
  },
  print_window: () => void (hooks.lastExport = { cmd: 'print_window', args: {} }),
  export_pdf: (args) => void (hooks.lastExport = { cmd: 'export_pdf', args }),

  // other apps
  open_local: (args) => void (hooks.lastOpener = { cmd: 'open_local', args }),
  quick_look_file: (args) => void (hooks.lastOpener = { cmd: 'quick_look_file', args }),
  default_app_status: () => ({ isDefault: localStorage.getItem('mock:default') === '1', current: 'Obsidian' }),
  make_default_app: () => localStorage.setItem('mock:default', '1'),

  // preferences and app state
  get_appearance: () => stored('mock:appearance', 'system'),
  set_appearance: ({ mode }) => {
    store('mock:appearance', mode)
    later('appearance-changed', mode)
  },
  get_settings: () => stored('mock:settings', {}),
  set_setting: ({ key, value }) => {
    const all: Record<string, unknown> = stored('mock:settings', {})
    if (value === null) delete all[key]
    else all[key] = value
    store('mock:settings', all)
    later('settings-changed', all)
  },
  open_settings: () => void window.open('/?view=settings', '_blank'),
  get_recent: () => stored('mock:recent', []),
  add_recent: ({ path, kind }) => updateRecent((list) => [{ path, kind }, ...list.filter((r) => r.path !== path)].slice(0, 15)),
  remove_recent: ({ path }) => updateRecent((list) => list.filter((r) => r.path !== path)),
  clear_recent: () => updateRecent(() => []),
  user_name: () => 'tester',
  app_version: () => '0.1.0',
  check_for_updates: () => {},

  // the web
  embed_port: () => null,
  get_link_previews_auto: () => localStorage.getItem('mock:previews') === 'auto',
  set_link_previews_auto: ({ on }) => {
    localStorage.setItem('mock:previews', on ? 'auto' : 'click')
    later('link-previews-changed', on)
  },
  fetch_link_preview: async ({ url }) => {
    await new Promise((r) => setTimeout(r, 300))
    const host = new URL(url).hostname.replace(/^www\./, '')
    if (host === 'example.com') return null
    return {
      url,
      title: `${host} — a page with a fairly long title to test wrapping`,
      description: 'Mock preview from the dev shim. In the app this comes from the page’s Open Graph tags: title, description, image and site name.',
      image: 'https://placehold.co/400x400/png?text=og',
      site_name: host,
      icon: null,
      theme_color: '#1e2327',
    }
  },
  fetch_oembed: () => null,
}

// ---------- Tauri's own plugins ----------

const plugins: Record<string, (args: unknown) => unknown> = {
  'plugin:dialog|message': (args) => {
    hooks.asked.push(args as MockHooks['asked'][number])
    return hooks.answers.length ? hooks.answers.shift() : hooks.defaultAnswer
  },
  'plugin:dialog|save': () => hooks.nextSave,
  'plugin:dialog|open': () => hooks.nextOpen,
  'plugin:menu|new': () => [Math.floor(Math.random() * 1e6), 'ctx'],
  'plugin:opener|open_url': (args) => void (hooks.lastOpener = { cmd: 'open_url', args }),
  'plugin:opener|open_path': (args) => void (hooks.lastOpener = { cmd: 'open_path', args }),
  'plugin:opener|reveal_item_in_dir': (args) => void (hooks.lastOpener = { cmd: 'reveal_item_in_dir', args }),
}

mockWindows('doc-0')
mockIPC(
  async (cmd, args) => {
    const handler = (handlers as unknown as Record<string, (args: unknown) => unknown>)[cmd] ?? plugins[cmd]
    if (handler) return (await handler(args)) ?? null
    // Menu plumbing and the like need no answer; anything else is worth knowing about.
    if (!cmd.startsWith('plugin:')) console.warn(`[mock] no handler for "${cmd}"`)
    return null
  },
  { shouldMockEvents: true },
)
window.__TAURI_INTERNALS__!.convertFileSrc = (p: string) => '/@fs' + encodeURI(p)
