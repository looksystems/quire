/**
 * Browser-only stand-in for the Tauri backend, used to drive the UI from a
 * regular browser during development. Loaded only when `import.meta.env.DEV`
 * and not running inside Tauri.
 */
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import { emit } from '@tauri-apps/api/event'

async function devfs(cmd: string, args: unknown) {
  const res = await fetch('/__devfs', { method: 'POST', body: JSON.stringify({ cmd, args }) })
  const json = await res.json()
  if (!json.ok) throw json.error
  return json.result
}

const params = new URLSearchParams(location.search)
if (params.get('view')) window.__QUIRE_VIEW__ = params.get('view')!
window.__QUIRE_INIT__ = { folder: params.get('folder'), file: params.get('file'), anchor: params.get('anchor') ?? undefined }
if (params.get('hideSidebar')) window.__QUIRE_INIT__.hideSidebar = true
if (params.get('discover')) window.__QUIRE_INIT__.discover = true
// Answers to questions asked while the page starts (tests).
if (params.get('answers')) (window as any).__messageQueue = JSON.parse(params.get('answers')!)
// /?restore=1 reopens the last state this tab saved (simulates relaunch).
if (params.get('restore')) window.__QUIRE_INIT__.session = JSON.parse(localStorage.getItem('mock:session') ?? 'null') ?? undefined

