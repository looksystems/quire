/**
 * The "world" each scenario runs in: a fresh copy of a test vault in a temporary
 * folder, and the app open in a browser page. The app talks to a stand-in for the
 * Tauri backend (src/dev/tauri-mock.ts) that reads and writes those real files.
 */
import { expect, type Page } from '@playwright/test'
import { createBdd, test as base } from 'playwright-bdd'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { MockHooks } from '../../src/dev/tauri-mock'
import type { Settings } from '../../src/lib/settings.svelte'

const ROOT = path.resolve(import.meta.dirname, '../..')

/** Vaults a scenario can start from. */
export const VAULTS: Record<string, string> = {
  basic: 'e2e/fixtures/basic',
  okf: 'samples/okf',
  problems: 'e2e/fixtures/problems',
}

/** Menu items by their label, as scenarios name them. */
export const MENU: Record<string, string> = {
  Save: 'save',
  'Edit Markdown': 'toggle_source',
  Undo: 'undo',
  Redo: 'redo',
  'New Note': 'new_note',
  'Move to Trash': 'trash_note',
  'Find in Files': 'find_in_files',
  'Show Files': 'show_files',
  'Show Problems': 'show_problems',
  'Copy Note and Linked Notes as Context': 'copy_context_note',
  'Copy Bundle as Context': 'copy_context_bundle',
  'Copy Note and Related Notes as Context': 'copy_context_related',
  'Graph View': 'toggle_graph',
  'New Concept…': 'new_concept',
  'Mark Verified': 'okf_verify',
  'Mark Stable': 'okf_stable',
  'Mark Draft': 'okf_draft',
  'Mark Deprecated': 'okf_deprecated',
  'Add Log Entry': 'okf_log',
  'Update index.md Files…': 'okf_index',
  'Toggle Full Width': 'toggle_width',
  'Page Width: Narrow': 'width_narrow',
  'Page Width: Medium': 'width_medium',
  'Page Width: Wide': 'width_wide',
  'Page Width: Full': 'width_full',
  'Split Right': 'split_right',
  'Split Down': 'split_down',
  Close: 'close',
}

export class World {
  vault = ''
  /** Answers queued before the page has loaded, handed over as it opens. */
  answers: string[] = []

  constructor(readonly page: Page) {}

  /** A path inside the vault. */
  abs(rel: string): string {
    return path.join(this.vault, rel)
  }

  read(rel: string): string {
    return fs.readFileSync(this.abs(rel), 'utf8')
  }

  exists(rel: string): boolean {
    return fs.existsSync(this.abs(rel))
  }

  mkdir(rel: string) {
    fs.mkdirSync(this.abs(rel), { recursive: true })
  }

  useVault(name: string) {
    const src = VAULTS[name]
    if (!src) throw new Error(`No vault "${name}" (known: ${Object.keys(VAULTS).join(', ')})`)
    // realpath: macOS's temp folder is a symlink, and the app works with real paths.
    // In a folder of its own, named after the vault (as questions name it).
    const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `quire-e2e-${name}-`)))
    this.vault = path.join(base, name)
    fs.cpSync(path.join(ROOT, src), this.vault, { recursive: true })
  }

  /** Open the vault with `rel` showing, and wait for the link/tag index. */
  async open(rel: string, opts: { fromFinder?: boolean } = {}) {
    const file = this.abs(rel)
    // From Finder the window starts on the file's folder, and looks for a larger one.
    const q = new URLSearchParams(opts.fromFinder ? { folder: path.dirname(file), file, discover: '1' } : { folder: this.vault, file })
    if (this.answers.length) q.set('answers', JSON.stringify(this.answers.splice(0)))
    await this.page.goto(`/?${q}`)
    await expect(this.page.locator('.doc-area:not(.hidden) .markdown-body')).toBeVisible()
    // The test browser's clipboard outlives a page: start each scenario with it empty.
    await this.page.evaluate(() => navigator.clipboard.writeText('')).catch(() => {})
    await this.settle()
  }

  /** Let async work (rendering, indexing, file writes) finish. */
  async settle(ms = 400) {
    await this.page.waitForTimeout(ms)
  }

  /** Choose a menu item (as the native menu would send it). */
  async menu(label: string) {
    const id = MENU[label]
    if (!id) throw new Error(`No menu item "${label}" in e2e/steps/world.ts`)
    await this.page.evaluate((id) => (window as any).__TAURI_INTERNALS__.invoke('menu_action', { id }), id)
    await this.settle()
  }

  /** Read or change the browser stand-in's hooks (window.__mock, see src/dev/tauri-mock.ts). */
  async mock<T, A = undefined>(fn: (m: MockHooks, arg: A) => T, arg?: A): Promise<T> {
    const hooks = await this.page.evaluateHandle(() => window.__mock!)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (await hooks.evaluate(fn as any, arg)) as T
  }

  /** Change a setting, as Settings would. */
  async setting<K extends keyof Settings>(key: K, value: Settings[K]) {
    await this.page.evaluate(
      async ([key, value]) => {
        // The same module instance the app uses (Vite serves it once per URL).
        const url = '/src/lib/settings.svelte.ts'
        const { settings } = await import(/* @vite-ignore */ url)
        await settings.set(key, value)
      },
      [key, value] as const,
    )
    await this.settle(600)
  }

  /** Choose an item from the native pop-up menu the app last showed (by its text). */
  async chooseFromMenu(text: string) {
    await expect.poll(() => this.mock((m) => !!m.lastMenu)).toBe(true)
    const ok = await this.mock((m, text) => {
      const item = m.lastMenu!.find((i) => 'text' in i && i.text === text)
      if (!item || !('text' in item) || item.enabled === false || !item.action) return false
      item.action()
      return true
    }, text)
    expect(ok, `"${text}" in the menu`).toBe(true)
    await this.settle()
  }

  /** What's on the clipboard. */
  clipboard(): Promise<string> {
    return this.page.evaluate(() => navigator.clipboard.readText())
  }

  /** Call one of the app's dev-only file operations (window.__files). */
  async files(name: string, ...args: unknown[]) {
    await this.page.evaluate(([name, args]) => (window as any).__files[name as string](...(args as unknown[])), [name, args] as const)
    await this.settle()
  }

  /** The source editor's CodeMirror view, evaluated in the page. */
  async editor<T>(fn: (view: any, arg: any) => T, arg?: unknown): Promise<T> {
    return this.page.evaluate(
      ([src, arg]) => {
        const view = (document.querySelector('.source-editor') as any)?.__view
        if (!view) throw new Error('The editor is not open')
        return new Function('view', 'arg', `return (${src})(view, arg)`)(view, arg)
      },
      [fn.toString(), arg] as const,
    )
  }
}

export const test = base.extend<{ world: World }>({
  world: async ({ page }, use) => {
    const world = new World(page)
    await use(world)
    if (world.vault) fs.rmSync(path.dirname(world.vault), { recursive: true, force: true })
  },
})

export const { Given, When, Then } = createBdd(test)
export { expect }
