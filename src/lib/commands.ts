/**
 * Every command a window knows: what the command palette shows (label, group,
 * shortcut) and who runs it.
 *
 * - The native menu bar is built in Rust (`src-tauri/src/menu.rs`) and sends a
 *   command's id to the focused window; `src/lib/__tests__/commands.test.ts` keeps
 *   this table and that menu in step (ids and shortcuts).
 * - `native: true` commands are run by the Rust side (new windows, tabs, appearance,
 *   Settings…); the palette sends them back there. Every other command needs a
 *   handler in the window (`Handlers`), which the type system insists on.
 * - `palette: false` keeps menu-only commands (Undo, Save…) out of the palette.
 */

export type CommandGroup = 'File' | 'Concept' | 'Edit' | 'View' | 'Appearance' | 'Settings' | 'Go' | 'Window' | 'Help'

export interface CommandInfo {
  label: string
  group: CommandGroup
  /** As macOS shows it: ⌃⌥⇧⌘ then the key. */
  shortcut?: string
  native?: true
  palette?: false
}

const cmd = (group: CommandGroup, label: string, shortcut?: string, more: Partial<CommandInfo> = {}): CommandInfo => ({
  group,
  label,
  ...(shortcut ? { shortcut } : {}),
  ...more,
})
const native = { native: true } as const
const menuOnly = { palette: false } as const

/** In palette order. */
export const COMMANDS = {
  quick_open: cmd('File', 'Quick Open…', '⌘O'),
  open_file: cmd('File', 'Open File…', '⇧⌘O'),
  open_folder: cmd('File', 'Open Folder…', '⌥⌘O'),
  new_tab: cmd('File', 'New Tab', '⌘T'),
  new_window: { ...cmd('File', 'New Window', '⌘N'), ...native },
  new_note: cmd('File', 'New Note', '⌥⌘N'),
  new_folder: cmd('File', 'New Folder'),
  rename_note: cmd('File', 'Rename Note…'),
  move_note: cmd('File', 'Move Note To…'),
  new_concept: cmd('Concept', 'New Concept…'),
  okf_verify: cmd('Concept', 'Mark Verified'),
  okf_stable: cmd('Concept', 'Mark Stable'),
  okf_draft: cmd('Concept', 'Mark Draft'),
  okf_deprecated: cmd('Concept', 'Mark Deprecated'),
  okf_log: cmd('Concept', 'Add Log Entry'),
  okf_index: cmd('Concept', 'Update index.md Files…'),
  trash_note: cmd('File', 'Move Note to Trash'),
  print: cmd('File', 'Print…', '⌘P'),
  export_pdf: cmd('File', 'Export as PDF…'),
  export_html: cmd('File', 'Export as HTML…'),
  copy_rich: cmd('Edit', 'Copy Note as Rich Text', '⌥⇧⌘C'),
  copy_markdown: cmd('Edit', 'Copy Note as Markdown'),
  copy_context_note: cmd('Edit', 'Copy Note and Linked Notes as Context'),
  copy_context_related: cmd('Edit', 'Copy Note and Related Notes as Context'),
  copy_context_bundle: cmd('Edit', 'Copy Bundle as Context'),
  reveal: cmd('File', 'Reveal in Finder', '⌥⌘R'),
  open_external: cmd('File', 'Open in Default Editor', '⌘E'),
  close: cmd('File', 'Close Pane or Tab', '⌘W'),
  close_window: { ...cmd('File', 'Close Window', '⇧⌘W'), ...native },
  recent_clear: { ...cmd('File', 'Clear Recent Files'), ...native },
  find: cmd('Edit', 'Find in Note', '⌘F'),
  find_in_files: cmd('Edit', 'Find in Files', '⇧⌘F'),
  find_next: cmd('Edit', 'Find Next', '⌘G'),
  find_prev: cmd('Edit', 'Find Previous', '⇧⌘G'),
  toggle_sidebar: cmd('View', 'Toggle Sidebar', '⌘\\'),
  show_files: cmd('View', 'Show Files', '⇧⌘E'),
  show_problems: cmd('View', 'Show Problems', '⇧⌘M'),
  show_outline: cmd('View', 'Show Outline', '⇧⌘L'),
  split_right: cmd('View', 'Split Right', '⌘D'),
  split_down: cmd('View', 'Split Down', '⌥⌘D'),
  zoom_in: cmd('View', 'Zoom In', '⌘+'),
  zoom_out: cmd('View', 'Zoom Out', '⌘−'),
  zoom_reset: cmd('View', 'Actual Size', '⌘0'),
  toggle_source: cmd('View', 'Edit Markdown', '⌥⌘U'),
  toggle_graph: cmd('View', 'Graph View', '⌥⌘G'),
  toggle_width: cmd('View', 'Toggle Full Width', '⌥⌘W'),
  width_narrow: cmd('View', 'Page Width: Narrow'),
  width_medium: cmd('View', 'Page Width: Medium'),
  width_wide: cmd('View', 'Page Width: Wide'),
  width_full: cmd('View', 'Page Width: Full'),
  toggle_hidden: cmd('View', 'Show Hidden Files', '⇧⌘.'),
  reload: cmd('View', 'Reload', '⌘R'),
  appearance_system: { ...cmd('Appearance', 'Use System Setting'), ...native },
  appearance_light: { ...cmd('Appearance', 'Light'), ...native },
  appearance_dark: { ...cmd('Appearance', 'Dark'), ...native },
  appearance_toggle: { ...cmd('Appearance', 'Toggle Light/Dark', '⇧⌘D'), ...native },
  settings: { ...cmd('Settings', 'Open Settings…', '⌘,'), ...native },
  check_updates: { ...cmd('Settings', 'Check for Updates…'), ...native },
  make_default: cmd('Settings', 'Make Quire the Default Markdown App'),
  set_status: cmd('Settings', 'Status Bar'),
  set_lp_hover: cmd('Settings', 'Link Previews: On Hover'),
  set_lp_ql: cmd('Settings', 'Link Previews: Quick Look (Space)'),
  set_lp_off: cmd('Settings', 'Link Previews: Off'),
  set_wrap: cmd('Settings', 'Wrap Code'),
  set_autosave: cmd('Settings', 'Auto-save Edits'),
  set_lines: cmd('Settings', 'Code Line Numbers'),
  set_previews: cmd('Settings', 'Load Website Previews Automatically'),
  set_restore: cmd('Settings', 'Reopen Windows on Launch'),
  set_close_blank: cmd('Settings', 'Closing Last Pane: Keep Folder Open'),
  set_close_welcome: cmd('Settings', 'Closing Last Pane: Show Start Screen'),
  back: cmd('Go', 'Back', '⌘['),
  forward: cmd('Go', 'Forward', '⌘]'),
  focus_next_pane: cmd('Window', 'Focus Next Pane', '⌥⌘]'),
  focus_prev_pane: cmd('Window', 'Focus Previous Pane', '⌥⌘['),
  tab_next: { ...cmd('Window', 'Show Next Tab', '⇧⌘]'), ...native },
  tab_prev: { ...cmd('Window', 'Show Previous Tab', '⇧⌘['), ...native },
  tab_detach: { ...cmd('Window', 'Move Tab to New Window'), ...native },
  tab_merge: { ...cmd('Window', 'Merge All Windows'), ...native },
  tab_bar: { ...cmd('Window', 'Show Tab Bar', '⇧⌘T'), ...native },
  tab_overview: { ...cmd('Window', 'Show All Tabs', '⇧⌘\\'), ...native },

  // In the menu bar only.
  save: cmd('File', 'Save', '⌘S', menuOnly),
  undo: cmd('Edit', 'Undo', '⌘Z', menuOnly),
  redo: cmd('Edit', 'Redo', '⇧⌘Z', menuOnly),
  command_palette: cmd('View', 'Command Palette…', '⇧⌘P', menuOnly),
  link_previews_auto: { ...cmd('View', 'Load Link Previews Automatically', undefined, menuOnly), ...native },
  user_guide: { ...cmd('Help', 'Quire User Guide', undefined, menuOnly), ...native },
  quit: { ...cmd('File', 'Quit Quire', '⌘Q', menuOnly), ...native },
} satisfies Record<string, CommandInfo>

