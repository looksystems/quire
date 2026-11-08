/**
 * Opening something inside a larger folder (an OKF bundle, an Obsidian vault, a git
 * repository): what's found, what's offered in the banner, and remembering the answer
 * (Settings › Windows › Open the whole bundle or repository).
 */
import { tick } from 'svelte'
import { projectRoots } from '../api'
import { isUnder } from '../paths'
import { settings } from '../settings.svelte'
import { getPref, setPref } from './prefs'
import type { QuireWindow } from './window.svelte'

export type EnclosingKind = 'bundle' | 'vault' | 'repository'
export interface Enclosing {
  kind: EnclosingKind
  path: string
}

/** What to open for a folder, and the larger folders still to offer. */
export interface Discovery {
  folder: string
  offer: Enclosing[]
}

export const ENCLOSING: Record<EnclosingKind, { the: string; name: string; noun: string }> = {
  bundle: { the: 'the OKF bundle', name: 'Bundle', noun: 'bundle' },
  vault: { the: 'the Obsidian vault', name: 'Vault', noun: 'vault' },
  repository: { the: 'the repository', name: 'Repository', noun: 'repository' },
}

/** "Not now": not offered again in this window (session storage lasts as long as it). */
const LATER = 'quire:rootLater'
function later(): Set<string> {
  try {
    return new Set(JSON.parse(sessionStorage.getItem(LATER) ?? '[]') as string[])
  } catch {
    return new Set()
  }
}

/** Just open `base`, offering nothing. */
export const asIs = (base: string): Discovery => ({ folder: base, offer: [] })

export class RootOffers {
  /** The banner: `base` is the folder opened, `options` the larger ones around it. */
  offer = $state<{ base: string; options: Enclosing[] } | null>(null)
  /** Shown only while the folder it's about is open. */
  get shown() {
    return this.offer && this.offer.base === this.w.workspace.opened ? this.offer : null
  }

  constructor(private w: QuireWindow) {}

  /**
   * The folder to open for `base` (a folder, or a file's folder), and the larger ones
   * to offer (nearest first). Opens `base` unless told otherwise before.
   */
  async discover(base: string): Promise<Discovery> {
    const mode = settings.current.openEnclosing
    if (mode === 'never') return asIs(base)
    const found = await projectRoots(base).catch(() => null)
    const options: Enclosing[] = []
    // One per folder (a bundle before a vault before a repository), nearest first.
    for (const [kind, path] of [['bundle', found?.okf], ['vault', found?.vault], ['repository', found?.git]] as const)
      if (path && path !== base && isUnder(base, path) && !options.some((o) => o.path === path)) options.push({ kind, path })
    options.sort((a, b) => b.path.length - a.path.length)
    if (!options.length) return asIs(base)
    if (mode === 'always') return { folder: options[0].path, offer: [] }
    const chosen = getPref('rootChoice', {})
    const known = chosen[base]
    if (known && (known === base || options.some((o) => o.path === known))) return { folder: known, offer: [] }
    // A bundle or repository you've had open before opens for anything inside it.
    const used = options.find((o) => chosen[o.path] === o.path)
    if (used) return { folder: used.path, offer: [] }
    if (later().has(base)) return asIs(base)
    return { folder: base, offer: options }
  }

  /** Open what `discover` found, here, with the banner for the rest. */
  async openHere(base: string, d: Discovery) {
    this.w.widened(base, d.folder)
    await this.w.workspace.open(d.folder)
    this.offer = d.offer.length ? { base, options: d.offer } : null
  }

  async accept(path: string) {
    if (!this.offer) return
    const { base } = this.offer
    this.#remember(base, path)
    this.offer = null
    this.w.widened(base, path)
    await this.w.workspace.open(path)
    // Links resolve against the new folder: render again though the text hasn't changed.
    await tick()
    void this.w.panes.rerenderAll()
    const file = this.w.panes.active.file
    if (file) void this.w.workspace.tree.reveal(file)
  }

  dismiss(how: 'later' | 'always' | 'never') {
    if (!this.offer) return
    if (how === 'always') {
      settings.set('openEnclosing', 'always')
      void this.accept(this.offer.options[0].path)
      return
    }
    if (how === 'never') settings.set('openEnclosing', 'never')
    else {
      try {
        sessionStorage.setItem(LATER, JSON.stringify([...later(), this.offer.base]))
      } catch {
        /* asked again next time */
      }
    }
    this.offer = null
  }

  #remember(base: string, pick: string) {
    const chosen = getPref('rootChoice', {})
    // Opening the chosen folder later doesn't offer the larger ones again.
    setPref('rootChoice', { ...chosen, [base]: pick, [pick]: chosen[pick] ?? pick })
  }
}
