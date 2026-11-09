/**
 * One Quire window: its parts, how they're wired together, and its commands.
 *
 * App.svelte creates one (`createWindow()`, which also shares it with components through
 * context) and draws it; everything a window does lives in the parts below, each a
 * class with one job. They reach each other through the window (`this.w.panes`…).
 */
import { getContext, setContext, tick } from 'svelte'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { listen } from '@tauri-apps/api/event'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import {
  applyAppearance,
  getAppearance,
  getLinkPreviewsAuto,
  makeDefaultApp,
  menuAction,
  openLocal,
  openSettings,
  openWindow,
  readText,
  replaceInLines,
  setLinkPreviewsAuto,
  setUnsaved,
  setWindowEmpty,
  trashPath,
  watchPaths,
  writeTextFile,
  type Appearance,
  type LineMatch,
  type Mention,
  type Recent,
} from '../api'
import { isCommand, isNative, paletteEntries, type Handlers, type PaletteEntry } from '../commands'
import { FileEdits } from '../edits'
import { linkLabel } from '../notes.svelte'
import { basename } from '../paths'
import { settings, type PageWidth } from '../settings.svelte'
import { titles } from '../titles.svelte'
import { entryFor, FileActions } from './files.svelte'
import { OkfActions } from './okf.svelte'
import { Opener } from './opener.svelte'
import { Panes } from './panes.svelte'
import { ProblemsController } from './problems.svelte'
import { asIs, RootOffers } from './roots.svelte'
import { isSession, Session } from './session.svelte'
import { Share } from './share'
import { TagActions } from './tags.svelte'
import { Toasts } from './toasts.svelte'
import { WindowUi } from './ui.svelte'
import { Workspace } from './workspace.svelte'

/** What Rust sends a window to open (Finder, the Dock, `open -a Quire …`). */
interface OpenRequest {
  folder: string | null
  file: string | null
  hideSidebar?: boolean
  discover?: boolean
}

export class QuireWindow {
  readonly native = getCurrentWebviewWindow()
  readonly toasts = new Toasts()
  readonly notify = this.toasts.notify
  readonly ui = new WindowUi()
  readonly opener: Opener = new Opener(this)
  readonly workspace = new Workspace((folder) => this.opener.remember(folder, 'folder'))
  readonly panes: Panes = new Panes(this)
  /** Changes Quire makes to files for you, and ⌘Z for them. */
  readonly edits = new FileEdits({
    read: readText,
    write: writeTextFile,
    remove: async (path) => void (await trashPath(path)),
    replaceLines: replaceInLines,
    isDirty: (path) => this.panes.isDirty(path),
    changed: async (paths) => {
      await this.panes.rerender(paths)
      await this.workspace.refresh()
    },
  })
  readonly roots: RootOffers = new RootOffers(this)
  readonly files: FileActions = new FileActions(this)
  readonly tags: TagActions = new TagActions(this)
  readonly okf: OkfActions = new OkfActions(this)
  readonly problems: ProblemsController = new ProblemsController(this)
  readonly share: Share = new Share(this)
  readonly session: Session = new Session(this)

  /** Nothing open: the start screen. */
  isEmpty = $derived(!this.workspace.root && this.panes.openFiles.length === 0)

  constructor() {
    $effect(() => {
      const file = this.panes.active?.file
      const { opened } = this.workspace
      void this.native.setTitle(file ? titles.of(file) : opened ? basename(opened) : 'Quire')
    })
    $effect(() => void setWindowEmpty(this.isEmpty))
    $effect(() => void watchPaths(this.workspace.root, this.panes.openFiles))
    // Tell Rust which notes have unsaved edits (the window's edited dot; closing and quitting ask).
    let unsaved = ''
    $effect(() => {
      const files = this.panes.dirtyFiles()
      const key = files.join('\n')
      if (key === unsaved) return
      unsaved = key
      void setUnsaved(
        files,
        files.map((f) => titles.own(f)),
      ).catch(() => {})
    })
  }

  // ---------- things several parts do ----------

  /** Close the window's folder (back to the start screen). */
  async closeFolder() {
    await this.workspace.open(null)
    this.workspace.search.query = ''
    this.workspace.search.result = null
  }

