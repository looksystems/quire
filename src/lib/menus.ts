/** Native pop-up menus (right-click menus, the Copy button), built from plain items. */
import { Menu } from '@tauri-apps/api/menu'

export type MenuItem = { id: string; text: string; enabled?: boolean; action?: () => unknown } | { item: 'Separator' }

export const separator: MenuItem = { item: 'Separator' }

/** Show a native menu at the pointer. */
export async function popupMenu(items: MenuItem[]): Promise<void> {
  // Menu.new() swaps each `action` for an IPC channel in place, so tests get a copy
  // (window.__mock.lastMenu, in the browser stand-in) they can choose from.
  if (import.meta.env.DEV && window.__mock) window.__mock.lastMenu = items.map((i) => ({ ...i }))
  const menu = await Menu.new({ items })
  await menu.popup()
}