mockWindows('doc-0')
const internals = (window as any).__TAURI_INTERNALS__
mockIPC(
  async (cmd, payload: any) => {
    switch (cmd) {
      case 'list_dir':
      case 'list_files':
      case 'read_text':
      case 'create_note':
      case 'create_folder':
      case 'rename_path':
      case 'move_path':
      case 'folder_stats':
      case 'trash_path':
      case 'put_back':
      case 'replace_in_lines':
      case 'save_attachment':
      case 'import_attachment':
      case 'resolve_path':
      case 'path_kind':
      case 'files_modified':
      case 'project_roots':
        return devfs(cmd, payload)
      case 'open_window': {
        const q = new URLSearchParams()
        if (payload.folder) q.set('folder', payload.folder)
        if (payload.file) q.set('file', payload.file)
        if (payload.anchor) q.set('anchor', payload.anchor)
        if (payload.discover) q.set('discover', '1')
        ;(window as any).__lastOpenWindow = { ...payload }
        console.log('[mock] open_window', JSON.stringify(payload))
        window.open(`/?${q}`, '_blank')
        return null
      }
      case 'get_appearance':
        return localStorage.getItem('mock:appearance') ?? 'system'
      case 'set_appearance':
        localStorage.setItem('mock:appearance', payload.mode)
        setTimeout(() => emit('appearance-changed', payload.mode))
        return null
      case 'get_recent':
        return JSON.parse(localStorage.getItem('mock:recent') ?? '[]')
      case 'add_recent':
      case 'remove_recent':
      case 'clear_recent': {
        let list: { path: string; kind: string }[] = JSON.parse(localStorage.getItem('mock:recent') ?? '[]')
        list = list.filter((r) => r.path !== payload?.path)
        if (cmd === 'add_recent') list = [{ path: payload.path, kind: payload.kind }, ...list].slice(0, 15)
        if (cmd === 'clear_recent') list = []
        localStorage.setItem('mock:recent', JSON.stringify(list))
        setTimeout(() => emit('recent-changed', list))
        return null
      }
      case 'get_settings':
        return JSON.parse(localStorage.getItem('mock:settings') ?? '{}')
      case 'set_setting': {
        const all = JSON.parse(localStorage.getItem('mock:settings') ?? '{}')
        if (payload.value === null) delete all[payload.key]
        else all[payload.key] = payload.value
        localStorage.setItem('mock:settings', JSON.stringify(all))
        setTimeout(() => emit('settings-changed', all))
        return null
      }
      case 'open_settings':
        window.open('/?view=settings', '_blank')
        return null
      case 'menu_action':
        ;(window as any).__lastMenuAction = payload.id
        if (payload.id === 'settings') window.open('/?view=settings', '_blank')
        else setTimeout(() => emit('menu', payload.id))
        return null
      case 'file_modified':
        return Date.now() - 1000 * 60 * 42
      case 'save_session':
        ;(window as any).__lastSession = payload.state
        localStorage.setItem('mock:session', JSON.stringify(payload.state))
        return null
      case 'scan_notes':
        return devfs('scan_notes', payload)
      case 'search_files':
        return devfs('search_files', payload)
      case 'get_link_previews_auto':
        return localStorage.getItem('mock:previews') === 'auto'
      case 'set_link_previews_auto':
        localStorage.setItem('mock:previews', payload.on ? 'auto' : 'click')
        setTimeout(() => emit('link-previews-changed', payload.on))
        return null
      case 'fetch_link_preview': {
        await new Promise((r) => setTimeout(r, 300))
        const u = new URL(payload.url)
        if (u.hostname === 'example.com') return null
        return {
          url: payload.url,
          title: `${u.hostname.replace(/^www\./, '')} — a page with a fairly long title to test wrapping`,
          description: 'Mock preview from the dev shim. In the app this comes from the page’s Open Graph tags: title, description, image and site name.',
          image: 'https://placehold.co/400x400/png?text=og',
          site_name: u.hostname.replace(/^www\./, ''),
          icon: null,
          theme_color: '#1e2327',
        }
      }
      case 'user_name':
        return 'tester'
      case 'app_version':
        return '0.1.0'
      case 'check_for_updates':
        return null
      case 'default_app_status':
        return { isDefault: localStorage.getItem('mock:default') === '1', current: 'Obsidian' }
      case 'make_default_app':
        localStorage.setItem('mock:default', '1')
        return null
      case 'print_window':
      case 'export_pdf':
        ;(window as any).__lastExport = { cmd, payload }
        return null
      case 'write_text_file':
        ;(window as any).__lastExport = { cmd, payload }
        return devfs(cmd, payload)
      case 'set_unsaved':
        ;(window as any).__unsaved = payload.files
        return null
      case 'plugin:dialog|message': {
        const w = window as any
        w.__lastMessage = payload
        ;(w.__messages ??= []).push(payload)
        // Tests queue answers in __messageQueue; __nextMessage answers every question.
        return w.__messageQueue?.length ? w.__messageQueue.shift() : (w.__nextMessage ?? 'Cancel')
      }
      case 'plugin:dialog|save':
        return (window as any).__nextSave ?? null
      case 'quick_look_file':
      case 'open_local':
        console.log('[mock]', cmd, JSON.stringify(payload))
        ;(window as any).__lastOpener = { cmd, payload }
        return null
      case 'plugin:dialog|open':
        return (window as any).__nextDialog ?? null
      case 'plugin:menu|new':
        return [Math.floor(Math.random() * 1e6), 'ctx']
      case 'plugin:opener|open_url':
      case 'plugin:opener|open_path':
      case 'plugin:opener|reveal_item_in_dir':
        console.log('[mock]', cmd, JSON.stringify(payload))
        ;(window as any).__lastOpener = { cmd, payload }
        return null
      default:
        return null
    }
  },
  { shouldMockEvents: true },
)
internals.convertFileSrc = (p: string) => '/@fs' + encodeURI(p)

// Simulate native menu items: __mock.menu('find'), __mock.menu('quick_open') …
;(window as any).__mock = {
  menu: (id: string) => emit('menu', id),
  fileChanged: (path: string) => emit('fs:file-changed', path),
  treeChanged: () => emit('fs:tree-changed'),
  /** A Finder drag at window point (x, y): type is 'enter' | 'over' | 'drop' | 'leave'. */
  drag: (type: string, paths: string[], x: number, y: number) =>
    emit(`tauri://drag-${type}`, { paths, position: { x: x * devicePixelRatio, y: y * devicePixelRatio } }),
}