  /** A larger folder than the one asked for was opened: show the sidebar (a file from Finder starts without). */
  widened(from: string, to: string) {
    if (to !== from) this.ui.showSidebar('files')
  }

  /** Take back the last change to your files (`undo`), or do it again (`redo`). */
  async undo(dir: 'undo' | 'redo' = 'undo') {
    this.toasts.clear()
    try {
      const label = await this.edits[dir]()
      if (!label) return this.notify(`Nothing to ${dir}`)
      await this.workspace.refresh()
      this.notify(`${dir === 'undo' ? 'Undid' : 'Redid'} ${label}`)
    } catch (e) {
      const { label, error } = e as { label: string; error: unknown }
      this.notify(`Couldn’t ${dir} ${label}: ${error}`)
    }
  }

  /** Edit › Undo / Redo: typing in a field or the editor, otherwise the last change to your files. */
  async undoRedo(dir: 'undo' | 'redo') {
    const el = document.activeElement as HTMLElement | null
    if (el?.closest('.cm-editor')) {
      for (const id of this.panes.order) if (this.panes.views[id]?.editorHistory(dir)) return
    }
    if (el && (el.matches('input, textarea') || el.isContentEditable)) return void document.execCommand(dir)
    await this.undo(dir)
  }

  /** A Find in Files result: open the note at the match. */
  openSearchMatch = async (path: string, m: LineMatch, nth: number, e: MouseEvent) => {
    const [a, b] = m.ranges[0] ?? [0, 0]
    const text = m.text.slice(a, b)
    if (!(await this.panes.openFromClick(path, e))) return
    if (text) await this.panes.view().revealText(text, m.text, nth, m.line)
  }

  /** A backlink: open the note it comes from, at the link. */
  openBacklink = async (from: string, m: Mention, e: MouseEvent) => {
    if (!(await this.panes.openFromClick(from, e))) return
    const label = linkLabel(m.text.slice(m.start, m.end))
    if (label) await this.panes.view().revealText(label, m.text, 0, m.line)
  }

  // ---------- commands (src/lib/commands.ts) ----------

  /** Run a command from the menu bar, the palette or a button. */
  command = (id: string) => {
    if (isCommand(id) && !isNative(id)) return this.handlers[id]()
  }

  readonly handlers: Handlers = this.#handlers()

