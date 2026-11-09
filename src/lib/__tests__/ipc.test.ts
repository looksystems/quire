/// <reference types="node" />
// The app ↔ Rust contract (src/lib/ipc.ts) against the Rust commands themselves.
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { commands } from '../ipc'

const SRC = path.resolve(import.meta.dirname, '../../../src-tauri/src')
const read = (f: string) => fs.readFileSync(path.join(SRC, f), 'utf8')

/** Commands registered with `generate_handler!` in lib.rs. */
function registered(): string[] {
  const block = /generate_handler!\[([\s\S]*?)\]/.exec(read('lib.rs'))![1]
  return block
    .split(',')
    .map((s) => s.trim().split('::').pop()!)
    .filter(Boolean)
}

/** Each `#[tauri::command]` and the arguments the app sends it (camelCased; Tauri's own parameters left out). */
function signatures(): Map<string, string[]> {
  const out = new Map<string, string[]>()
  const injected = /\b(AppHandle|WebviewWindow|Window|State|Webview)\b/
  for (const f of fs.readdirSync(SRC).filter((f) => f.endsWith('.rs'))) {
    const re = /#\[tauri::command[^\]]*\]\s*(?:pub\s+)?(?:async\s+)?fn\s+(\w+)\s*(?:<[^>]*>)?\s*\(([^)]*)\)/g
    for (const m of read(f).matchAll(re)) {
      const params = m[2]
        .split(',')
        .map((p) => p.trim())
        .filter((p) => p && !injected.test(p.split(':')[1] ?? ''))
        .map((p) =>
          p
            .split(':')[0]
            .trim()
            .replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()),
        )
      out.set(m[1], params)
    }
  }
  return out
}

describe('the app ↔ Rust contract', () => {
  const declared = Object.keys(commands).sort()

  it('declares exactly the commands Rust registers', () => {
    expect(declared).toEqual(registered().sort())
  })

  it('names each command’s arguments as Rust does', () => {
    const rust = signatures()
    for (const [name, c] of Object.entries(commands)) {
      expect(rust.has(name), `${name} is a #[tauri::command]`).toBe(true)
      expect([...c.args].sort(), name).toEqual([...rust.get(name)!].sort())
    }
  })
})

describe('the app’s security policy', () => {
  it('lets every embedded player load (frame-src lists FRAME_ORIGINS)', async () => {
    const { FRAME_ORIGINS } = await import('../markdown/embeds')
    const conf = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../../../src-tauri/tauri.conf.json'), 'utf8'))
    const frameSrc: string = conf.app.security.csp['frame-src']
    for (const origin of FRAME_ORIGINS) expect(frameSrc.split(' '), origin).toContain(origin)
  })
})