export type CommandId = keyof typeof COMMANDS
type NativeId = { [K in CommandId]: (typeof COMMANDS)[K] extends { native: true } ? K : never }[CommandId]
/** Commands the window runs itself. */
export type WindowCommandId = Exclude<CommandId, NativeId>

/** How the window runs each of its commands: every one must be here. */
export type Handlers = Record<WindowCommandId, () => unknown>

export const isCommand = (id: string): id is CommandId => Object.hasOwn(COMMANDS, id)
export const isNative = (id: CommandId): id is NativeId => 'native' in COMMANDS[id]

export interface PaletteEntry {
  id: CommandId
  group: CommandGroup
  label: string
  shortcut?: string
  checked?: boolean
  run: () => unknown
}

/**
 * The command palette's entries, in table order. `runNative` sends a command to the
 * Rust side; `checked` marks the ones that are on.
 */
export function paletteEntries(
  handlers: Handlers,
  runNative: (id: CommandId) => unknown,
  checked: Partial<Record<CommandId, boolean>> = {},
): PaletteEntry[] {
  return (Object.entries(COMMANDS) as [CommandId, CommandInfo][])
    .filter(([, c]) => c.palette !== false)
    .map(([id, c]) => ({
      id,
      group: c.group,
      label: c.label,
      shortcut: c.shortcut,
      checked: checked[id],
      run: isNative(id) ? () => runNative(id) : handlers[id as WindowCommandId],
    }))
}