  #handlers(): Handlers {
    const { ui, panes, workspace, opener, files, okf, share, problems } = this
    const notify = this.notify
    const copyFailed = (e: unknown) => notify(`Copy failed: ${e}`)
    const exportFailed = (e: unknown) => notify(`Export failed: ${e}`)
    const width = (w: PageWidth) => () => settings.set('pageWidth', w)
    const toggle = (key: 'statusBar' | 'codeWrap' | 'autoSave' | 'codeLineNumbers' | 'restoreSession') => () => settings.set(key, !settings.current[key])
    const activeFile = () => panes.active.file
    const activeEntry = () => (activeFile() ? entryFor(activeFile()!) : null)
    const context = (related: boolean) => () => {
      const note = activeFile()
      return note ? share.copyContext({ note, related }).catch(copyFailed) : notify('Open a note first')
    }
    return {
      // File
      new_tab: () => openWindow({ folder: workspace.opened, tab: true }),
      open_file: () => opener.chooseFile(),
      open_folder: () => opener.chooseFolder(),
      // No folder to search: ⌘O opens a file, as in other apps.
      quick_open: () => (workspace.root ? (ui.quickOpen = true) : opener.chooseFile()),
      new_note: () => files.newNote(),
      new_folder: () => files.newFolder(),
      rename_note: () => activeFile() && files.startRename(activeFile()!),
      move_note: () => activeEntry() && files.chooseMoveTarget(activeEntry()!),
      trash_note: () => activeEntry() && files.trash(activeEntry()!),
      save: () => panes.view()?.save(),
      print: () => share.print(),
      export_pdf: () => share.exportPdf().catch(exportFailed),
      export_html: () => share.exportHtml().catch(exportFailed),
      reveal: () => {
        const target = activeFile() ?? workspace.opened
        if (target) return revealItemInDir(target)
      },
      open_external: () => activeFile() && openLocal(activeFile()!),
      close: async () => {
        if (!(await panes.close(panes.activeId))) await this.native.close()
      },

      // Concept (OKF)
      new_concept: () => {
        okf.newConceptDir = files.newNoteDir()
        if (!okf.newConceptDir) notify('Open a folder first')
      },
      okf_verify: () => okf.markVerified(),
      okf_stable: () => okf.markStatus('stable'),
      okf_draft: () => okf.markStatus('draft'),
      okf_deprecated: () => okf.markStatus('deprecated'),
      okf_log: () => okf.logEntry(),
      okf_index: () => okf.updateIndexes(),

      // Edit
      undo: () => this.undoRedo('undo'),
      redo: () => this.undoRedo('redo'),
      copy_rich: () => share.copyRich().catch(copyFailed),
      copy_markdown: () => share.copyMarkdown().catch(copyFailed),
      copy_context_note: context(false),
      copy_context_related: context(true),
      copy_context_bundle: () => share.copyContext('bundle').catch(copyFailed),
      find: () => panes.view().openFind(),
      find_next: () => panes.view().findNext(1),
      find_prev: () => panes.view().findNext(-1),
      find_in_files: () => {
        if (!workspace.root) return
        const { search } = workspace
        const sel = window.getSelection()?.toString().trim()
        if (sel && !sel.includes('\n') && sel.length < 200) {
          search.query = sel
          void search.run()
        }
        ui.showSidebar('search')
        search.focusRequest++
      },

      // View
      command_palette: async () => {
        ui.paletteLinkPreviews = await getLinkPreviewsAuto()
        ui.quickOpen = false
        ui.palette = true
      },
      split_right: () => panes.split('right'),
      split_down: () => panes.split('down'),
      toggle_sidebar: () => (ui.sidebarVisible = !ui.sidebarVisible),
      show_files: () => ui.showSidebar('files'),
      show_outline: () => ui.showSidebar('outline'),
      show_problems: () => {
        ui.showSidebar('problems')
        void problems.check()
      },
      zoom_in: () => ui.zoomBy(0.1),
      zoom_out: () => ui.zoomBy(-0.1),
      zoom_reset: () => (ui.zoom = 1),
      toggle_source: () => panes.view()?.toggleSource(),
      toggle_graph: () => workspace.root && panes.view()?.toggleGraph(),
      toggle_width: () => ui.toggleFullWidth(),
      width_narrow: width('narrow'),
      width_medium: width('medium'),
      width_wide: width('wide'),
      width_full: width('full'),
      toggle_hidden: () => workspace.toggleHidden(),
      reload: async () => {
        await workspace.changedOnDisk(0)
        await panes.rerenderAll()
      },

      // Go, Window
      back: () => panes.view().go(-1),
      forward: () => panes.view().go(1),
      focus_next_pane: () => panes.focusNext(1),
      focus_prev_pane: () => panes.focusNext(-1),

      // Settings (from the palette)
      make_default: () =>
        makeDefaultApp().then(
          () => notify('Quire now opens Markdown files'),
          (e) => notify(String(e)),
        ),
      set_status: toggle('statusBar'),
      set_lp_hover: () => settings.set('linkPreview', 'hover'),
      set_lp_ql: () => settings.set('linkPreview', 'quicklook'),
      set_lp_off: () => settings.set('linkPreview', 'off'),
      set_wrap: toggle('codeWrap'),
      set_autosave: toggle('autoSave'),
      set_lines: toggle('codeLineNumbers'),
      set_previews: () => setLinkPreviewsAuto(!ui.paletteLinkPreviews),
      set_restore: toggle('restoreSession'),
      set_close_blank: () => settings.set('closeLastPane', 'blank'),
      set_close_welcome: () => settings.set('closeLastPane', 'welcome'),
    }
  }

  /** The command palette's entries, with the toggles that are on checked. */
  paletteEntries(): PaletteEntry[] {
    const s = settings.current
    const { ui, panes, workspace } = this
    const w = s.pageWidth
    return paletteEntries(this.handlers, (id) => (id === 'settings' ? openSettings() : menuAction(id)), {
      toggle_source: panes.active?.source,
      toggle_graph: panes.active?.graph,
      toggle_width: !ui.readable,
      width_narrow: w === 'narrow',
      width_medium: w === 'medium',
      width_wide: w === 'wide',
      width_full: w === 'full',
      toggle_hidden: workspace.tree.showHidden,
      appearance_system: ui.appearance === 'system',
      appearance_light: ui.appearance === 'light',
      appearance_dark: ui.appearance === 'dark',
      set_status: s.statusBar,
      set_lp_hover: s.linkPreview === 'hover',
      set_lp_ql: s.linkPreview === 'quicklook',
      set_lp_off: s.linkPreview === 'off',
      set_wrap: s.codeWrap,
      set_autosave: s.autoSave,
      set_lines: s.codeLineNumbers,
      set_previews: ui.paletteLinkPreviews,
      set_restore: s.restoreSession,
      set_close_blank: s.closeLastPane === 'blank',
      set_close_welcome: s.closeLastPane === 'welcome',
    })
  }

  // ---------- starting up, and what Rust tells the window ----------

  /** Listen to the native side; returns the way to stop. */
  listen(): () => void {
    const { native, panes, workspace, ui, opener } = this
    const unlisten = [
      native.listen<string>('menu', (e) => void this.command(e.payload)),
      native.listen('app:save-all', () => {
        for (const id of panes.order) void panes.views[id]?.flushSave()
      }),
      native.listen<OpenRequest>('open-path', async (e) => {
        if (e.payload.hideSidebar) ui.hideSidebarForFile()
        await this.#open(e.payload)
      }),
      native.listen<string>('fs:file-changed', (e) => void panes.rerender([e.payload])),
      native.listen('fs:tree-changed', () => void workspace.changedOnDisk()),
      listen<Recent[]>('recent-changed', (e) => {
        opener.recent = e.payload
      }),
      // Turning automatic previews on loads any cards still showing "Show preview".
      listen<boolean>('link-previews-changed', () => {
        for (const id of panes.order) panes.views[id]?.refreshPreviews()
      }),
      listen<Appearance>('appearance-changed', (e) => {
        ui.appearance = e.payload
        applyAppearance(e.payload)
      }),
      getCurrentWebview().onDragDropEvent((e) => {
        const p = e.payload
        if (p.type === 'leave') return void (ui.dragging = false)
        // Over a note being edited, files are linked into it instead of opened.
        const r = window.devicePixelRatio || 1
        const [x, y] = [p.position.x / r, p.position.y / r]
        const pane = panes.order.find((id) => panes.views[id]?.dragOver(x, y))
        if (p.type !== 'drop') return void (ui.dragging = !pane)
        ui.dragging = false
        if (pane) void panes.views[pane].dropPaths(p.paths, x, y)
        else void opener.drop(p.paths)
      }),
    ]
    // Scroll positions are part of the session too.
    document.addEventListener('scroll', this.session.save, true)
    return () => {
      document.removeEventListener('scroll', this.session.save, true)
      unlisten.forEach((p) => p.then((fn) => fn()))
    }
  }

  /** Open what the window was created with: a saved session, or a folder and file. */
  async start() {
    void this.opener.loadRecent()
    void getAppearance().then((a) => {
      this.ui.appearance = a
      applyAppearance(a)
    })
    const init = window.__QUIRE_INIT__
    try {
      if (isSession(init?.session)) await this.session.restore(init.session)
      else await this.#open({ folder: init?.folder ?? null, file: init?.file ?? null, discover: init?.discover }, init?.anchor)
    } finally {
      this.session.started()
    }
  }

  async #open(r: OpenRequest, anchor?: string) {
    if (r.folder) await this.roots.openHere(r.folder, r.discover ? await this.roots.discover(r.folder) : asIs(r.folder))
    await tick()
    if (r.file) await this.panes.view().load(r.file, { anchor })
    else await this.opener.openIndex()
  }
}

declare global {
  interface Window {
    /** Development builds only: the window, for the end-to-end tests. */
    __quire?: QuireWindow
  }
}

const KEY = Symbol('quire-window')

/** Create this window's parts and share them with every component below (call from App). */
export function createWindow(): QuireWindow {
  return setContext(KEY, new QuireWindow())
}

/** This window, from any component inside App. */
export function useWindow(): QuireWindow {
  return getContext<QuireWindow>(KEY)
}
