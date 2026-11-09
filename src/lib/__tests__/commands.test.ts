/// <reference types="node" />
// The command table (src/lib/commands.ts) against the native menu bar (src-tauri/src/menu.rs).
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { COMMANDS, isCommand } from '../commands'

const menu = fs.readFileSync(path.resolve(import.meta.dirname, '../../../src-tauri/src/menu.rs'), 'utf8')

/** `item(app, "id", "Label", Some("CmdOrCtrl+Shift+F"))` → id and accelerator. */
const items = [...menu.matchAll(/item\(app, "(\w+)", "[^"]*", (?:Some\("([^"]+)"\)|None)\)/g)].map((m) => ({ id: m[1], accel: m[2]?.replaceAll('\\\\', '\\') }))

/** "CmdOrCtrl+Alt+Shift+C" as macOS shows it: "⌥⇧⌘C". */
function symbols(accel: string): string {
  const parts = accel.split('+')
  const key = parts.pop()!
  const mods = new Set(parts)
  const keys: Record<string, string> = { '=': '+', '-': '−' }
  return (
    (mods.has('Ctrl') ? '⌃' : '') +
    (mods.has('Alt') ? '⌥' : '') +
    (mods.has('Shift') ? '⇧' : '') +
    (mods.has('CmdOrCtrl') ? '⌘' : '') +
    (keys[key] ?? key.toUpperCase())
  )
}

describe('the command table and the menu bar', () => {
  it('knows every command in the menu bar', () => {
    const missing = items.map((i) => i.id).filter((id) => !isCommand(id))
    expect(missing).toEqual([])
    // Built separately in menu.rs: appearance choices, link previews, Clear Recent.
    for (const id of ['appearance_system', 'appearance_light', 'appearance_dark', 'link_previews_auto', 'recent_clear']) expect(isCommand(id), id).toBe(true)
  })

  it('shows the menu’s shortcuts', () => {
    for (const { id, accel } of items) {
      const info = COMMANDS[id as keyof typeof COMMANDS]
      expect(info.shortcut, id).toBe(accel ? symbols(accel) : undefined)
    }
  })
})
